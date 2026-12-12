# Order Execution & Payment Flow

End-to-end reference for how an order is created, paid for, executed by a cleaner, and charged. Covers both **recurring subscriptions** and **one-time orders**, the **Vipps** integration, **webhooks**, and the **rolling-window** order generator.

> Companion docs: `ENTITIES.md` (schema), `BUSINESS_LOGIC.md` (rules), `DASHBOARDS.md` (UI), `ENVIRONMENTS.md` (env setup). This doc is the operational "how it runs" view.

---

## 1. Core concepts

- **PaymentAgreement** — A Vipps agreement (FLEXIBLE pricing). Decoupled from subscriptions. Tracks the Vipps agreement lifecycle (`pending → active → stopped/expired`). For one-time orders it also carries `provider_metadata.order_defaults` (since there is no subscription to hold them).
- **Subscription** — Only exists for recurring orders. Links to a `PaymentAgreement` via `payment_agreement_id`. Holds `order_defaults` (address, cleaner, ironing, instructions, `first_pickup_date`, `location_city`).
- **Order** — A single pickup→clean→deliver job. `total_cost_ore` is **NULL until the cleaner sets the price** after pickup/weighing.
- **Payment** — One charge attempt against a Vipps agreement. `provider_reference` is the Vipps charge id / merchant ref used for webhook lookups.
- **Rolling window** — At most **1 upcoming order** is kept alive per active subscription. The next order is generated just-in-time when the current one completes. No batch generation.

### Capture mode (important)

The **active** flow uses **`DIRECT_CAPTURE`** — no separate capture call, but not instant: the charge is created with `due` = the day after and `retryDays: 3`, so Vipps draws it on the due date at the earliest and retries for 3 days. The `Payment` stays `pending` until `charge-captured`; the order can be delivered before that. UI copy says «sendt til Vipps» / «trekkes i løpet av et par dager», never «er belastet», at charge creation.
- Active clients: `lib/payments/vipps/recurring-client.ts`, `base-client.ts`, `service.ts`.
- The old `RESERVE_CAPTURE` client (`lib/payments/vipps/client.ts`) has been **deleted** (it was unused dead code). The active client is `recurring-client.ts`.

---

## 2. Status enums (`src/types/database.ts`)

```
PaymentAgreementStatus  pending | active | stopped | expired
SubscriptionStatus      pending_payment | active | paused | cancelled | expired
SubscriptionFrequency   weekly | biweekly | monthly | on_demand
OrderStatus             pending_assignment | pickup_scheduled | picked_up
                        | awaiting_price_approval | price_declined | ready_to_wash
                        | in_cleaning | in_drying | in_ironing | ready_for_delivery
                        | out_for_delivery | completed | cancelled
PaymentStatus           pending | authorized | captured | failed | refunded | cancelled
PaymentType             recurring | one_time | refund
```

---

## 3. Checkout — creating the agreement

Entry point: `createSubscriptionAction(input)` in `src/app/orders/actions.ts`.

Flow:
1. Resolve authenticated user → customer record.
2. Determine frequency (`on_demand` for single orders — always, while `SUBSCRIPTIONS_OFFERED` in `lib/config/subscriptions.ts` is false). Recurring only: an `active` subscription blocks checkout; a stale `pending_payment` one (abandoned Vipps checkout) is cancelled via `cancelSubscriptionAction` so the new row can be inserted.
3. `createVippsAgreement()` (`lib/payments/vipps/service.ts`) → creates a Vipps FLEXIBLE agreement, `merchantRedirectUrl = /orders/success`. Frequency maps to Vipps interval (`weekly→WEEK:1`, `biweekly→WEEK:2`, `monthly→MONTH:1`).
4. Insert `PaymentAgreement` (status `pending`).
   - **One-time:** store `order_defaults` in `provider_metadata` (no subscription created).
   - **Recurring:** insert `Subscription` (status `pending_payment`) linked to the PaymentAgreement, with `order_defaults`.
5. Return Vipps checkout `redirectUrl` → user approves in the Vipps app.
6. Back on `/orders/success` the page polls `getCheckoutStatusAction` (5 × 2 s, then a "Sjekk på nytt" button). It reads **our DB**, not Vipps: `payment_agreements.status = 'active'` **and** a first order (`getOrderByPaymentAgreementId`) → success; `stopped`/`expired` → cancelled; `pending` → asks Vipps only to detect an abort (`STOPPED`/`EXPIRED` → cancelled), otherwise keeps polling. Vipps `ACTIVE` alone never counts as success — it means the webhook hasn't landed.

Test helper: `forceAcceptAgreementAction(agreementId)` (`actions.ts`) force-accepts via whitelisted phone numbers and polls for activation. Gated by `isVippsForceAcceptAllowed()` — `NEXT_PUBLIC_VIPPS_ALLOW_FORCE_ACCEPT=true` **and** the test `VIPPS_API_URL`; never by URL sniffing.

Pre-pickup edit actions (all in `app/orders/actions.ts`): `updateOrderSpecialInstructionsAction`, `updateOrderIroningAction`, `updateOrderAddressAction`, `cancelOrderAction`.

---

## 4. Activation — webhook turns approval into an order

Handler: `POST src/app/api/webhooks/vipps/recurring/route.ts`. HMAC-SHA256 verified (`lib/payments/vipps/webhook-auth.ts`). **Response codes:** 401 bad signature; **200** for anything a retry can never fix (unknown agreement, unknown charge id, malformed body, activation of a `stopped`/`expired` agreement); **500** when a handler throws on a transient failure (a DB write returned null, a lost activation race) — Vipps then retries with backoff (2 s ×4, 60 s, 120 s, hourly, daily, up to 7 days) and holds back later webhooks until it gets a 200, which is why permanent errors must never 5xx.

### Agreement events
| Event | Handler | Effect |
|---|---|---|
| `recurring.agreement-activated.v1` | `handleAgreementActivated` | **Activates** PaymentAgreement (guarded `pending → active`; `active` = duplicate delivery, `stopped`/`expired` = ignored). If linked Subscription → `handleSubscriptionActivation` (guarded `pending_payment → active` + `generateFirstOrder`). If no subscription (one-time) → `handleOneTimeOrderCreation` (order from `provider_metadata.order_defaults`). Idempotent end to end: a duplicate or retried delivery re-uses the existing first order. |
| `recurring.agreement-rejected.v1` | `handleAgreementRejected` | Stop PaymentAgreement, cancel linked Subscription. |
| `recurring.agreement-stopped.v1` | `handleAgreementStopped` | If actor `MERCHANT`: skip (already handled in-app). Else stop agreement + cancel subscription, then e-mail the admins (`reportError`) once per order that still needs payment (not cancelled, and not priced yet or priced above 0 with nothing captured). The order is **never** cancelled automatically. RESERVED charges are **not** auto-cancelled; PENDING/DUE charges are. |
| `recurring.agreement-expired.v1` | `handleAgreementExpired` | Expire PaymentAgreement + Subscription. |

`generateFirstOrder`: first checks `getOrderByPaymentAgreementId` — the first order is the only one carrying `payment_agreement_id`, so a hit means an earlier delivery already created it (skip the insert, still record the idempotent promo redemption). Otherwise validates `first_pickup_date` from `order_defaults`, creates Order (`pending_assignment`, no cleaner — listed under «Ledige oppdrag»), sets `delivery_date = pickup_date + DAYS_PICKUP_TO_DELIVERY` (2 days), and throws (→ 500 → Vipps retry) if the insert fails.

---

## 5. Execution — the cleaner picks up, counts, washes and delivers

Cleaner actions: `src/app/dashboard/cleaner/actions.ts`; admin fallbacks: `src/app/admin/orders/actions.ts`. Drivers are dormant, and `out_for_delivery` is never entered in this flow.

1. **Pickup (cleaner):** `markOrderPickedUpAction` — «Jeg har hentet tøyet». One guarded write `pickup_scheduled → picked_up` (`updateOrderStatusGuarded` in `lib/database/orders.ts`). Admin fallback: `adminMarkPickedUpAction` («Marker som hentet»).
2. **Count = set price (cleaner):** `markOrderPickedUpAction` moves `pickup_scheduled → picked_up`. Then `submitWashCountAction(orderId, { wash_loads, ironed_bedding_sets, note })` → `submitWashCount` (`lib/services/wash-flow.ts`): `calculateOrderPrice()` + `applyPromoDiscount()` compute the total, and ONE guarded write (`updateOrderStatusGuarded(…, 'picked_up', 'ready_to_wash', { count + price })`) stores it with the status change; then the `wash_counted` event and the customer e-mail «Vasken er talt opp». The price is locked for the cleaner from then on. `startWashAction` moves `ready_to_wash → in_cleaning`. When the full price before promo is above the customer's estimate (`isPriceAboveEstimate`), the same guarded write goes to `awaiting_price_approval` instead and the customer must approve on the order page (`approvePriceAction` → `ready_to_wash`) or decline (`declinePriceAction` → `price_declined`, or straight to `ready_for_delivery` with `returned_unwashed`). A returned order has `total_cost_ore = 0` and never reaches step 3: no payment row, no charge.
3. **Ready + CHARGE (cleaner):** `markOrderReadyForDelivery(orderId)` — the cleaner's «Tøyet er klart til levering» (the count and the price were stored at the wash count), sharing `markOrderReadyAndCharge` (`lib/services/ready-order.ts`) with the admin fallback `adminMarkReadyAction` (from `in_cleaning`, `in_drying` or `in_ironing` to `ready_for_delivery`). Every order is dried first: the cleaner's «Vasken er ferdig – start tørking» (`startDryingAction` → `startDrying` in `lib/services/wash-flow.ts`, guarded `in_cleaning → in_drying`), and the cleaner's `markOrderReadyForDelivery` refuses an order that is still `in_cleaning`. An order with ironing has one more phase: «Tørkingen er ferdig – start stryking» (`startIroningAction` → `startIroning`, guarded `in_drying → in_ironing`), and `markOrderReadyForDelivery` refuses such an order while it is `in_drying` (the admin fallback skips both phases). The ready step is rejected until `wash_loads > 0` and `total_cost_ore` is set. After the guarded transition it calls `createChargeForCompletedOrder(orderId, total_cost_ore, "NooraCare vask #<order_number>")` (`service.ts` — name is historical) → creates a Vipps charge (due **+1 day**, retryDays 3, **DIRECT_CAPTURE**) and a `Payment` (status `pending`) with `provider_reference` + charge metadata. Runs for **both** recurring and one-time orders. A 0-total order (100% promo) skips the charge. The from-status guard means a double-tap can never charge twice; a Vipps failure marks the Payment `failed` with the error in `failure_reason` and is logged, not fatal (the action returns `chargeFailed: true`, the cleaner's page shows a "not charged" warning, and an admin re-charges from the order page — «Belast på nytt», `retryChargeAction`). The cleaner cannot change the count or the price here: both were locked at the wash count (`submitWashCount`).
4. **Delivery completion (cleaner):** `markOrderDeliveredAction` — «Tøyet er levert» (admin fallback «Marker som levert») — requires `ready_for_delivery` and calls `completeDeliveredOrder(orderId, 'ready_for_delivery')` (`lib/services/complete-order.ts`) — no money involved:
   - Guarded update `ready_for_delivery → completed`, stamping the **actual** `delivery_date` in the same write.
   - Triggers `checkAndGenerateNextOrders()` (rolling window).
   - Runs `stopVippsAgreementForCancelledSubscription` unconditionally (safe no-op). The function refuses while any Vipps charge for the subscription is still pending/authorized (orphan pending rows older than 15 min with no provider_reference are ignored) — stopping would cancel it — so on a same-day delivery it defers and the charge-captured webhook re-triggers it once the charge settles; when the charge captured before delivery (webhook no-op'd on the active order), completion performs the stop; a 0-total promo order (no charge event ever) stops here too. For a one-time order (no subscription) it runs `stopVippsAgreementForOneTimeOrder` instead: the agreement is stopped when nothing is left to charge (0 kr total, or the charge already captured), never while a charge is pending/authorized, and never while a failed charge awaits «Belast på nytt».

`acceptOrderAction(orderId)` (`cleaner/actions.ts`): a cleaner takes an order from «Ledige oppdrag» — guarded `assignCleanerToPendingOrder` (`pending_assignment` without a cleaner → `pickup_scheduled`), then the customer e-mail «Renseren din er på plass». `declineCleanerOrder(orderId)` appends the cleaner to `declined_by_cleaner_ids` and resets the order to `pending_assignment` (guarded `declineOrder`); the customer is told, the other cleaners get «Ledig oppdrag» again and the admins get «Ordre venter på renser». Nothing is re-assigned automatically.

---

## 6. Charge settlement — webhooks update the payment

### Recurring charge events (`recurring/route.ts`)
| Event | Handler | Effect |
|---|---|---|
| `recurring.charge-reserved.v1` | — | **Not subscribed** (`scripts/manage-webhooks.ts` preset) and not handled — DIRECT_CAPTURE never emits it. If it arrives, the `switch`'s `default` logs it and the route answers 200. |
| `recurring.charge-captured.v1` | `handleChargeCaptured` | Payment → `captured`. No order generation here (orders are pre-generated on activation / completion). |
| `recurring.charge-canceled.v1` | `handleChargeCanceled` | Payment → `cancelled` + `cancelled_at` (500 when the write fails). E-mails the admins (`reportError`) unless another live payment covers the order or the row was already cancelled (redelivery). The order then shows under «Betalinger å følge opp» on `/admin` until it is paid. |
| `recurring.charge-refunded.v1` | `handleChargeRefunded` | Records `refund_amount_ore` + `refunded_at`; status → `refunded` only on a full refund. |
| `recurring.charge-failed.v1` | `handleChargeFailed` | Payment → `failed` + reason/code. Admin re-charges via «Belast på nytt» on the order page; notification is #40. |
| `recurring.charge-creation-failed.v1` | `handleChargeCreationFailed` | Log only. (TODO: admin notify.) |

> **Note:** All charges — for both recurring and one-time orders — flow through the Recurring API agreement and these `recurring.charge-*` events. There is no separate one-time payment API in use.

---

## 7. Rolling-window order generation

`checkAndGenerateNextOrders(subscriptionId)` — `src/lib/services/order-generation.ts`. Called when an order completes.

1. Load subscription; abort unless status `active`.
2. Count upcoming (non-completed, non-cancelled) orders. If `>= 1`, return (window already full).
3. Take the last scheduled order, compute next pickup date by frequency:
   - weekly `+7d`, biweekly `+14d`, monthly `+30d` then snap to the original weekday, `on_demand` → return.
4. Dedup against the computed date, then create the Order from `subscription.order_defaults` (address, cleaner, ironing, instructions).

---

## 8. Database layer (signatures)

**`lib/database/payment-agreements.ts`** — `createPaymentAgreement`, `getPaymentAgreementById`, `getPaymentAgreementByProviderId` (Vipps id lookup), `getPaymentAgreementsByCustomerId`, `activatePaymentAgreement` (guarded on `pending`, null when nothing matched), `stopPaymentAgreement`, `expirePaymentAgreement`, `getSubscriptionByPaymentAgreementId`.

**`lib/database/subscriptions.ts`** — `createSubscription` (status `pending_payment`), `getSubscriptionById`, `getActiveSubscriptionByCustomerId`, `activateSubscriptionOnAgreementActivation` (guarded on `pending_payment`, null when nothing matched), `updateSubscription`, `cancelSubscription` (also cancels its orders), `expireSubscription`.

**`lib/database/orders.ts`** — `createOrder` (unique order_number), `getOrderById`, `assignCleanerToOrder`, `assignCleanerToPendingOrder` (guarded: a cleaner takes a waiting order), `getAvailableOrdersForCleaner` («Ledige oppdrag»), `getOrdersWaitingForCleaner` (daily admin e-mail), `getOrderForStaffEmail`, `updateOrderStatus` (stamps timestamps), `getUpcomingOrdersByCustomerId`, `getCompletedOrdersByCustomerId`, `updateOrderPricing`, `getOrdersByCleanerId`, `declineOrder`, `cancelOrdersBySubscriptionId`, `getOrderByPaymentAgreementId` (first order of an agreement; throws on query error).

**`lib/database/payments.ts`** — `createPayment`, `updatePayment`, `authorizePayment`, `capturePaymentWithMetadata`, `failPaymentWithMetadata`, `cancelPaymentWithMetadata`, `refundPaymentWithMetadata`, `getPaymentByReference`, `hasUnsettledVippsPaymentForSubscription`.

---

## 9. Vipps clients

- **`base-client.ts`** — `VippsBaseClient`: OAuth `authenticate()` (token cached w/ 1-min buffer), `getCommonHeaders()`, `handleVippsError()`.
- **`recurring-client.ts`** — `VippsRecurringClient`: `listAgreements`, `createAgreement` (FLEXIBLE), `getAgreement`, `stopAgreement`, `forceAcceptAgreement` (test), `createCharge` (DIRECT_CAPTURE default), `getCharge`, `getChargeById`, `captureCharge` (RESERVE_CAPTURE only — unused), `cancelCharge`.
- **`service.ts`** — orchestration: `createVippsAgreement`, `captureVippsCharge`, `cancelVippsAgreement`, `createChargeForCompletedOrder`, `stopVippsAgreementForCancelledSubscription`, `stopVippsAgreementForOneTimeOrder` (one-time order cancelled, or completed with nothing left to charge).
- **`config.ts`** — `validateVippsConfig`, `isVippsConfigured`, `getVippsApiUrl` (required, exact-match allowlist, throws otherwise), `getVippsEnvironment`, `isVippsForceAcceptAllowed`, `pickVippsTestPhone`.

---

## 10. Lifecycle summaries

**Recurring**
```
createSubscriptionAction → PaymentAgreement(pending) + Subscription(pending_payment) → Vipps checkout
  → [webhook] agreement-activated → activate both + generateFirstOrder (total_cost_ore = NULL)
  → cleaner: submitWashCountAction (sets price, e-mails customer) → startWashAction → startDryingAction → (order with ironing: startIroningAction) → markOrderReadyForDelivery (creates charge) → cleaner delivers (completeDeliveredOrder)
      → order completed → checkAndGenerateNextOrders (next order)
  → [webhook] charge-captured → Payment captured
  → repeats until paused/cancelled
```

**One-time**
```
createSubscriptionAction(isRecurring=false) → PaymentAgreement(pending, order_defaults in metadata) → Vipps checkout
  → [webhook] agreement-activated → activate agreement + handleOneTimeOrderCreation (single order)
  → cleaner prices & marks ready → createChargeForCompletedOrder (via order.payment_agreement_id) → cleaner delivers (completeDeliveredOrder) → charge captured on the due date at the earliest. No further orders.
```

---

## 11. Key file map

| Concern | File |
|---|---|
| Checkout / order edits | `src/app/orders/actions.ts` |
| Vipps orchestration | `src/lib/payments/vipps/service.ts` |
| Recurring API client | `src/lib/payments/vipps/recurring-client.ts` |
| Recurring webhooks (activation, charges) | `src/app/api/webhooks/vipps/recurring/route.ts` |
| Rolling-window generation | `src/lib/services/order-generation.ts` |
| Cleaner pricing / finish | `src/app/dashboard/cleaner/actions.ts` |
| DB CRUD | `src/lib/database/*.ts` |
| Types / enums | `src/types/database.ts` |
