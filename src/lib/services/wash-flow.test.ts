import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { Mock } from 'vitest';

vi.mock('@/lib/database/orders', () => ({ updateOrderStatusGuarded: vi.fn() }));
vi.mock('@/lib/database/order-events', () => ({ addOrderEvent: vi.fn() }));
vi.mock('@/lib/database/damage-reports', () => ({ getDamageReports: vi.fn() }));
vi.mock('@/lib/services/customer-emails', () => ({
  sendWashCountedEmail: vi.fn(),
  sendPriceApprovalRequestEmail: vi.fn(),
}));

import { updateOrderStatusGuarded } from '@/lib/database/orders';
import { addOrderEvent } from '@/lib/database/order-events';
import { getDamageReports } from '@/lib/database/damage-reports';
import { sendPriceApprovalRequestEmail, sendWashCountedEmail } from '@/lib/services/customer-emails';
import { MAX_WASH_LOADS_PER_ORDER } from '@/lib/config/pricing';
import { WASH_NOTE_MAX_LENGTH } from '@/lib/config/washing';
import {
  startDrying,
  startIroning,
  PRICE_ABOVE_ESTIMATE_NOTE_ERROR,
  startWash,
  submitWashCount,
  type WashCountOrder,
} from './wash-flow';

const m = (fn: unknown) => fn as Mock;

const ORDER: WashCountOrder = {
  id: 'ord-1',
  status: 'picked_up',
  needs_ironing: false,
  promo: null,
  customer_estimate: null,
};
const CLEANER = { role: 'cleaner' as const, userId: 'user-1' };
const count = (wash_loads: number, ironed_bedding_sets = 0, note = '') => ({
  wash_loads,
  ironed_bedding_sets,
  note,
});

beforeEach(() => {
  vi.clearAllMocks();
  m(updateOrderStatusGuarded).mockResolvedValue({ id: 'ord-1' });
  m(addOrderEvent).mockResolvedValue({ id: 'ev-1' });
  m(getDamageReports).mockResolvedValue([]);
});

describe('submitWashCount', () => {
  it('stores count and price in the one guarded write to ready_to_wash', async () => {
    const result = await submitWashCount(ORDER, count(3, 0, '  Mye sengetøy  '), CLEANER);

    expect(result).toEqual({ success: true });
    // 3 × 29900 + 10400 + 1830 = 101930; 70 % = 71351
    expect(updateOrderStatusGuarded).toHaveBeenCalledTimes(1);
    expect(updateOrderStatusGuarded).toHaveBeenCalledWith('ord-1', 'picked_up', 'ready_to_wash', {
      wash_loads: 3,
      ironing_details: null,
      total_cost_ore: 101930,
      cleaner_payout_ore: 71351,
      pricing_notes: 'Mye sengetøy',
      price_calculated_at: expect.any(String),
      promo: null,
    });
  });

  it('writes the wash_counted event and then e-mails the customer with the event id', async () => {
    await submitWashCount(ORDER, count(3, 0, 'Mye sengetøy'), CLEANER);

    expect(addOrderEvent).toHaveBeenCalledWith({
      order_id: 'ord-1',
      type: 'wash_counted',
      actor_role: 'cleaner',
      actor_user_id: 'user-1',
      data: {
        wash_loads: 3,
        ironed_bedding_sets: 0,
        full_price_ore: 101930,
        discount_ore: 0,
        total_cost_ore: 101930,
        note: 'Mye sengetøy',
        needs_approval: false,
      },
    });
    expect(sendWashCountedEmail).toHaveBeenCalledWith('ord-1', 'ev-1');
  });

  it('stores no note when it is empty', async () => {
    await submitWashCount(ORDER, count(1, 0, '   '), CLEANER);

    expect(m(updateOrderStatusGuarded).mock.calls[0][3]).toMatchObject({
      total_cost_ore: 50000,
      cleaner_payout_ore: 35000,
      pricing_notes: null,
    });
    expect(m(addOrderEvent).mock.calls[0][0].data.note).toBeNull();
  });

  it('keeps the payout on the full price when a promo reduces the charge', async () => {
    const promo = {
      promo_code_id: 'pc-1',
      code: 'HALV',
      discount_type: 'percentage' as const,
      discount_value: 50,
      max_discount_ore: null,
    };

    await submitWashCount({ ...ORDER, promo }, count(3), CLEANER);

    expect(m(updateOrderStatusGuarded).mock.calls[0][3]).toMatchObject({
      total_cost_ore: 50965,
      cleaner_payout_ore: 71351,
      promo: { ...promo, discount_ore: 50965 },
    });
    expect(m(addOrderEvent).mock.calls[0][0].data).toMatchObject({
      full_price_ore: 101930,
      discount_ore: 50965,
      total_cost_ore: 50965,
    });
  });

  it('prices the bedding sets to iron when the customer ordered ironing', async () => {
    await submitWashCount({ ...ORDER, needs_ironing: true }, count(2, 2), CLEANER);

    // 2 × 29900 + 2 × 5000 + 10400 + 1830 = 82030; 70 % = 57421
    expect(m(updateOrderStatusGuarded).mock.calls[0][3]).toMatchObject({
      ironing_details: { everyday: 0, shirts_dresses: 0, bedding: 2 },
      total_cost_ore: 82030,
      cleaner_payout_ore: 57421,
    });
    expect(m(addOrderEvent).mock.calls[0][0].data.ironed_bedding_sets).toBe(2);
  });

  it('stores no ironing when the count of sets is 0', async () => {
    await submitWashCount({ ...ORDER, needs_ironing: true }, count(2, 0), CLEANER);

    expect(m(updateOrderStatusGuarded).mock.calls[0][3]).toMatchObject({
      ironing_details: null,
      total_cost_ore: 72030,
    });
  });

  it('never prices ironing the customer did not order', async () => {
    await submitWashCount(ORDER, count(2, 3), CLEANER);

    expect(m(updateOrderStatusGuarded).mock.calls[0][3]).toMatchObject({
      ironing_details: null,
      total_cost_ore: 72030,
      cleaner_payout_ore: 50421,
    });
    expect(m(addOrderEvent).mock.calls[0][0].data.ironed_bedding_sets).toBe(0);
  });

  it('records an admin as the actor', async () => {
    await submitWashCount(ORDER, count(2), { role: 'admin', userId: 'admin-1' });

    expect(addOrderEvent).toHaveBeenCalledWith(
      expect.objectContaining({ actor_role: 'admin', actor_user_id: 'admin-1' })
    );
  });

  it('refuses an order that is not picked_up, without writing', async () => {
    for (const status of ['pickup_scheduled', 'ready_to_wash', 'in_cleaning'] as const) {
      const result = await submitWashCount({ ...ORDER, status }, count(2), CLEANER);

      expect(result).toEqual({
        success: false,
        error: 'Vasken kan bare telles opp rett etter henting — last siden på nytt',
      });
    }
    expect(updateOrderStatusGuarded).not.toHaveBeenCalled();
    expect(sendWashCountedEmail).not.toHaveBeenCalled();
  });

  it('validates the wash count', async () => {
    expect(await submitWashCount(ORDER, count(-1), CLEANER)).toEqual({
      success: false,
      error: 'Antall vask kan ikke være negativt',
    });
    expect(await submitWashCount(ORDER, count(0), CLEANER)).toEqual({
      success: false,
      error: 'Du må registrere minst ett vask',
    });
    expect(await submitWashCount(ORDER, count(1.5), CLEANER)).toEqual({
      success: false,
      error: 'Antall vask må være et helt tall',
    });
    expect(await submitWashCount(ORDER, count(MAX_WASH_LOADS_PER_ORDER + 1), CLEANER)).toEqual({
      success: false,
      error: `Du kan registrere maks ${MAX_WASH_LOADS_PER_ORDER} vask på én ordre. Kontakt NooraCare hvis ordren er større.`,
    });
    expect(updateOrderStatusGuarded).not.toHaveBeenCalled();
  });

  it('accepts exactly the per-order maximum', async () => {
    const result = await submitWashCount(ORDER, count(MAX_WASH_LOADS_PER_ORDER), CLEANER);

    expect(result).toEqual({ success: true });
  });

  it('refuses a note over the limit and accepts one at the limit', async () => {
    const tooLong = await submitWashCount(ORDER, count(2, 0, 'a'.repeat(WASH_NOTE_MAX_LENGTH + 1)), CLEANER);

    expect(tooLong).toEqual({ success: false, error: `Notatet kan ha maks ${WASH_NOTE_MAX_LENGTH} tegn` });
    expect(updateOrderStatusGuarded).not.toHaveBeenCalled();

    const atLimit = await submitWashCount(ORDER, count(2, 0, 'a'.repeat(WASH_NOTE_MAX_LENGTH)), CLEANER);

    expect(atLimit).toEqual({ success: true });
  });

  it('refuses a number of sets above the cap without writing', async () => {
    const result = await submitWashCount(
      { ...ORDER, needs_ironing: true },
      count(2, MAX_WASH_LOADS_PER_ORDER + 1),
      CLEANER
    );

    expect(result.success).toBe(false);
    expect(updateOrderStatusGuarded).not.toHaveBeenCalled();
  });

  it('sends nothing when the guarded write does not apply (double tap, lost race)', async () => {
    m(updateOrderStatusGuarded).mockResolvedValue(null);

    const result = await submitWashCount(ORDER, count(2), CLEANER);

    expect(result).toEqual({
      success: false,
      error: 'Kunne ikke lagre opptellingen — last siden på nytt',
    });
    expect(addOrderEvent).not.toHaveBeenCalled();
    expect(sendWashCountedEmail).not.toHaveBeenCalled();
  });

  it('still e-mails the customer when the event could not be stored', async () => {
    m(addOrderEvent).mockResolvedValue(null);

    const result = await submitWashCount(ORDER, count(2), CLEANER);

    expect(result).toEqual({ success: true });
    expect(sendWashCountedEmail).toHaveBeenCalledWith('ord-1', null);
  });
});

describe('submitWashCount — price above the customer estimate', () => {
  // The customer estimated 720,30 kr — exactly the price of 2 washes.
  const ESTIMATED: WashCountOrder = {
    ...ORDER,
    customer_estimate: {
      bags: 2,
      bedding_sets: 0,
      iron_everyday_items: 0,
      iron_formal_items: 0,
      iron_bedding: false,
      estimated_total_ore: 72030,
    },
  };

  it('goes to ready_to_wash when the price equals the estimate', async () => {
    const result = await submitWashCount(ESTIMATED, count(2), CLEANER);

    expect(result).toEqual({ success: true });
    expect(updateOrderStatusGuarded).toHaveBeenCalledWith(
      'ord-1',
      'picked_up',
      'ready_to_wash',
      expect.objectContaining({ total_cost_ore: 72030 })
    );
    expect(sendWashCountedEmail).toHaveBeenCalledWith('ord-1', 'ev-1');
    expect(sendPriceApprovalRequestEmail).not.toHaveBeenCalled();
  });

  it('goes to awaiting_price_approval with the price, and asks the customer instead of «Vasken er talt opp»', async () => {
    const result = await submitWashCount(ESTIMATED, count(3, 0, 'Tre fulle maskiner'), CLEANER);

    expect(result).toEqual({ success: true });
    expect(updateOrderStatusGuarded).toHaveBeenCalledTimes(1);
    expect(updateOrderStatusGuarded).toHaveBeenCalledWith('ord-1', 'picked_up', 'awaiting_price_approval', {
      wash_loads: 3,
      ironing_details: null,
      total_cost_ore: 101930,
      cleaner_payout_ore: 71351,
      pricing_notes: 'Tre fulle maskiner',
      price_calculated_at: expect.any(String),
      promo: null,
    });
    expect(m(addOrderEvent).mock.calls[0][0]).toMatchObject({
      type: 'wash_counted',
      data: { needs_approval: true, note: 'Tre fulle maskiner' },
    });
    expect(sendPriceApprovalRequestEmail).toHaveBeenCalledWith('ord-1', 'ev-1');
    expect(sendWashCountedEmail).not.toHaveBeenCalled();
  });

  it('requires a note when the price is above the estimate, without writing', async () => {
    const result = await submitWashCount(ESTIMATED, count(3, 0, '   '), CLEANER);

    expect(result).toEqual({ success: false, error: PRICE_ABOVE_ESTIMATE_NOTE_ERROR });
    expect(updateOrderStatusGuarded).not.toHaveBeenCalled();
    expect(addOrderEvent).not.toHaveBeenCalled();
    expect(sendPriceApprovalRequestEmail).not.toHaveBeenCalled();
  });

  it('compares the full price, not the price after a promo', async () => {
    const promo = {
      promo_code_id: 'pc-1',
      code: 'HALV',
      discount_type: 'percentage' as const,
      discount_value: 50,
      max_discount_ore: null,
    };

    // 3 washes = 1 019,30 kr; the customer pays 509,65 kr — below the estimate, but the full price is above it.
    await submitWashCount({ ...ESTIMATED, promo }, count(3, 0, 'Tre fulle maskiner'), CLEANER);

    expect(updateOrderStatusGuarded).toHaveBeenCalledWith(
      'ord-1',
      'picked_up',
      'awaiting_price_approval',
      expect.objectContaining({ total_cost_ore: 50965, cleaner_payout_ore: 71351 })
    );
  });

  it('never asks for approval on an order without an estimate', async () => {
    await submitWashCount(ORDER, count(10), CLEANER);

    expect(m(updateOrderStatusGuarded).mock.calls[0][2]).toBe('ready_to_wash');
    expect(sendPriceApprovalRequestEmail).not.toHaveBeenCalled();
  });

  it('lets the cleaner count again after a decline, guarded on price_declined', async () => {
    const declined: WashCountOrder = { ...ESTIMATED, status: 'price_declined' };

    await submitWashCount(declined, count(2), CLEANER);
    await submitWashCount(declined, count(3, 0, 'Fortsatt tre'), CLEANER);

    expect(m(updateOrderStatusGuarded).mock.calls[0].slice(0, 3)).toEqual([
      'ord-1',
      'price_declined',
      'ready_to_wash',
    ]);
    expect(m(updateOrderStatusGuarded).mock.calls[1].slice(0, 3)).toEqual([
      'ord-1',
      'price_declined',
      'awaiting_price_approval',
    ]);
    expect(sendWashCountedEmail).toHaveBeenCalledTimes(1);
    expect(sendPriceApprovalRequestEmail).toHaveBeenCalledTimes(1);
  });

  it('refuses the cleaner while the price waits for the customer', async () => {
    const result = await submitWashCount(
      { ...ESTIMATED, status: 'awaiting_price_approval' },
      count(2),
      CLEANER
    );

    expect(result).toEqual({
      success: false,
      error: 'Prisen venter på svar fra kunden — opptellingen kan ikke endres nå',
    });
    expect(updateOrderStatusGuarded).not.toHaveBeenCalled();
  });

  it('lets an admin count while the price waits for the customer', async () => {
    const result = await submitWashCount(
      { ...ESTIMATED, status: 'awaiting_price_approval' },
      count(2),
      { role: 'admin', userId: 'admin-1' }
    );

    expect(result).toEqual({ success: true });
    expect(m(updateOrderStatusGuarded).mock.calls[0].slice(0, 3)).toEqual([
      'ord-1',
      'awaiting_price_approval',
      'ready_to_wash',
    ]);
  });

  it('still asks the customer when the event could not be stored', async () => {
    m(addOrderEvent).mockResolvedValue(null);

    await submitWashCount(ESTIMATED, count(3, 0, 'Tre fulle maskiner'), CLEANER);

    expect(sendPriceApprovalRequestEmail).toHaveBeenCalledWith('ord-1', null);
  });

  it('sends nothing when the guarded write does not apply', async () => {
    m(updateOrderStatusGuarded).mockResolvedValue(null);

    const result = await submitWashCount(ESTIMATED, count(3, 0, 'Tre fulle maskiner'), CLEANER);

    expect(result.success).toBe(false);
    expect(addOrderEvent).not.toHaveBeenCalled();
    expect(sendPriceApprovalRequestEmail).not.toHaveBeenCalled();
  });
});

describe('startWash', () => {
  it('moves ready_to_wash to in_cleaning and writes no event without damage reports', async () => {
    const result = await startWash('ord-1', CLEANER);

    expect(result).toEqual({ success: true });
    expect(updateOrderStatusGuarded).toHaveBeenCalledWith('ord-1', 'ready_to_wash', 'in_cleaning');
    expect(getDamageReports).toHaveBeenCalledWith('ord-1');
    expect(addOrderEvent).not.toHaveBeenCalled();
  });

  it('writes one damage_documented event with the number of reports', async () => {
    m(getDamageReports).mockResolvedValue([{ id: 'rep-1' }, { id: 'rep-2' }]);

    const result = await startWash('ord-1', CLEANER);

    expect(result).toEqual({ success: true });
    expect(addOrderEvent).toHaveBeenCalledTimes(1);
    expect(addOrderEvent).toHaveBeenCalledWith({
      order_id: 'ord-1',
      type: 'damage_documented',
      actor_role: 'cleaner',
      actor_user_id: 'user-1',
      data: { count: 2 },
    });
  });

  it('still starts the wash when the damage reports cannot be read', async () => {
    m(getDamageReports).mockResolvedValue(null);

    const result = await startWash('ord-1', CLEANER);

    expect(result).toEqual({ success: true });
    expect(addOrderEvent).not.toHaveBeenCalled();
  });

  it('reports an order that is not ready to wash', async () => {
    m(updateOrderStatusGuarded).mockResolvedValue(null);

    const result = await startWash('ord-1', CLEANER);

    expect(result).toEqual({ success: false, error: 'Ordren er ikke klar til vask — last siden på nytt' });
    expect(getDamageReports).not.toHaveBeenCalled();
    expect(addOrderEvent).not.toHaveBeenCalled();
  });
});

describe('startDrying', () => {
  it('moves in_cleaning to in_drying in one guarded write', async () => {
    const result = await startDrying('ord-1');

    expect(result).toEqual({ success: true });
    expect(updateOrderStatusGuarded).toHaveBeenCalledTimes(1);
    expect(updateOrderStatusGuarded).toHaveBeenCalledWith('ord-1', 'in_cleaning', 'in_drying');
  });

  it('reports an order that is not being washed (double tap, lost race)', async () => {
    m(updateOrderStatusGuarded).mockResolvedValue(null);

    const result = await startDrying('ord-1');

    expect(result).toEqual({
      success: false,
      error: 'Tørkingen kan bare startes mens tøyet vaskes — last siden på nytt',
    });
  });

  it('writes no event and sends no e-mail', async () => {
    await startDrying('ord-1');

    expect(addOrderEvent).not.toHaveBeenCalled();
    expect(sendWashCountedEmail).not.toHaveBeenCalled();
  });
});

describe('startIroning', () => {
  it('moves in_drying to in_ironing in one guarded write', async () => {
    const result = await startIroning('ord-1');

    expect(result).toEqual({ success: true });
    expect(updateOrderStatusGuarded).toHaveBeenCalledTimes(1);
    expect(updateOrderStatusGuarded).toHaveBeenCalledWith('ord-1', 'in_drying', 'in_ironing');
  });

  it('reports an order that is not being dried (double tap, lost race)', async () => {
    m(updateOrderStatusGuarded).mockResolvedValue(null);

    const result = await startIroning('ord-1');

    expect(result).toEqual({
      success: false,
      error: 'Strykingen kan bare startes mens tøyet tørkes — last siden på nytt',
    });
  });

  it('writes no event and sends no e-mail', async () => {
    await startIroning('ord-1');

    expect(addOrderEvent).not.toHaveBeenCalled();
    expect(sendWashCountedEmail).not.toHaveBeenCalled();
  });
});
