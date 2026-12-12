import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { Mock } from 'vitest';

vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: vi.fn() }));

import { createAdminClient } from '@/lib/supabase/admin';
import { getAvailableOrdersForCleaner } from './orders';
import { todayInOslo } from '@/lib/utils/date';

const m = (fn: unknown) => fn as Mock;

vi.spyOn(console, 'error').mockImplementation(() => {});

describe('getAvailableOrdersForCleaner', () => {
  const order = vi.fn();
  const chain: Record<string, unknown> = { order };
  chain.select = vi.fn(() => chain);
  chain.eq = vi.fn(() => chain);
  chain.is = vi.fn(() => chain);
  chain.ilike = vi.fn(() => chain);
  chain.gte = vi.fn(() => chain);
  const from = vi.fn(() => chain);

  beforeEach(() => {
    vi.clearAllMocks();
    m(createAdminClient).mockReturnValue({ from });
  });

  it('asks for waiting orders in the city from today on, without any customer columns', async () => {
    order.mockResolvedValue({ data: [], error: null });

    await getAvailableOrdersForCleaner('cl-1', 'Bergen');

    expect(from).toHaveBeenCalledWith('orders');
    expect(chain.eq).toHaveBeenCalledWith('status', 'pending_assignment');
    expect(chain.is).toHaveBeenCalledWith('cleaner_id', null);
    expect(chain.ilike).toHaveBeenCalledWith('city', 'Bergen');
    expect(chain.gte).toHaveBeenCalledWith('scheduled_date', todayInOslo());
    const selected = m(chain.select).mock.calls[0][0] as string;
    expect(selected).not.toMatch(/customer:|special_instructions|delivery_instructions/);
  });

  it('leaves out the orders this cleaner gave back, and keeps rows with a NULL list', async () => {
    order.mockResolvedValue({
      data: [
        { id: 'o1', declined_by_cleaner_ids: null },
        { id: 'o2', declined_by_cleaner_ids: ['cl-1'] },
        { id: 'o3', declined_by_cleaner_ids: ['cl-2'] },
      ],
      error: null,
    });

    const result = await getAvailableOrdersForCleaner('cl-1', 'Bergen');

    expect(result?.map((o) => o.id)).toEqual(['o1', 'o3']);
  });

  it('returns null when the read fails', async () => {
    order.mockResolvedValue({ data: null, error: { message: 'boom' } });

    expect(await getAvailableOrdersForCleaner('cl-1', 'Bergen')).toBeNull();
  });
});
