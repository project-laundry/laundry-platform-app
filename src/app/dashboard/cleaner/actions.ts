'use server';

import { revalidatePath } from 'next/cache';
import { createClient } from '@/lib/supabase/server';
import { canCleanerTakeNewOrders, getCleanerByUserId } from '@/lib/database/cleaners';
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
import {
  sendCleanerConfirmedEmail,
  sendCleanerWithdrewEmail,
  sendDeliveryDateChangedEmail,
  sendOrderPickedUpEmail,
} from '@/lib/services/customer-emails';
import { sendAdminOrderUnassignedEmail, sendCleanersNewMissionEmail } from '@/lib/services/staff-emails';
import { todayInOslo } from '@/lib/utils/date';
import { addOrderEvent } from '@/lib/database/order-events';
import { deliveryEstimateError } from '@/lib/config/order-timing';
import { DELIVERY_DATE_EDITABLE_STATUSES, PRE_WASH_STATUSES } from '@/lib/utils/order-status';
import {
  DAMAGE_REPORTS_MAX_PER_ORDER,
  damageNote,
  damageNoteError,
} from '@/lib/config/damage-reports';
import {
  createDamageReport,
  deleteDamageReport,
  getDamageReports,
} from '@/lib/database/damage-reports';
import {
  damagePhotoPath,
  removeDamagePhoto,
  uploadDamagePhoto,
} from '@/lib/storage/damage-photos';
import { isRateLimited } from '@/lib/utils/rate-limit';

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
    return { error: 'Ordre ikke funnet eller ikke ditt oppdrag' };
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

  const result = await startWash(orderId, { role: 'cleaner', userId: loaded.userId });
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

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const DAMAGE_LOCKED_ERROR =
  'Skader kan bare registreres fra tøyet er hentet til vasken starter';

/**
 * The cleaner documents one damaged piece before the wash: a photo and an
 * optional note. Allowed on the cleaner's own order while it is in
 * PRE_WASH_STATUSES (picked up, wash not started). `reportId` is a UUID the
 * browser makes up; the photo lands at <order id>/<report id>.jpg in the
 * private bucket order-damage-photos — the path is built here, never taken
 * from the browser. At most DAMAGE_REPORTS_MAX_PER_ORDER reports per order.
 * A second call with the same reportId (double tap) is a success and stores
 * nothing twice. No event and no e-mail: the order feed gets its line when
 * the wash starts (startWash in lib/services/wash-flow.ts).
 */
export async function addDamageReportAction(
  orderId: string,
  input: { reportId: string; imageBase64: string; note: string }
): Promise<{ success: boolean; error?: string }> {
  const loaded = await loadCleanerOrder(orderId);
  if (loaded.error !== null) {
    return { success: false, error: loaded.error };
  }
  const { order, userId } = loaded;

  if (!PRE_WASH_STATUSES.includes(order.status)) {
    return { success: false, error: DAMAGE_LOCKED_ERROR };
  }

  // Server actions are public endpoints: never trust the argument's shape.
  const reportId = typeof input?.reportId === 'string' ? input.reportId : '';
  if (!UUID_PATTERN.test(reportId)) {
    return { success: false, error: 'Noe gikk galt. Last siden på nytt og prøv igjen.' };
  }
  const noteError = damageNoteError(input?.note);
  if (noteError) {
    return { success: false, error: noteError };
  }

  if (await isRateLimited('damage-photo', userId, { limit: 40, windowSeconds: 600 })) {
    return { success: false, error: 'For mange opplastinger. Vent noen minutter og prøv igjen.' };
  }

  const existing = await getDamageReports(order.id);
  if (existing === null) {
    return { success: false, error: 'Kunne ikke lagre skaden. Prøv igjen.' };
  }
  if (existing.some((report) => report.id === reportId)) {
    // Double tap: this report is already stored.
    return { success: true };
  }
  if (existing.length >= DAMAGE_REPORTS_MAX_PER_ORDER) {
    return {
      success: false,
      error: `Du kan registrere maks ${DAMAGE_REPORTS_MAX_PER_ORDER} skader på én ordre. Kontakt NooraCare hvis det er flere.`,
    };
  }

  const path = damagePhotoPath(order.id, reportId);
  if (!(await uploadDamagePhoto(path, input?.imageBase64))) {
    return { success: false, error: 'Kunne ikke lagre bildet. Prøv igjen.' };
  }

  const created = await createDamageReport({
    id: reportId,
    order_id: order.id,
    photo_path: path,
    note: damageNote(input?.note),
  });
  if (created === 'error') {
    // Do not leave a photo no report points to. Never throws.
    await removeDamagePhoto(path);
    return { success: false, error: 'Kunne ikke lagre skaden. Prøv igjen.' };
  }
  // 'duplicate' = two taps raced past the check above — a success.

  revalidateOrder(orderId);
  return { success: true };
}

/**
 * The cleaner removes one of the order's damage reports — only while the
 * order is in PRE_WASH_STATUSES; once the wash has started the reports are
 * locked. A report that is already gone is a success. The photo is deleted
 * after the row (best effort).
 */
export async function deleteDamageReportAction(
  orderId: string,
  reportId: string
): Promise<{ success: boolean; error?: string }> {
  const loaded = await loadCleanerOrder(orderId);
  if (loaded.error !== null) {
    return { success: false, error: loaded.error };
  }
  const { order } = loaded;

  if (!PRE_WASH_STATUSES.includes(order.status)) {
    return { success: false, error: DAMAGE_LOCKED_ERROR };
  }

  const reports = await getDamageReports(order.id);
  if (reports === null) {
    return { success: false, error: 'Kunne ikke fjerne skaden. Prøv igjen.' };
  }
  // The report is looked up among THIS order's reports, so an id from another
  // order is simply not found.
  const report = reports.find((item) => item.id === reportId);
  if (report) {
    if (!(await deleteDamageReport(report.id, order.id))) {
      return { success: false, error: 'Kunne ikke fjerne skaden. Prøv igjen.' };
    }
    await removeDamagePhoto(report.photo_path);
  }

  revalidateOrder(orderId);
  return { success: true };
}

const ORDER_TAKEN_ERROR = 'Oppdraget er allerede tatt av en annen renser. Last siden på nytt.';

/**
 * «Ta oppdraget»: the signed-in cleaner takes an order from «Ledige oppdrag».
 * Allowed for a cleaner who may take new orders (approved, accepting orders,
 * valid equipment check — canCleanerTakeNewOrders), for an order that waits
 * for a cleaner in the cleaner's own city, with a pickup date today or later,
 * that this cleaner has not given back before.
 *
 * The write is guarded (assignCleanerToPendingOrder): when two cleaners tap
 * at the same time, one write matches the row and the other matches nothing.
 * Only after the write changed a row: the customer e-mail «Renseren din er
 * på plass». The cleaner gets no e-mail — they just did it themselves.
 */
export async function acceptOrderAction(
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

  if (!(await canCleanerTakeNewOrders(cleaner))) {
    return {
      success: false,
      error:
        'Du kan ikke ta nye oppdrag akkurat nå. Sjekk at utstyrskontrollen er gyldig og at «Tar imot nye oppdrag» er slått på.',
    };
  }

  // Server actions are public endpoints: never trust the argument's type.
  const order = typeof orderId === 'string' ? await getOrderById(orderId) : null;
  if (!order) {
    return { success: false, error: 'Ordre ikke funnet' };
  }
  if (order.status !== 'pending_assignment' || order.cleaner_id !== null) {
    return { success: false, error: ORDER_TAKEN_ERROR };
  }
  if (order.city.trim().toLowerCase() !== cleaner.base_city.trim().toLowerCase()) {
    return { success: false, error: 'Oppdraget er ikke i byen din' };
  }
  if (order.scheduled_date < todayInOslo()) {
    return { success: false, error: 'Hentedatoen er passert — oppdraget kan ikke tas' };
  }
  if ((order.declined_by_cleaner_ids ?? []).includes(cleaner.id)) {
    return { success: false, error: 'Du har gitt fra deg dette oppdraget og kan ikke ta det igjen' };
  }

  // Guarded: null when another cleaner was first, an admin assigned the order
  // or it was cancelled in the meantime.
  const updated = await assignCleanerToPendingOrder(order.id, cleaner.id);
  if (!updated) {
    return { success: false, error: ORDER_TAKEN_ERROR };
  }

  // Never throws (lib/services/customer-emails.ts).
  await sendCleanerConfirmedEmail(order.id, cleaner.display_name);

  revalidateOrder(order.id);
  return { success: true };
}

/**
 * «Kan du ikke ta oppdraget?»: the cleaner gives an order back.
 * Only allowed before pickup (status: pickup_scheduled).
 *
 * The order returns to pending_assignment and is listed under «Ledige
 * oppdrag» again (the cleaner who gave it back does not see it). Then, all
 * best effort — none of the three calls throws, and whatever happens the
 * give-back stands:
 *   1. the customer is told («Renseren kan ikke ta oppdraget»),
 *   2. the other cleaners in the city get «Ledig oppdrag» again,
 *   3. every admin gets «Ordre venter på renser».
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

  const order = await getOrderById(orderId);
  if (!order) {
    return { success: false, error: 'Ordre ikke funnet' };
  }

  if (order.status !== 'pickup_scheduled') {
    return { success: false, error: 'Du kan bare gi fra deg oppdraget før tøyet er hentet' };
  }

  // Guarded write: null when this cleaner does not hold the order (any more).
  const declined = await declineOrder(orderId, cleaner.id);

  if (!declined) {
    return { success: false, error: 'Kunne ikke gi fra deg oppdraget — last siden på nytt' };
  }

  await sendCleanerWithdrewEmail(orderId);
  await sendCleanersNewMissionEmail(orderId);
  await sendAdminOrderUnassignedEmail(orderId, cleaner.display_name);

  revalidatePath('/dashboard/cleaner');
  return { success: true };
}
