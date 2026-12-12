import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { Mock } from 'vitest';

vi.mock('@/lib/database/orders', () => ({
  getOrderForCustomerEmail: vi.fn(),
  getActiveOrdersBySubscriptionId: vi.fn(),
}));
vi.mock('@/lib/database/evaluations', () => ({ needsFullEvaluation: vi.fn() }));
vi.mock('@/lib/database/payments', () => ({ getPaymentById: vi.fn(), getPaymentsByOrderId: vi.fn() }));
vi.mock('@/lib/email/send', () => ({
  sendEmail: vi.fn(),
  CUSTOMER_EMAIL_FROM: 'NooraCare <no-reply@nooracare.no>',
}));

import { getOrderForCustomerEmail } from '@/lib/database/orders';
import { sendEmail } from '@/lib/email/send';
import { sendCleanerWithdrewEmail } from './customer-emails';

const m = (fn: unknown) => fn as Mock;

vi.spyOn(console, 'error').mockImplementation(() => {});
vi.spyOn(console, 'log').mockImplementation(() => {});

// The real builder runs (lib/email/customer-emails.ts is pure), so the order
// carries the fields it reads.
const ORDER = {
  id: 'ord-1',
  order_number: 'ABC123',
  status: 'pending_assignment',
  scheduled_date: '2099-01-05',
  street: 'Storgata 1',
  postal_code: '5003',
  city: 'Bergen',
  declined_by_cleaner_ids: ['cl-1'],
  customer: { email_preferences: {}, user: { email: 'kunde@nooracare.no', full_name: 'Kari Kunde' } },
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://nooracare.no');
  m(getOrderForCustomerEmail).mockResolvedValue(ORDER);
  m(sendEmail).mockResolvedValue({ ok: true });
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('sendCleanerWithdrewEmail', () => {
  it('e-mails the customer, keyed on the order and the number of give-backs', async () => {
    await sendCleanerWithdrewEmail('ord-1');

    expect(sendEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: ['kunde@nooracare.no'],
        subject: 'Renseren kan ikke ta oppdraget – bestilling #ABC123',
        idempotencyKey: 'cleaner-withdrew/ord-1/1',
      })
    );
  });

  it('sends nothing when another cleaner already took the order', async () => {
    m(getOrderForCustomerEmail).mockResolvedValue({ ...ORDER, status: 'pickup_scheduled' });

    await sendCleanerWithdrewEmail('ord-1');

    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('sends nothing for a past pickup date or an unknown order, and never throws', async () => {
    m(getOrderForCustomerEmail).mockResolvedValue({ ...ORDER, scheduled_date: '2000-01-01' });
    await sendCleanerWithdrewEmail('ord-1');

    m(getOrderForCustomerEmail).mockResolvedValue(null);
    await sendCleanerWithdrewEmail('ord-x');

    m(getOrderForCustomerEmail).mockRejectedValue(new Error('db down'));
    await expect(sendCleanerWithdrewEmail('ord-1')).resolves.toBeUndefined();

    expect(sendEmail).not.toHaveBeenCalled();
  });
});
