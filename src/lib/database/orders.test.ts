import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { Mock } from 'vitest';

vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: vi.fn() }));

import { createAdminClient } from '@/lib/supabase/admin';
import {
  assignCleanerToPendingOrder,
  declineOrder,
  getOrderByPaymentAgreementId,
  getOrdersDeliveredOn,
  getOrdersForPriceApprovalReminder,
  updateOrderDeliveryDateGuarded,
  updateOrderStatusGuarded,
} from './orders';
import { DELIVERY_DATE_EDITABLE_STATUSES } from '@/lib/utils/order-status';

const m = (fn: unknown) => fn as Mock;

describe('getOrderByPaymentAgreementId', () => {
  // from('orders').select('*').eq('payment_agreement_id', id).order('created_at', {...}).limit(1).maybeSingle()
  const maybeSingle = vi.fn();
  const limit = vi.fn(() => ({ maybeSingle }));
  const order = vi.fn(() => ({ limit }));
  const eq = vi.fn(() => ({ order }));
  const select = vi.fn(() => ({ eq }));

  beforeEach(() => {
    vi.clearAllMocks();
    m(createAdminClient).mockReturnValue({ from: vi.fn(() => ({ select })) });
  });

  it('returns the earliest order carrying the payment agreement id', async () => {
    maybeSingle.mockResolvedValue({ data: { id: 'ord-1', order_number: 'ABC123' }, error: null });

    const result = await getOrderByPaymentAgreementId('pa-1');

    expect(result).toEqual({ id: 'ord-1', order_number: 'ABC123' });
    expect(eq).toHaveBeenCalledWith('payment_agreement_id', 'pa-1');
    expect(order).toHaveBeenCalledWith('created_at', { ascending: true });
    expect(limit).toHaveBeenCalledWith(1);
  });

  it('returns null when the agreement has no order yet', async () => {
    maybeSingle.mockResolvedValue({ data: null, error: null });

    await expect(getOrderByPaymentAgreementId('pa-1')).resolves.toBeNull();
  });

  it('throws on a query error so callers never act blind', async () => {
    maybeSingle.mockResolvedValue({ data: null, error: { message: 'boom' } });

    await expect(getOrderByPaymentAgreementId('pa-1')).rejects.toThrow('Failed to look up orders for payment agreement pa-1');
  });
});

describe('declineOrder', () => {
  // read:  from('orders').select(...).eq('id', id).single()
  // write: from('orders').update({...}).eq('id').eq('cleaner_id').eq('status').select().maybeSingle()
  const single = vi.fn();
  const readEq = vi.fn(() => ({ single }));
  const select = vi.fn(() => ({ eq: readEq }));
  const maybeSingle = vi.fn();
  const writeSelect = vi.fn(() => ({ maybeSingle }));
  const writeEq: Mock = vi.fn(() => ({ eq: writeEq, select: writeSelect }));
  const update = vi.fn(() => ({ eq: writeEq }));

  beforeEach(() => {
    vi.clearAllMocks();
    m(createAdminClient).mockReturnValue({ from: vi.fn(() => ({ select, update })) });
  });

  it('appends the cleaner to the declined list in a write guarded on cleaner and status', async () => {
    single.mockResolvedValue({ data: { declined_by_cleaner_ids: ['cl-0'], cleaner_id: 'cl-1' }, error: null });
    maybeSingle.mockResolvedValue({ data: { id: 'ord-1', status: 'pending_assignment' }, error: null });

    const result = await declineOrder('ord-1', 'cl-1');

    expect(result).toEqual({ id: 'ord-1', status: 'pending_assignment' });
    expect(update).toHaveBeenCalledWith({
      cleaner_id: null,
      status: 'pending_assignment',
      assigned_at: null,
      declined_by_cleaner_ids: ['cl-0', 'cl-1'],
    });
    expect(writeEq).toHaveBeenCalledWith('id', 'ord-1');
    expect(writeEq).toHaveBeenCalledWith('cleaner_id', 'cl-1');
    expect(writeEq).toHaveBeenCalledWith('status', 'pickup_scheduled');
  });

  it('returns null without writing when another cleaner holds the order', async () => {
    single.mockResolvedValue({ data: { declined_by_cleaner_ids: null, cleaner_id: 'cl-2' }, error: null });

    await expect(declineOrder('ord-1', 'cl-1')).resolves.toBeNull();
    expect(update).not.toHaveBeenCalled();
  });

  it('returns null when the guarded write matches no row', async () => {
    single.mockResolvedValue({ data: { declined_by_cleaner_ids: null, cleaner_id: 'cl-1' }, error: null });
    maybeSingle.mockResolvedValue({ data: null, error: null });

    await expect(declineOrder('ord-1', 'cl-1')).resolves.toBeNull();
  });
});

describe('assignCleanerToPendingOrder', () => {
  // from('orders').update({...}).eq('id', id).eq('status', 'pending_assignment').is('cleaner_id', null).select().maybeSingle()
  const maybeSingle = vi.fn();
  const select = vi.fn(() => ({ maybeSingle }));
  const is = vi.fn(() => ({ select }));
  const eqStatus = vi.fn(() => ({ is }));
  const eqId = vi.fn(() => ({ eq: eqStatus }));
  const update = vi.fn(() => ({ eq: eqId }));

  beforeEach(() => {
    vi.clearAllMocks();
    m(createAdminClient).mockReturnValue({ from: vi.fn(() => ({ update })) });
  });

  it('assigns the cleaner only while the order is pending_assignment without a cleaner', async () => {
    maybeSingle.mockResolvedValue({ data: { id: 'ord-1', cleaner_id: 'cl-2' }, error: null });

    const result = await assignCleanerToPendingOrder('ord-1', 'cl-2');

    expect(result).toEqual({ id: 'ord-1', cleaner_id: 'cl-2' });
    expect(update).toHaveBeenCalledWith({
      cleaner_id: 'cl-2',
      status: 'pickup_scheduled',
      assigned_at: expect.any(String),
    });
    expect(eqId).toHaveBeenCalledWith('id', 'ord-1');
    expect(eqStatus).toHaveBeenCalledWith('status', 'pending_assignment');
    expect(is).toHaveBeenCalledWith('cleaner_id', null);
  });

  it('returns null when the order is no longer waiting', async () => {
    maybeSingle.mockResolvedValue({ data: null, error: null });

    await expect(assignCleanerToPendingOrder('ord-1', 'cl-2')).resolves.toBeNull();
  });

  it('returns null on a query error', async () => {
    maybeSingle.mockResolvedValue({ data: null, error: { message: 'boom' } });

    await expect(assignCleanerToPendingOrder('ord-1', 'cl-2')).resolves.toBeNull();
  });
});

describe('updateOrderStatusGuarded', () => {
  // from('orders').update({...}).eq('id', id).eq('status', from).select().maybeSingle()
  const maybeSingle = vi.fn();
  const select = vi.fn(() => ({ maybeSingle }));
  const eqStatus = vi.fn(() => ({ select }));
  const eqId = vi.fn(() => ({ eq: eqStatus }));
  const update = vi.fn(() => ({ eq: eqId }));

  beforeEach(() => {
    vi.clearAllMocks();
    m(createAdminClient).mockReturnValue({ from: vi.fn(() => ({ update })) });
    maybeSingle.mockResolvedValue({ data: { id: 'ord-1' }, error: null });
  });

  it('stamps the timestamp of each new status', async () => {
    await updateOrderStatusGuarded('ord-1', 'picked_up', 'awaiting_price_approval');
    await updateOrderStatusGuarded('ord-1', 'awaiting_price_approval', 'price_declined');
    await updateOrderStatusGuarded('ord-1', 'in_cleaning', 'in_ironing');
    await updateOrderStatusGuarded('ord-1', 'in_cleaning', 'in_drying');

    expect(update).toHaveBeenNthCalledWith(1, {
      status: 'awaiting_price_approval',
      awaiting_price_approval_at: expect.any(String),
    });
    expect(update).toHaveBeenNthCalledWith(2, {
      status: 'price_declined',
      price_declined_at: expect.any(String),
    });
    expect(update).toHaveBeenNthCalledWith(3, {
      status: 'in_ironing',
      in_ironing_at: expect.any(String),
    });
    expect(update).toHaveBeenNthCalledWith(4, {
      status: 'in_drying',
      in_drying_at: expect.any(String),
    });
  });

  it('writes the extra fields in the same guarded update', async () => {
    const result = await updateOrderStatusGuarded('ord-1', 'picked_up', 'ready_to_wash', {
      wash_loads: 3,
      total_cost_ore: 101930,
    });

    expect(result).toEqual({ id: 'ord-1' });
    expect(update).toHaveBeenCalledWith({
      wash_loads: 3,
      total_cost_ore: 101930,
      status: 'ready_to_wash',
      ready_to_wash_at: expect.any(String),
    });
    expect(eqId).toHaveBeenCalledWith('id', 'ord-1');
    expect(eqStatus).toHaveBeenCalledWith('status', 'picked_up');
  });

  it('returns null when the order is no longer in the from-status', async () => {
    maybeSingle.mockResolvedValue({ data: null, error: null });

    await expect(updateOrderStatusGuarded('ord-1', 'picked_up', 'ready_to_wash')).resolves.toBeNull();
  });
});

describe('getOrdersForPriceApprovalReminder', () => {
  // from('orders').select(...).eq('status', 'awaiting_price_approval').order('created_at', {...})
  const order = vi.fn();
  const eq = vi.fn(() => ({ order }));
  const select = vi.fn(() => ({ eq }));

  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    m(createAdminClient).mockReturnValue({ from: vi.fn(() => ({ select })) });
  });

  it('keeps the orders that started waiting before today in the Norwegian calendar', async () => {
    order.mockResolvedValue({
      data: [
        // 23:30 in Oslo on 1 December — yesterday.
        { id: 'ord-1', awaiting_price_approval_at: '2026-12-01T22:30:00.000Z' },
        // 00:30 in Oslo on 2 December — today, although still 1 December in UTC.
        { id: 'ord-2', awaiting_price_approval_at: '2026-12-01T23:30:00.000Z' },
        { id: 'ord-3', awaiting_price_approval_at: '2026-11-28T09:00:00.000Z' },
        { id: 'ord-4', awaiting_price_approval_at: null },
      ],
      error: null,
    });

    const result = await getOrdersForPriceApprovalReminder('2026-12-02');

    expect(result?.map((row) => row.id)).toEqual(['ord-1', 'ord-3']);
    expect(eq).toHaveBeenCalledWith('status', 'awaiting_price_approval');
    expect(order).toHaveBeenCalledWith('created_at', { ascending: true });
  });

  it('returns null when the query fails', async () => {
    order.mockResolvedValue({ data: null, error: { message: 'boom' } });

    await expect(getOrdersForPriceApprovalReminder('2026-12-02')).resolves.toBeNull();
  });
});

describe('getOrdersDeliveredOn', () => {
  // from('orders').select(...).eq('status').eq('returned_unwashed').eq('delivery_date').order(...)
  const order = vi.fn();
  const eq = vi.fn();
  const select = vi.fn(() => ({ eq }));

  beforeEach(() => {
    vi.clearAllMocks();
    eq.mockReturnValue({ eq, order });
    order.mockResolvedValue({ data: [{ id: 'ord-1' }], error: null });
    m(createAdminClient).mockReturnValue({ from: vi.fn(() => ({ select })) });
  });

  it('leaves out orders delivered back unwashed', async () => {
    const result = await getOrdersDeliveredOn('2026-12-01');

    expect(result).toEqual([{ id: 'ord-1' }]);
    expect(eq).toHaveBeenCalledWith('status', 'completed');
    expect(eq).toHaveBeenCalledWith('returned_unwashed', false);
    expect(eq).toHaveBeenCalledWith('delivery_date', '2026-12-01');
  });
});

describe('updateOrderDeliveryDateGuarded', () => {
  // from('orders').update({...}).eq('id').eq('cleaner_id').eq('delivery_date').in('status', [...]).select().maybeSingle()
  const maybeSingle = vi.fn();
  const select = vi.fn(() => ({ maybeSingle }));
  const inStatus = vi.fn(() => ({ select }));
  const eq: Mock = vi.fn(() => ({ eq, in: inStatus }));
  const update = vi.fn(() => ({ eq }));

  beforeEach(() => {
    vi.clearAllMocks();
    m(createAdminClient).mockReturnValue({ from: vi.fn(() => ({ update })) });
  });

  it('writes only the date, guarded on cleaner, previous date and status', async () => {
    maybeSingle.mockResolvedValue({ data: { id: 'ord-1', delivery_date: '2026-12-12' }, error: null });

    const result = await updateOrderDeliveryDateGuarded('ord-1', 'cl-1', '2026-12-10', '2026-12-12');

    expect(result).toEqual({ id: 'ord-1', delivery_date: '2026-12-12' });
    expect(update).toHaveBeenCalledWith({ delivery_date: '2026-12-12' });
    expect(eq).toHaveBeenCalledWith('id', 'ord-1');
    expect(eq).toHaveBeenCalledWith('cleaner_id', 'cl-1');
    expect(eq).toHaveBeenCalledWith('delivery_date', '2026-12-10');
    expect(inStatus).toHaveBeenCalledWith('status', DELIVERY_DATE_EDITABLE_STATUSES);
  });

  it('returns null when no row matched', async () => {
    maybeSingle.mockResolvedValue({ data: null, error: null });

    await expect(
      updateOrderDeliveryDateGuarded('ord-1', 'cl-1', '2026-12-10', '2026-12-12')
    ).resolves.toBeNull();
  });

  it('returns null on a query error', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    maybeSingle.mockResolvedValue({ data: null, error: { message: 'boom' } });

    await expect(
      updateOrderDeliveryDateGuarded('ord-1', 'cl-1', '2026-12-10', '2026-12-12')
    ).resolves.toBeNull();
    consoleError.mockRestore();
  });
});
