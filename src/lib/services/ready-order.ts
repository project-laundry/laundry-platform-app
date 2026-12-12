// Marking an order ready — the single place an order becomes `ready_for_delivery`
// and the customer is CHARGED (the service is rendered at this moment; the
// price was locked at the wash count). Called by the cleaner's
// markOrderReadyForDelivery and the admin fallback adminMarkReadyAction. NOT a
// server action: keeping it a plain module means it can only run behind a
// role-guarded caller (same rule as complete-order.ts).

import { reportError } from '@/lib/services/error-alerts';
import { updateOrderStatusGuarded } from '@/lib/database/orders';
import { createChargeForCompletedOrder } from '@/lib/payments/vipps/service';
import { sendPriceReceiptEmail } from '@/lib/services/customer-emails';
import { WASHING_STATUSES } from '@/lib/utils/order-status';
import type { Order } from '@/types/database';

export type ReadyOrderInput = Pick<
  Order,
  'id' | 'order_number' | 'status' | 'wash_loads' | 'total_cost_ore'
>;

export interface ReadyOrderResult {
  success: boolean;
  error?: string;
  chargeFailed?: boolean;
}

/**
 * Guarded `in_cleaning`, `in_drying` or `in_ironing` `→ ready_for_delivery`, then the Vipps charge for the
 * locked price, then the "laundry done, payment sent to Vipps" e-mail to the
 * customer. The count and the price must exist first, because the charge
 * fires here. The guarded transition runs before the charge, so a double-tap
 * can never charge (or e-mail) twice (the second call fails the from-status
 * guard).
 *
 * A Vipps failure is NOT fatal: the laundry is clean and the transition
 * already happened, so the result is `{ success: true, chargeFailed: true }`
 * (createChargeForCompletedOrder has marked the payment row `failed`). No
 * e-mail is sent then; the admin re-charges with «Belast på nytt»
 * (retryChargeAction), which sends it. A 0-total order (100 % promo) skips
 * the charge — Vipps cannot charge 0 — but still gets the e-mail. The e-mail
 * never throws and is never a reason to fail this call.
 */
export async function markOrderReadyAndCharge(order: ReadyOrderInput): Promise<ReadyOrderResult> {
  // in_cleaning, in_drying or in_ironing. Whether an order may skip the
  // drying or the ironing phase is the caller's rule: the cleaner may not
  // (markOrderReadyForDelivery), the admin fallback may.
  if (!WASHING_STATUSES.includes(order.status)) {
    return { success: false, error: 'Ordren kan bare gjøres klar mens den vaskes, tørkes eller strykes' };
  }
  if (order.wash_loads === 0) {
    return { success: false, error: 'Vaskdetaljer må registreres før ordren kan gjøres klar' };
  }
  if (order.total_cost_ore === null) {
    return { success: false, error: 'Pris må beregnes før ordren kan gjøres klar' };
  }

  // Guarded on the status that was read above, so a concurrent change
  // (double tap, the admin and the cleaner at once) makes this a no-op.
  const updated = await updateOrderStatusGuarded(order.id, order.status, 'ready_for_delivery');
  if (!updated) {
    return { success: false, error: 'Kunne ikke oppdatere status' };
  }

  let paymentId: string | null = null;
  if (order.total_cost_ore > 0) {
    try {
      paymentId = await createChargeForCompletedOrder(
        order.id,
        order.total_cost_ore,
        `NooraCare vask #${order.order_number}`
      );
    } catch (error) {
      await reportError('Vipps-belastning kunne ikke opprettes', error, { ordre: order.order_number });
      return { success: true, chargeFailed: true };
    }
  } else {
    console.log(`Order ${order.order_number} total is 0 after discount — skipping Vipps charge`);
  }

  await sendPriceReceiptEmail(order.id, paymentId);

  return { success: true };
}
