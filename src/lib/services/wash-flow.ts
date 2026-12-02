// The wash flow between pickup and "ready": counting the washes (which sets
// the price) and starting the wash. NOT a server action: a plain module, so it
// only runs behind a role-guarded caller (same rule as ready-order.ts). The
// callers are the cleaner's submitWashCountAction / startWashAction and the
// admin's adminSubmitWashCountAction / adminStartWashAction.

import {
  MAX_WASH_LOADS_PER_ORDER,
  applyPromoDiscount,
  calculateOrderPrice,
  getEmptyIroningDetails,
  ironingDetailsError,
  offeredIroningDetails,
  type IroningDetails,
} from '@/lib/config/pricing';
import { WASH_NOTE_MAX_LENGTH } from '@/lib/config/washing';
import { addOrderEvent } from '@/lib/database/order-events';
import { updateOrderStatusGuarded } from '@/lib/database/orders';
import { sendWashCountedEmail } from '@/lib/services/customer-emails';
import type { Order } from '@/types/database';

/** What the cleaner (or an admin on the cleaner's behalf) registers at the count. */
export interface WashCountInput {
  wash_loads: number;
  /** Bedding sets to iron. Only read when the customer ordered ironing (needs_ironing). */
  ironed_bedding_sets: number;
  /** Note to the customer; '' = none. Goes to the customer unreviewed. */
  note: string;
}

/** Who is counting: the cleaner who holds the order, or an admin. `userId` = users.id. */
export interface WashFlowActor {
  role: 'cleaner' | 'admin';
  userId: string;
}

export type WashCountOrder = Pick<Order, 'id' | 'status' | 'needs_ironing' | 'promo'>;

export interface WashFlowResult {
  success: boolean;
  error?: string;
}

/**
 * The wash count: validates the input, prices the order with the one formula
 * (calculateOrderPrice → applyPromoDiscount with the order's locked promo
 * snapshot → cleaner_payout_ore from the FULL price), and moves the order
 * `picked_up → ready_to_wash` in ONE guarded write that also stores the count
 * and the price. After that write: the wash_counted event, then the customer
 * e-mail «Vasken er talt opp». Both run only when the write returned a row, so
 * a double tap never sends twice (the second call fails the from-status guard).
 *
 * Ironing is priced only when the customer ordered it and only for the groups
 * on offer — whatever the caller sent.
 */
export async function submitWashCount(
  order: WashCountOrder,
  input: WashCountInput,
  actor: WashFlowActor
): Promise<WashFlowResult> {
  if (order.status !== 'picked_up') {
    return { success: false, error: 'Vasken kan bare telles opp rett etter henting — last siden på nytt' };
  }

  if (!Number.isFinite(input.wash_loads) || input.wash_loads < 0) {
    return { success: false, error: 'Antall vask kan ikke være negativt' };
  }
  if (input.wash_loads === 0) {
    return { success: false, error: 'Du må registrere minst ett vask' };
  }
  if (!Number.isInteger(input.wash_loads)) {
    return { success: false, error: 'Antall vask må være et helt tall' };
  }
  if (input.wash_loads > MAX_WASH_LOADS_PER_ORDER) {
    return {
      success: false,
      error: `Du kan registrere maks ${MAX_WASH_LOADS_PER_ORDER} vask på én ordre. Kontakt NooraCare hvis ordren er større.`,
    };
  }

  const note = typeof input.note === 'string' ? input.note.trim() : '';
  if (note.length > WASH_NOTE_MAX_LENGTH) {
    return { success: false, error: `Notatet kan ha maks ${WASH_NOTE_MAX_LENGTH} tegn` };
  }

  let ironingDetails: IroningDetails | null = null;
  if (order.needs_ironing) {
    const requested = { ...getEmptyIroningDetails(), bedding: input.ironed_bedding_sets };
    const ironingError = ironingDetailsError(requested);
    if (ironingError) {
      return { success: false, error: ironingError };
    }
    ironingDetails = offeredIroningDetails(requested);
  }

  // Full price; the cleaner's payout is based on it. The promo discount is
  // platform-absorbed: it reduces total_cost_ore but NOT cleaner_payout_ore.
  const price = calculateOrderPrice({ wash_loads: input.wash_loads, ironing_details: ironingDetails });
  const { total_cost_ore, promo } = applyPromoDiscount(price.total_ore, order.promo);

  const updated = await updateOrderStatusGuarded(order.id, 'picked_up', 'ready_to_wash', {
    wash_loads: input.wash_loads,
    ironing_details: ironingDetails,
    total_cost_ore,
    cleaner_payout_ore: price.cleaner_payout_ore,
    pricing_notes: note || null,
    price_calculated_at: new Date().toISOString(),
    promo,
  });
  if (!updated) {
    return { success: false, error: 'Kunne ikke lagre opptellingen — last siden på nytt' };
  }

  // Never throws; null when the event could not be stored.
  const event = await addOrderEvent({
    order_id: order.id,
    type: 'wash_counted',
    actor_role: actor.role,
    actor_user_id: actor.userId,
    data: {
      wash_loads: input.wash_loads,
      ironed_bedding_sets: ironingDetails?.bedding ?? 0,
      full_price_ore: price.total_ore,
      discount_ore: promo?.discount_ore ?? 0,
      total_cost_ore,
      note: note || null,
      needs_approval: false,
    },
  });

  // Never throws (lib/services/customer-emails.ts).
  await sendWashCountedEmail(order.id, event?.id ?? null);

  return { success: true };
}

/**
 * «Start vask»: guarded `ready_to_wash → in_cleaning`. No e-mail. The caller
 * has already checked that the order belongs to the cleaner (or is an admin).
 */
export async function startWash(orderId: string): Promise<WashFlowResult> {
  const updated = await updateOrderStatusGuarded(orderId, 'ready_to_wash', 'in_cleaning');
  if (!updated) {
    return { success: false, error: 'Ordren er ikke klar til vask — last siden på nytt' };
  }
  return { success: true };
}
