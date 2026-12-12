// Customer e-mail sending — loads what each e-mail needs, builds it
// (lib/email/customer-emails.ts) and sends it through Resend (lib/email/send.ts).
//
// Every function here NEVER throws and returns void: the callers are the
// Vipps webhook and the cleaner's/admin's server actions, and a lost e-mail
// must never fail an order transition or make Vipps retry a webhook. Problems
// are logged with the order/payment id (find them in the Vercel logs; the
// Resend dashboard is the delivery log). Resend's Idempotency-Key (24 h)
// makes a repeated call for the same entity a no-op, so webhook retries and
// double-taps cannot send twice. Plain module, not a server action: it only
// runs behind the role-guarded callers.

import { COMPANY } from '@/lib/config/company';
import { wantsEmail, type CustomerEmailKind } from '@/lib/config/email-preferences';
import {
  getActiveOrdersBySubscriptionId,
  getOrderForCustomerEmail,
  type OrderForCustomerEmail,
} from '@/lib/database/orders';
import {
  buildEvaluationRequestEmail,
  buildCleanerConfirmedEmail,
  buildCleanerWithdrewEmail,
  buildDeliveryDateChangedEmail,
  buildOrderCancelledEmail,
  buildOrderConfirmationEmail,
  buildOrderDeliveredEmail,
  buildOrderPickedUpEmail,
  buildPaymentFailedEmail,
  buildPickupReminderEmail,
  buildPickupRescheduledEmail,
  buildPriceReceiptEmail,
  buildWashCountedEmail,
  buildPriceApprovalEmail,
  buildReturnedUnwashedEmail,
  type CustomerEmail,
  type DeliveryDateChange,
} from '@/lib/email/customer-emails';
import { needsFullEvaluation } from '@/lib/database/evaluations';
import { getPaymentById, getPaymentsByOrderId } from '@/lib/database/payments';
import { CUSTOMER_EMAIL_FROM, sendEmail } from '@/lib/email/send';
import { todayInOslo } from '@/lib/utils/date';

function appUrl(): string | null {
  const url = process.env.NEXT_PUBLIC_APP_URL;
  if (!url) {
    console.error('[Customer e-mail] NEXT_PUBLIC_APP_URL is not set — e-mail skipped');
    return null;
  }
  return url;
}

async function deliver(
  order: OrderForCustomerEmail,
  email: CustomerEmail,
  idempotencyKey: string
): Promise<boolean> {
  const to = order.customer.user.email;
  const result = await sendEmail({
    from: CUSTOMER_EMAIL_FROM,
    to: [to],
    replyTo: [COMPANY.email],
    subject: email.subject,
    text: email.text,
    html: email.html,
    idempotencyKey,
  });
  if (result.ok) {
    console.log(`[Customer e-mail] Sent ${idempotencyKey} to ${to}`);
  } else {
    console.error(`[Customer e-mail] Not sent ${idempotencyKey} to ${to}: ${result.error}`);
  }
  return result.ok;
}

/** True (and logged) when the customer turned this kind off on /dashboard/settings/emails. */
function turnedOff(order: OrderForCustomerEmail, kind: CustomerEmailKind): boolean {
  if (wantsEmail(order.customer.email_preferences, kind)) return false;
  console.log(`[Customer e-mail] ${kind} is turned off by the customer — not sent for order ${order.id}`);
  return true;
}

/**
 * #23 — order confirmation. Called by the Vipps agreement-activated webhook
 * right after the first order is inserted (both subscription and one-time).
 */
export async function sendOrderConfirmationEmail(orderId: string): Promise<void> {
  try {
    const url = appUrl();
    if (!url) return;

    const order = await getOrderForCustomerEmail(orderId);
    if (!order) {
      console.error(`[Customer e-mail] Order ${orderId} not found — confirmation skipped`);
      return;
    }

    await deliver(
      order,
      buildOrderConfirmationEmail(order, { appUrl: url }),
      `order-confirmation/${order.id}`
    );
  } catch (error) {
    console.error(`[Customer e-mail] Order confirmation for ${orderId} failed:`, error);
  }
}

/**
 * #26 — laundry done, payment sent to Vipps. Called by markOrderReadyAndCharge
 * right after the Vipps charge is created (`paymentId` = the new payments row)
 * and by retryChargeAction for a re-charge. `paymentId` is null for a 0-total
 * order that is never charged. One e-mail per created charge: the idempotency
 * key is the payment id (or the order id when nothing is charged).
 */
export async function sendPriceReceiptEmail(
  orderId: string,
  paymentId: string | null
): Promise<void> {
  try {
    const url = appUrl();
    if (!url) return;

    const order = await getOrderForCustomerEmail(orderId);
    if (!order) {
      console.error(`[Customer e-mail] Order ${orderId} not found — price receipt skipped`);
      return;
    }

    const payment = paymentId ? await getPaymentById(paymentId) : null;
    if (paymentId && !payment) {
      // The charge exists; the e-mail still goes out, just without the Vipps reference.
      console.error(`[Customer e-mail] Payment ${paymentId} not found — sending receipt without reference`);
    }

    await deliver(
      order,
      buildPriceReceiptEmail(order, payment, { appUrl: url }),
      `price-receipt/${paymentId ?? `order-${order.id}`}`
    );
  } catch (error) {
    console.error(`[Customer e-mail] Price receipt for ${orderId} failed:`, error);
  }
}

/**
 * #28 — payment failed. Called by the Vipps charge-failed and
 * charge-creation-failed webhook handlers after the payment row is marked
 * `failed`. Keyed on the payment id, so a redelivered webhook sends nothing.
 */
export async function sendPaymentFailedEmail(paymentId: string): Promise<void> {
  try {
    const url = appUrl();
    if (!url) return;

    const payment = await getPaymentById(paymentId);
    if (!payment || !payment.order_id) {
      console.error(`[Customer e-mail] Payment ${paymentId} has no order — payment-failed e-mail skipped`);
      return;
    }

    const order = await getOrderForCustomerEmail(payment.order_id);
    if (!order) {
      console.error(`[Customer e-mail] Order ${payment.order_id} not found — payment-failed e-mail skipped`);
      return;
    }

    await deliver(
      order,
      buildPaymentFailedEmail(order, payment, { appUrl: url }),
      `payment-failed/${payment.id}`
    );
  } catch (error) {
    console.error(`[Customer e-mail] Payment-failed e-mail for ${paymentId} failed:`, error);
  }
}

/**
 * #27 — laundry delivered. Called by completeDeliveredOrder after the guarded
 * transition to `completed` (cleaner «Levert til kunden», admin «Marker som
 * levert», dormant driver delivery stop). One e-mail per order: an order is
 * completed once, and the key is the order id. The evaluation is asked in its own
 * e-mail the day after (sendEvaluationRequestEmail).
 */
export async function sendOrderDeliveredEmail(orderId: string): Promise<void> {
  try {
    const url = appUrl();
    if (!url) return;

    const order = await getOrderForCustomerEmail(orderId);
    if (!order) {
      console.error(`[Customer e-mail] Order ${orderId} not found — delivered e-mail skipped`);
      return;
    }
    if (turnedOff(order, 'delivered')) return;

    // [] when the order was never charged (0 total) or the read failed (logged
    // there) — the e-mail then simply carries no payment line.
    const payments = await getPaymentsByOrderId(order.id);

    await deliver(
      order,
      buildOrderDeliveredEmail(order, payments, { appUrl: url }),
      `order-delivered/${order.id}`
    );
  } catch (error) {
    console.error(`[Customer e-mail] Delivered e-mail for ${orderId} failed:`, error);
  }
}

/**
 * #25 — laundry picked up. Called by the cleaner's markOrderPickedUpAction
 * (`showPickupTime: true` — tapped at the customer's door) and by the admin
 * fallback adminMarkPickedUpAction (`showPickupTime: false` — the admin's
 * click is not the pickup time), in both cases only after the guarded
 * pickup_scheduled → picked_up write succeeded. One e-mail per order.
 */
export async function sendOrderPickedUpEmail(
  orderId: string,
  details: { showPickupTime: boolean }
): Promise<void> {
  try {
    const url = appUrl();
    if (!url) return;

    const order = await getOrderForCustomerEmail(orderId);
    if (!order) {
      console.error(`[Customer e-mail] Order ${orderId} not found — picked-up e-mail skipped`);
      return;
    }
    if (turnedOff(order, 'picked_up')) return;

    await deliver(
      order,
      buildOrderPickedUpEmail(order, details, { appUrl: url }),
      `order-picked-up/${order.id}`
    );
  } catch (error) {
    console.error(`[Customer e-mail] Picked-up e-mail for ${orderId} failed:`, error);
  }
}

/**
 * «Vasken er talt opp» — count, price and discount. Called by submitWashCount
 * (lib/services/wash-flow.ts) after the guarded write to ready_to_wash, for
 * the cleaner's count and the admin's count alike. Always sent (not a kind
 * the customer can turn off). One e-mail per count: the key is the id of the
 * wash_counted event; when that event could not be stored the order id is
 * used instead, so the e-mail still goes out.
 */
export async function sendWashCountedEmail(orderId: string, eventId: string | null): Promise<void> {
  try {
    const url = appUrl();
    if (!url) return;

    const order = await getOrderForCustomerEmail(orderId);
    if (!order) {
      console.error(`[Customer e-mail] Order ${orderId} not found — wash-counted e-mail skipped`);
      return;
    }

    await deliver(
      order,
      buildWashCountedEmail(order, { appUrl: url }),
      `wash-counted/${eventId ?? `order-${order.id}`}`
    );
  } catch (error) {
    console.error(`[Customer e-mail] Wash-counted e-mail for ${orderId} failed:`, error);
  }
}

/**
 * Price approval request — the wash count gave a price above the customer's
 * estimate. Called by submitWashCount (lib/services/wash-flow.ts) after the
 * guarded write to awaiting_price_approval, INSTEAD of «Vasken er talt opp».
 * Always sent. One e-mail per count: the key is the id of the wash_counted
 * event; when that event could not be stored the order id is used instead,
 * so the e-mail still goes out.
 */
export async function sendPriceApprovalRequestEmail(
  orderId: string,
  eventId: string | null
): Promise<void> {
  try {
    const url = appUrl();
    if (!url) return;

    const order = await getOrderForCustomerEmail(orderId);
    if (!order) {
      console.error(`[Customer e-mail] Order ${orderId} not found — price-approval e-mail skipped`);
      return;
    }

    await deliver(
      order,
      buildPriceApprovalEmail(order, { appUrl: url }, 'request'),
      `price-approval/${eventId ?? `order-${order.id}`}`
    );
  } catch (error) {
    console.error(`[Customer e-mail] Price-approval e-mail for ${orderId} failed:`, error);
  }
}

/**
 * Price approval reminder — one per day while the order waits for the
 * customer. Called by the price-approval-reminders cron with an order it has
 * already loaded and today's date in Norway (YYYY-MM-DD). Always sent. Never
 * throws; returns whether the e-mail was sent (the cron counts). The key
 * holds the date, so a second call the same day sends nothing twice.
 */
export async function sendPriceApprovalReminderEmail(
  order: OrderForCustomerEmail,
  date: string
): Promise<boolean> {
  const idempotencyKey = `price-approval-reminder/${order.id}/${date}`;
  try {
    const url = appUrl();
    if (!url) return false;

    return await deliver(
      order,
      buildPriceApprovalEmail(order, { appUrl: url }, 'reminder'),
      idempotencyKey
    );
  } catch (error) {
    console.error(`[Customer e-mail] Price approval reminder ${idempotencyKey} failed:`, error);
    return false;
  }
}

/**
 * «Tøyet leveres tilbake uvasket» — called by returnOrderUnwashed
 * (lib/services/price-approval.ts) after the guarded write to
 * ready_for_delivery, when the CLEANER or an ADMIN returned the laundry.
 * Not called when the customer chose it themselves. Always sent. One e-mail
 * per order: an order is returned once, and the key is the order id.
 */
export async function sendReturnedUnwashedEmail(orderId: string): Promise<void> {
  try {
    const url = appUrl();
    if (!url) return;

    const order = await getOrderForCustomerEmail(orderId);
    if (!order) {
      console.error(`[Customer e-mail] Order ${orderId} not found — returned-unwashed e-mail skipped`);
      return;
    }

    await deliver(
      order,
      buildReturnedUnwashedEmail(order, { appUrl: url }),
      `returned-unwashed/${order.id}`
    );
  } catch (error) {
    console.error(`[Customer e-mail] Returned-unwashed e-mail for ${orderId} failed:`, error);
  }
}

/**
 * #24 — pickup reminder. Called once per order by the pickup-reminders cron
 * (app/api/cron/pickup-reminders/route.ts), which has already loaded the
 * orders in one query — so this takes the loaded order, not an id.
 *
 * Never throws. Unlike the event-triggered senders above it returns a
 * boolean, because the cron reports how many reminders went out: true =
 * Resend accepted the e-mail (or replayed an identical one sent earlier
 * the same evening) or the customer turned the reminder off (nothing
 * failed), false = not sent (logged).
 *
 * The key contains the pickup date, so a re-run the same evening cannot
 * send twice (Resend keeps keys for 24 h and the cron runs once a day),
 * while an order moved to a new date gets a reminder for that date too.
 */
export async function sendPickupReminderEmail(order: OrderForCustomerEmail): Promise<boolean> {
  const idempotencyKey = `pickup-reminder/${order.id}/${order.scheduled_date}`;
  try {
    if (turnedOff(order, 'pickup_reminder')) return true;

    const url = appUrl();
    if (!url) return false;

    const to = order.customer.user.email;
    const email = buildPickupReminderEmail(order, { appUrl: url });
    const result = await sendEmail({
      from: CUSTOMER_EMAIL_FROM,
      to: [to],
      replyTo: [COMPANY.email],
      subject: email.subject,
      text: email.text,
      html: email.html,
      idempotencyKey,
    });

    if (result.ok) {
      console.log(`[Customer e-mail] Sent ${idempotencyKey} to ${to}`);
    } else {
      console.error(`[Customer e-mail] Not sent ${idempotencyKey} to ${to}: ${result.error}`);
    }
    return result.ok;
  } catch (error) {
    console.error(`[Customer e-mail] Pickup reminder ${idempotencyKey} failed:`, error);
    return false;
  }
}

/**
 * Evaluation request. Called once per order by the evaluation-requests cron
 * (app/api/cron/evaluation-requests/route.ts), which has already loaded the
 * orders delivered the day before and dropped the ones that are evaluated.
 *
 * Never throws. Returns a boolean like sendPickupReminderEmail, because the
 * cron reports the counts: true = Resend accepted the e-mail (or replayed an
 * identical one sent earlier the same day) or the customer turned the
 * evaluation e-mail off (nothing failed), false = not sent (logged).
 *
 * One e-mail per order: the key is the order id, and an order matches the
 * cron's date filter on exactly one day.
 */
export async function sendEvaluationRequestEmail(order: OrderForCustomerEmail): Promise<boolean> {
  const idempotencyKey = `evaluation-request/${order.id}`;
  try {
    if (turnedOff(order, 'evaluation')) return true;

    const url = appUrl();
    if (!url) return false;

    // false when the read fails (logged there): the short-form text is the safe default.
    const full = await needsFullEvaluation(order.customer_id);

    return await deliver(order, buildEvaluationRequestEmail(order, full, { appUrl: url }), idempotencyKey);
  } catch (error) {
    console.error(`[Customer e-mail] Evaluation request ${idempotencyKey} failed:`, error);
    return false;
  }
}

/**
 * #29 — order cancelled. Called by cancelOrderAction (customer) and
 * cancelOrderAdminAction (admin) after the cancel write succeeded and after
 * the subscription step (regenerated next order, or cancelled subscription),
 * because the e-mail reads both from the database. Keyed on the order id:
 * cancelled is terminal, so an order has exactly one cancellation e-mail.
 */
export async function sendOrderCancelledEmail(orderId: string): Promise<void> {
  try {
    const url = appUrl();
    if (!url) return;

    const order = await getOrderForCustomerEmail(orderId);
    if (!order) {
      console.error(`[Customer e-mail] Order ${orderId} not found — cancellation e-mail skipped`);
      return;
    }
    if (order.status !== 'cancelled') {
      console.error(`[Customer e-mail] Order ${orderId} is ${order.status}, not cancelled — cancellation e-mail skipped`);
      return;
    }

    // Subscription orders only (dormant while SUBSCRIPTIONS_OFFERED is false):
    // the pickup the rolling window set up instead of the cancelled one.
    let nextPickupDate: string | null = null;
    if (order.subscription_id && order.subscription?.status === 'active') {
      const upcoming = await getActiveOrdersBySubscriptionId(order.subscription_id);
      const next = upcoming.find(
        (candidate) =>
          candidate.status === 'pending_assignment' || candidate.status === 'pickup_scheduled'
      );
      nextPickupDate = next?.scheduled_date ?? null;
    }

    await deliver(
      order,
      buildOrderCancelledEmail(order, { nextPickupDate }, { appUrl: url }),
      `order-cancelled/${order.id}`
    );
  } catch (error) {
    console.error(`[Customer e-mail] Cancellation e-mail for ${orderId} failed:`, error);
  }
}

/**
 * #29 — new pickup date. Called by updateOrderDetailsAction (admin) after the
 * write succeeded; customers cannot move a pickup date. `before` is the order
 * row as the action read it BEFORE the write: its scheduled_date is the "old"
 * date in the e-mail and its updated_at (bumped by a trigger on every update)
 * identifies the row version that was changed. Keying on that version means
 * every real change sends — A → B → A → B within Resend's 24 h window is four
 * e-mails — while two racing submits of the same change share a key and send
 * one. Saving the same date again sends nothing.
 */
export async function sendPickupRescheduledEmail(
  orderId: string,
  before: { scheduled_date: string; updated_at: string }
): Promise<void> {
  try {
    const url = appUrl();
    if (!url) return;

    const order = await getOrderForCustomerEmail(orderId);
    if (!order) {
      console.error(`[Customer e-mail] Order ${orderId} not found — new-pickup-date e-mail skipped`);
      return;
    }
    if (order.scheduled_date === before.scheduled_date) {
      return; // same date saved again — nothing changed, nothing to tell
    }

    await deliver(
      order,
      buildPickupRescheduledEmail(
        order,
        { previousPickupDate: before.scheduled_date },
        { appUrl: url }
      ),
      `pickup-rescheduled/${order.id}/${before.updated_at}`
    );
  } catch (error) {
    console.error(`[Customer e-mail] New-pickup-date e-mail for ${orderId} failed:`, error);
  }
}

/**
 * «Ny estimert levering» — old estimate → new estimate. Called by
 * updateDeliveryDateAction (cleaner) after the guarded write and the
 * delivery_date_changed event. Always sent (not a kind the customer can turn
 * off). One e-mail per change: the key is the id of the event; when the
 * event could not be stored the order id and the new date are used instead,
 * so the e-mail still goes out. An admin's edit of the delivery date
 * (updateOrderDetailsAction) sends nothing.
 */
export async function sendDeliveryDateChangedEmail(
  orderId: string,
  change: DeliveryDateChange,
  eventId: string | null
): Promise<void> {
  try {
    const url = appUrl();
    if (!url) return;

    const order = await getOrderForCustomerEmail(orderId);
    if (!order) {
      console.error(`[Customer e-mail] Order ${orderId} not found — new-delivery-date e-mail skipped`);
      return;
    }

    await deliver(
      order,
      buildDeliveryDateChangedEmail(order, change, { appUrl: url }),
      `delivery-date/${eventId ?? `order-${order.id}/${change.newDate}`}`
    );
  } catch (error) {
    console.error(`[Customer e-mail] New-delivery-date e-mail for ${orderId} failed:`, error);
  }
}

/**
 * "Renseren din er på plass". Called right after an order that was
 * pending_assignment got a cleaner: by acceptOrderAction (a cleaner took it
 * from «Ledige oppdrag») and by the admin's assignCleanerAction (never for a
 * re-assignment between cleaners). The order is re-read here, so the e-mail
 * shows the pickup date the order has now.
 *
 * Idempotency key: order id + how many cleaners have given the order back.
 * declineOrder is the only thing that puts an order back in
 * pending_assignment and it appends to declined_by_cleaner_ids, so the count
 * is the "round": a double tap shares a key (one e-mail), while a cleaner
 * taking the order after a give-back gets a new key and is sent again.
 */
export async function sendCleanerConfirmedEmail(
  orderId: string,
  cleanerDisplayName: string
): Promise<void> {
  try {
    const url = appUrl();
    if (!url) return;

    const order = await getOrderForCustomerEmail(orderId);
    if (!order) {
      console.error(`[Customer e-mail] Order ${orderId} not found — cleaner confirmation skipped`);
      return;
    }
    if (turnedOff(order, 'cleaner_confirmed')) return;

    if (order.status !== 'pickup_scheduled') {
      // Cancelled, declined again or already picked up since the assignment.
      console.error(
        `[Customer e-mail] Order ${orderId} is ${order.status}, not pickup_scheduled — cleaner confirmation skipped`
      );
      return;
    }

    if (order.scheduled_date < todayInOslo()) {
      // Confirming a pickup on a date that has passed would be wrong. The
      // admin sets the new date first and assigns afterwards.
      console.error(
        `[Customer e-mail] Order ${orderId} has a past pickup date (${order.scheduled_date}) — cleaner confirmation skipped`
      );
      return;
    }

    const round = (order.declined_by_cleaner_ids ?? []).length;
    await deliver(
      order,
      buildCleanerConfirmedEmail(order, cleanerDisplayName, { appUrl: url }),
      `cleaner-confirmed/${order.id}/${round}`
    );
  } catch (error) {
    console.error(`[Customer e-mail] Cleaner confirmation for ${orderId} failed:`, error);
  }
}

/**
 * "Renseren kan ikke ta oppdraget". Called by declineCleanerOrder right after
 * a cleaner gave the order back. Always sent (not a kind the customer can
 * turn off). Skipped when the order is no longer pending_assignment (another
 * cleaner already took it, or it was cancelled) or its pickup date is past.
 * Keyed on the order id and the number of give-backs, so each give-back
 * sends once.
 */
export async function sendCleanerWithdrewEmail(orderId: string): Promise<void> {
  try {
    const url = appUrl();
    if (!url) return;

    const order = await getOrderForCustomerEmail(orderId);
    if (!order) {
      console.error(`[Customer e-mail] Order ${orderId} not found — cleaner-withdrew e-mail skipped`);
      return;
    }

    if (order.status !== 'pending_assignment') {
      console.log(
        `[Customer e-mail] Order ${orderId} is ${order.status}, not pending_assignment — cleaner-withdrew e-mail skipped`
      );
      return;
    }

    if (order.scheduled_date < todayInOslo()) {
      console.error(
        `[Customer e-mail] Order ${orderId} has a past pickup date (${order.scheduled_date}) — cleaner-withdrew e-mail skipped`
      );
      return;
    }

    const round = (order.declined_by_cleaner_ids ?? []).length;
    await deliver(
      order,
      buildCleanerWithdrewEmail(order, { appUrl: url }),
      `cleaner-withdrew/${order.id}/${round}`
    );
  } catch (error) {
    console.error(`[Customer e-mail] Cleaner-withdrew e-mail for ${orderId} failed:`, error);
  }
}
