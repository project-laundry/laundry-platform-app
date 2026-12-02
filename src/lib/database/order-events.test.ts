import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { Mock } from 'vitest';

vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: vi.fn() }));

import { createAdminClient } from '@/lib/supabase/admin';
import { addOrderEvent, getOrderEvents } from './order-events';

const m = (fn: unknown) => fn as Mock;

vi.spyOn(console, 'error').mockImplementation(() => {});

const EVENT = {
  order_id: 'ord-1',
  type: 'price_overridden' as const,
  actor_role: 'admin' as const,
  actor_user_id: 'admin-1',
  data: { wash_loads: 2, ironed_bedding_sets: 0, total_cost_ore: 72030, note: null },
};

describe('addOrderEvent', () => {
  // from('order_events').insert({...}).select().single()
  const single = vi.fn();
  const select = vi.fn(() => ({ single }));
  const insert = vi.fn(() => ({ select }));
  const from = vi.fn(() => ({ insert }));

  beforeEach(() => {
    vi.clearAllMocks();
    m(createAdminClient).mockReturnValue({ from });
  });

  it('stores the event and returns the row', async () => {
    const row = { id: 'ev-1', ...EVENT, created_at: '2026-12-02T10:00:00.000Z' };
    single.mockResolvedValue({ data: row, error: null });

    const result = await addOrderEvent(EVENT);

    expect(result).toEqual(row);
    expect(from).toHaveBeenCalledWith('order_events');
    expect(insert).toHaveBeenCalledWith(EVENT);
  });

  it('returns null when the write fails', async () => {
    single.mockResolvedValue({ data: null, error: { message: 'boom' } });

    await expect(addOrderEvent(EVENT)).resolves.toBeNull();
  });

  it('never throws', async () => {
    single.mockRejectedValue(new Error('network'));

    await expect(addOrderEvent(EVENT)).resolves.toBeNull();
  });
});

describe('getOrderEvents', () => {
  // from('order_events').select('*').eq('order_id', id).order('created_at', { ascending: true })
  const order = vi.fn();
  const eq = vi.fn(() => ({ order }));
  const select = vi.fn(() => ({ eq }));
  const from = vi.fn(() => ({ select }));

  beforeEach(() => {
    vi.clearAllMocks();
    m(createAdminClient).mockReturnValue({ from });
  });

  it('reads the feed of one order, oldest first', async () => {
    const rows = [{ id: 'ev-1' }, { id: 'ev-2' }];
    order.mockResolvedValue({ data: rows, error: null });

    const result = await getOrderEvents('ord-1');

    expect(result).toEqual(rows);
    expect(eq).toHaveBeenCalledWith('order_id', 'ord-1');
    expect(order).toHaveBeenCalledWith('created_at', { ascending: true });
  });

  it('returns null — not an empty feed — when the read fails', async () => {
    order.mockResolvedValue({ data: null, error: { message: 'boom' } });

    await expect(getOrderEvents('ord-1')).resolves.toBeNull();
  });

  it('never throws', async () => {
    order.mockRejectedValue(new Error('network'));

    await expect(getOrderEvents('ord-1')).resolves.toBeNull();
  });
});
