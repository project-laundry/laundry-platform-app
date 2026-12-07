// TEMP(equipment-check-intro) — delete together with temp-equipment-check-intro.ts.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { Mock } from 'vitest';

vi.mock('@/lib/database/equipment-checks', () => ({
  getCleanersForEquipmentReminder: vi.fn(),
  getLatestEquipmentChecks: vi.fn(),
}));
vi.mock('@/lib/services/staff-emails', () => ({
  sendCleanerEquipmentCheckReminderEmail: vi.fn(),
}));
vi.mock('@/lib/email/send', () => ({
  CUSTOMER_EMAIL_FROM: 'NooraCare <hei@nooracare.no>',
  sendEmail: vi.fn(),
}));

import {
  getCleanersForEquipmentReminder,
  getLatestEquipmentChecks,
} from '@/lib/database/equipment-checks';
import { sendEmail } from '@/lib/email/send';
import { GET } from '@/app/api/cron/equipment-check-reminders/route';
import { buildTempEquipmentCheckIntroEmail } from './temp-equipment-check-intro';

const m = (fn: unknown) => fn as Mock;

vi.spyOn(console, 'error').mockImplementation(() => {});
vi.spyOn(console, 'log').mockImplementation(() => {});

const call = () =>
  GET(
    new Request('https://nooracare.no/api/cron/equipment-check-reminders', {
      headers: { authorization: 'Bearer secret' },
    })
  );

const cleaner = (id: string) => ({
  id,
  has_dryer: false,
  approved_at: null,
  machine_photo_path: null,
  user: { email: `${id}@nooracare.no`, full_name: 'Kari Nordmann' },
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.stubEnv('CRON_SECRET', 'secret');
  vi.stubEnv('RESEND_API_KEY', 're_test');
  vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://nooracare.no');
  m(getCleanersForEquipmentReminder).mockResolvedValue([cleaner('none'), cleaner('fresh')]);
  m(getLatestEquipmentChecks).mockResolvedValue(
    new Map([
      ['fresh', { submitted_at: '2026-12-06T12:00:00Z', rejected_at: null, rejection_reason: null }],
    ])
  );
  m(sendEmail).mockResolvedValue({ ok: true });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe('one-time equipment check intro e-mail', () => {
  it('goes to the cleaner without a check on 7 December 2026', async () => {
    vi.setSystemTime(new Date('2026-12-07T10:00:00Z'));

    const response = await call();

    expect(await response.json()).toEqual({ date: '2026-12-07', sent: 1, failed: 0 });
    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect(m(sendEmail).mock.calls[0][0]).toMatchObject({
      to: ['none@nooracare.no'],
      subject: 'Ny utstyrskontroll – send inn for å få nye oppdrag',
      idempotencyKey: 'equipment-check-intro/none',
    });
  });

  it('is not sent by the scheduled run the day after', async () => {
    vi.setSystemTime(new Date('2026-12-08T07:00:00Z'));

    const response = await call();

    expect(await response.json()).toEqual({ date: '2026-12-08', sent: 0, failed: 0 });
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('counts a failed send', async () => {
    vi.setSystemTime(new Date('2026-12-07T10:00:00Z'));
    m(sendEmail).mockResolvedValue({ ok: false, error: 'boom' });

    const response = await call();

    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({ date: '2026-12-07', sent: 0, failed: 1 });
  });
});

describe('buildTempEquipmentCheckIntroEmail', () => {
  it('explains the check, lists the tasks and links to the check page', () => {
    const email = buildTempEquipmentCheckIntroEmail(
      { fullName: 'Kari Nordmann', hasDryer: false },
      { appUrl: 'https://nooracare.no' }
    );

    expect(email.text).toContain('Hei Kari!');
    expect(email.text).toContain('ingen nye oppdrag');
    expect(email.text).toContain('avløpsfilteret');
    expect(email.text).not.toContain('tørketrommelen');
    expect(email.text).toContain('https://nooracare.no/dashboard/cleaner/equipment-check');
    expect(email.html).toContain('Åpne utstyrskontrollen');
  });
});
