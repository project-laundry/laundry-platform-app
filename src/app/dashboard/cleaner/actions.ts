'use server';

import { revalidatePath } from 'next/cache';
import { createClient } from '@/lib/supabase/server';
import { findAvailableCleaner, getCleanerByUserId } from '@/lib/database/cleaners';
import {
  getOrderById,
  declineOrder,
  assignCleanerToPendingOrder,
  updateOrderStatusGuarded,
  getOrderByIdAndCleanerId,
  updateOrderDeliveryDateGuarded,
  type OrderWithCustomer,
} from '@/lib/database/orders';
import { completeDeliveredOrder } from '@/lib/services/complete-order';
import { markOrderReadyAndCharge } from '@/lib/services/ready-order';
import {
  startDrying,
  startIroning,
  startWash,
  submitWashCount,
  type WashCountInput,
} from '@/lib/services/wash-flow';
import { IRONING_OFFERED } from '@/lib/config/pricing';
import { returnOrderUnwashed } from '@/lib/services/price-approval';
import { sendDeliveryDateChangedEmail, sendOrderPickedUpEmail } from '@/lib/services/customer-emails';
import { sendAdminOrderUnassignedEmail, sendCleanerNewOrderEmail } from '@/lib/services/staff-emails';
import { todayInOslo } from '@/lib/utils/date';
import { addOrderEvent } from '@/lib/database/order-events';
import { deliveryEstimateError } from '@/lib/config/order-timing';
import { DELIVERY_DATE_EDITABLE_STATUSES } from '@/lib/utils/order-status';

export type { OrderWithCustomer };

/**
 * The signed-in cleaner and one of THEIR orders — the check every order step
 * starts with. `userId` is users.id (the Supabase Auth user id).
 */
async function loadCleanerOrder(
  orderId: string
): Promise<{ error: string } | { error: null; userId: string; order: OrderWithCustomer }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return { error: 'Ikke autentisert' };
  }

  const cleaner = await getCleanerByUserId(user.id);
  if (!cleaner) {
    return { error: 'Renserprofil ikke funnet' };
  }

  const order = await getOrderByIdAndCleanerId(orderId, cleaner.id);
  if (!order) {
    return { error: 'Ordre ikke funnet eller ikke tildelt deg' };
  }

  return { error: null, userId: user.id, order };
}

function revalidateOrder(orderId: string) {
  revalidatePath('/dashboard/cleaner');
  revalidatePath(`/dashboard/cleaner/${orderId}`);
}

/**
 * The cleaner has collected the bags at the customer's door: one guarded
 * write pickup_scheduled → picked_up (picked_up_at is stamped by the write).
 * Nothing else happens here — the count is the next step
 * (submitWashCountAction). No date check: the UI warns before the pickup
 * date, but an early pickup agreed with the customer is allowed.
 * Sends the customer the "laundry picked up" e-mail (sendOrderPickedUpEmail).
 */
export async function markOrderPickedUpAction(
  orderId: string
): Promise<{ success: boolean; error?: string }> {
  const loaded = await loadCleanerOrder(orderId);
  if (loaded.error !== null) {
    return { success: false, error: loaded.error };
  }

  if (loaded.order.status !== 'pickup_scheduled') {
    return { success: false, error: 'Ordren er allerede hentet' };
  }

  const updated = await updateOrderStatusGuarded(orderId, 'pickup_scheduled', 'picked_up');
  if (!updated) {
    return { success: false, error: 'Kunne ikke oppdatere status — last siden på nytt' };
  }

  // "Laundry picked up" e-mail (#25) — only after the guarded write succeeded,
  // so a double-tap (second call fails the guard above) never sends twice.
  // The cleaner taps at the door, so picked_up_at is the real pickup time.
  // Never throws (lib/services/customer-emails.ts).
  await sendOrderPickedUpEmail(orderId, { showPickupTime: true });

  revalidateOrder(orderId);
  return { success: true };
}

/**
 * The wash count: number of washes, bedding sets to iron, an optional note to
 * the customer. Validation, the price, the guarded picked_up → ready_to_wash
 * write, the wash_counted event and the customer e-mail all live in
 * submitWashCount (lib/services/wash-flow.ts, shared with the admin fallback).
 */
export async function submitWashCountAction(
  orderId: string,
  input: WashCountInput
): Promise<{ success: boolean; error?: string }> {
  const loaded = await loadCleanerOrder(orderId);
  if (loaded.error !== null) {
    return { success: false, error: loaded.error };
  }

  const result = await submitWashCount(loaded.order, input, {
    role: 'cleaner',
    userId: loaded.userId,
  });
  if (!result.success) {
    return { success: false, error: result.error };
  }

  revalidateOrder(orderId);
  return { success: true };
}

/** «Start vask»: ready_to_wash → in_cleaning (startWash in lib/services/wash-flow.ts). */
export async function startWashAction(
  orderId: string
): Promise<{ success: boolean; error?: string }> {
  const loaded = await loadCleanerOrder(orderId);
  if (loaded.error !== null) {
    return { success: false, error: loaded.error };
  }

  const result = await startWash(orderId);
  if (!result.success) {
    return { success: false, error: result.error };
  }

  revalidateOrder(orderId);
  return { success: true };
}

/**
 * «Vasken er ferdig – start tørking»: in_cleaning → in_drying (startDrying in
 * lib/services/wash-flow.ts). Every order passes the drying phase.
 */
export async function startDryingAction(
  orderId: string
): Promise<{ success: boolean; error?: string }> {
  const loaded = await loadCleanerOrder(orderId);
  if (loaded.error !== null) {
    return { success: false, error: loaded.error };
  }

  const result = await startDrying(orderId);
  if (!result.success) {
    return { success: false, error: result.error };
  }

  revalidateOrder(orderId);
  return { success: true };
}

/**
 * «Lever tilbake uvasket» — the cleaner's second exit after the customer
 * declined the price with a message (the first is counting again with
 * submitWashCountAction). Only from price_declined: while the price still
 * waits for the customer, the cleaner has no action. The guarded write, the
 * returned_unwashed event and the customer e-mail live in returnOrderUnwashed
 * (lib/services/price-approval.ts). Nothing is charged and nothing is paid out.
 */
export async function returnUnwashedAction(
  orderId: string
): Promise<{ success: boolean; error?: string }> {
  const loaded = await loadCleanerOrder(orderId);
  if (loaded.error !== null) {
    return { success: false, error: loaded.error };
  }

  if (loaded.order.status !== 'price_declined') {
    return {
      success: false,
      error: 'Tøyet kan bare leveres tilbake uvasket etter at kunden har avslått prisen',
    };
  }

  const result = await returnOrderUnwashed(orderId, 'price_declined', {
    role: 'cleaner',
    userId: loaded.userId,
  });
  if (!result.success) {
    return { success: false, error: result.error };
  }

  revalidateOrder(orderId);
  return { success: true };
}

/**
 * «Tørkingen er ferdig – start stryking»: in_drying → in_ironing (startIroning
 * in lib/services/wash-flow.ts). Only for an order with ironing — an order
 * without it goes from in_drying to ready (markOrderReadyForDelivery).
 */
export async function startIroningAction(
  orderId: string
): Promise<{ success: boolean; error?: string }> {
  const loaded = await loadCleanerOrder(orderId);
  if (loaded.error !== null) {
    return { success: false, error: loaded.error };
  }

  if (!(IRONING_OFFERED && loaded.order.needs_ironing)) {
    return { success: false, error: 'Det er ikke bestilt stryking på denne ordren' };
  }

  const result = await startIroning(orderId);
  if (!result.success) {
    return { success: false, error: result.error };
  }

  revalidateOrder(orderId);
  return { success: true };
}

/**
 * Mark an order as cleaned and ready to deliver — and CHARGE the customer the
 * price that was locked at the count. The transition, its guards and the
 * charge live in lib/services/ready-order.ts (shared with the admin fallback
 * adminMarkReadyAction).
 * An order without ironing is marked ready from in_drying, an order with
 * ironing from in_ironing.
 */
export async function markOrderReadyForDelivery(
  orderId: string
): Promise<{ success: boolean; error?: string; chargeFailed?: boolean }> {
  const loaded = await loadCleanerOrder(orderId);
  if (loaded.error !== null) {
    return { success: false, error: loaded.error };
  }

  // Every order must pass the drying phase: the cleaner first taps «Vasken er
  // ferdig – start tørking» (startDryingAction). Only the admin fallback
  // (adminMarkReadyAction) may skip it.
  if (loaded.order.status === 'in_cleaning') {
    return {
      success: false,
      error: 'Tøyet skal tørkes først — start tørkingen før du markerer tøyet som klart',
    };
  }

  // An order with ironing must pass the ironing phase too: «Tørkingen er
  // ferdig – start stryking» (startIroningAction). Only the admin fallback
  // may skip it.
  if (IRONING_OFFERED && loaded.order.needs_ironing && loaded.order.status === 'in_drying') {
    return {
      success: false,
      error: 'Sengetøyet skal strykes først — start strykingen før du markerer tøyet som klart',
    };
  }

  const result = await markOrderReadyAndCharge(loaded.order);
  if (!result.success) {
    return { success: false, error: result.error };
  }

  revalidateOrder(orderId);
  return result.chargeFailed ? { success: true, chargeFailed: true } : { success: true };
}

/**
 * The cleaner has handed the clean laundry back to the customer. The charge
 * already happened at "ready"; completion stamps the actual delivery date,
 * fires the rolling window and the cancelled-subscription agreement stop
 * (all inside completeDeliveredOrder).
 */
export async function markOrderDeliveredAction(
  orderId: string
): Promise<{ success: boolean; error?: string }> {
  const loaded = await loadCleanerOrder(orderId);
  if (loaded.error !== null) {
    return { success: false, error: loaded.error };
  }

  if (loaded.order.status !== 'ready_for_delivery') {
    return { success: false, error: 'Ordren kan bare leveres når den er markert som klar' };
  }

  const result = await completeDeliveredOrder(orderId, 'ready_for_delivery');
  if (!result.success) {
    return { success: false, error: result.error };
  }

  revalidateOrder(orderId);
  return { success: true };
}

/**
 * The cleaner sets a new ESTIMATED delivery date on their own order, from
 * pickup until delivery (DELIVERY_DATE_EDITABLE_STATUSES). No reason is asked
 * for. The date rule is deliveryEstimateError (lib/config/order-timing.ts).
 * One guarded write; only when it changed a row: a delivery_date_changed
 * event in the order feed and the customer e-mail «Ny estimert levering».
 * The date is an estimate — nothing else reads it as a deadline, and
 * completion overwrites it with the actual delivery date.
 */
export async function updateDeliveryDateAction(
  orderId: string,
  newDate: string
): Promise<{ success: boolean; error?: string }> {
  const loaded = await loadCleanerOrder(orderId);
  if (loaded.error !== null) {
    return { success: false, error: loaded.error };
  }
  const { order, userId } = loaded;

  // getOrderByIdAndCleanerId only returns the cleaner's own orders, so
  // cleaner_id is set; the check narrows the type for the guarded write.
  if (!order.cleaner_id || !DELIVERY_DATE_EDITABLE_STATUSES.includes(order.status)) {
    return {
      success: false,
      error: 'Estimert levering kan bare endres fra tøyet er hentet til det er levert',
    };
  }

  // Server actions are public endpoints: never trust the argument's type.
  const date = typeof newDate === 'string' ? newDate.trim() : '';
  const dateError = deliveryEstimateError(date, order);
  if (dateError) {
    return { success: false, error: dateError };
  }

  const previousDate = order.delivery_date;
  const updated = await updateOrderDeliveryDateGuarded(orderId, order.cleaner_id, previousDate, date);
  if (!updated) {
    return { success: false, error: 'Kunne ikke lagre datoen — last siden på nytt' };
  }

  // Only after the guarded write changed a row, so a double tap (the second
  // write matches no row) never stores a second event or sends a second
  // e-mail. Neither call throws; a lost event does not stop the e-mail.
  const event = await addOrderEvent({
    order_id: orderId,
    type: 'delivery_date_changed',
    actor_role: 'cleaner',
    actor_user_id: userId,
    data: { from: previousDate, to: date },
  });
  await sendDeliveryDateChangedEmail(orderId, { previousDate, newDate: date }, event?.id ?? null);

  revalidateOrder(orderId);
  return { success: true };
}

/**
 * Decline an assigned order.
 * Only allowed before the order is started (status: pickup_scheduled).
 *
 * After the decline the order is handed straight to the next available
 * cleaner (the checkout matching, findAvailableCleaner, minus everyone who
 * has declined this order); that cleaner gets the «Nytt oppdrag» e-mail.
 * When nobody matches — or the pickup date is already past, which an admin
 * has to correct first — the order stays pending_assignment and every admin
 * gets «Ordre venter på tildeling». The customer is told nothing in either
 * case: an automatic re-assignment is not a customer event, and the
 * "cleaner confirmed" e-mail is only sent when an ADMIN assigns a
 * pending_assignment order (assignCleanerAction).
 */
export async function declineCleanerOrder(
  orderId: string
): Promise<{ success: boolean; error?: string }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return { success: false, error: 'Ikke autentisert' };
  }

  const cleaner = await getCleanerByUserId(user.id);
  if (!cleaner) {
    return { success: false, error: 'Renserprofil ikke funnet' };
  }

  // Check if order is in a state where decline is allowed
  const order = await getOrderById(orderId);
  if (!order) {
    return { success: false, error: 'Ordre ikke funnet' };
  }

  if (order.status !== 'pickup_scheduled') {
    return { success: false, error: 'Du kan bare avslå oppdraget før det er startet' };
  }

  // Guarded write: null when this cleaner does not hold the order (any more).
  const declined = await declineOrder(orderId, cleaner.id);

  if (!declined) {
    return { success: false, error: 'Kunne ikke avslå oppdraget' };
  }

  // The decline is saved. Everything below is best effort: whatever happens,
  // the cleaner's decline stands and the action answers success.
  let reassigned = false;
  try {
    if (declined.scheduled_date >= todayInOslo()) {
      const nextCleaner = await findAvailableCleaner(
        declined.city,
        new Date(declined.scheduled_date),
        declined.declined_by_cleaner_ids ?? [cleaner.id]
      );
      if (nextCleaner) {
        // Guarded: null when an admin assigned or someone cancelled the order
        // in the meantime — then there is nothing left for us to do.
        const updated = await assignCleanerToPendingOrder(orderId, nextCleaner.id);
        reassigned = updated !== null;
      }
    }
  } catch (error) {
    console.error(`[declineCleanerOrder] Automatic re-assignment of order ${orderId} failed:`, error);
  }

  // Neither e-mail throws (lib/services/staff-emails.ts). The admin alert
  // re-checks that the order is still pending_assignment before sending.
  if (reassigned) {
    await sendCleanerNewOrderEmail(orderId);
  } else {
    await sendAdminOrderUnassignedEmail(orderId, cleaner.display_name);
  }

  revalidatePath('/dashboard/cleaner');
  return { success: true };
}
