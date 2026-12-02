import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { Mock } from 'vitest';

vi.mock('@/lib/database/orders', () => ({ getOrderById: vi.fn(), updateOrderStatusGuarded: vi.fn() }));
vi.mock('@/lib/database/order-events', () => ({ addOrderEvent: vi.fn() }));
vi.mock('@/lib/services/customer-emails', () => ({ sendReturnedUnwashedEmail: vi.fn() }));
vi.mock('@/lib/services/staff-emails', () => ({
  sendCleanerPriceApprovedEmail: vi.fn(),
  sendCleanerPriceDeclinedEmail: vi.fn(),
}));

import { getOrderById, updateOrderStatusGuarded } from '@/lib/database/orders';
import { addOrderEvent } from '@/lib/database/order-events';
import { sendReturnedUnwashedEmail } from '@/lib/services/customer-emails';
import {
  sendCleanerPriceApprovedEmail,
  sendCleanerPriceDeclinedEmail,
} from '@/lib/services/staff-emails';
import type { PriceDeclineInput } from '@/lib/config/price-approval';
import { approvePrice, declinePrice, returnOrderUnwashed } from './price-approval';

const m = (fn: unknown) => fn as Mock;

const CUSTOMER = { role: 'customer' as const, userId: 'user-1' };
const CLEANER = { role: 'cleaner' as const, userId: 'user-2' };
const ADMIN = { role: 'admin' as const, userId: 'admin-1' };

const RETURN_FIELDS = {
  wash_loads: 0,
  ironing_details: null,
  total_cost_ore: 0,
  cleaner_payout_ore: 0,
  returned_unwashed: true,
  promo: null,
};

beforeEach(() => {
  vi.clearAllMocks();
  m(getOrderById).mockResolvedValue({ id: 'ord-1', promo: null });
  m(updateOrderStatusGuarded).mockResolvedValue({ id: 'ord-1' });
  m(addOrderEvent).mockResolvedValue({ id: 'ev-1' });
});

describe('approvePrice', () => {
  it('moves the order to ready_to_wash, records the approval and e-mails the cleaner', async () => {
    const result = await approvePrice('ord-1', CUSTOMER);

    expect(result).toEqual({ success: true });
    expect(updateOrderStatusGuarded).toHaveBeenCalledTimes(1);
    expect(updateOrderStatusGuarded).toHaveBeenCalledWith('ord-1', 'awaiting_price_approval', 'ready_to_wash');
    expect(addOrderEvent).toHaveBeenCalledWith({
      order_id: 'ord-1',
      type: 'price_approved',
      actor_role: 'customer',
      actor_user_id: 'user-1',
      data: {},
    });
    expect(sendCleanerPriceApprovedEmail).toHaveBeenCalledWith('ord-1', 'ev-1', 'customer');
  });

  it('records an admin approval as the admin', async () => {
    await approvePrice('ord-1', ADMIN);

    expect(addOrderEvent).toHaveBeenCalledWith(
      expect.objectContaining({ actor_role: 'admin', actor_user_id: 'admin-1' })
    );
    expect(sendCleanerPriceApprovedEmail).toHaveBeenCalledWith('ord-1', 'ev-1', 'admin');
  });

  it('does nothing more when the order no longer waits (double tap, lost race)', async () => {
    m(updateOrderStatusGuarded).mockResolvedValue(null);

    const result = await approvePrice('ord-1', CUSTOMER);

    expect(result).toEqual({
      success: false,
      error: 'Prisen venter ikke lenger på svar — last siden på nytt',
    });
    expect(addOrderEvent).not.toHaveBeenCalled();
    expect(sendCleanerPriceApprovedEmail).not.toHaveBeenCalled();
  });

  it('still e-mails the cleaner when the event could not be stored', async () => {
    m(addOrderEvent).mockResolvedValue(null);

    await approvePrice('ord-1', CUSTOMER);

    expect(sendCleanerPriceApprovedEmail).toHaveBeenCalledWith('ord-1', null, 'customer');
  });
});

describe('declinePrice', () => {
  it('«other»: moves the order to price_declined with the trimmed text and e-mails the cleaner', async () => {
    const result = await declinePrice('ord-1', { choice: 'other', message: '  Vask bare to maskiner  ' }, CUSTOMER);

    expect(result).toEqual({ success: true });
    expect(updateOrderStatusGuarded).toHaveBeenCalledTimes(1);
    expect(updateOrderStatusGuarded).toHaveBeenCalledWith('ord-1', 'awaiting_price_approval', 'price_declined');
    expect(addOrderEvent).toHaveBeenCalledWith({
      order_id: 'ord-1',
      type: 'price_declined',
      actor_role: 'customer',
      actor_user_id: 'user-1',
      data: { choice: 'other', message: 'Vask bare to maskiner' },
    });
    expect(sendCleanerPriceDeclinedEmail).toHaveBeenCalledWith('ord-1', 'ev-1', {
      choice: 'other',
      message: 'Vask bare to maskiner',
    });
    expect(sendReturnedUnwashedEmail).not.toHaveBeenCalled();
  });

  it('«other» without a text is refused without writing', async () => {
    const result = await declinePrice('ord-1', { choice: 'other', message: '   ' }, CUSTOMER);

    expect(result).toEqual({ success: false, error: 'Skriv hva du ønsker' });
    expect(updateOrderStatusGuarded).not.toHaveBeenCalled();
  });

  it('an unknown choice is refused without writing', async () => {
    const result = await declinePrice(
      'ord-1',
      { choice: 'approve', message: '' } as unknown as PriceDeclineInput,
      CUSTOMER
    );

    expect(result).toEqual({ success: false, error: 'Velg hva du vil gjøre' });
    expect(updateOrderStatusGuarded).not.toHaveBeenCalled();
  });

  it('«return»: one write to ready_for_delivery with 0 kr, a price_declined event and an e-mail to the cleaner only', async () => {
    const result = await declinePrice('ord-1', { choice: 'return', message: '' }, CUSTOMER);

    expect(result).toEqual({ success: true });
    expect(updateOrderStatusGuarded).toHaveBeenCalledTimes(1);
    expect(updateOrderStatusGuarded).toHaveBeenCalledWith(
      'ord-1',
      'awaiting_price_approval',
      'ready_for_delivery',
      RETURN_FIELDS
    );
    expect(addOrderEvent).toHaveBeenCalledTimes(1);
    expect(addOrderEvent).toHaveBeenCalledWith({
      order_id: 'ord-1',
      type: 'price_declined',
      actor_role: 'customer',
      actor_user_id: 'user-1',
      data: { choice: 'return', message: null },
    });
    expect(sendCleanerPriceDeclinedEmail).toHaveBeenCalledWith('ord-1', 'ev-1', {
      choice: 'return',
      message: null,
    });
    expect(sendReturnedUnwashedEmail).not.toHaveBeenCalled();
  });

  it('reports an order that no longer waits', async () => {
    m(updateOrderStatusGuarded).mockResolvedValue(null);

    const result = await declinePrice('ord-1', { choice: 'other', message: 'Noe annet' }, CUSTOMER);

    expect(result).toEqual({
      success: false,
      error: 'Prisen venter ikke lenger på svar — last siden på nytt',
    });
    expect(addOrderEvent).not.toHaveBeenCalled();
    expect(sendCleanerPriceDeclinedEmail).not.toHaveBeenCalled();
  });
});

describe('returnOrderUnwashed', () => {
  it('by the cleaner: returned_unwashed event and the customer e-mail, nothing to the cleaner', async () => {
    const result = await returnOrderUnwashed('ord-1', 'price_declined', CLEANER);

    expect(result).toEqual({ success: true });
    expect(updateOrderStatusGuarded).toHaveBeenCalledWith(
      'ord-1',
      'price_declined',
      'ready_for_delivery',
      RETURN_FIELDS
    );
    expect(addOrderEvent).toHaveBeenCalledWith({
      order_id: 'ord-1',
      type: 'returned_unwashed',
      actor_role: 'cleaner',
      actor_user_id: 'user-2',
      data: {},
    });
    expect(sendReturnedUnwashedEmail).toHaveBeenCalledWith('ord-1');
    expect(sendCleanerPriceDeclinedEmail).not.toHaveBeenCalled();
  });

  it('by an admin, also while the price still waits for the customer', async () => {
    await returnOrderUnwashed('ord-1', 'awaiting_price_approval', ADMIN);

    expect(m(updateOrderStatusGuarded).mock.calls[0].slice(0, 3)).toEqual([
      'ord-1',
      'awaiting_price_approval',
      'ready_for_delivery',
    ]);
    expect(addOrderEvent).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'returned_unwashed', actor_role: 'admin', actor_user_id: 'admin-1' })
    );
    expect(sendReturnedUnwashedEmail).toHaveBeenCalledWith('ord-1');
    // The cleaner did not do this themselves, so they are told too.
    expect(m(sendCleanerPriceDeclinedEmail).mock.calls[0][0]).toBe('ord-1');
    expect(m(sendCleanerPriceDeclinedEmail).mock.calls[0][2]).toEqual({ choice: 'return', message: null });
  });

  it('keeps the promo on the order with a discount of 0', async () => {
    const promo = {
      promo_code_id: 'pc-1',
      code: 'HALV',
      discount_type: 'percentage',
      discount_value: 50,
      max_discount_ore: null,
      discount_ore: 50965,
    };
    m(getOrderById).mockResolvedValue({ id: 'ord-1', promo });

    await returnOrderUnwashed('ord-1', 'price_declined', CLEANER);

    expect(m(updateOrderStatusGuarded).mock.calls[0][3]).toEqual({
      ...RETURN_FIELDS,
      promo: { ...promo, discount_ore: 0 },
    });
  });

  it('errors when the order does not exist, without writing', async () => {
    m(getOrderById).mockResolvedValue(null);

    const result = await returnOrderUnwashed('ord-x', 'price_declined', CLEANER);

    expect(result).toEqual({ success: false, error: 'Ordren ble ikke funnet' });
    expect(updateOrderStatusGuarded).not.toHaveBeenCalled();
  });

  it('sends nothing when the guarded write does not apply', async () => {
    m(updateOrderStatusGuarded).mockResolvedValue(null);

    const result = await returnOrderUnwashed('ord-1', 'price_declined', CLEANER);

    expect(result).toEqual({ success: false, error: 'Ordren har endret status — last siden på nytt' });
    expect(addOrderEvent).not.toHaveBeenCalled();
    expect(sendReturnedUnwashedEmail).not.toHaveBeenCalled();
  });
});
