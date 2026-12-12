import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { Mock } from 'vitest';

vi.mock('@/lib/database/orders', () => ({ getOrderForStaffEmail: vi.fn() }));
vi.mock('@/lib/database/cleaners', () => ({ getCleanerWithUserById: vi.fn(), getAvailableCleanersForCity: vi.fn() }));
vi.mock('@/lib/database/users', () => ({ getUsersByRole: vi.fn() }));
vi.mock('@/lib/database/equipment-checks', () => ({ getEquipmentCheckById: vi.fn() }));
vi.mock('@/lib/email/send', () => ({
  sendEmail: vi.fn(),
  CUSTOMER_EMAIL_FROM: 'NooraCare <no-reply@nooracare.no>',
}));
vi.mock('@/lib/email/staff-emails', () => ({
  buildCleanerNewOrderEmail: vi.fn(() => ({ subject: 'Nytt oppdrag', text: 'tekst', html: '<p>html</p>' })),
  buildCleanerEquipmentCheckReminderEmail: vi.fn(() => ({ subject: 'Utstyrskontroll', text: 'tekst', html: '<p>html</p>' })),
  buildCleanerEquipmentCheckRejectedEmail: vi.fn(() => ({ subject: 'Avvist', text: 'tekst', html: '<p>html</p>' })),
  buildAdminNewCleanerEmail: vi.fn(() => ({ subject: 'Ny renser', text: 'tekst' })),
  buildAdminNewOrderEmail: vi.fn(() => ({ subject: 'Ny ordre', text: 'tekst' })),
  buildAdminOrderUnassignedEmail: vi.fn(() => ({ subject: 'Venter', text: 'tekst' })),
  buildCleanerPickupRescheduledEmail: vi.fn(() => ({ subject: 'Ny hentedato', text: 'tekst', html: '<p>html</p>' })),
  buildCleanerNewMissionEmail: vi.fn(() => ({ subject: 'Ledig oppdrag', text: 'tekst', html: '<p>html</p>' })),
  buildCleanerPriceApprovedEmail: vi.fn(() => ({ subject: 'Godkjent', text: 'tekst', html: '<p>html</p>' })),
  buildCleanerPriceDeclinedEmail: vi.fn(() => ({ subject: 'Avslått', text: 'tekst', html: '<p>html</p>' })),
}));

import { getOrderForStaffEmail } from '@/lib/database/orders';
import { getAvailableCleanersForCity, getCleanerWithUserById } from '@/lib/database/cleaners';
import { getUsersByRole } from '@/lib/database/users';
import { getEquipmentCheckById } from '@/lib/database/equipment-checks';
import { sendEmail } from '@/lib/email/send';
import {
  buildAdminNewCleanerEmail,
  buildAdminNewOrderEmail,
  buildAdminOrderUnassignedEmail,
  buildCleanerNewMissionEmail,
  buildCleanerNewOrderEmail,
  buildCleanerPickupRescheduledEmail,
  buildCleanerPriceApprovedEmail,
  buildCleanerPriceDeclinedEmail,
} from '@/lib/email/staff-emails';
import {
  sendAdminNewCleanerEmail,
  sendAdminNewOrderEmail,
  sendAdminOrderUnassignedEmail,
  sendCleanerEquipmentCheckRejectedEmail,
  sendCleanerEquipmentCheckReminderEmail,
  sendCleanerNewOrderEmail,
  sendCleanersNewMissionEmail,
  sendCleanerPickupRescheduledEmails,
  sendCleanerPriceApprovedEmail,
  sendCleanerPriceDeclinedEmail,
} from './staff-emails';

const m = (fn: unknown) => fn as Mock;

vi.spyOn(console, 'error').mockImplementation(() => {});
vi.spyOn(console, 'log').mockImplementation(() => {});

const ORDER = {
  id: 'ord-1',
  status: 'pickup_scheduled',
  cleaner_id: 'cl-1',
  assigned_at: '2026-10-20T10:00:00.000Z',
  declined_by_cleaner_ids: null,
  cleaner: { display_name: 'Ola Rens', user: { email: 'ola@example.com', full_name: 'Ola Hansen' } },
};

const PENDING_ORDER = {
  ...ORDER,
  status: 'pending_assignment',
  cleaner_id: null,
  assigned_at: null,
  declined_by_cleaner_ids: ['cl-1', 'cl-2'],
  cleaner: null,
};

const ADMINS = [
  { id: 'adm-1', email: 'admin1@example.com', deleted_at: null },
  { id: 'adm-0', email: 'gone@example.com', deleted_at: '2026-01-01T00:00:00.000Z' },
  { id: 'adm-2', email: 'admin2@example.com', deleted_at: null },
];

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://nooracare.no');
  vi.stubEnv('ADMIN_DIGEST_FROM', '');
  m(getOrderForStaffEmail).mockResolvedValue(ORDER);
  m(getUsersByRole).mockResolvedValue(ADMINS);
  m(sendEmail).mockResolvedValue({ ok: true });
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('sendCleanerNewOrderEmail', () => {
  it('sends «Nytt oppdrag» to the cleaner, keyed on order, cleaner and assignment time', async () => {
    await sendCleanerNewOrderEmail('ord-1');

    expect(getOrderForStaffEmail).toHaveBeenCalledWith('ord-1');
    expect(buildCleanerNewOrderEmail).toHaveBeenCalledWith(ORDER, { appUrl: 'https://nooracare.no' });
    expect(sendEmail).toHaveBeenCalledWith({
      from: 'NooraCare <no-reply@nooracare.no>',
      to: ['ola@example.com'],
      replyTo: ['post@nooracare.no'],
      subject: 'Nytt oppdrag',
      text: 'tekst',
      html: '<p>html</p>',
      idempotencyKey: 'cleaner-new-order/ord-1/cl-1/2026-10-20T10:00:00.000Z',
    });
  });

  it('uses a new key for a later assignment of the same cleaner', async () => {
    m(getOrderForStaffEmail).mockResolvedValue({ ...ORDER, assigned_at: '2026-10-20T15:30:00.000Z' });

    await sendCleanerNewOrderEmail('ord-1');

    expect(sendEmail).toHaveBeenCalledWith(
      expect.objectContaining({ idempotencyKey: 'cleaner-new-order/ord-1/cl-1/2026-10-20T15:30:00.000Z' })
    );
  });

  it('sends nothing when the order has no cleaner', async () => {
    m(getOrderForStaffEmail).mockResolvedValue(PENDING_ORDER);

    await sendCleanerNewOrderEmail('ord-1');

    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('sends nothing when the order is no longer pickup_scheduled', async () => {
    m(getOrderForStaffEmail).mockResolvedValue({ ...ORDER, status: 'cancelled' });

    await sendCleanerNewOrderEmail('ord-1');

    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('sends nothing when the order is not found', async () => {
    m(getOrderForStaffEmail).mockResolvedValue(null);

    await sendCleanerNewOrderEmail('ord-x');

    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('sends nothing when NEXT_PUBLIC_APP_URL is missing', async () => {
    vi.stubEnv('NEXT_PUBLIC_APP_URL', '');

    await sendCleanerNewOrderEmail('ord-1');

    expect(getOrderForStaffEmail).not.toHaveBeenCalled();
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('never throws when the database helper rejects', async () => {
    m(getOrderForStaffEmail).mockRejectedValue(new Error('db down'));

    await expect(sendCleanerNewOrderEmail('ord-1')).resolves.toBeUndefined();
  });

  it('never throws when the send is rejected', async () => {
    m(sendEmail).mockResolvedValue({ ok: false, error: 'Resend responded 500' });

    await expect(sendCleanerNewOrderEmail('ord-1')).resolves.toBeUndefined();
  });
});

describe('sendCleanersNewMissionEmail', () => {
  // Far-future pickup so the "past pickup date" rule never depends on today.
  const WAITING = { ...PENDING_ORDER, city: 'Bergen', scheduled_date: '2099-01-05' };
  const cleanerRow = (id: string, email: string, fullName: string) => ({
    id,
    user: { email, full_name: fullName },
  });

  beforeEach(() => {
    m(getOrderForStaffEmail).mockResolvedValue(WAITING);
    m(getAvailableCleanersForCity).mockResolvedValue([
      cleanerRow('cl-1', 'ola@nooracare.no', 'Ola Hansen'),
      cleanerRow('cl-3', 'per@nooracare.no', 'Per Olsen'),
      cleanerRow('cl-4', 'eva@nooracare.no', 'Eva Lie'),
    ]);
  });

  it('e-mails every cleaner in the city except those who gave the order back, one key each', async () => {
    await sendCleanersNewMissionEmail('ord-1');

    expect(getAvailableCleanersForCity).toHaveBeenCalledWith('Bergen');
    expect(sendEmail).toHaveBeenCalledTimes(2);
    expect(buildCleanerNewMissionEmail).toHaveBeenCalledWith(
      WAITING,
      { cleanerFullName: 'Per Olsen' },
      { appUrl: 'https://nooracare.no' }
    );
    expect(sendEmail).toHaveBeenNthCalledWith(1, {
      from: 'NooraCare <no-reply@nooracare.no>',
      to: ['per@nooracare.no'],
      replyTo: ['post@nooracare.no'],
      subject: 'Ledig oppdrag',
      text: 'tekst',
      html: '<p>html</p>',
      idempotencyKey: 'cleaner-new-mission/ord-1/2/cl-3',
    });
    expect(sendEmail).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ to: ['eva@nooracare.no'], idempotencyKey: 'cleaner-new-mission/ord-1/2/cl-4' })
    );
  });

  it('keeps going when one send is rejected', async () => {
    m(sendEmail).mockResolvedValueOnce({ ok: false, error: 'Resend responded 500' });

    await sendCleanersNewMissionEmail('ord-1');

    expect(sendEmail).toHaveBeenCalledTimes(2);
  });

  it('sends nothing when the order has a cleaner, a past pickup date, or is not found', async () => {
    m(getOrderForStaffEmail).mockResolvedValue(ORDER);
    await sendCleanersNewMissionEmail('ord-1');

    m(getOrderForStaffEmail).mockResolvedValue({ ...WAITING, scheduled_date: '2000-01-01' });
    await sendCleanersNewMissionEmail('ord-1');

    m(getOrderForStaffEmail).mockResolvedValue(null);
    await sendCleanersNewMissionEmail('ord-x');

    expect(getAvailableCleanersForCity).not.toHaveBeenCalled();
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('never throws when loading the cleaners rejects', async () => {
    m(getAvailableCleanersForCity).mockRejectedValue(new Error('db down'));

    await expect(sendCleanersNewMissionEmail('ord-1')).resolves.toBeUndefined();
  });
});

describe('sendAdminNewOrderEmail', () => {
  it('sends one plain-text e-mail to every non-deleted admin, keyed on the order', async () => {
    await sendAdminNewOrderEmail('ord-1');

    expect(getUsersByRole).toHaveBeenCalledWith('admin');
    expect(buildAdminNewOrderEmail).toHaveBeenCalledWith(ORDER, { appUrl: 'https://nooracare.no' });
    // One message per admin, each with its own idempotency key.
    expect(sendEmail).toHaveBeenCalledTimes(2);
    expect(sendEmail).toHaveBeenCalledWith({
      from: 'NooraCare <varsel@nooracare.no>',
      to: ['admin1@example.com'],
      subject: 'Ny ordre',
      text: 'tekst',
      idempotencyKey: 'admin-new-order/ord-1/adm-1',
    });
    expect(sendEmail).toHaveBeenCalledWith({
      from: 'NooraCare <varsel@nooracare.no>',
      to: ['admin2@example.com'],
      subject: 'Ny ordre',
      text: 'tekst',
      idempotencyKey: 'admin-new-order/ord-1/adm-2',
    });
  });

  it('uses ADMIN_DIGEST_FROM as the sender when it is set', async () => {
    vi.stubEnv('ADMIN_DIGEST_FROM', 'Drift <drift@nooracare.no>');

    await sendAdminNewOrderEmail('ord-1');

    expect(sendEmail).toHaveBeenCalledWith(expect.objectContaining({ from: 'Drift <drift@nooracare.no>' }));
  });

  it('sends nothing when there are no admins', async () => {
    m(getUsersByRole).mockResolvedValue([]);

    await sendAdminNewOrderEmail('ord-1');

    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('sends nothing when the order is not found', async () => {
    m(getOrderForStaffEmail).mockResolvedValue(null);

    await sendAdminNewOrderEmail('ord-x');

    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('never throws when loading the admins rejects', async () => {
    m(getUsersByRole).mockRejectedValue(new Error('db down'));

    await expect(sendAdminNewOrderEmail('ord-1')).resolves.toBeUndefined();
  });
});

describe('sendAdminOrderUnassignedEmail', () => {
  beforeEach(() => {
    m(getOrderForStaffEmail).mockResolvedValue(PENDING_ORDER);
  });

  it('alerts every admin, keyed on the order and the number of declines', async () => {
    await sendAdminOrderUnassignedEmail('ord-1', 'Ola Rens');

    expect(buildAdminOrderUnassignedEmail).toHaveBeenCalledWith(
      PENDING_ORDER,
      { declinedByName: 'Ola Rens' },
      { appUrl: 'https://nooracare.no' }
    );
    expect(sendEmail).toHaveBeenCalledWith({
      from: 'NooraCare <varsel@nooracare.no>',
      to: ['admin2@example.com'],
      subject: 'Venter',
      text: 'tekst',
      idempotencyKey: 'admin-order-unassigned/ord-1/2/adm-2',
    });
  });

  it('sends nothing when the order is no longer pending_assignment', async () => {
    m(getOrderForStaffEmail).mockResolvedValue(ORDER);

    await sendAdminOrderUnassignedEmail('ord-1', 'Ola Rens');

    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('never throws when the database helper rejects', async () => {
    m(getOrderForStaffEmail).mockRejectedValue(new Error('db down'));

    await expect(sendAdminOrderUnassignedEmail('ord-1', 'Ola Rens')).resolves.toBeUndefined();
  });
});

describe('sendCleanerPickupRescheduledEmails', () => {
  /** The order row as the action read it BEFORE the write (held by cl-1). */
  const BEFORE = {
    scheduled_date: '2026-10-22',
    cleaner_id: 'cl-1',
    updated_at: '2026-10-20T10:00:00+00:00',
  };
  /** The order as re-read AFTER the write: new date, still held by cl-1. */
  const MOVED_ORDER = { ...ORDER, order_number: 'ABC123', scheduled_date: '2026-10-24' };
  /** The order as re-read AFTER the write: new date, now held by cl-2. */
  const REASSIGNED_ORDER = {
    ...MOVED_ORDER,
    cleaner_id: 'cl-2',
    assigned_at: '2026-10-21T08:00:00.000Z',
    cleaner: { display_name: 'Per Rens', user: { email: 'per@example.com', full_name: 'Per Olsen' } },
  };

  beforeEach(() => {
    m(getOrderForStaffEmail).mockResolvedValue(MOVED_ORDER);
    m(getCleanerWithUserById).mockResolvedValue({
      id: 'cl-1',
      user: { email: 'ola@example.com', full_name: 'Ola Hansen' },
    });
  });

  it('sends «Ny hentedato» to the cleaner who keeps the order, keyed on the changed row version', async () => {
    await sendCleanerPickupRescheduledEmails('ord-1', BEFORE);

    expect(getOrderForStaffEmail).toHaveBeenCalledWith('ord-1');
    expect(buildCleanerPickupRescheduledEmail).toHaveBeenCalledWith(
      MOVED_ORDER,
      { previousPickupDate: '2026-10-22' },
      { appUrl: 'https://nooracare.no' }
    );
    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect(sendEmail).toHaveBeenCalledWith({
      from: 'NooraCare <no-reply@nooracare.no>',
      to: ['ola@example.com'],
      replyTo: ['post@nooracare.no'],
      subject: 'Ny hentedato',
      text: 'tekst',
      html: '<p>html</p>',
      idempotencyKey: 'cleaner-pickup-rescheduled/ord-1/cl-1/2026-10-20T10:00:00+00:00',
    });
    expect(getCleanerWithUserById).not.toHaveBeenCalled();
    expect(buildCleanerNewOrderEmail).not.toHaveBeenCalled();
  });

  it('uses a new key for every change, so A → B → A is never swallowed', async () => {
    await sendCleanerPickupRescheduledEmails('ord-1', BEFORE);
    await sendCleanerPickupRescheduledEmails('ord-1', { ...BEFORE, updated_at: '2026-10-20T11:00:00+00:00' });

    const keys = m(sendEmail).mock.calls.map(([message]) => message.idempotencyKey);
    expect(keys).toEqual([
      'cleaner-pickup-rescheduled/ord-1/cl-1/2026-10-20T10:00:00+00:00',
      'cleaner-pickup-rescheduled/ord-1/cl-1/2026-10-20T11:00:00+00:00',
    ]);
  });

  it('sends nothing when another cleaner holds the order now', async () => {
    m(getOrderForStaffEmail).mockResolvedValue(REASSIGNED_ORDER);

    await sendCleanerPickupRescheduledEmails('ord-1', BEFORE);

    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('sends nothing when no cleaner held the order before the change', async () => {
    await sendCleanerPickupRescheduledEmails('ord-1', { ...BEFORE, cleaner_id: null });

    expect(getOrderForStaffEmail).not.toHaveBeenCalled();
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('sends nothing when the date did not change', async () => {
    await sendCleanerPickupRescheduledEmails('ord-1', { ...BEFORE, scheduled_date: '2026-10-24' });

    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('sends nothing when the order is no longer pickup_scheduled', async () => {
    m(getOrderForStaffEmail).mockResolvedValue({ ...MOVED_ORDER, status: 'cancelled' });

    await sendCleanerPickupRescheduledEmails('ord-1', BEFORE);

    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('sends nothing when the order is not found', async () => {
    m(getOrderForStaffEmail).mockResolvedValue(null);

    await sendCleanerPickupRescheduledEmails('ord-x', BEFORE);

    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('sends nothing when NEXT_PUBLIC_APP_URL is missing', async () => {
    vi.stubEnv('NEXT_PUBLIC_APP_URL', '');

    await sendCleanerPickupRescheduledEmails('ord-1', BEFORE);

    expect(getOrderForStaffEmail).not.toHaveBeenCalled();
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('never throws when the database helper rejects', async () => {
    m(getOrderForStaffEmail).mockRejectedValue(new Error('db down'));

    await expect(sendCleanerPickupRescheduledEmails('ord-1', BEFORE)).resolves.toBeUndefined();
  });

  it('never throws when the send is rejected', async () => {
    m(sendEmail).mockResolvedValue({ ok: false, error: 'Resend responded 500' });

    await expect(sendCleanerPickupRescheduledEmails('ord-1', BEFORE)).resolves.toBeUndefined();
  });
});

describe('sendAdminNewCleanerEmail', () => {
  const CLEANER = {
    id: 'cl-9',
    display_name: 'Kari Vask',
    base_city: 'Bergen',
    business_type: 'individual',
    tax_id: '01819000553',
    user: { full_name: 'Kari Nordmann', email: 'kari@example.com' },
  };

  beforeEach(() => {
    m(getCleanerWithUserById).mockResolvedValue(CLEANER);
  });

  it('sends one e-mail per active admin, keyed on the cleaner, without sensitive fields', async () => {
    await sendAdminNewCleanerEmail('cl-9');

    expect(getCleanerWithUserById).toHaveBeenCalledWith('cl-9');
    expect(buildAdminNewCleanerEmail).toHaveBeenCalledWith(
      {
        id: 'cl-9',
        display_name: 'Kari Vask',
        full_name: 'Kari Nordmann',
        base_city: 'Bergen',
        business_type: 'individual',
      },
      { appUrl: 'https://nooracare.no' }
    );
    expect(sendEmail).toHaveBeenCalledTimes(2);
    expect(sendEmail).toHaveBeenCalledWith({
      from: 'NooraCare <varsel@nooracare.no>',
      to: ['admin1@example.com'],
      subject: 'Ny renser',
      text: 'tekst',
      idempotencyKey: 'admin-new-cleaner/cl-9/adm-1',
    });
  });

  it('sends nothing when the cleaner is not found', async () => {
    m(getCleanerWithUserById).mockResolvedValue(null);

    await sendAdminNewCleanerEmail('cl-x');

    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('never throws when loading the cleaner rejects', async () => {
    m(getCleanerWithUserById).mockRejectedValue(new Error('db down'));

    await expect(sendAdminNewCleanerEmail('cl-9')).resolves.toBeUndefined();
  });
});

describe('sendCleanerPriceApprovedEmail', () => {
  it("e-mails the order's cleaner, keyed on the price_approved event", async () => {
    await sendCleanerPriceApprovedEmail('ord-1', 'ev-1', 'customer');

    expect(getOrderForStaffEmail).toHaveBeenCalledWith('ord-1');
    expect(buildCleanerPriceApprovedEmail).toHaveBeenCalledWith(ORDER, 'customer', {
      appUrl: 'https://nooracare.no',
    });
    expect(sendEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: ['ola@example.com'],
        subject: 'Godkjent',
        idempotencyKey: 'price-approved/ev-1',
      })
    );
  });

  it('falls back to the order id when the event could not be stored', async () => {
    await sendCleanerPriceApprovedEmail('ord-1', null, 'admin');

    expect(sendEmail).toHaveBeenCalledWith(
      expect.objectContaining({ idempotencyKey: 'price-approved/order-ord-1' })
    );
  });

  it('sends nothing for an order without a cleaner or an unknown order, and never throws', async () => {
    m(getOrderForStaffEmail).mockResolvedValue(PENDING_ORDER);
    await sendCleanerPriceApprovedEmail('ord-1', 'ev-1', 'customer');

    m(getOrderForStaffEmail).mockResolvedValue(null);
    await sendCleanerPriceApprovedEmail('ord-x', 'ev-1', 'customer');

    m(getOrderForStaffEmail).mockRejectedValue(new Error('db down'));
    await expect(sendCleanerPriceApprovedEmail('ord-1', 'ev-1', 'customer')).resolves.toBeUndefined();

    expect(sendEmail).not.toHaveBeenCalled();
  });
});

describe('sendCleanerPriceDeclinedEmail', () => {
  const DECLINE = { choice: 'other' as const, message: 'Vask bare to maskiner' };

  it("e-mails the order's cleaner, keyed on the price_declined event", async () => {
    await sendCleanerPriceDeclinedEmail('ord-1', 'ev-2', DECLINE);

    expect(buildCleanerPriceDeclinedEmail).toHaveBeenCalledWith(ORDER, DECLINE, {
      appUrl: 'https://nooracare.no',
    });
    expect(sendEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: ['ola@example.com'],
        subject: 'Avslått',
        idempotencyKey: 'price-declined/ev-2',
      })
    );
  });

  it('falls back to the order id when the event could not be stored', async () => {
    await sendCleanerPriceDeclinedEmail('ord-1', null, { choice: 'return', message: null });

    expect(sendEmail).toHaveBeenCalledWith(
      expect.objectContaining({ idempotencyKey: 'price-declined/order-ord-1' })
    );
  });

  it('sends nothing for an order without a cleaner', async () => {
    m(getOrderForStaffEmail).mockResolvedValue(PENDING_ORDER);

    await sendCleanerPriceDeclinedEmail('ord-1', 'ev-2', DECLINE);

    expect(sendEmail).not.toHaveBeenCalled();
  });
});

describe('equipment check e-mails', () => {
  const CLEANER = {
    id: 'cl-1',
    has_dryer: false,
    approved_at: null,
    machine_photo_path: null,
    user: { email: 'ola@nooracare.no', full_name: 'Ola Nordmann' },
  };

  beforeEach(() => {
    m(sendEmail).mockResolvedValue({ ok: true });
  });

  it('sends the reminder keyed on kind, cleaner and expiry day, and reports the outcome', async () => {
    expect(await sendCleanerEquipmentCheckReminderEmail(CLEANER, 'soon', '2026-12-15')).toBe(true);
    expect(sendEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: ['ola@nooracare.no'],
        idempotencyKey: 'equipment-check-soon/cl-1/2026-12-15',
      })
    );

    m(sendEmail).mockResolvedValue({ ok: false, error: 'boom' });
    expect(await sendCleanerEquipmentCheckReminderEmail(CLEANER, 'due', '2026-12-15')).toBe(false);
  });

  it('sends the rejected e-mail to the cleaner of the check, keyed on the check id', async () => {
    m(getEquipmentCheckById).mockResolvedValue({
      id: 'chk-1',
      cleaner_id: 'cl-1',
      rejected_at: '2026-12-02T10:00:00.000Z',
      rejection_reason: 'Uskarpt bilde',
    });
    m(getCleanerWithUserById).mockResolvedValue({
      id: 'cl-1',
      user: { email: 'ola@nooracare.no', full_name: 'Ola Nordmann' },
    });

    await sendCleanerEquipmentCheckRejectedEmail('chk-1');

    expect(sendEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: ['ola@nooracare.no'],
        idempotencyKey: 'equipment-check-rejected/chk-1',
      })
    );
  });

  it('sends nothing for a check that is not rejected', async () => {
    m(getEquipmentCheckById).mockResolvedValue({ id: 'chk-1', cleaner_id: 'cl-1', rejected_at: null, rejection_reason: null });

    await sendCleanerEquipmentCheckRejectedEmail('chk-1');

    expect(sendEmail).not.toHaveBeenCalled();
  });
});
