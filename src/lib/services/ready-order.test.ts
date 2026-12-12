import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { Mock } from 'vitest';

vi.mock('@/lib/database/orders', () => ({ updateOrderStatusGuarded: vi.fn() }));
vi.mock('@/lib/payments/vipps/service', () => ({ createChargeForCompletedOrder: vi.fn() }));
vi.mock('@/lib/services/customer-emails', () => ({ sendPriceReceiptEmail: vi.fn() }));
vi.mock('@/lib/services/error-alerts', () => ({ reportError: vi.fn() }));

import { updateOrderStatusGuarded } from '@/lib/database/orders';
import { createChargeForCompletedOrder } from '@/lib/payments/vipps/service';
import { sendPriceReceiptEmail } from '@/lib/services/customer-emails';
import { reportError } from '@/lib/services/error-alerts';
import { markOrderReadyAndCharge, type ReadyOrderInput } from './ready-order';

const m = (fn: unknown) => fn as Mock;

vi.spyOn(console, 'log').mockImplementation(() => {});

const PRICED_ORDER: ReadyOrderInput = {
  id: 'ord-1',
  order_number: 'NC-1001',
  status: 'in_cleaning',
  wash_loads: 2,
  total_cost_ore: 50000,
};

beforeEach(() => {
  vi.clearAllMocks();
  m(updateOrderStatusGuarded).mockResolvedValue({ id: 'ord-1' });
  m(createChargeForCompletedOrder).mockResolvedValue('pay-1');
});

describe('markOrderReadyAndCharge', () => {
  it('moves the order to ready_for_delivery and charges the locked price', async () => {
    const result = await markOrderReadyAndCharge(PRICED_ORDER);

    expect(result).toEqual({ success: true });
    expect(updateOrderStatusGuarded).toHaveBeenCalledWith('ord-1', 'in_cleaning', 'ready_for_delivery');
    expect(createChargeForCompletedOrder).toHaveBeenCalledWith('ord-1', 50000, 'NooraCare vask #NC-1001');
    expect(sendPriceReceiptEmail).toHaveBeenCalledWith('ord-1', 'pay-1');
  });

  it('marks an order that is being dried ready, guarded on in_drying, and charges it', async () => {
    const result = await markOrderReadyAndCharge({ ...PRICED_ORDER, status: 'in_drying' });

    expect(result).toEqual({ success: true });
    expect(updateOrderStatusGuarded).toHaveBeenCalledTimes(1);
    expect(updateOrderStatusGuarded).toHaveBeenCalledWith('ord-1', 'in_drying', 'ready_for_delivery');
    expect(createChargeForCompletedOrder).toHaveBeenCalledWith('ord-1', 50000, 'NooraCare vask #NC-1001');
    expect(sendPriceReceiptEmail).toHaveBeenCalledWith('ord-1', 'pay-1');
  });

  it('marks an order that is being ironed ready, guarded on in_ironing, and charges it', async () => {
    const result = await markOrderReadyAndCharge({ ...PRICED_ORDER, status: 'in_ironing' });

    expect(result).toEqual({ success: true });
    expect(updateOrderStatusGuarded).toHaveBeenCalledTimes(1);
    expect(updateOrderStatusGuarded).toHaveBeenCalledWith('ord-1', 'in_ironing', 'ready_for_delivery');
    expect(createChargeForCompletedOrder).toHaveBeenCalledWith('ord-1', 50000, 'NooraCare vask #NC-1001');
    expect(sendPriceReceiptEmail).toHaveBeenCalledWith('ord-1', 'pay-1');
  });

  it('does not charge when the order left in_ironing before the write (concurrent change)', async () => {
    m(updateOrderStatusGuarded).mockResolvedValue(null);

    const result = await markOrderReadyAndCharge({ ...PRICED_ORDER, status: 'in_ironing' });

    expect(result).toEqual({ success: false, error: 'Kunne ikke oppdatere status' });
    expect(createChargeForCompletedOrder).not.toHaveBeenCalled();
    expect(sendPriceReceiptEmail).not.toHaveBeenCalled();
  });

  it('charges a price far above any estimate as it is (there is no price guard)', async () => {
    const result = await markOrderReadyAndCharge({ ...PRICED_ORDER, wash_loads: 15, total_cost_ore: 460730 });

    expect(result).toEqual({ success: true });
    expect(createChargeForCompletedOrder).toHaveBeenCalledWith('ord-1', 460730, 'NooraCare vask #NC-1001');
    expect(sendPriceReceiptEmail).toHaveBeenCalledWith('ord-1', 'pay-1');
  });

  it('reports chargeFailed when the Vipps charge throws, keeping the transition', async () => {
    m(createChargeForCompletedOrder).mockRejectedValue(new Error('Vipps create charge failed (500): boom'));

    const result = await markOrderReadyAndCharge(PRICED_ORDER);

    expect(result).toEqual({ success: true, chargeFailed: true });
    expect(updateOrderStatusGuarded).toHaveBeenCalledTimes(1);
    expect(sendPriceReceiptEmail).not.toHaveBeenCalled();
    expect(reportError).toHaveBeenCalledWith(
      'Vipps-belastning kunne ikke opprettes',
      expect.any(Error),
      { ordre: 'NC-1001' }
    );
  });

  it('skips the charge for a 0-total order', async () => {
    const result = await markOrderReadyAndCharge({ ...PRICED_ORDER, total_cost_ore: 0 });

    expect(result).toEqual({ success: true });
    expect(createChargeForCompletedOrder).not.toHaveBeenCalled();
    expect(sendPriceReceiptEmail).toHaveBeenCalledWith('ord-1', null);
  });

  it('rejects an order that is not being washed, dried or ironed, without writing or charging', async () => {
    for (const status of ['picked_up', 'ready_to_wash', 'ready_for_delivery', 'completed'] as const) {
      const result = await markOrderReadyAndCharge({ ...PRICED_ORDER, status });

      expect(result).toEqual({
        success: false,
        error: 'Ordren kan bare gjøres klar mens den vaskes, tørkes eller strykes',
      });
    }
    expect(updateOrderStatusGuarded).not.toHaveBeenCalled();
    expect(createChargeForCompletedOrder).not.toHaveBeenCalled();
  });

  it('rejects an order without wash details', async () => {
    const result = await markOrderReadyAndCharge({ ...PRICED_ORDER, wash_loads: 0 });

    expect(result).toEqual({
      success: false,
      error: 'Vaskdetaljer må registreres før ordren kan gjøres klar',
    });
    expect(updateOrderStatusGuarded).not.toHaveBeenCalled();
  });

  it('rejects an unpriced order', async () => {
    const result = await markOrderReadyAndCharge({ ...PRICED_ORDER, total_cost_ore: null });

    expect(result).toEqual({ success: false, error: 'Pris må beregnes før ordren kan gjøres klar' });
    expect(updateOrderStatusGuarded).not.toHaveBeenCalled();
  });

  it('fails when the guarded transition does not apply (concurrent change)', async () => {
    m(updateOrderStatusGuarded).mockResolvedValue(null);

    const result = await markOrderReadyAndCharge(PRICED_ORDER);

    expect(result).toEqual({ success: false, error: 'Kunne ikke oppdatere status' });
    expect(createChargeForCompletedOrder).not.toHaveBeenCalled();
    expect(sendPriceReceiptEmail).not.toHaveBeenCalled();
  });
});
