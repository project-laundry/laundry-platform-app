import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { Mock } from 'vitest';

vi.mock('@/lib/database/orders', () => ({ getOrdersWaitingForCleaner: vi.fn() }));
vi.mock('@/lib/database/users', () => ({ getUsersByRole: vi.fn() }));

import { getOrdersWaitingForCleaner } from '@/lib/database/orders';
import { getUsersByRole } from '@/lib/database/users';
import { GET } from './route';

const m = (fn: unknown) => fn as Mock;

vi.spyOn(console, 'error').mockImplementation(() => {});
vi.spyOn(console, 'log').mockImplementation(() => {});

const URL_ = 'https://nooracare.no/api/cron/unmatched-orders';
const call = (authorization?: string) =>
  GET(new Request(URL_, { headers: authorization ? { authorization } : {} }));

/** Pickup long past → always reported. */
const OVERDUE = {
  id: 'ord-1',
  order_number: 'ABC123',
  city: 'Bergen',
  scheduled_date: '2000-01-01',
  created_at: '1999-12-30T10:00:00.000Z',
};
/** Placed just now, pickup far ahead → never reported. */
const FRESH = {
  id: 'ord-2',
  order_number: 'DEF456',
  city: 'Bergen',
  scheduled_date: '2099-01-05',
  created_at: new Date().toISOString(),
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('CRON_SECRET', 'secret');
  vi.stubEnv('RESEND_API_KEY', 're_test');
  vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://nooracare.no');
  vi.stubEnv('ADMIN_DIGEST_FROM', '');
  m(getOrdersWaitingForCleaner).mockResolvedValue([OVERDUE, FRESH]);
  m(getUsersByRole).mockResolvedValue([
    { id: 'u1', email: 'a@nooracare.no', role: 'admin', deleted_at: null },
    { id: 'u2', email: 'gone@nooracare.no', role: 'admin', deleted_at: '2026-01-01T00:00:00.000Z' },
    { id: 'u3', email: 'b@nooracare.no', role: 'admin', deleted_at: null },
  ]);
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, status: 200, text: async () => '' }));
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('GET /api/cron/unmatched-orders', () => {
  it('answers 401 without the cron secret and sends nothing', async () => {
    expect((await call()).status).toBe(401);
    expect((await call('Bearer wrong')).status).toBe(401);
    expect(fetch).not.toHaveBeenCalled();
    expect(getOrdersWaitingForCleaner).not.toHaveBeenCalled();
  });

  it('answers 500 when the Resend key is missing or the orders cannot be read', async () => {
    vi.stubEnv('RESEND_API_KEY', '');
    expect((await call('Bearer secret')).status).toBe(500);

    vi.stubEnv('RESEND_API_KEY', 're_test');
    m(getOrdersWaitingForCleaner).mockResolvedValue(null);
    expect((await call('Bearer secret')).status).toBe(500);

    expect(fetch).not.toHaveBeenCalled();
  });

  it('e-mails every non-deleted admin the orders that have waited too long', async () => {
    const res = await call('Bearer secret');

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ date: expect.any(String), orders: 1, sent: 2 });
    expect(fetch).toHaveBeenCalledTimes(2);
    const body = JSON.parse((m(fetch).mock.calls[0][1] as { body: string }).body);
    expect(body.subject).toBe('1 oppdrag uten renser');
    expect(body.text).toContain('#ABC123');
    expect(body.text).not.toContain('#DEF456');
  });

  it('sends nothing when no order qualifies', async () => {
    m(getOrdersWaitingForCleaner).mockResolvedValue([FRESH]);

    const res = await call('Bearer secret');

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ date: expect.any(String), orders: 0, sent: 0 });
    expect(fetch).not.toHaveBeenCalled();
  });
});
