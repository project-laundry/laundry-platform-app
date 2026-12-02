// The customer's answer to a price above the estimate, and the "return the
// laundry unwashed" exit. NOT a server action: a plain module, so it only
// runs behind a guarded caller (same rule as wash-flow.ts and ready-order.ts).
// The callers are the customer's approvePriceAction / declinePriceAction, the
// cleaner's returnUnwashedAction and the admin's adminApprovePriceAction /
// adminReturnUnwashedAction. Each caller has already checked who is asking
// and that the order is theirs.
//
// Every transition is ONE guarded write; the event and the e-mail run only
// after that write returned a row, so a double tap never sends twice.

import {
  priceDeclineInputError,
  priceDeclineMessage,
  type PriceDeclineInput,
} from '@/lib/config/price-approval';
import { addOrderEvent } from '@/lib/database/order-events';
import { getOrderById, updateOrderStatusGuarded } from '@/lib/database/orders';
import { sendReturnedUnwashedEmail } from '@/lib/services/customer-emails';
import {
  sendCleanerPriceApprovedEmail,
  sendCleanerPriceDeclinedEmail,
} from '@/lib/services/staff-emails';
import type { OrderPromo } from '@/types/database';

/** Who is acting. `userId` = users.id. */
export interface PriceApprovalActor {
  role: 'customer' | 'cleaner' | 'admin';
  userId: string;
}

export interface PriceApprovalResult {
  success: boolean;
  error?: string;
}

/** The statuses an order can be returned unwashed from. */
export type ReturnUnwashedFromStatus = 'awaiting_price_approval' | 'price_declined';

const NO_LONGER_WAITING_ERROR = 'Prisen venter ikke lenger på svar — last siden på nytt';

/**
 * The price is approved — by the customer, or by an admin on the customer's
 * behalf: guarded `awaiting_price_approval → ready_to_wash`, a price_approved
 * event, and an e-mail to the cleaner. The customer gets no e-mail.
 */
export async function approvePrice(
  orderId: string,
  actor: PriceApprovalActor
): Promise<PriceApprovalResult> {
  const updated = await updateOrderStatusGuarded(orderId, 'awaiting_price_approval', 'ready_to_wash');
  if (!updated) {
    return { success: false, error: NO_LONGER_WAITING_ERROR };
  }

  // Never throws; null when the event could not be stored.
  const event = await addOrderEvent({
    order_id: orderId,
    type: 'price_approved',
    actor_role: actor.role,
    actor_user_id: actor.userId,
    data: {},
  });

  // Never throws (lib/services/staff-emails.ts).
  await sendCleanerPriceApprovedEmail(
    orderId,
    event?.id ?? null,
    actor.role === 'admin' ? 'admin' : 'customer'
  );

  return { success: true };
}

/**
 * The customer declines the price. `return` → the laundry goes back unwashed
 * (returnOrderUnwashed). `other` → guarded
 * `awaiting_price_approval → price_declined`, a price_declined event with the
 * customer's text, and an e-mail to the cleaner.
 */
export async function declinePrice(
  orderId: string,
  input: PriceDeclineInput,
  actor: PriceApprovalActor
): Promise<PriceApprovalResult> {
  const inputError = priceDeclineInputError(input);
  if (inputError) {
    return { success: false, error: inputError };
  }

  if (input.choice === 'return') {
    return returnOrderUnwashed(orderId, 'awaiting_price_approval', actor);
  }

  const message = priceDeclineMessage(input);
  const updated = await updateOrderStatusGuarded(orderId, 'awaiting_price_approval', 'price_declined');
  if (!updated) {
    return { success: false, error: NO_LONGER_WAITING_ERROR };
  }

  const event = await addOrderEvent({
    order_id: orderId,
    type: 'price_declined',
    actor_role: actor.role,
    actor_user_id: actor.userId,
    data: { choice: 'other', message },
  });

  await sendCleanerPriceDeclinedEmail(orderId, event?.id ?? null, { choice: 'other', message });

  return { success: true };
}

/**
 * The laundry goes back unwashed: ONE guarded write to `ready_for_delivery`
 * that also zeroes the count, the price and the payout and sets
 * returned_unwashed. No payments row and no Vipps charge are created —
 * markOrderReadyAndCharge is NOT used. A promo code stays redeemed; only its
 * discount amount on the order becomes 0.
 *
 * Who did it decides what is recorded:
 * - the customer (chose «Lever tøyet tilbake uvasket» when declining) → a
 *   price_declined event with choice `return`, and an e-mail to the cleaner;
 * - the cleaner or an admin → a returned_unwashed event, and an e-mail to the
 *   customer. When an admin did it, the cleaner who holds the order is also
 *   e-mailed (the same «lever tøyet tilbake uvasket» e-mail as when the
 *   customer chose it) — nothing else would tell them not to wash.
 */
export async function returnOrderUnwashed(
  orderId: string,
  fromStatus: ReturnUnwashedFromStatus,
  actor: PriceApprovalActor
): Promise<PriceApprovalResult> {
  // Only read for the promo snapshot (its discount amount is reset below).
  const order = await getOrderById(orderId);
  if (!order) {
    return { success: false, error: 'Ordren ble ikke funnet' };
  }
  const promo: OrderPromo | null = order.promo ? { ...order.promo, discount_ore: 0 } : null;

  const updated = await updateOrderStatusGuarded(orderId, fromStatus, 'ready_for_delivery', {
    wash_loads: 0,
    ironing_details: null,
    total_cost_ore: 0,
    cleaner_payout_ore: 0,
    returned_unwashed: true,
    promo,
  });
  if (!updated) {
    return { success: false, error: 'Ordren har endret status — last siden på nytt' };
  }

  if (actor.role === 'customer') {
    const event = await addOrderEvent({
      order_id: orderId,
      type: 'price_declined',
      actor_role: 'customer',
      actor_user_id: actor.userId,
      data: { choice: 'return', message: null },
    });
    await sendCleanerPriceDeclinedEmail(orderId, event?.id ?? null, { choice: 'return', message: null });
  } else {
    const event = await addOrderEvent({
      order_id: orderId,
      type: 'returned_unwashed',
      actor_role: actor.role,
      actor_user_id: actor.userId,
      data: {},
    });
    // Never throws (lib/services/customer-emails.ts).
    await sendReturnedUnwashedEmail(orderId);
    // An admin returned it: the cleaner did not press anything, so tell them.
    // Never throws (lib/services/staff-emails.ts).
    if (actor.role === 'admin') {
      await sendCleanerPriceDeclinedEmail(orderId, event?.id ?? null, { choice: 'return', message: null });
    }
  }

  return { success: true };
}
