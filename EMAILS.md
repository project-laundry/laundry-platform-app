# EMAILS.md

Every e-mail NooraCare sends: who gets it, what triggers it, and the rules they all follow.
Read this before adding or changing an e-mail. Error tracking is
described in `CLAUDE.md` (Error Alerts); only its e-mail is listed here.

## Overview

All app e-mails go through one transport, `sendEmail` in `src/lib/email/send.ts` (Resend). The
three Supabase Auth e-mails are the exception: Supabase sends them itself over SMTP.

### To customers

Sender `NooraCare <no-reply@nooracare.no>`, reply-to `COMPANY.email`. Builders in
`src/lib/email/customer-emails.ts`, senders in `src/lib/services/customer-emails.ts`. "Can be
turned off" is the customer's own choice on `/dashboard/settings/emails`
(`src/lib/config/email-preferences.ts`).

| E-mail | Subject starts with | Sent when | Can be turned off |
|---|---|---|---|
| Order confirmation | «Bestilling #… er bekreftet» | The Vipps agreement is activated and the order is created | No |
| Cleaner confirmed | «Renseren din er på plass» | A cleaner takes the order from «Ledige oppdrag», or an admin assigns a cleaner to an order that was waiting | Yes (`cleaner_confirmed`) |
| Cleaner withdrew | «Renseren kan ikke ta oppdraget – bestilling #…» | The cleaner gives the order back before pickup | No |
| Pickup reminder | «Vi henter tøyet ditt i morgen» | Daily cron, the evening before pickup | Yes (`pickup_reminder`) |
| Laundry picked up | «Tøyet ditt er hentet» | The cleaner (or an admin) marks the order picked up | Yes (`picked_up`) |
| Wash counted | «Vasken er talt opp – … kr for bestilling #…» | The cleaner (or an admin) has counted the washes and the order is ready to wash | No |
| Price approval | «Godkjenn prisen for bestilling #… – … kr» | The wash count gave a price above the customer's estimate; the wash waits for the customer's answer | No |
| Price approval reminder | «Påminnelse: prisen for bestilling #… venter på svaret ditt» | Daily cron, every day the order still waits (from the day after the request) | No |
| Returned unwashed | «Tøyet leveres tilbake uvasket – bestilling #…» | The cleaner or an admin registers that the laundry goes back unwashed (not when the customer chose it on the order page) | No |
| Laundry done + payment | «Tøyet ditt er ferdig vasket» («Betalingen er sendt til Vipps» on a re-charge after delivery) | The order is marked ready and the Vipps charge is created, and on every re-charge | No |
| Payment failed | «Betalingen for bestilling #… gikk ikke gjennom» | Vipps reports a failed charge | No |
| Laundry delivered | «Tøyet ditt er levert» | The order becomes `completed` | Yes (`delivered`) |
| Evaluation | «Hvordan var vasken?» | Daily cron, the day after delivery, unless the order is already evaluated. The first question is five link buttons (1–5) that open the form with that score selected | Yes (`evaluation`) |
| Order cancelled | «Bestilling #… er kansellert» | The customer or an admin cancels the order | No |
| New pickup date | «Ny hentedato for bestilling #…» | An admin changes the pickup date (customers cannot move it) | No |
| New estimated delivery date | «Ny estimert levering for bestilling #…» | The cleaner sets a new estimated delivery date between pickup and delivery | No |

### To cleaners

Same sender and reply-to. Builders in `src/lib/email/staff-emails.ts`, senders in
`src/lib/services/staff-emails.ts`. Cleaners cannot turn these off, and they carry no link to
the e-mail settings.

| E-mail | Subject starts with | Sent when |
|---|---|---|
| «Ledig oppdrag» | «Ledig oppdrag – henting …» | A first order is created, or a cleaner gives an order back — to every cleaner in the city who can take it |
| «Nytt oppdrag» | «Nytt oppdrag – henting …» | An admin assigns the order to the cleaner |
| «Ny hentedato» | «Ny hentedato – …» | The pickup date of the cleaner's order changes |
| «Prisen er godkjent» | «Prisen er godkjent – ordre #…» | The customer, or an admin on the customer's behalf, approved a price above the estimate |
| «Kunden avslo prisen» | «Kunden avslo prisen – …» | The customer declined a price above the estimate (return unwashed, or a text to follow up) |
| «Utstyrskontroll» | «Utstyrskontroll innen …» / «Utstyrskontrollen går ut i dag» | Daily cron: 3 days before the equipment check expires, and on the expiry day |
| «Utstyrskontrollen ble ikke godkjent» | «Utstyrskontrollen ble ikke godkjent» | An admin rejects the cleaner's newest equipment check |

### To admins

Plain text from `ADMIN_DIGEST_FROM` (default `NooraCare <varsel@nooracare.no>`), one message
per admin (`sendToAdmins` in `src/lib/email/admin-mail.ts`). A deactivated administrator (`users.deleted_at` set — «Deaktiver» on `/admin/admins/<id>`) gets none of these.

| E-mail | Subject starts with | Sent when | Described in |
|---|---|---|---|
| Daily digest | «NooraCare <dato>: …» | Daily cron 06:00 UTC, production only | Admin digest below |
| «Ny ordre» | «Ny ordre #…» | A first order is created | Staff e-mails below |
| «Ordre venter på renser» | «Ordre #… venter på renser» | A cleaner gave an order back | Staff e-mails below |
| «Oppdrag uten renser» | «N oppdrag uten renser» | Daily cron 10:00 UTC, production only, when at least one order has waited too long | Orders without a cleaner below |
| «Ny renser venter på godkjenning» | «Ny renser venter på godkjenning – …» | A cleaner finished onboarding and waits for approval | Staff e-mails below |
| Error alert | «NooraCare feil: …» | `reportError` is called, at most once per hour per error | `CLAUDE.md` → Error Alerts |

### From Supabase Auth

Sent by Supabase over SMTP through the same Resend account, from
`NooraCare <no-reply@nooracare.no>`. Templates in `supabase/templates/`; the hosted projects are
configured by hand, so after any template or subject change paste it into **both** dashboards
(`ENVIRONMENTS.md` → "Supabase Auth e-mails"). They do not go through `sendEmail`, so its
test-address guard does not cover them.

| E-mail | Subject | Template |
|---|---|---|
| Confirm e-mail address | «Bekreft e-postadressen din hos NooraCare» | `confirmation.html` |
| Reset password | «Tilbakestill passordet ditt hos NooraCare» | `recovery.html` |
| Login link | «Innloggingslenken din til NooraCare» | `magic_link.html` |

## Rules every app e-mail follows

- **One transport.** `sendEmail` is the only code that talks to Resend. It never throws; it
  returns `{ ok }` or `{ ok: false, error }`.
- **A lost e-mail never breaks the action.** The sender functions never throw and return void
  (the pickup reminder, the evaluation request and the price-approval reminder return a boolean for their cron's count). A failure is logged, and
  `https://resend.com/emails` is the delivery log.
- **No double sends.** Every send carries a Resend `Idempotency-Key` (`<event>/<entity id>`,
  kept 24 h). Nothing about sent e-mails is stored in the database.
- **Invented test addresses are skipped** (`@test.no`, `@example.com`, the `.test` TLD …) and
  count as a success. Staging shares the sending domain with production, so test users need a
  real mailbox or a `delivered+<label>@resend.dev` address.
- **Builders are pure.** Text and HTML come from one block list, so they cannot drift, and the
  HTML wrapper mirrors the Supabase templates.
- **No marketing content**, so no consent is needed. No promises about turnaround times.
- **Customer e-mails end with «Endre hvilke e-poster du får»** → `/dashboard/settings/emails`.

## Adding a customer e-mail

1. Builder in `src/lib/email/customer-emails.ts`, ending with `finishCustomer(...)`, plus a
   test in `customer-emails.test.ts`.
2. Sender in `src/lib/services/customer-emails.ts`: load with `getOrderForCustomerEmail`, build,
   `deliver(order, email, '<event>/<id>')`, inside a try/catch that only logs. Add it to the
   mock factories of the tests that mock this module.
3. Add the kind to `CUSTOMER_EMAIL_KINDS` in `src/lib/config/email-preferences.ts` and decide
   `optional`. For an optional kind, start the sender with `if (turnedOff(order, '<kind>')) return;`.
4. Call the sender after the database write it reports, never before, and `await` it.
5. Add a row to the tables in this file.

## Customer e-mails in detail

Transactional e-mails to customers (epic #32): Norwegian, sender `NooraCare <no-reply@nooracare.no>` with reply-to `COMPANY.email`, no marketing content (so no consent needed). One transport for the whole app: `sendEmail` in `lib/email/send.ts` (Resend REST via `fetch`, `RESEND_API_KEY`, no SDK). Builders are pure (`lib/email/customer-emails.ts`, `{ subject, text, html }` from one block list — the HTML wrapper mirrors `supabase/templates/`); `lib/services/customer-emails.ts` loads the order (`getOrderForCustomerEmail`) and payment (`getPaymentById`), builds and sends. The service functions **never throw and return void**: a failed e-mail is logged and must never fail the Vipps webhook or a server action. Idempotency is Resend's `Idempotency-Key` (`<event>/<entity id>`, 24 h) on top of the already guarded triggers — no `*_sent_at` columns, nothing stored in the DB; `https://resend.com/emails` is the delivery log.

**E-mail settings:** every customer e-mail ends with «Endre hvilke e-poster du får» → `/dashboard/settings/emails` (`finishCustomer` in `lib/email/customer-emails.ts`; the cleaner e-mails use `finish` and get no link). Five kinds can be turned off there and are then skipped by their sender (`turnedOff` → `wantsEmail`): cleaner confirmed, pickup reminder, picked up, delivered, and the evaluation e-mail (independent of the delivered e-mail). Order confirmation, cleaner withdrew, wash counted, price approval (request and reminder), returned unwashed, laundry done + payment, payment failed, cancelled, new pickup date and new estimated delivery date are always sent. A turned-off pickup reminder or evaluation e-mail counts as sent in its cron's answer.

| E-mail | Trigger (exact code path) | Key |
|---|---|---|
| Order confirmation (#23) | `generateFirstOrder` in the `agreement-activated` webhook, right after `createOrder` succeeds (subscription and one-time; the duplicate-delivery branch sends nothing). Pickup date + address, what the customer sends, the checkout figure as an «Estimat: ca. X kr» row (no explanatory text about the estimate — removed on purpose) — with a promo code three rows instead: «Estimat før rabatt», «Rabatt (KODE)» and «Estimat» after the discount (`estimateAfterPromo`), subscription frequency + cancel link (`/dashboard/subscription`) for subscriptions only (dormant while `SUBSCRIPTIONS_OFFERED` is false). Every order is created `pending_assignment`: the pickup date the customer chose stands, so the e-mail confirms the order and the intro adds that the mission is sent to approved cleaners in the area, the customer does nothing and gets an e-mail when a cleaner has taken it — no deadline, and never "the date is not confirmed" | `order-confirmation/<order.id>` |
| Wash counted | `submitWashCount` (`lib/services/wash-flow.ts`) right after the guarded `picked_up → ready_to_wash` write and the `wash_counted` event — the cleaner's «Send opptellingen» (`submitWashCountAction`) and the admin's count form (`adminSubmitWashCountAction`). Price lines from `calculateOrderPrice` (machines × 299 kr, ironing, pickup/delivery, service fee, minimum if applied), promo deduction, total; the cleaner's note (`pricing_notes`) as «Fra renseren: …», unreviewed; then that the amount is drawn via the Vipps agreement when the laundry is done (0 total: nothing is drawn). The checkout estimate is not mentioned. An admin price override sends nothing | `wash-counted/<wash_counted event id>` (`wash-counted/order-<order.id>` when the event row could not be stored) |
| Price approval | `submitWashCount` (`lib/services/wash-flow.ts`) right after the guarded write to `awaiting_price_approval` and the `wash_counted` event (`needs_approval: true`) — sent INSTEAD of «Vasken er talt opp» when the full price before promo is above `customer_estimate.estimated_total_ore` (`isPriceAboveEstimate`); from the cleaner's count, the cleaner's new count after a decline, and the admin's count form. The cleaner's required note as «Fra renseren: …» (unreviewed), the same price lines as «Vasken er talt opp», a row «Estimatet ditt: ca. X kr», what approving and declining mean, that a reminder comes every day, button «Se prisen og svar» to `/orders/details/<order id>`. No approve link in the e-mail — approving needs a login | `price-approval/<wash_counted event id>` (`price-approval/order-<order.id>` when the event row could not be stored) |
| Price approval reminder | `GET /api/cron/price-approval-reminders` (daily cron, 08:00 UTC) for every order in `awaiting_price_approval` whose `awaiting_price_approval_at` is before today in the Norwegian calendar. Same builder as the request with `kind = 'reminder'`: starts with «Vi venter fortsatt på svaret ditt», same note, price lines and button; no "reminder every day" sentence. No cap — one per day until the customer answers or an admin resolves it | `price-approval-reminder/<order.id>/<YYYY-MM-DD>` (today in Norway) |
| Returned unwashed | `returnOrderUnwashed` (`lib/services/price-approval.ts`) after the guarded write to `ready_for_delivery`, when the actor is the cleaner (`returnUnwashedAction`, from `price_declined`) or an admin (`adminReturnUnwashedAction`, from `awaiting_price_approval` or `price_declined`). Says the laundry comes back unwashed and nothing is drawn from the Vipps agreement, the delivery address and the customer's choice for "nobody home". No delivery date. NOT sent when the customer chose «Lever tøyet tilbake uvasket» themselves | `returned-unwashed/<order.id>` |
| Laundry done + payment (#26) | `markOrderReadyAndCharge` after `createChargeForCompletedOrder` returns (cleaner «Tøyet er klart til levering» → «Bekreft og belast», and the admin fallback «Marker som klar») and `retryChargeAction` for each re-charge; also for a 0-total promo order (no charge). Short: the laundry is done, the payment of X is sent to Vipps and drawn within a couple of days, Vipps charge id — no price lines and no note (they were in «Vasken er talt opp»). While the order is `ready_for_delivery`/`out_for_delivery` and `delivery_if_absent` is set, a «Levering» section follows: the customer's choice for "nobody home" (`deliveryEmailSentence` in `lib/config/delivery.ts`), their delivery note, and that it can be changed on the order page until delivery. On a re-charge of a `completed` order the title is «Betalingen er sendt til Vipps» and neither "ferdig vasket" nor the delivery section is included. Not sent when charge creation throws (`chargeFailed`) — the admin's «Belast på nytt» sends it | `price-receipt/<payment.id>` (`price-receipt/order-<order.id>` for 0-total) |
| Payment failed (#28) | `charge-failed` and `charge-creation-failed` webhooks after the payment row is marked `failed` (both handlers fail the row first). Copy states the retry policy: nothing to do, we re-charge within a few days («Belast på nytt»), we get in touch if that fails, delivery is unaffected | `payment-failed/<payment.id>` |
| Laundry delivered (#27) | `completeDeliveredOrder` (`lib/services/complete-order.ts`), last step after the guarded transition to `completed`, the rolling window and the agreement-stop check — cleaner «Levert til kunden», admin «Marker som levert», dormant driver delivery stop. Delivery date (`delivery_date`) + address, a payment line derived from the order's `payments` rows (nothing charged / captured / in flight; silent when the charge failed or does not exist), dormant subscription paragraph without a date. No evaluation link — that is its own e-mail the day after For an order delivered back unwashed (`returned_unwashed`) the first sentence is «Tøyet ditt er levert tilbake uvasket, og bestilling #… er avsluttet.» and the payment line says nothing is drawn. | `order-delivered/<order.id>` |
| Laundry picked up (#25) | `markOrderPickedUpAction` (cleaner «Jeg har hentet tøyet», shows the pickup time) and `adminMarkPickedUpAction` (admin fallback, no time), each right after the guarded `pickup_scheduled → picked_up` write succeeded. Names the cleaner by the whole `cleaners.display_name`, says the next e-mails are "price set" and "delivered" (no estimate text). No delivery date or deadline. The dormant driver flow sends nothing | `order-picked-up/<order.id>` |
| Pickup reminder (#24) | `GET /api/cron/pickup-reminders` (daily cron, 16:00 UTC) for every order in `pickup_scheduled` with `scheduled_date` = tomorrow (Oslo). Pickup date, time window (`PICKUP_TIME_RANGE`) and address, the customer's «Henteinstruksjoner» / «Vaskeinstruksjoner», the wash rule (`WASH_RULE_CUSTOMER_TEXT` in `lib/config/washing.ts`: 30 degrees unless asked otherwise, bedding at 60), the cleaner's `display_name`, button to the order page. Offers changing address and instructions — not the date (customers cannot move it) and not cancellation (self-cancellation closed at midnight at the start of that day, `canCancelOrderSelf`) | `pickup-reminder/<order.id>/<scheduled_date>` |
| Evaluation | `GET /api/cron/evaluation-requests` (daily cron, 09:00 UTC) for every `completed` order with `delivery_date` = yesterday (Oslo), not delivered back unwashed (`returned_unwashed = false`) and with no `order_evaluations` row. Delivery date, then the first question of the form («Hvor fornøyd er du med vasken totalt?») as five link buttons to `/evaluering/<order id>?satisfaction=<1–5>` — the click only pre-selects the answer, nothing is saved until the customer sends the form. The text says ca. 2 minutes while the customer still gets the first-time questions (`needsFullEvaluation`), otherwise under one minute. No «Se bestillingen» button | `evaluation-request/<order.id>` |
| Order cancelled (#29) | `cancelOrderAction` (customer, both exits: with and without "cancel the subscription too") and `cancelOrderAdminAction` (admin; the required `cancellation_reason` is printed as «Årsak»), after the cancel write and the subscription step. Says "ingenting er trukket … du blir ikke belastet" (true for every cancellable status) and nothing about the Vipps agreement (a one-time order's agreement is stopped silently right after the cancel write). Subscription orders only: next pickup date, or "abonnementet er sagt opp" | `order-cancelled/<order.id>` |
| New pickup date (#29) | `updateOrderDetailsAction` (admin, only when `scheduled_date` changed), after the write. Customers cannot move a pickup date, so the wording is always "Vi har endret hentedatoen …" with an invitation to reply. Old date → new date, address, «Henteinstruksjoner». Saving the same date sends nothing | `pickup-rescheduled/<order.id>/<orders.updated_at before the write>` — one key per real change, so A → B → A within 24 h is never swallowed |
| New estimated delivery date | `updateDeliveryDateAction` (cleaner, «Om ordren» → «Estimert levering» → «Endre», while the order is in `DELIVERY_DATE_EDITABLE_STATUSES`) after the guarded write and the `delivery_date_changed` event. Who changed it (the cleaner's display name), new estimate → previous estimate, the delivery window (`PICKUP_TIME_RANGE`), the address, and that the date is an estimate and not a guaranteed delivery date. No reason (the cleaner gives none). An admin's edit of the delivery date sends nothing | `delivery-date/<delivery_date_changed event id>` (`delivery-date/order-<order.id>/<new date>` when the event row could not be stored) |
| Cleaner confirmed (#30) | `acceptOrderAction` after the guarded `assignCleanerToPendingOrder` (a cleaner tapped «Ta oppdraget»), and `assignCleanerAction` after `assignCleanerToOrder`, only when the order was `pending_assignment` before (never on a re-assignment between cleaners). Announces the cleaner («Renseren din er på plass»), not the pickup — that was already confirmed. Pickup date as stored, address, the cleaner's whole `display_name` (trimmed), link to the order page. Skipped when the order is no longer `pickup_scheduled` or its pickup date is already past | `cleaner-confirmed/<order.id>/<number of give-backs>` |
| Cleaner withdrew | `declineCleanerOrder` right after the guarded `declineOrder` write (the cleaner gave the order back before pickup). Says the cleaner cannot take the mission after all, that the order stands with the same date and address, that it is sent to the other cleaners and an e-mail follows when one takes it, and that we get in touch if nobody can. Skipped when the order is no longer `pending_assignment` or its pickup date is past | `cleaner-withdrew/<order.id>/<number of give-backs>` |

Not sent (deliberately): other status changes (assignment, wash started, ironing started), an admin price override, `charge-captured` (the receipt went out at charge creation), the synchronous charge-creation failure inside `createChargeForCompletedOrder` (the admin's retry sends the payment e-mail instead). `out_for_delivery` (dormant driver flow) sends nothing — the delivered e-mail goes out on `completed` only. Orders cancelled as a side effect of cancelling a whole subscription or of a Vipps-initiated agreement stop get no cancellation e-mail; address-only edits and an admin's edit of the estimated delivery date get no e-mail. An admin who approves a price on the customer's behalf sends the customer nothing; a customer who chooses «Lever tøyet tilbake uvasket» on the order page gets no e-mail about that choice (the delivered e-mail follows at delivery).

- **Env**: `RESEND_API_KEY` (missing → send skipped and logged), `NEXT_PUBLIC_APP_URL` (links). Staging sends real mail to the test accounts, through the same Resend account and sending domain as production — so test users must have a real mailbox or a `delivered+<label>@resend.dev` address (what the seed scripts create, `testEmail` in `scripts/lib/test-user-data.ts`). `sendEmail` skips invented addresses (`@test.no`, `@example.com`, …) instead of letting them bounce; Supabase Auth mails go through SMTP and are not covered by that guard.


## Staff e-mails in detail

E-mails to the cleaner and the admins about orders, and to the admins about new cleaners. Same architecture as the customer e-mails: pure builders (`lib/email/staff-emails.ts`), a service that **never throws and returns void** (`lib/services/staff-emails.ts`), the shared `sendEmail` transport, Resend `Idempotency-Key`, nothing stored in the DB. The cleaner mail is sent from `NooraCare <no-reply@nooracare.no>` with reply-to `COMPANY.email` to the cleaner's `users.email`; the admin mails are plain text from `ADMIN_DIGEST_FROM` (default `NooraCare <varsel@nooracare.no>`) to every `users` row with `role = 'admin'` and `deleted_at IS NULL` — the digest's recipients.

| E-mail | Trigger (exact code path) | Key |
|---|---|---|
| «Ledig oppdrag» (cleaners) | `sendCleanersNewMissionEmail` — `generateFirstOrder` in the `agreement-activated` webhook after `createOrder`, and `declineCleanerOrder` after a give-back. To every cleaner from `getAvailableCleanersForCity(order.city)` (approved, `is_accepting_orders`, valid equipment check) minus `declined_by_cleaner_ids`, one e-mail each, one at a time. Pickup date, time window (`PICKUP_TIME_RANGE`), address, what the customer says they send (`customer_estimate`), button to `/dashboard/cleaner#ledige-oppdrag`. No door instructions, no customer name, phone or e-mail. Skipped when the order is not `pending_assignment` or its pickup date is past | `cleaner-new-mission/<order.id>/<number of give-backs>/<cleaner.id>` |
| «Nytt oppdrag» (cleaner) | `sendCleanerNewOrderEmail` — `assignCleanerAction` after `assignCleanerToOrder` (first assignment and re-assignment by an admin). Pickup date, time window, address, «Henteinstruksjoner», what the customer says they send, button to `/dashboard/cleaner/<order id>`. No customer name, phone or e-mail. Skipped when the order is not `pickup_scheduled`. A cleaner who takes an order themselves gets no e-mail | `cleaner-new-order/<order.id>/<cleaner_id>/<assigned_at>` — one per assignment |
| «Ny hentedato» (cleaner) | `sendCleanerPickupRescheduledEmails` — `updateOrderDetailsAction` (admin, only when `scheduled_date` changed), after the write, when the same cleaner still holds the order. New date, previous date, time window, address, «Henteinstruksjoner», button to `/dashboard/cleaner/<order id>`. Skipped when the order had no cleaner, the date is unchanged, another cleaner holds it now, or the order is not `pickup_scheduled` | `cleaner-pickup-rescheduled/<order.id>/<cleaner_id>/<orders.updated_at before the write>` |
| «Prisen er godkjent» (cleaner) | `sendCleanerPriceApprovedEmail` — `approvePrice` (`lib/services/price-approval.ts`) after the guarded `awaiting_price_approval → ready_to_wash` write and the `price_approved` event; callers `approvePriceAction` (customer) and `adminApprovePriceAction` (wording «NooraCare har godkjent … på vegne av kunden»). Number of washes, what the customer pays, the cleaner's payout, button to `/dashboard/cleaner/<order id>`. Skipped when the order has no cleaner | `price-approved/<price_approved event id>` (`price-approved/order-<order.id>` when the event row could not be stored) |
| «Kunden avslo prisen» (cleaner) | `sendCleanerPriceDeclinedEmail` — `declinePrice` after the guarded write to `price_declined` (the customer's text, as written; the cleaner counts again or returns the laundry) and `returnOrderUnwashed` when the customer chose «Lever tøyet tilbake uvasket» or an admin returned the order on the customer's behalf (do not wash, deliver back, no payout; not sent when the cleaner returned it themselves). Button to `/dashboard/cleaner/<order id>`. Skipped when the order has no cleaner | `price-declined/<price_declined event id>` (`price-declined/order-<order.id>` when the event row could not be stored) |
| «Utstyrskontroll» (cleaner) | `sendCleanerEquipmentCheckReminderEmail` — `GET /api/cron/equipment-check-reminders` for every approved cleaner with `is_accepting_orders` whose check expires in `EQUIPMENT_CHECK_REMINDER_DAYS_BEFORE` days (`soon`) or today (`due`), Oslo calendar (`equipmentCheckReminderKind`). Expiry day, every task and photo for that cleaner (dryer items only with `has_dryer`), button to `/dashboard/cleaner/equipment-check`. Nothing for a paused cleaner, a rejected check or a cleaner who never had a check | `equipment-check-soon/<cleaner.id>/<expiry day>` and `equipment-check-due/<cleaner.id>/<expiry day>` |
| «Utstyrskontrollen ble ikke godkjent» (cleaner) | `sendCleanerEquipmentCheckRejectedEmail` — `rejectEquipmentCheckAction` after the guarded write. The admin's reason verbatim, button to the check page | `equipment-check-rejected/<check.id>` |
| «Ny ordre» (admins) | `sendAdminNewOrderEmail` — `generateFirstOrder`, same place, first orders only. Order number, city, pickup date, cleaner or «ingen renser ennå», link to `/admin/orders/<order id>` | `admin-new-order/<order.id>` |
| «Ordre venter på renser» (admins) | `sendAdminOrderUnassignedEmail` — `declineCleanerOrder` after every give-back. Who gave it back, that it is listed under «Ledige oppdrag» again and the customer is told, city, pickup date, number of give-backs, link. Skipped when the order is no longer `pending_assignment` | `admin-order-unassigned/<order.id>/<number of give-backs>` |
| «Oppdrag uten renser» (admins) | `GET /api/cron/unmatched-orders` → `buildAdminUnmatchedOrdersEmail` → `sendToAdmins`. One line per order with order number, city, pickup date, the reason and the admin link | none (like the digest) |
| «Ny renser venter på godkjenning» (admins) | `sendAdminNewCleanerEmail` — `createCleanerProfileAction` right after the `cleaners` row is inserted (`verification_status = 'pending'`). Display name, full name, base city, private person or business, link to `/admin/cleaners/<cleaner id>`. No tax id, bank account, address or contact details | `admin-new-cleaner/<cleaner.id>` |


Not sent (deliberately): nothing to the cleaner who loses an order on an admin re-assignment; nothing for rolling-window subscription orders (dormant); nothing to the cleaners when an admin moves the pickup date of an order nobody has taken (the list shows the new date); nothing to a cleaner who takes an order themselves. Nothing to the cleaner when the cleaner or an admin returns the laundry unwashed (the order shows up as ready for delivery); nothing to the admins about a price above the estimate, an approval or a decline.

- **Env**: `RESEND_API_KEY`, `NEXT_PUBLIC_APP_URL`, optional `ADMIN_DIGEST_FROM` (see `ENVIRONMENTS.md`). Unlike the digest (a Production-only cron) these are sent from every environment that has `RESEND_API_KEY`, so staging test orders e-mail the staging admin users.


## Pickup reminders

Every day at 16:00 UTC (17:00 in Oslo in winter, 18:00 in summer) a Vercel cron (`vercel.json` → `crons`, Production only) calls `GET /api/cron/pickup-reminders` with `Authorization: Bearer $CRON_SECRET`. The route loads the orders in `pickup_scheduled` whose `scheduled_date` is tomorrow in the Oslo calendar (`tomorrowInOslo` → `getOrdersForPickupReminder`) and sends each customer the "sett posen klar" e-mail (`sendPickupReminderEmail` → `buildPickupReminderEmail`, see Customer e-mails in detail). `pending_assignment` orders get nothing. Sends are sequential; one failure never stops the batch. The route answers `{ date, sent, failed }` — 200 when nothing failed, 502 when something did (Vercel does not retry crons; the code only makes the failure visible in the logs).

- **Re-runs are safe**: the Resend `Idempotency-Key` is `pickup-reminder/<order.id>/<scheduled_date>` (kept 24 h; the cron runs once a day). Calling the route again the same evening re-sends nothing and retries what failed; a rescheduled order gets a reminder for its new date. Nothing is stored in the DB.
- **No catch-up**: if the cron does not run on an evening, those customers get no reminder unless someone calls the route by hand before midnight Oslo time.
- **Env**: `CRON_SECRET`, `RESEND_API_KEY`, `NEXT_PUBLIC_APP_URL` (see `ENVIRONMENTS.md`).


## Price approval reminders

Every day at 08:00 UTC (09:00 in Oslo in winter, 10:00 in summer) a Vercel cron (`vercel.json` → `crons`, Production only) calls `GET /api/cron/price-approval-reminders` with `Authorization: Bearer $CRON_SECRET`. The route loads the orders in `awaiting_price_approval` whose `awaiting_price_approval_at` falls on a day before today in the Oslo calendar (`todayInOslo` → `getOrdersForPriceApprovalReminder`) and sends each customer the reminder (`sendPriceApprovalReminderEmail` → `buildPriceApprovalEmail` with `kind = 'reminder'`, see Customer e-mails in detail). An order that started waiting today got the request e-mail today and is skipped until tomorrow. Sends are sequential; one failure never stops the batch.

- **Every day, no cap**: the order gets one reminder per day for as long as it stays in `awaiting_price_approval`. It stops when the customer approves or declines, or an admin approves on the customer's behalf, counts again or returns the laundry unwashed. A new count that is still above the estimate re-stamps `awaiting_price_approval_at`, so the reminders start again the day after.
- **Re-runs are safe**: the Resend `Idempotency-Key` is `price-approval-reminder/<order.id>/<YYYY-MM-DD>` (kept 24 h; the cron runs once a day). Calling the route again the same day re-sends nothing and retries what failed. Nothing is stored in the DB.
- **No catch-up**: if the cron does not run on a day, that day's reminder is not sent unless someone calls the route by hand before midnight Oslo time. The next day's reminder goes out as normal.
- **Always sent**: the kind `price_approval` cannot be turned off.
- **Env**: `CRON_SECRET`, `RESEND_API_KEY`, `NEXT_PUBLIC_APP_URL` (see `ENVIRONMENTS.md`).


## Evaluation requests

Every day at 09:00 UTC (10:00 in Oslo in winter, 11:00 in summer) a Vercel cron (`vercel.json` → `crons`, Production only) calls `GET /api/cron/evaluation-requests` with `Authorization: Bearer $CRON_SECRET`. The route loads the `completed` orders whose `delivery_date` is yesterday in the Oslo calendar (`yesterdayInOslo` → `getOrdersDeliveredOn`), drops the ones that already have an evaluation (`getEvaluatedOrderIds`) and sends each remaining customer «Hvordan var vasken?» (`sendEvaluationRequestEmail` → `buildEvaluationRequestEmail`, see Customer e-mails in detail). Sends are sequential; one failure never stops the batch. The route answers `{ date, sent, skipped, failed }` — 200 when nothing failed, 502 when something did.

- **The score buttons never save anything**: mail scanners follow links, so `/evaluering/<order id>?satisfaction=<n>` only pre-selects the first answer (`prefilledSatisfaction`); the answer set is stored when the customer presses «Send svar».
- **Re-runs are safe**: the Resend `Idempotency-Key` is `evaluation-request/<order.id>` (kept 24 h; the cron runs once a day and an order matches the date filter on one day only). Nothing is stored in the DB.
- **No catch-up**: if the cron does not run on a day, the orders delivered the day before get no evaluation e-mail unless someone calls the route by hand before midnight Oslo time.
- **Env**: `CRON_SECRET`, `RESEND_API_KEY`, `NEXT_PUBLIC_APP_URL` (see `ENVIRONMENTS.md`).

## Equipment check reminders

Every day at 07:00 UTC (08:00 in Oslo in winter, 09:00 in summer) a Vercel cron (`vercel.json` → `crons`, Production only) calls `GET /api/cron/equipment-check-reminders` with `Authorization: Bearer $CRON_SECRET`. The route loads the approved cleaners who accept orders (`getCleanersForEquipmentReminder`) and their newest checks (`getLatestEquipmentChecks`), computes each status (`equipmentCheckStatus`) and sends «Utstyrskontroll» to the ones whose check expires in 3 days or today. Sends are sequential; one failure never stops the batch. The route answers `{ date, sent, failed }` — 200 when nothing failed, 502 when something did.

- **Re-runs are safe**: the Resend `Idempotency-Key` carries the cleaner id and the expiry day.
- **No catch-up**: if the cron does not run on a day, that day's reminders are not sent later. The cleaner still sees the status on the dashboard.
- **Env**: `CRON_SECRET`, `RESEND_API_KEY`, `NEXT_PUBLIC_APP_URL` (see `ENVIRONMENTS.md`).

## Orders without a cleaner

Every day at 10:00 UTC (11:00 in Oslo in winter, 12:00 in summer) a Vercel cron (`vercel.json` → `crons`, Production only) calls `GET /api/cron/unmatched-orders` with `Authorization: Bearer $CRON_SECRET`. The route loads every `pending_assignment` order (`getOrdersWaitingForCleaner`) and keeps the ones `unmatchedAlertReason` (`src/lib/config/order-pool.ts`) reports: placed more than `UNMATCHED_ALERT_HOURS` (24) hours ago, or with pickup today, tomorrow or in the past. It e-mails every admin one plain-text list. Nothing is sent when no order qualifies. The route answers `{ date, orders, sent }`.

- **No idempotency key**: calling the route twice on the same day sends twice.
- **Once a day**: an order placed after the run for pickup the same day is not reported before the pickup. «Ny ordre» is sent to the admins for every new order and always says there is no cleaner yet.

## Admin digest

Every day at 06:00 UTC a Vercel cron (`vercel.json` → `crons`, Production only) calls `GET /api/cron/admin-digest` with `Authorization: Bearer $CRON_SECRET`. The route e-mails the same lists `/admin` shows (`lib/database/admin-attention.ts` → `lib/services/admin-digest.ts`) as plain text to every `users` row with `role = 'admin'` and `deleted_at IS NULL`, through the shared `sendEmail` transport (`lib/email/send.ts` — Resend REST API with `fetch`, no SDK). It is sent even when there is nothing to do, so a missing e-mail means the cron or sender is broken. Instant alerts for failures are separate — see `CLAUDE.md` → Error Alerts. The two order alerts to admins («Ny ordre», «Ordre venter på tildeling») are separate — see Staff e-mails in detail. The last section lists approved cleaners without a valid equipment check who accept orders or hold active orders.

- **One message per admin** (`sendToAdmins` in `lib/email/admin-mail.ts`), for the digest, the order alerts and the error alerts alike: with every admin on one message, a single bouncing address makes Resend suppress it for all. The digest route answers 502 `{ sent, failed }` when any admin's copy is rejected. Every admin account needs a working mailbox — a bounce also hurts the sending domain.
- **Env**: `CRON_SECRET`, `RESEND_API_KEY`, optional `ADMIN_DIGEST_FROM` (see `ENVIRONMENTS.md`). The `nooracare.no` sending domain is verified in Resend (shared with the Auth e-mails).
