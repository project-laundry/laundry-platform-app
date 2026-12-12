'use server';

import { revalidatePath } from 'next/cache';
import { assertRole } from '@/lib/auth/require-role';
import {
  getOrderById,
  assignCleanerToOrder,
  updateOrderAdminFields,
  updateOrderStatusGuarded,
  updateOrderPricingByAdmin,
  updateOrderAdminNotes,
  type AdminOrderUpdate,
} from '@/lib/database/orders';
import { completeDeliveredOrder } from '@/lib/services/complete-order';
import { markOrderReadyAndCharge } from '@/lib/services/ready-order';
import { startWash, submitWashCount, type WashCountInput } from '@/lib/services/wash-flow';
import { approvePrice, returnOrderUnwashed } from '@/lib/services/price-approval';
import { addOrderEvent } from '@/lib/database/order-events';
import {
  ADMIN_PRICEABLE_STATUSES,
  AT_CLEANER_STATUSES,
  CHARGED_STATUSES,
  DELIVERY_STATUSES,
  PRE_PICKUP_STATUSES,
} from '@/lib/utils/order-status';
import {
  sendCleanerConfirmedEmail,
  sendOrderCancelledEmail,
  sendOrderPickedUpEmail,
  sendPickupRescheduledEmail,
  sendPriceReceiptEmail,
} from '@/lib/services/customer-emails';
import {
  sendCleanerNewOrderEmail,
  sendCleanerPickupRescheduledEmails,
} from '@/lib/services/staff-emails';
import { checkAndGenerateNextOrders } from '@/lib/services/order-generation';
import { getAvailableCleanersForCity } from '@/lib/database/cleaners';
import { getPaymentsByOrderId } from '@/lib/database/payments';
import { getPaymentAgreementById } from '@/lib/database/payment-agreements';
import { getSubscriptionById } from '@/lib/database/subscriptions';
import {
  createChargeForCompletedOrder,
  stopVippsAgreementForOneTimeOrder,
} from '@/lib/payments/vipps/service';
import { hasLivePayment } from '@/lib/utils/payment-status';
import { geocodeAddress } from '@/lib/maps/geocoding';
import { validatePostalCode } from '@/lib/validation/cleaner';
import {
  calculateOrderPrice,
  applyPromoDiscount,
  getEmptyIroningDetails,
  ironingDetailsError,
  offeredIroningDetails,
  type LaundryDetails,
} from '@/lib/config/pricing';

export interface AssignCleanerResult {
  success: boolean;
  error?: string;
}

/**
 * Assign or reassign a cleaner to an order.
 *
 * Server-side re-validation of everything the dropdown already enforces
 * (server actions are public endpoints): the order must not be picked up
 * yet, and the cleaner must be an available (approved + accepting) cleaner
 * in the order's own city.
 *
 * Assigning an order that was pending_assignment e-mails the customer that
 * the pickup is confirmed (sendCleanerConfirmedEmail) with the order's
 * current scheduled_date — this action never changes the date, so correct
 * the date first when it needs correcting.
 *
 * Every successful assignment also e-mails the newly assigned cleaner
 * «Nytt oppdrag» (sendCleanerNewOrderEmail).
 */
export async function assignCleanerAction(
  orderId: string,
  cleanerId: string
): Promise<AssignCleanerResult> {
  const { error: authError } = await assertRole(['admin']);
  if (authError) return { success: false, error: authError };

  const order = await getOrderById(orderId);
  if (!order) {
    return { success: false, error: 'Ordren ble ikke funnet' };
  }

  if (!PRE_PICKUP_STATUSES.includes(order.status)) {
    return { success: false, error: 'Ordren kan ikke tildeles etter at den er hentet' };
  }

  if (order.cleaner_id === cleanerId) {
    return { success: false, error: 'Ordren er allerede tildelt denne renseren' };
  }

  const availableCleaners = await getAvailableCleanersForCity(order.city);
  const cleaner = availableCleaners.find((candidate) => candidate.id === cleanerId);
  if (!cleaner) {
    return { success: false, error: 'Renseren er ikke tilgjengelig i denne byen' };
  }

  const updated = await assignCleanerToOrder(orderId, cleanerId);
  if (!updated) {
    return { success: false, error: 'Kunne ikke tildele renser' };
  }

  // "En renser er bekreftet" e-mail (#30) — only when the order was waiting
  // for a cleaner. A re-assignment between cleaners (pickup_scheduled) tells
  // the customer nothing. Never throws (lib/services/customer-emails.ts).
  if (order.status === 'pending_assignment') {
    await sendCleanerConfirmedEmail(orderId, cleaner.display_name);
  }

  // «Nytt oppdrag» to the cleaner who now holds the order — on a first
  // assignment and on a re-assignment between cleaners alike. Never throws
  // (lib/services/staff-emails.ts).
  await sendCleanerNewOrderEmail(orderId);

  revalidatePath('/admin/orders');
  revalidatePath(`/admin/orders/${orderId}`);
  return { success: true };
}

export interface UpdateOrderDetailsInput {
  scheduled_date: string; // YYYY-MM-DD
  delivery_date: string; // YYYY-MM-DD
  street: string;
  postal_code: string;
}

export interface UpdateOrderDetailsResult {
  success: boolean;
  error?: string;
}

const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Admin edit of an order's schedule and address. The customer-owned fields
 * (special_instructions_address, special_instructions, needs_ironing) are
 * deliberately not accepted here — admins may not change them.
 *
 * Server-side re-validation of everything the form already enforces (server
 * actions are public endpoints). Admins are deliberately NOT bound by the
 * customer-facing rescheduling rules (minimum notice days, cleaner weekday
 * availability) — this is the manual-override path. Only hard invariants are
 * enforced, each mirroring a DB CHECK constraint so the admin gets a readable
 * error instead of a failed write.
 */
export async function updateOrderDetailsAction(
  orderId: string,
  input: UpdateOrderDetailsInput
): Promise<UpdateOrderDetailsResult> {
  const { error: authError } = await assertRole(['admin']);
  if (authError) return { success: false, error: authError };

  const order = await getOrderById(orderId);
  if (!order) {
    return { success: false, error: 'Ordren ble ikke funnet' };
  }

  // Not picked up yet: every field is editable. Picked up and not delivered:
  // scheduled_date is locked, the delivery estimate and the address are not.
  const fullyEditable = PRE_PICKUP_STATUSES.includes(order.status);
  const inProgress =
    AT_CLEANER_STATUSES.includes(order.status) || DELIVERY_STATUSES.includes(order.status);
  if (!fullyEditable && !inProgress) {
    return { success: false, error: 'Fullførte og kansellerte ordre kan ikke endres' };
  }

  const street = input.street.trim();
  const postalCode = input.postal_code.trim();
  const scheduledDate = input.scheduled_date.trim();
  const deliveryDate = input.delivery_date.trim();

  if (!fullyEditable && scheduledDate !== order.scheduled_date) {
    return { success: false, error: 'Hentedato kan ikke endres etter at ordren er hentet' };
  }

  if (!ISO_DATE_PATTERN.test(scheduledDate) || Number.isNaN(Date.parse(scheduledDate))) {
    return { success: false, error: 'Ugyldig hentedato' };
  }
  if (!ISO_DATE_PATTERN.test(deliveryDate) || Number.isNaN(Date.parse(deliveryDate))) {
    return { success: false, error: 'Ugyldig leveringsdato' };
  }
  // ISO YYYY-MM-DD strings compare correctly as strings. Mirrors the
  // orders_delivery_after_scheduled CHECK constraint.
  if (deliveryDate < scheduledDate) {
    return { success: false, error: 'Leveringsdato kan ikke være før hentedato' };
  }

  if (street.length < 3) {
    return { success: false, error: 'Gateadresse må ha minst 3 tegn' };
  }
  if (!validatePostalCode(postalCode)) {
    return { success: false, error: 'Ugyldig postnummer (4 sifre)' };
  }

  const updates: AdminOrderUpdate = {
    scheduled_date: scheduledDate,
    delivery_date: deliveryDate,
    street,
    postal_code: postalCode,
  };

  // Re-geocode only when the address actually changed ("geocode at the
  // source" rule). A geocoding failure is not an error: the address saves
  // with NULL coordinates and saveOrderCoords backfills lazily later.
  if (street !== order.street || postalCode !== order.postal_code) {
    const coords = await geocodeAddress({
      street,
      postal_code: postalCode,
      city: order.city,
      country: order.country,
    });
    updates.latitude = coords?.latitude ?? null;
    updates.longitude = coords?.longitude ?? null;
  }

  const updated = await updateOrderAdminFields(orderId, updates);
  if (!updated) {
    return { success: false, error: 'Kunne ikke lagre endringene' };
  }

  // A moved pickup must never be silent: tell the customer (#29). Only when
  // the pickup date itself changed — an address or delivery-date edit sends
  // nothing. `order` is the row as read before the write. Never throws.
  if (scheduledDate !== order.scheduled_date) {
    await sendPickupRescheduledEmail(orderId, order, 'admin');
    // The cleaner who holds the order gets «Ny hentedato» — this action never
    // changes the cleaner, and nothing else tells them. Sends nothing when the
    // order has no cleaner. Never throws (lib/services/staff-emails.ts).
    await sendCleanerPickupRescheduledEmails(orderId, order);
  }

  revalidatePath('/admin/orders');
  revalidatePath(`/admin/orders/${orderId}`);
  return { success: true };
}

export interface AdminLogisticsResult {
  success: boolean;
  error?: string;
}

/**
 * Admin fallback when the cleaner forgot to tap «Jeg har hentet tøyet».
 * Same transition as the cleaner's markOrderPickedUpAction
 * (pickup_scheduled → picked_up). The guarded write is the status check, so a
 * stale page can't move the wrong order.
 * Sends the customer the "laundry picked up" e-mail, without a pickup time.
 */
export async function adminMarkPickedUpAction(orderId: string): Promise<AdminLogisticsResult> {
  const { error: authError } = await assertRole(['admin']);
  if (authError) return { success: false, error: authError };

  const updated = await updateOrderStatusGuarded(orderId, 'pickup_scheduled', 'picked_up');
  if (!updated) {
    return { success: false, error: 'Ordren venter ikke på henting — last siden på nytt' };
  }

  // Same "laundry picked up" e-mail as the cleaner's tap (#25), but without a
  // time: this fallback runs because the cleaner forgot to tap, so "now" is
  // not when the bags were collected. Never throws.
  await sendOrderPickedUpEmail(orderId, { showPickupTime: false });

  revalidatePath('/admin/orders');
  revalidatePath(`/admin/orders/${orderId}`);
  return { success: true };
}

/**
 * Admin fallback for the wash count, on the cleaner's behalf: the same
 * service as the cleaner's submitWashCountAction (validation, price, guarded
 * picked_up → ready_to_wash, wash_counted event with actor admin, and the
 * customer e-mail «Vasken er talt opp»).
 */
export async function adminSubmitWashCountAction(
  orderId: string,
  input: WashCountInput
): Promise<AdminLogisticsResult> {
  const { auth, error: authError } = await assertRole(['admin']);
  if (authError || !auth) return { success: false, error: authError ?? 'Ikke autentisert' };

  const order = await getOrderById(orderId);
  if (!order) {
    return { success: false, error: 'Ordren ble ikke funnet' };
  }

  const result = await submitWashCount(order, input, { role: 'admin', userId: auth.authUserId });
  if (!result.success) {
    return { success: false, error: result.error };
  }

  revalidatePath('/admin/orders');
  revalidatePath(`/admin/orders/${orderId}`);
  return { success: true };
}

/** Admin fallback when the cleaner forgot to tap «Start vask» (ready_to_wash → in_cleaning). */
export async function adminStartWashAction(orderId: string): Promise<AdminLogisticsResult> {
  const { auth, error: authError } = await assertRole(['admin']);
  if (authError || !auth) return { success: false, error: authError ?? 'Ikke autentisert' };

  const result = await startWash(orderId, { role: 'admin', userId: auth.authUserId });
  if (!result.success) {
    return { success: false, error: result.error };
  }

  revalidatePath('/admin/orders');
  revalidatePath(`/admin/orders/${orderId}`);
  return { success: true };
}

/**
 * «Godkjenn på vegne av kunden» — the customer said yes by phone or e-mail
 * and cannot (or will not) press the button. Same service as the customer's
 * approvePriceAction: guarded awaiting_price_approval → ready_to_wash, a
 * price_approved event with actor admin, and the e-mail to the cleaner. The
 * customer gets no e-mail.
 */
export async function adminApprovePriceAction(orderId: string): Promise<AdminLogisticsResult> {
  const { auth, error: authError } = await assertRole(['admin']);
  if (authError || !auth) return { success: false, error: authError ?? 'Ikke autentisert' };

  const result = await approvePrice(orderId, { role: 'admin', userId: auth.authUserId });
  if (!result.success) {
    return { success: false, error: result.error };
  }

  revalidatePath('/admin/orders');
  revalidatePath(`/admin/orders/${orderId}`);
  return { success: true };
}

/**
 * «Lever tilbake uvasket» on the cleaner's behalf — while the price waits for
 * the customer or after the customer declined it. Same service as the
 * cleaner's returnUnwashedAction: one guarded write to ready_for_delivery
 * with 0 washes, 0 kr and returned_unwashed, a returned_unwashed event with
 * actor admin, and the customer e-mail. Nothing is charged.
 */
export async function adminReturnUnwashedAction(orderId: string): Promise<AdminLogisticsResult> {
  const { auth, error: authError } = await assertRole(['admin']);
  if (authError || !auth) return { success: false, error: authError ?? 'Ikke autentisert' };

  const order = await getOrderById(orderId);
  if (!order) {
    return { success: false, error: 'Ordren ble ikke funnet' };
  }
  if (order.status !== 'awaiting_price_approval' && order.status !== 'price_declined') {
    return {
      success: false,
      error:
        'Tøyet kan bare leveres tilbake uvasket mens prisen venter på kunden eller er avslått',
    };
  }

  const result = await returnOrderUnwashed(orderId, order.status, {
    role: 'admin',
    userId: auth.authUserId,
  });
  if (!result.success) {
    return { success: false, error: result.error };
  }

  revalidatePath('/admin/orders');
  revalidatePath(`/admin/orders/${orderId}`);
  return { success: true };
}

/**
 * Admin fallback when the cleaner forgot to tap «Levert til kunden».
 * Without it the next subscription order is never generated.
 */
export async function adminMarkDeliveredAction(orderId: string): Promise<AdminLogisticsResult> {
  const { error: authError } = await assertRole(['admin']);
  if (authError) return { success: false, error: authError };

  const result = await completeDeliveredOrder(orderId, 'ready_for_delivery');
  if (!result.success) {
    return { success: false, error: result.error };
  }

  revalidatePath('/admin/orders');
  revalidatePath(`/admin/orders/${orderId}`);
  return { success: true };
}

export interface RetryChargeResult {
  success: boolean;
  error?: string;
}

/**
 * «Belast på nytt»: create a fresh Vipps charge for an order whose charge
 * failed (at creation, or later at Vipps) and was never replaced.
 *
 * Server-side re-validation of everything the page already checks (server
 * actions are public endpoints): status, a positive price, no live payment
 * (hasLivePayment — the same rule the page uses to show the button), and an
 * agreement that is still active in our DB. createChargeForCompletedOrder
 * inserts the payment row and, on a Vipps error, marks it failed before
 * rethrowing, so a failed retry is visible on the page as one more row.
 * Sends the customer the "payment sent to Vipps" e-mail for the new charge (sendPriceReceiptEmail).
 */
export async function retryChargeAction(orderId: string): Promise<RetryChargeResult> {
  const { error: authError } = await assertRole(['admin']);
  if (authError) return { success: false, error: authError };

  const order = await getOrderById(orderId);
  if (!order) {
    return { success: false, error: 'Ordren ble ikke funnet' };
  }

  if (!CHARGED_STATUSES.includes(order.status)) {
    return { success: false, error: 'Ordren kan bare belastes etter at den er gjort klar for levering' };
  }
  if (order.total_cost_ore === null || order.total_cost_ore <= 0) {
    return { success: false, error: 'Ordren har ingen pris å belaste' };
  }

  const payments = await getPaymentsByOrderId(orderId);
  if (hasLivePayment(payments)) {
    return { success: false, error: 'Ordren har allerede en betaling som er gjennomført eller under behandling' };
  }

  // Resolve the agreement the way createChargeForCompletedOrder does: the
  // order's own agreement (one-time + first orders), else the subscription's
  // (rolling-window orders carry no payment_agreement_id). Checking status
  // here avoids a doomed Vipps call when the customer stopped the agreement.
  let agreementId = order.payment_agreement_id;
  if (!agreementId && order.subscription_id) {
    const subscription = await getSubscriptionById(order.subscription_id);
    agreementId = subscription?.payment_agreement_id ?? null;
  }
  const agreement = agreementId ? await getPaymentAgreementById(agreementId) : null;
  if (!agreement || agreement.status !== 'active') {
    return { success: false, error: 'Vipps-avtalen er ikke aktiv lenger — kunden kan ikke belastes via Vipps' };
  }

  let paymentId: string;
  try {
    paymentId = await createChargeForCompletedOrder(
      orderId,
      order.total_cost_ore,
      `NooraCare vask #${order.order_number}`
    );
  } catch (error) {
    console.error('[retryChargeAction] Vipps charge failed:', error);
    // The service already marked the new payment row failed — show it.
    revalidatePath(`/admin/orders/${orderId}`);
    const reason = error instanceof Error ? error.message : String(error);
    return { success: false, error: `Belastningen feilet: ${reason}` };
  }

  // Same e-mail the cleaner's mark-ready sends (sendPriceReceiptEmail), for the new
  // charge (new payment id → new idempotency key). Never throws.
  await sendPriceReceiptEmail(orderId, paymentId);

  revalidatePath('/admin/orders');
  revalidatePath(`/admin/orders/${orderId}`);
  return { success: true };
}

// =============================================================================
// CANCEL ORDER
// =============================================================================

export interface CancelOrderAdminResult {
  success: boolean;
  error?: string;
}

/** Mirrors the orders_cancellation_reason_length CHECK constraint. */
const CANCELLATION_REASON_MAX = 500;

/**
 * Cancel a not-yet-picked-up order (no-show, fraud, duplicate). The reason is
 * required and is written to cancellation_reason, which the customer's order
 * page and the cancellation e-mail show. Admins are deliberately NOT bound by the customer's 24-hour
 * rule — this is the manual-override path. The subscription is never
 * touched: if it is still active the rolling window generates the
 * replacement order right away, exactly like the customer's
 * "Kanseller kun denne bestillingen".
 */
export async function cancelOrderAdminAction(
  orderId: string,
  reason: string
): Promise<CancelOrderAdminResult> {
  const { error: authError } = await assertRole(['admin']);
  if (authError) return { success: false, error: authError };

  const trimmedReason = reason.trim();
  if (trimmedReason.length === 0) {
    return { success: false, error: 'Oppgi en årsak til kanselleringen' };
  }
  if (trimmedReason.length > CANCELLATION_REASON_MAX) {
    return { success: false, error: `Årsaken kan ha maks ${CANCELLATION_REASON_MAX} tegn` };
  }

  const order = await getOrderById(orderId);
  if (!order) {
    return { success: false, error: 'Ordren ble ikke funnet' };
  }

  if (!PRE_PICKUP_STATUSES.includes(order.status)) {
    return { success: false, error: 'Ordren kan ikke kanselleres etter at den er hentet' };
  }

  // Guarded on the status we just read: a stale page can't cancel an order
  // the cleaner picked up in the meantime. cancelled_at is stamped by the helper.
  const cancelled = await updateOrderStatusGuarded(orderId, order.status, 'cancelled', {
    cancellation_reason: trimmedReason,
  });
  if (!cancelled) {
    return { success: false, error: 'Ordren endret status i mellomtiden — last siden på nytt' };
  }

  // One-time order: nothing will ever be charged on its Vipps agreement, so
  // stop it now (#144). Never throws — a failed stop is logged and the
  // cancellation stands.
  if (!order.subscription_id) {
    await stopVippsAgreementForOneTimeOrder(orderId);
  }

  // Rolling window: same as the customer's cancelOrderAction. A failure here
  // must not undo the cancellation, so it is logged and swallowed.
  if (order.subscription_id) {
    const subscription = await getSubscriptionById(order.subscription_id);
    if (subscription && subscription.status === 'active') {
      try {
        await checkAndGenerateNextOrders(order.subscription_id);
      } catch (error) {
        console.error('[cancelOrderAdminAction] Failed to generate next order:', error);
      }
    }
  }

  // Cancellation e-mail with the customer-visible reason (#29) — after the
  // rolling window ran, so it can name a subscription's next pickup. Never throws.
  await sendOrderCancelledEmail(orderId);

  revalidatePath('/admin/orders');
  revalidatePath(`/admin/orders/${orderId}`);
  return { success: true };
}

// =============================================================================
// PRICE OVERRIDE
// =============================================================================

export interface OverridePriceInput {
  wash_loads: number;
  pricing_notes: string;
  /** Bedding sets to iron. Only read for an order where the customer
   *  ordered ironing (needs_ironing); left out = keep the stored count. */
  ironed_bedding_sets?: number;
}

export interface OverridePriceResult {
  success: boolean;
  error?: string;
}

/**
 * Admin price override: the same formula as the wash count (submitWashCount
 * in lib/services/wash-flow.ts) — calculateOrderPrice on the wash count,
 * promo discount from the order's locked snapshot, cleaner_payout_ore from
 * the FULL price. Allowed in ADMIN_PRICEABLE_STATUSES (counted, not
 * delivered) and refused once the order has a live payment — the charged
 * amount and the price must never diverge. Before the count (picked_up) the
 * admin uses adminSubmitWashCountAction instead.
 *
 * A `completed` order is also priceable while it has a price above 0 and no
 * live payment: a failed charge can outlive the delivery, and the admin must
 * still be able to correct the price before pressing «Belast på nytt».
 * Saving a price never charges anyone and never changes the status. Every
 * override is stored as a price_overridden event.
 */
export async function overrideOrderPriceAction(
  orderId: string,
  input: OverridePriceInput
): Promise<OverridePriceResult> {
  const { auth, error: authError } = await assertRole(['admin']);
  if (authError || !auth) return { success: false, error: authError ?? 'Ikke autentisert' };

  if (!Number.isInteger(input.wash_loads) || input.wash_loads < 1) {
    return { success: false, error: 'Antall vask må være et helt tall på minst 1' };
  }

  const order = await getOrderById(orderId);
  if (!order) {
    return { success: false, error: 'Ordren ble ikke funnet' };
  }

  // Delivered back unwashed: 0 washes, 0 kr, nothing to charge — there is no
  // price to correct, and a price would make the order chargeable again.
  if (order.returned_unwashed) {
    return {
      success: false,
      error: 'Tøyet leveres tilbake uvasket — ordren har ingen pris å overstyre',
    };
  }

  const deliveredButUnpaid =
    order.status === 'completed' && order.total_cost_ore !== null && order.total_cost_ore > 0;
  if (!ADMIN_PRICEABLE_STATUSES.includes(order.status) && !deliveredButUnpaid) {
    return {
      success: false,
      error:
        'Prisen kan bare overstyres etter at vasken er talt opp og før tøyet er levert, eller når en levert ordre ikke er belastet',
    };
  }

  const payments = await getPaymentsByOrderId(orderId);
  if (hasLivePayment(payments)) {
    return {
      success: false,
      error: 'Det er allerede sendt en betaling til Vipps for denne ordren — prisen kan ikke endres',
    };
  }

  // Ironing is priced only when the customer ordered it and only for the
  // groups on offer (same rule as submitWashCount). The admin can correct
  // the number of bedding sets to iron; left out, the stored count is kept.
  let ironingDetails = order.needs_ironing ? offeredIroningDetails(order.ironing_details) : null;
  if (order.needs_ironing && input.ironed_bedding_sets !== undefined) {
    const requested = { ...getEmptyIroningDetails(), bedding: input.ironed_bedding_sets };
    const ironingError = ironingDetailsError(requested);
    if (ironingError) {
      return { success: false, error: ironingError };
    }
    ironingDetails = offeredIroningDetails(requested);
  }
  const details: LaundryDetails = {
    wash_loads: input.wash_loads,
    ironing_details: ironingDetails,
  };
  const breakdown = calculateOrderPrice(details);
  const { total_cost_ore, promo } = applyPromoDiscount(breakdown.total_ore, order.promo);
  const notes = input.pricing_notes.trim();

  const updated = await updateOrderPricingByAdmin(orderId, {
    wash_loads: input.wash_loads,
    ironing_details: details.ironing_details,
    total_cost_ore,
    cleaner_payout_ore: breakdown.cleaner_payout_ore,
    pricing_notes: notes || undefined,
    promo,
  });
  if (!updated) {
    return { success: false, error: 'Kunne ikke lagre prisen' };
  }

  // Never throws; a lost event does not undo the saved price.
  await addOrderEvent({
    order_id: orderId,
    type: 'price_overridden',
    actor_role: 'admin',
    actor_user_id: auth.authUserId,
    data: {
      wash_loads: input.wash_loads,
      ironed_bedding_sets: ironingDetails?.bedding ?? 0,
      total_cost_ore,
      note: notes || null,
    },
  });

  revalidatePath('/admin/orders');
  revalidatePath(`/admin/orders/${orderId}`);
  return { success: true };
}

// =============================================================================
// MARK READY (exit for an order stuck in in_cleaning, in_drying or in_ironing)
// =============================================================================

export interface AdminMarkReadyResult {
  success: boolean;
  error?: string;
  chargeFailed?: boolean;
}

/**
 * Admin fallback when the cleaner never marks the order ready: same guarded
 * transition and Vipps charge as the cleaner's «Tøyet er klart til levering»
 * (lib/services/ready-order.ts). Works from in_cleaning, in_drying and
 * in_ironing; it skips the phases that are left (drying, ironing) — the
 * cleaner's own button cannot. Requires a count and a price — an order that
 * reached in_cleaning has both. A failed charge still succeeds (the order is
 * ready); the page then shows «Belast på nytt».
 */
export async function adminMarkReadyAction(orderId: string): Promise<AdminMarkReadyResult> {
  const { error: authError } = await assertRole(['admin']);
  if (authError) return { success: false, error: authError };

  const order = await getOrderById(orderId);
  if (!order) {
    return { success: false, error: 'Ordren ble ikke funnet' };
  }

  const result = await markOrderReadyAndCharge(order);
  if (!result.success) {
    return { success: false, error: result.error };
  }

  revalidatePath('/admin/orders');
  revalidatePath(`/admin/orders/${orderId}`);
  return result.chargeFailed ? { success: true, chargeFailed: true } : { success: true };
}

// =============================================================================
// INTERNAL NOTES
// =============================================================================

export interface AdminNotesResult {
  success: boolean;
  error?: string;
}

/** Mirrors the orders_admin_notes_length CHECK constraint. */
const ADMIN_NOTES_MAX = 2000;

/**
 * Save the admin's internal notes on an order. Allowed in every status —
 * notes are operational bookkeeping, not a change to the order. An empty
 * string clears the notes.
 */
export async function updateAdminNotesAction(
  orderId: string,
  notes: string
): Promise<AdminNotesResult> {
  const { error: authError } = await assertRole(['admin']);
  if (authError) return { success: false, error: authError };

  const trimmed = notes.trim();
  if (trimmed.length > ADMIN_NOTES_MAX) {
    return { success: false, error: `Notatet kan ha maks ${ADMIN_NOTES_MAX} tegn` };
  }

  const updated = await updateOrderAdminNotes(orderId, trimmed.length > 0 ? trimmed : null);
  if (!updated) {
    return { success: false, error: 'Kunne ikke lagre notatet' };
  }

  revalidatePath(`/admin/orders/${orderId}`);
  return { success: true };
}
