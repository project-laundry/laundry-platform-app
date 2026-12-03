import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { Mock } from 'vitest';

vi.mock('@/lib/database/equipment-checks', () => ({
  getCleanersForEquipmentReminder: vi.fn(),
  getLatestEquipmentChecks: vi.fn(),
}));
vi.mock('@/lib/services/staff-emails', () => ({
  sendCleanerEquipmentCheckReminderEmail: vi.fn(),
}));

import {
  getCleanersForEquipmentReminder,
  getLatestEquipmentChecks,
} from '@/lib/database/equipment-checks';
import { sendCleanerEquipmentCheckReminderEmail } from '@/lib/services/staff-emails';
import { GET } from './route';

const m = (fn: unknown) => fn as Mock;

vi.spyOn(console, 'error').mockImplementation(() => {});
vi.spyOn(console, 'log').mockImplementation(() => {});

const URL_ = 'https://nooracare.no/api/cron/equipment-check-reminders';
const call = (authorization?: string) =>
  GET(new Request(URL_, { headers: authorization ? { authorization } : {} }));

const cleaner = (id: string) => ({
  id,
  has_dryer: false,
  approved_at: null,
  machine_photo_path: null,
  user: { email: `${id}@nooracare.no`, full_name: id },
});
const submitted = (iso: string) => ({ submitted_at: iso, rejected_at: null, rejection_reason: null });

beforeEach(() => {
  vi.clearAllMocks();
  // Saturday 12 December 2026, 08:00 in Oslo — the moment the cron fires.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-12T07:00:00Z'));
  vi.stubEnv('CRON_SECRET', 'secret');
  vi.stubEnv('RESEND_API_KEY', 're_test');
  vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://nooracare.no');
  m(getCleanersForEquipmentReminder).mockResolvedValue([
    cleaner('soon'),
    cleaner('due'),
    cleaner('fresh'),
    cleaner('none'),
  ]);
  m(getLatestEquipmentChecks).mockResolvedValue(
    new Map([
      ['soon', submitted('2026-12-01T12:00:00Z')], // expires 15 December
      ['due', submitted('2026-11-28T12:00:00Z')], // expires 12 December (today)
      ['fresh', submitted('2026-12-10T12:00:00Z')], // expires 24 December
    ])
  );
  m(sendCleanerEquipmentCheckReminderEmail).mockResolvedValue(true);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe('GET /api/cron/equipment-check-reminders', () => {
  it('answers 401 without the cron secret and sends nothing', async () => {
    expect((await call()).status).toBe(401);
    expect((await call('Bearer wrong')).status).toBe(401);
    expect(getCleanersForEquipmentReminder).not.toHaveBeenCalled();
  });

  it('answers 500 when the Resend key or the app URL is missing', async () => {
    vi.stubEnv('RESEND_API_KEY', '');
    expect((await call('Bearer secret')).status).toBe(500);
    expect(getCleanersForEquipmentReminder).not.toHaveBeenCalled();
  });

  it('reminds the cleaners whose check expires in three days or today, and nobody else', async () => {
    const res = await call('Bearer secret');

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ date: '2026-12-12', sent: 2, failed: 0 });
    expect(m(sendCleanerEquipmentCheckReminderEmail).mock.calls.map(([c, kind, due]) => [c.id, kind, due])).toEqual([
      ['soon', 'soon', '2026-12-15'],
      ['due', 'due', '2026-12-12'],
    ]);
  });

  it('answers 500 when the cleaners or the checks cannot be loaded', async () => {
    m(getLatestEquipmentChecks).mockResolvedValue(null);
    expect((await call('Bearer secret')).status).toBe(500);

    m(getCleanersForEquipmentReminder).mockResolvedValue(null);
    expect((await call('Bearer secret')).status).toBe(500);

    expect(sendCleanerEquipmentCheckReminderEmail).not.toHaveBeenCalled();
  });

  it('answers 502 with the counts when a send failed, and still sends the rest', async () => {
    m(sendCleanerEquipmentCheckReminderEmail).mockResolvedValueOnce(false).mockResolvedValueOnce(true);

    const res = await call('Bearer secret');

    expect(res.status).toBe(502);
    await expect(res.json()).resolves.toEqual({ date: '2026-12-12', sent: 1, failed: 1 });
  });
});
