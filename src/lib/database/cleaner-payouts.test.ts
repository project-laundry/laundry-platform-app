import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { Mock } from 'vitest';

vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: vi.fn() }));

import { createAdminClient } from '@/lib/supabase/admin';
import { getCompletedOrdersForPayoutMonth, payoutMonthQueryRange } from './cleaner-payouts';

const m = (fn: unknown) => fn as Mock;

vi.spyOn(console, 'error').mockImplementation(() => {});

// from('orders').select(...).eq(...).gte(...).lt(...).order(...) — order() is the awaited terminal call.
const order = vi.fn();
const chain: Record<string, unknown> = { order };
for (const method of ['select', 'eq', 'gte', 'lt']) {
  chain[method] = vi.fn(() => chain);
}
const from = vi.fn(() => chain);

describe('payoutMonthQueryRange', () => {
  it('pads the UTC month by one day on each side', () => {
    expect(payoutMonthQueryRange('2026-10')).toEqual({
      start: '2026-09-30T00:00:00.000Z',
      end: '2026-11-02T00:00:00.000Z',
    });
  });

  it('rolls December into the next year', () => {
    expect(payoutMonthQueryRange('2026-12')).toEqual({
      start: '2026-11-30T00:00:00.000Z',
      end: '2027-01-02T00:00:00.000Z',
    });
  });
});

describe('getCompletedOrdersForPayoutMonth', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    m(createAdminClient).mockReturnValue({ from });
  });

  it('queries completed orders in the padded range, oldest first', async () => {
    const row = { id: 'ord-1', order_number: 'ABC123', status: 'completed' };
    order.mockResolvedValue({ data: [row], error: null });

    const result = await getCompletedOrdersForPayoutMonth('2026-10');

    expect(result).toEqual([row]);
    expect(from).toHaveBeenCalledWith('orders');
    expect(chain.eq).toHaveBeenCalledWith('status', 'completed');
    expect(chain.gte).toHaveBeenCalledWith('completed_at', '2026-09-30T00:00:00.000Z');
    expect(chain.lt).toHaveBeenCalledWith('completed_at', '2026-11-02T00:00:00.000Z');
    expect(order).toHaveBeenCalledWith('completed_at', { ascending: true });
  });

  it('returns an empty list when nothing was completed', async () => {
    order.mockResolvedValue({ data: [], error: null });

    await expect(getCompletedOrdersForPayoutMonth('2026-10')).resolves.toEqual([]);
  });

  it('reports a failed query as null, never as an empty list', async () => {
    order.mockResolvedValue({ data: null, error: { message: 'boom' } });

    await expect(getCompletedOrdersForPayoutMonth('2026-10')).resolves.toBeNull();
  });
});
