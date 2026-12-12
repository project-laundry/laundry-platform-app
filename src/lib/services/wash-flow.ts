// The wash flow between pickup and "ready": counting the washes (which sets
// the price), starting the wash, the drying and the ironing. NOT a server action: a plain module, so it
// only runs behind a role-guarded caller (same rule as ready-order.ts). The
// callers are the cleaner's submitWashCountAction / startWashAction and the
// admin's adminSubmitWashCountAction / adminStartWashAction.

import {
  MAX_WASH_LOADS_PER_ORDER,
  applyPromoDiscount,
  calculateOrderPrice,
  getEmptyIroningDetails,
  ironingDetailsError,
  isPriceAboveEstimate,
  offeredIroningDetails,
  type IroningDetails,
} from '@/lib/config/pricing';
import { WASH_NOTE_MAX_LENGTH } from '@/lib/config/washing';
import { addOrderEvent } from '@/lib/database/order-events';
import { getDamageReports } from '@/lib/database/damage-reports';
import { updateOrderStatusGuarded } from '@/lib/database/orders';
import {
  sendPriceApprovalRequestEmail,
  sendWashCountedEmail,
} from '@/lib/services/customer-emails';
import { ADMIN_COUNT_STATUSES, CLEANER_COUNT_STATUSES } from '@/lib/utils/order-status';
import type { Order, OrderStatus } from '@/types/database';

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

export type WashCountOrder = Pick<
  Order,
  'id' | 'status' | 'needs_ironing' | 'promo' | 'customer_estimate'
>;

/** Shown by both count forms and returned by submitWashCount when the note is missing. */
export const PRICE_ABOVE_ESTIMATE_NOTE_ERROR =
  'Prisen er høyere enn kundens estimat. Skriv et notat til kunden om hvorfor — kunden må godkjenne prisen.';

export interface WashFlowResult {
  success: boolean;
  error?: string;
}

/**
 * The wash count: validates the input, prices the order with the one formula
 * (calculateOrderPrice → applyPromoDiscount with the order's locked promo
 * snapshot → cleaner_payout_ore from the FULL price), and moves the order in
 * ONE guarded write that also stores the count and the price:
 *
 * - price not above the customer's estimate (isPriceAboveEstimate), or no
 *   estimate → `ready_to_wash`, and the customer e-mail «Vasken er talt opp»;
 * - price above the estimate → the note is REQUIRED, the order goes to
 *   `awaiting_price_approval`, and the customer gets the approval request
 *   instead.
 *
 * The cleaner may count from CLEANER_COUNT_STATUSES (right after pickup, and
 * again after the customer declined), an admin from ADMIN_COUNT_STATUSES
 * (also while the price waits for the customer). The from-status of the
 * guarded write is the status the caller read, so a double tap or a customer
 * answer in between fails the guard and nothing is sent twice. The
 * wash_counted event and the e-mail run only after the write returned a row.
 *
 * Ironing is priced only when the customer ordered it and only for the groups
 * on offer — whatever the caller sent.
 */
export async function submitWashCount(
  order: WashCountOrder,
  input: WashCountInput,
  actor: WashFlowActor
): Promise<WashFlowResult> {
  const countable = actor.role === 'admin' ? ADMIN_COUNT_STATUSES : CLEANER_COUNT_STATUSES;
  if (!countable.includes(order.status)) {
    return {
      success: false,
      error:
        order.status === 'awaiting_price_approval'
          ? 'Prisen venter på svar fra kunden — opptellingen kan ikke endres nå'
          : 'Vasken kan bare telles opp rett etter henting — last siden på nytt',
    };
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

  // The approval rule compares the FULL price (before promo) with the estimate.
  const needsApproval = isPriceAboveEstimate(
    price.total_ore,
    order.customer_estimate?.estimated_total_ore
  );
  if (needsApproval && note === '') {
    return { success: false, error: PRICE_ABOVE_ESTIMATE_NOTE_ERROR };
  }

  const toStatus: OrderStatus = needsApproval ? 'awaiting_price_approval' : 'ready_to_wash';
  const updated = await updateOrderStatusGuarded(order.id, order.status, toStatus, {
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
      needs_approval: needsApproval,
    },
  });

  // Never throw (lib/services/customer-emails.ts). Exactly one of the two.
  if (needsApproval) {
    await sendPriceApprovalRequestEmail(order.id, event?.id ?? null);
  } else {
    await sendWashCountedEmail(order.id, event?.id ?? null);
  }

  return { success: true };
}

/**
 * «Start vask»: guarded `ready_to_wash → in_cleaning`. No e-mail. The caller
 * has already checked that the order belongs to the cleaner (or is an admin).
 * From here the damage reports are locked; when the order has any, ONE
 * damage_documented event with their number goes into the order feed. Neither
 * the read nor the event can fail the wash start.
 */
export async function startWash(orderId: string, actor: WashFlowActor): Promise<WashFlowResult> {
  const updated = await updateOrderStatusGuarded(orderId, 'ready_to_wash', 'in_cleaning');
  if (!updated) {
    return { success: false, error: 'Ordren er ikke klar til vask — last siden på nytt' };
  }

  // Only after the guarded write changed a row, so a double tap (the second
  // write matches no row) never writes a second event. Neither call throws.
  const reports = await getDamageReports(orderId);
  if (reports && reports.length > 0) {
    await addOrderEvent({
      order_id: orderId,
      type: 'damage_documented',
      actor_role: actor.role,
      actor_user_id: actor.userId,
      data: { count: reports.length },
    });
  }

  return { success: true };
}

/**
 * «Vasken er ferdig – start tørking»: guarded `in_cleaning → in_drying`
 * (in_drying_at is stamped by the write). No e-mail. Every order passes the
 * drying phase. The caller has already checked that the order belongs to the
 * cleaner.
 */
export async function startDrying(orderId: string): Promise<WashFlowResult> {
  const updated = await updateOrderStatusGuarded(orderId, 'in_cleaning', 'in_drying');
  if (!updated) {
    return { success: false, error: 'Tørkingen kan bare startes mens tøyet vaskes — last siden på nytt' };
  }
  return { success: true };
}

/**
 * «Tørkingen er ferdig – start stryking»: guarded `in_drying → in_ironing`
 * (in_ironing_at is stamped by the write). No e-mail. Only for an order with
 * ironing — the caller checks that, and that the order belongs to the cleaner.
 */
export async function startIroning(orderId: string): Promise<WashFlowResult> {
  const updated = await updateOrderStatusGuarded(orderId, 'in_drying', 'in_ironing');
  if (!updated) {
    return { success: false, error: 'Strykingen kan bare startes mens tøyet tørkes — last siden på nytt' };
  }
  return { success: true };
}
