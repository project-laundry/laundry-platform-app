import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { Mock } from 'vitest';

const getUser = vi.fn();
vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({ auth: { getUser } })),
}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/lib/database/cleaners', () => ({ getCleanerByUserId: vi.fn(), findAvailableCleaner: vi.fn() }));
vi.mock('@/lib/database/orders', () => ({
  getOrderById: vi.fn(),
  declineOrder: vi.fn(),
  assignCleanerToPendingOrder: vi.fn(),
  updateOrderStatusGuarded: vi.fn(),
  getOrderByIdAndCleanerId: vi.fn(),
  updateOrderDeliveryDateGuarded: vi.fn(),
}));
vi.mock('@/lib/services/staff-emails', () => ({
  sendCleanerNewOrderEmail: vi.fn(),
  sendAdminOrderUnassignedEmail: vi.fn(),
}));
vi.mock('@/lib/payments/vipps/service', () => ({ createChargeForCompletedOrder: vi.fn() }));
vi.mock('@/lib/services/complete-order', () => ({ completeDeliveredOrder: vi.fn() }));
vi.mock('@/lib/services/wash-flow', () => ({
  submitWashCount: vi.fn(),
  startWash: vi.fn(),
  startDrying: vi.fn(),
  startIroning: vi.fn(),
}));
vi.mock('@/lib/services/price-approval', () => ({ returnOrderUnwashed: vi.fn() }));
vi.mock('@/lib/email/admin-mail', () => ({ sendToAdmins: vi.fn() }));
vi.mock('@/lib/services/customer-emails', () => ({
  sendPriceReceiptEmail: vi.fn(),
  sendOrderPickedUpEmail: vi.fn(),
  sendDeliveryDateChangedEmail: vi.fn(),
}));
vi.mock('@/lib/database/order-events', () => ({ addOrderEvent: vi.fn() }));

import { findAvailableCleaner, getCleanerByUserId } from '@/lib/database/cleaners';
import {
  assignCleanerToPendingOrder,
  declineOrder,
  getOrderById,
  getOrderByIdAndCleanerId,
  updateOrderDeliveryDateGuarded,
  updateOrderStatusGuarded,
} from '@/lib/database/orders';
import { sendAdminOrderUnassignedEmail, sendCleanerNewOrderEmail } from '@/lib/services/staff-emails';
import { completeDeliveredOrder } from '@/lib/services/complete-order';
import { createChargeForCompletedOrder } from '@/lib/payments/vipps/service';
import { sendDeliveryDateChangedEmail, sendOrderPickedUpEmail, sendPriceReceiptEmail } from '@/lib/services/customer-emails';
import { addOrderEvent } from '@/lib/database/order-events';
import { sendToAdmins } from '@/lib/email/admin-mail';
import { startDrying, startIroning, startWash, submitWashCount } from '@/lib/services/wash-flow';
import { returnOrderUnwashed } from '@/lib/services/price-approval';
import {
  declineCleanerOrder,
  markOrderPickedUpAction,
  markOrderDeliveredAction,
  markOrderReadyForDelivery,
  returnUnwashedAction,
  startDryingAction,
  startIroningAction,
  startWashAction,
  submitWashCountAction,
  updateDeliveryDateAction,
} from './actions';

const m = (fn: unknown) => fn as Mock;

beforeEach(() => {
  vi.clearAllMocks();
  getUser.mockResolvedValue({ data: { user: { id: 'user-1' } } });
  m(getCleanerByUserId).mockResolvedValue({ id: 'cl-1' });
  m(updateOrderStatusGuarded).mockResolvedValue({ id: 'ord-1' });
  m(completeDeliveredOrder).mockResolvedValue({ success: true });
  m(sendToAdmins).mockResolvedValue({ recipients: 1, sent: 1 });
});

describe('markOrderPickedUpAction', () => {
  it('moves a pickup to picked_up and nothing further', async () => {
    m(getOrderByIdAndCleanerId).mockResolvedValue({
      id: 'ord-1',
      status: 'pickup_scheduled',
      scheduled_date: '2026-10-16',
    });

    const result = await markOrderPickedUpAction('ord-1');

    expect(result).toEqual({ success: true });
    expect(getOrderByIdAndCleanerId).toHaveBeenCalledWith('ord-1', 'cl-1');
    expect(updateOrderStatusGuarded).toHaveBeenCalledWith('ord-1', 'pickup_scheduled', 'picked_up');
    expect(sendOrderPickedUpEmail).toHaveBeenCalledWith('ord-1', { showPickupTime: true });
  });

  it('allows an early pickup (agreed with the customer)', async () => {
    m(getOrderByIdAndCleanerId).mockResolvedValue({
      id: 'ord-1',
      status: 'pickup_scheduled',
      scheduled_date: '2099-01-01',
    });

    const result = await markOrderPickedUpAction('ord-1');

    expect(result).toEqual({ success: true });
  });

  it('rejects an order that is not pickup_scheduled', async () => {
    m(getOrderByIdAndCleanerId).mockResolvedValue({
      id: 'ord-1',
      status: 'picked_up',
      scheduled_date: '2026-10-16',
    });

    const result = await markOrderPickedUpAction('ord-1');

    expect(result).toEqual({ success: false, error: 'Ordren er allerede hentet' });
    expect(updateOrderStatusGuarded).not.toHaveBeenCalled();
    expect(sendOrderPickedUpEmail).not.toHaveBeenCalled();
  });

  it("rejects another cleaner's order", async () => {
    m(getOrderByIdAndCleanerId).mockResolvedValue(null);

    const result = await markOrderPickedUpAction('ord-1');

    expect(result.success).toBe(false);
    expect(updateOrderStatusGuarded).not.toHaveBeenCalled();
    expect(sendOrderPickedUpEmail).not.toHaveBeenCalled();
  });

  it('reports a lost race (guard returned null)', async () => {
    m(getOrderByIdAndCleanerId).mockResolvedValue({
      id: 'ord-1',
      status: 'pickup_scheduled',
      scheduled_date: '2026-10-16',
    });
    m(updateOrderStatusGuarded).mockResolvedValue(null);

    const result = await markOrderPickedUpAction('ord-1');

    expect(result.success).toBe(false);
    expect(sendOrderPickedUpEmail).not.toHaveBeenCalled();
  });

  it('rejects when not logged in', async () => {
    getUser.mockResolvedValue({ data: { user: null } });

    const result = await markOrderPickedUpAction('ord-1');

    expect(result).toEqual({ success: false, error: 'Ikke autentisert' });
  });
});

describe('markOrderDeliveredAction', () => {
  it('completes a ready order from ready_for_delivery', async () => {
    m(getOrderByIdAndCleanerId).mockResolvedValue({ id: 'ord-1', status: 'ready_for_delivery' });

    const result = await markOrderDeliveredAction('ord-1');

    expect(result).toEqual({ success: true });
    expect(completeDeliveredOrder).toHaveBeenCalledWith('ord-1', 'ready_for_delivery');
  });

  it('rejects an order that is not ready yet', async () => {
    m(getOrderByIdAndCleanerId).mockResolvedValue({ id: 'ord-1', status: 'in_cleaning' });

    const result = await markOrderDeliveredAction('ord-1');

    expect(result.success).toBe(false);
    expect(completeDeliveredOrder).not.toHaveBeenCalled();
  });

  it("rejects another cleaner's order", async () => {
    m(getOrderByIdAndCleanerId).mockResolvedValue(null);

    const result = await markOrderDeliveredAction('ord-1');

    expect(result.success).toBe(false);
    expect(completeDeliveredOrder).not.toHaveBeenCalled();
  });

  it('passes through a completion failure', async () => {
    m(getOrderByIdAndCleanerId).mockResolvedValue({ id: 'ord-1', status: 'ready_for_delivery' });
    m(completeDeliveredOrder).mockResolvedValue({
      success: false,
      error: 'Ordren kan ikke fullføres nå — last siden på nytt',
    });

    const result = await markOrderDeliveredAction('ord-1');

    expect(result).toEqual({
      success: false,
      error: 'Ordren kan ikke fullføres nå — last siden på nytt',
    });
  });
});

describe('markOrderReadyForDelivery', () => {
  const PRICED_ORDER = {
    id: 'ord-1',
    order_number: 'NC-1001',
    status: 'in_drying',
    wash_loads: 2,
    total_cost_ore: 50000,
  };

  beforeEach(() => {
    m(getOrderByIdAndCleanerId).mockResolvedValue(PRICED_ORDER);
    m(createChargeForCompletedOrder).mockResolvedValue('pay-1');
  });

  it('moves the order to ready_for_delivery and charges the locked price', async () => {
    const result = await markOrderReadyForDelivery('ord-1');

    expect(result).toEqual({ success: true });
    expect(updateOrderStatusGuarded).toHaveBeenCalledWith('ord-1', 'in_drying', 'ready_for_delivery');
    expect(createChargeForCompletedOrder).toHaveBeenCalledWith('ord-1', 50000, 'NooraCare vask #NC-1001');
    expect(sendPriceReceiptEmail).toHaveBeenCalledWith('ord-1', 'pay-1');
  });

  it('reports chargeFailed when the Vipps charge throws, keeping the transition', async () => {
    m(createChargeForCompletedOrder).mockRejectedValue(new Error('Vipps create charge failed (500): boom'));

    const result = await markOrderReadyForDelivery('ord-1');

    expect(result).toEqual({ success: true, chargeFailed: true });
    expect(updateOrderStatusGuarded).toHaveBeenCalledWith('ord-1', 'in_drying', 'ready_for_delivery');
  });

  it('skips the charge for a 0-total order', async () => {
    m(getOrderByIdAndCleanerId).mockResolvedValue({ ...PRICED_ORDER, total_cost_ore: 0 });

    const result = await markOrderReadyForDelivery('ord-1');

    expect(result).toEqual({ success: true });
    expect(createChargeForCompletedOrder).not.toHaveBeenCalled();
  });

  it('refuses an order that is still being washed, without writing or charging', async () => {
    m(getOrderByIdAndCleanerId).mockResolvedValue({ ...PRICED_ORDER, status: 'in_cleaning' });

    const result = await markOrderReadyForDelivery('ord-1');

    expect(result).toEqual({
      success: false,
      error: 'Tøyet skal tørkes først — start tørkingen før du markerer tøyet som klart',
    });
    expect(updateOrderStatusGuarded).not.toHaveBeenCalled();
    expect(createChargeForCompletedOrder).not.toHaveBeenCalled();
    expect(sendPriceReceiptEmail).not.toHaveBeenCalled();
  });

  it('refuses an order with ironing that is still being dried, without writing or charging', async () => {
    m(getOrderByIdAndCleanerId).mockResolvedValue({ ...PRICED_ORDER, needs_ironing: true });

    const result = await markOrderReadyForDelivery('ord-1');

    expect(result).toEqual({
      success: false,
      error: 'Sengetøyet skal strykes først — start strykingen før du markerer tøyet som klart',
    });
    expect(updateOrderStatusGuarded).not.toHaveBeenCalled();
    expect(createChargeForCompletedOrder).not.toHaveBeenCalled();
    expect(sendPriceReceiptEmail).not.toHaveBeenCalled();
  });

  it('marks an order with ironing ready from in_ironing and charges it', async () => {
    m(getOrderByIdAndCleanerId).mockResolvedValue({
      ...PRICED_ORDER,
      status: 'in_ironing',
      needs_ironing: true,
    });

    const result = await markOrderReadyForDelivery('ord-1');

    expect(result).toEqual({ success: true });
    expect(updateOrderStatusGuarded).toHaveBeenCalledWith('ord-1', 'in_ironing', 'ready_for_delivery');
    expect(createChargeForCompletedOrder).toHaveBeenCalledWith('ord-1', 50000, 'NooraCare vask #NC-1001');
    expect(sendPriceReceiptEmail).toHaveBeenCalledWith('ord-1', 'pay-1');
  });

  it('rejects an order that is not in_cleaning without charging', async () => {
    m(getOrderByIdAndCleanerId).mockResolvedValue({ ...PRICED_ORDER, status: 'ready_for_delivery' });

    const result = await markOrderReadyForDelivery('ord-1');

    expect(result.success).toBe(false);
    expect(updateOrderStatusGuarded).not.toHaveBeenCalled();
    expect(createChargeForCompletedOrder).not.toHaveBeenCalled();
  });
});

describe('submitWashCountAction', () => {
  const PICKED_UP_ORDER = { id: 'ord-1', status: 'picked_up', needs_ironing: false, promo: null };
  const INPUT = { wash_loads: 3, ironed_bedding_sets: 0, note: 'Mye sengetøy' };

  beforeEach(() => {
    m(getOrderByIdAndCleanerId).mockResolvedValue(PICKED_UP_ORDER);
    m(submitWashCount).mockResolvedValue({ success: true });
  });

  it("hands the cleaner's own order and the input to the count service, as the cleaner", async () => {
    const result = await submitWashCountAction('ord-1', INPUT);

    expect(result).toEqual({ success: true });
    expect(getOrderByIdAndCleanerId).toHaveBeenCalledWith('ord-1', 'cl-1');
    expect(submitWashCount).toHaveBeenCalledWith(PICKED_UP_ORDER, INPUT, {
      role: 'cleaner',
      userId: 'user-1',
    });
  });

  it('passes a refusal from the service through', async () => {
    m(submitWashCount).mockResolvedValue({ success: false, error: 'Du må registrere minst ett vask' });

    const result = await submitWashCountAction('ord-1', { ...INPUT, wash_loads: 0 });

    expect(result).toEqual({ success: false, error: 'Du må registrere minst ett vask' });
  });

  it("rejects another cleaner's order", async () => {
    m(getOrderByIdAndCleanerId).mockResolvedValue(null);

    const result = await submitWashCountAction('ord-1', INPUT);

    expect(result).toEqual({ success: false, error: 'Ordre ikke funnet eller ikke tildelt deg' });
    expect(submitWashCount).not.toHaveBeenCalled();
  });

  it('rejects when not logged in', async () => {
    getUser.mockResolvedValue({ data: { user: null } });

    const result = await submitWashCountAction('ord-1', INPUT);

    expect(result).toEqual({ success: false, error: 'Ikke autentisert' });
    expect(submitWashCount).not.toHaveBeenCalled();
  });
});

describe('startWashAction', () => {
  beforeEach(() => {
    m(getOrderByIdAndCleanerId).mockResolvedValue({ id: 'ord-1', status: 'ready_to_wash' });
    m(startWash).mockResolvedValue({ success: true });
  });

  it("starts the wash of the cleaner's own order", async () => {
    const result = await startWashAction('ord-1');

    expect(result).toEqual({ success: true });
    expect(getOrderByIdAndCleanerId).toHaveBeenCalledWith('ord-1', 'cl-1');
    expect(startWash).toHaveBeenCalledWith('ord-1');
  });

  it('passes a refusal from the service through', async () => {
    m(startWash).mockResolvedValue({ success: false, error: 'Ordren er ikke klar til vask — last siden på nytt' });

    const result = await startWashAction('ord-1');

    expect(result).toEqual({ success: false, error: 'Ordren er ikke klar til vask — last siden på nytt' });
  });

  it("rejects another cleaner's order", async () => {
    m(getOrderByIdAndCleanerId).mockResolvedValue(null);

    const result = await startWashAction('ord-1');

    expect(result.success).toBe(false);
    expect(startWash).not.toHaveBeenCalled();
  });
});

describe('startDryingAction', () => {
  beforeEach(() => {
    m(getOrderByIdAndCleanerId).mockResolvedValue({ id: 'ord-1', status: 'in_cleaning' });
    m(startDrying).mockResolvedValue({ success: true });
  });

  it("starts the drying of the cleaner's own order", async () => {
    const result = await startDryingAction('ord-1');

    expect(result).toEqual({ success: true });
    expect(getOrderByIdAndCleanerId).toHaveBeenCalledWith('ord-1', 'cl-1');
    expect(startDrying).toHaveBeenCalledWith('ord-1');
  });

  it('passes a refusal from the service through', async () => {
    m(startDrying).mockResolvedValue({
      success: false,
      error: 'Tørkingen kan bare startes mens tøyet vaskes — last siden på nytt',
    });

    const result = await startDryingAction('ord-1');

    expect(result).toEqual({
      success: false,
      error: 'Tørkingen kan bare startes mens tøyet vaskes — last siden på nytt',
    });
  });

  it("rejects another cleaner's order", async () => {
    m(getOrderByIdAndCleanerId).mockResolvedValue(null);

    const result = await startDryingAction('ord-1');

    expect(result).toEqual({ success: false, error: 'Ordre ikke funnet eller ikke tildelt deg' });
    expect(startDrying).not.toHaveBeenCalled();
  });

  it('rejects when not logged in', async () => {
    getUser.mockResolvedValue({ data: { user: null } });

    const result = await startDryingAction('ord-1');

    expect(result).toEqual({ success: false, error: 'Ikke autentisert' });
    expect(startDrying).not.toHaveBeenCalled();
  });
});

describe('startIroningAction', () => {
  beforeEach(() => {
    m(getOrderByIdAndCleanerId).mockResolvedValue({
      id: 'ord-1',
      status: 'in_drying',
      needs_ironing: true,
    });
    m(startIroning).mockResolvedValue({ success: true });
  });

  it("starts the ironing of the cleaner's own order with ironing", async () => {
    const result = await startIroningAction('ord-1');

    expect(result).toEqual({ success: true });
    expect(getOrderByIdAndCleanerId).toHaveBeenCalledWith('ord-1', 'cl-1');
    expect(startIroning).toHaveBeenCalledWith('ord-1');
  });

  it('refuses an order without ironing', async () => {
    m(getOrderByIdAndCleanerId).mockResolvedValue({
      id: 'ord-1',
      status: 'in_drying',
      needs_ironing: false,
    });

    const result = await startIroningAction('ord-1');

    expect(result).toEqual({ success: false, error: 'Det er ikke bestilt stryking på denne ordren' });
    expect(startIroning).not.toHaveBeenCalled();
  });

  it('passes a refusal from the service through', async () => {
    m(startIroning).mockResolvedValue({
      success: false,
      error: 'Strykingen kan bare startes mens tøyet tørkes — last siden på nytt',
    });

    const result = await startIroningAction('ord-1');

    expect(result).toEqual({
      success: false,
      error: 'Strykingen kan bare startes mens tøyet tørkes — last siden på nytt',
    });
  });

  it("rejects another cleaner's order", async () => {
    m(getOrderByIdAndCleanerId).mockResolvedValue(null);

    const result = await startIroningAction('ord-1');

    expect(result).toEqual({ success: false, error: 'Ordre ikke funnet eller ikke tildelt deg' });
    expect(startIroning).not.toHaveBeenCalled();
  });

  it('rejects when not logged in', async () => {
    getUser.mockResolvedValue({ data: { user: null } });

    const result = await startIroningAction('ord-1');

    expect(result).toEqual({ success: false, error: 'Ikke autentisert' });
    expect(startIroning).not.toHaveBeenCalled();
  });
});

describe('returnUnwashedAction', () => {
  beforeEach(() => {
    m(getOrderByIdAndCleanerId).mockResolvedValue({ id: 'ord-1', status: 'price_declined' });
    m(returnOrderUnwashed).mockResolvedValue({ success: true });
  });

  it("returns the cleaner's own declined order through the service, as the cleaner", async () => {
    const result = await returnUnwashedAction('ord-1');

    expect(result).toEqual({ success: true });
    expect(getOrderByIdAndCleanerId).toHaveBeenCalledWith('ord-1', 'cl-1');
    expect(returnOrderUnwashed).toHaveBeenCalledWith('ord-1', 'price_declined', {
      role: 'cleaner',
      userId: 'user-1',
    });
  });

  it('refuses while the price still waits for the customer, and in every other status', async () => {
    for (const status of ['awaiting_price_approval', 'picked_up', 'ready_to_wash', 'in_cleaning']) {
      m(getOrderByIdAndCleanerId).mockResolvedValue({ id: 'ord-1', status });

      const result = await returnUnwashedAction('ord-1');

      expect(result).toEqual({
        success: false,
        error: 'Tøyet kan bare leveres tilbake uvasket etter at kunden har avslått prisen',
      });
    }
    expect(returnOrderUnwashed).not.toHaveBeenCalled();
  });

  it('passes a refusal from the service through', async () => {
    m(returnOrderUnwashed).mockResolvedValue({
      success: false,
      error: 'Ordren har endret status — last siden på nytt',
    });

    const result = await returnUnwashedAction('ord-1');

    expect(result).toEqual({ success: false, error: 'Ordren har endret status — last siden på nytt' });
  });

  it("rejects another cleaner's order", async () => {
    m(getOrderByIdAndCleanerId).mockResolvedValue(null);

    const result = await returnUnwashedAction('ord-1');

    expect(result).toEqual({ success: false, error: 'Ordre ikke funnet eller ikke tildelt deg' });
    expect(returnOrderUnwashed).not.toHaveBeenCalled();
  });
});

describe('updateDeliveryDateAction', () => {
  // Thursday 10 December 2026, 11:00 in Norway.
  const WASHING_ORDER = {
    id: 'ord-1',
    status: 'in_cleaning',
    cleaner_id: 'cl-1',
    scheduled_date: '2026-12-08',
    delivery_date: '2026-12-10',
  };

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-10T10:00:00Z'));
    m(getOrderByIdAndCleanerId).mockResolvedValue(WASHING_ORDER);
    m(updateOrderDeliveryDateGuarded).mockResolvedValue({ ...WASHING_ORDER, delivery_date: '2026-12-12' });
    m(addOrderEvent).mockResolvedValue({ id: 'ev-1' });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('writes the new date guarded, stores the event as the cleaner and e-mails the customer', async () => {
    const result = await updateDeliveryDateAction('ord-1', '2026-12-12');

    expect(result).toEqual({ success: true });
    expect(getOrderByIdAndCleanerId).toHaveBeenCalledWith('ord-1', 'cl-1');
    expect(updateOrderDeliveryDateGuarded).toHaveBeenCalledWith('ord-1', 'cl-1', '2026-12-10', '2026-12-12');
    expect(addOrderEvent).toHaveBeenCalledWith({
      order_id: 'ord-1',
      type: 'delivery_date_changed',
      actor_role: 'cleaner',
      actor_user_id: 'user-1',
      data: { from: '2026-12-10', to: '2026-12-12' },
    });
    expect(sendDeliveryDateChangedEmail).toHaveBeenCalledWith(
      'ord-1',
      { previousDate: '2026-12-10', newDate: '2026-12-12' },
      'ev-1'
    );
  });

  it('still e-mails the customer when the event could not be stored', async () => {
    m(addOrderEvent).mockResolvedValue(null);

    const result = await updateDeliveryDateAction('ord-1', '2026-12-12');

    expect(result).toEqual({ success: true });
    expect(sendDeliveryDateChangedEmail).toHaveBeenCalledWith(
      'ord-1',
      { previousDate: '2026-12-10', newDate: '2026-12-12' },
      null
    );
  });

  it.each(['picked_up', 'ready_to_wash', 'in_drying', 'in_ironing', 'ready_for_delivery'])(
    'is allowed while the order is %s',
    async (status) => {
      m(getOrderByIdAndCleanerId).mockResolvedValue({ ...WASHING_ORDER, status });

      const result = await updateDeliveryDateAction('ord-1', '2026-12-12');

      expect(result).toEqual({ success: true });
    }
  );

  it.each(['pickup_scheduled', 'out_for_delivery', 'completed', 'cancelled'])(
    'refuses an order that is %s',
    async (status) => {
      m(getOrderByIdAndCleanerId).mockResolvedValue({ ...WASHING_ORDER, status });

      const result = await updateDeliveryDateAction('ord-1', '2026-12-12');

      expect(result).toEqual({
        success: false,
        error: 'Estimert levering kan bare endres fra tøyet er hentet til det er levert',
      });
      expect(updateOrderDeliveryDateGuarded).not.toHaveBeenCalled();
    }
  );

  it('refuses the date the order already has', async () => {
    const result = await updateDeliveryDateAction('ord-1', '2026-12-10');

    expect(result).toEqual({ success: false, error: 'Dette er allerede den estimerte leveringsdatoen' });
    expect(updateOrderDeliveryDateGuarded).not.toHaveBeenCalled();
    expect(sendDeliveryDateChangedEmail).not.toHaveBeenCalled();
  });

  it('refuses a date in the past and a date more than 30 days ahead', async () => {
    await expect(updateDeliveryDateAction('ord-1', '2026-12-09')).resolves.toEqual({
      success: false,
      error: 'Estimert levering kan ikke være tilbake i tid',
    });
    await expect(updateDeliveryDateAction('ord-1', '2027-01-10')).resolves.toEqual({
      success: false,
      error: 'Estimert levering kan ikke være mer enn 30 dager frem i tid',
    });
    // The last allowed day: 10 December + 30 days.
    await expect(updateDeliveryDateAction('ord-1', '2027-01-09')).resolves.toEqual({ success: true });
    expect(updateOrderDeliveryDateGuarded).toHaveBeenCalledTimes(1);
  });

  it('refuses something that is not a date', async () => {
    const result = await updateDeliveryDateAction('ord-1', '12.12.2026');

    expect(result).toEqual({ success: false, error: 'Velg en gyldig dato' });
    expect(updateOrderDeliveryDateGuarded).not.toHaveBeenCalled();
  });

  it('stores no event and sends no e-mail when the guarded write matched no row', async () => {
    m(updateOrderDeliveryDateGuarded).mockResolvedValue(null);

    const result = await updateDeliveryDateAction('ord-1', '2026-12-12');

    expect(result).toEqual({ success: false, error: 'Kunne ikke lagre datoen — last siden på nytt' });
    expect(addOrderEvent).not.toHaveBeenCalled();
    expect(sendDeliveryDateChangedEmail).not.toHaveBeenCalled();
  });

  it("rejects another cleaner's order", async () => {
    m(getOrderByIdAndCleanerId).mockResolvedValue(null);

    const result = await updateDeliveryDateAction('ord-1', '2026-12-12');

    expect(result).toEqual({ success: false, error: 'Ordre ikke funnet eller ikke tildelt deg' });
    expect(updateOrderDeliveryDateGuarded).not.toHaveBeenCalled();
  });

  it('rejects when not logged in', async () => {
    getUser.mockResolvedValue({ data: { user: null } });

    const result = await updateDeliveryDateAction('ord-1', '2026-12-12');

    expect(result).toEqual({ success: false, error: 'Ikke autentisert' });
    expect(updateOrderDeliveryDateGuarded).not.toHaveBeenCalled();
  });
});

describe('declineCleanerOrder', () => {
  // Far-future pickup so the "past pickup date" rule never depends on today's date.
  const DECLINED = {
    id: 'ord-1',
    city: 'Bergen',
    scheduled_date: '2099-01-05',
    declined_by_cleaner_ids: ['cl-0', 'cl-1'],
  };

  beforeEach(() => {
    m(getCleanerByUserId).mockResolvedValue({ id: 'cl-1', display_name: 'Ola Rens' });
    m(getOrderById).mockResolvedValue({ id: 'ord-1', status: 'pickup_scheduled' });
    m(declineOrder).mockResolvedValue(DECLINED);
    m(findAvailableCleaner).mockResolvedValue({ id: 'cl-2', display_name: 'Per Rens' });
    m(assignCleanerToPendingOrder).mockResolvedValue({ id: 'ord-1', cleaner_id: 'cl-2' });
  });

  it('hands the order to the next cleaner, excluding everyone who declined, and e-mails that cleaner', async () => {
    const result = await declineCleanerOrder('ord-1');

    expect(result).toEqual({ success: true });
    expect(declineOrder).toHaveBeenCalledWith('ord-1', 'cl-1');
    expect(findAvailableCleaner).toHaveBeenCalledWith('Bergen', new Date('2099-01-05'), ['cl-0', 'cl-1']);
    expect(assignCleanerToPendingOrder).toHaveBeenCalledWith('ord-1', 'cl-2');
    expect(sendCleanerNewOrderEmail).toHaveBeenCalledWith('ord-1');
    expect(sendAdminOrderUnassignedEmail).not.toHaveBeenCalled();
  });

  it('leaves the order pending and alerts the admins when no other cleaner is available', async () => {
    m(findAvailableCleaner).mockResolvedValue(null);

    const result = await declineCleanerOrder('ord-1');

    expect(result).toEqual({ success: true });
    expect(assignCleanerToPendingOrder).not.toHaveBeenCalled();
    expect(sendCleanerNewOrderEmail).not.toHaveBeenCalled();
    expect(sendAdminOrderUnassignedEmail).toHaveBeenCalledWith('ord-1', 'Ola Rens');
  });

  it('does not look for a cleaner when the pickup date is already past', async () => {
    m(declineOrder).mockResolvedValue({ ...DECLINED, scheduled_date: '2000-01-01' });

    const result = await declineCleanerOrder('ord-1');

    expect(result).toEqual({ success: true });
    expect(findAvailableCleaner).not.toHaveBeenCalled();
    expect(sendAdminOrderUnassignedEmail).toHaveBeenCalledWith('ord-1', 'Ola Rens');
  });

  it('sends no «Nytt oppdrag» when the guarded re-assignment matched no row', async () => {
    m(assignCleanerToPendingOrder).mockResolvedValue(null);

    const result = await declineCleanerOrder('ord-1');

    expect(result).toEqual({ success: true });
    expect(sendCleanerNewOrderEmail).not.toHaveBeenCalled();
    expect(sendAdminOrderUnassignedEmail).toHaveBeenCalledWith('ord-1', 'Ola Rens');
  });

  it('still succeeds and alerts the admins when the matching throws', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    m(findAvailableCleaner).mockRejectedValue(new Error('db down'));

    const result = await declineCleanerOrder('ord-1');

    expect(result).toEqual({ success: true });
    expect(sendAdminOrderUnassignedEmail).toHaveBeenCalledWith('ord-1', 'Ola Rens');
    consoleError.mockRestore();
  });

  it('rejects an order that is no longer pickup_scheduled', async () => {
    m(getOrderById).mockResolvedValue({ id: 'ord-1', status: 'in_cleaning' });

    const result = await declineCleanerOrder('ord-1');

    expect(result).toEqual({ success: false, error: 'Du kan bare avslå oppdraget før det er startet' });
    expect(declineOrder).not.toHaveBeenCalled();
  });

  it('reports a failed decline and sends nothing', async () => {
    m(declineOrder).mockResolvedValue(null);

    const result = await declineCleanerOrder('ord-1');

    expect(result).toEqual({ success: false, error: 'Kunne ikke avslå oppdraget' });
    expect(findAvailableCleaner).not.toHaveBeenCalled();
    expect(sendCleanerNewOrderEmail).not.toHaveBeenCalled();
    expect(sendAdminOrderUnassignedEmail).not.toHaveBeenCalled();
  });
});
