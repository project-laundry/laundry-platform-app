import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { Mock } from 'vitest';

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/lib/auth/require-role', () => ({ assertRole: vi.fn() }));
vi.mock('@/lib/database/orders', () => ({
  getOrderById: vi.fn(),
  assignCleanerToOrder: vi.fn(),
  updateOrderAdminFields: vi.fn(),
  updateOrderStatusGuarded: vi.fn(),
  updateOrderPricingByAdmin: vi.fn(),
  updateOrderAdminNotes: vi.fn(),
}));
vi.mock('@/lib/services/complete-order', () => ({ completeDeliveredOrder: vi.fn() }));
vi.mock('@/lib/services/ready-order', () => ({ markOrderReadyAndCharge: vi.fn() }));
vi.mock('@/lib/services/wash-flow', () => ({ submitWashCount: vi.fn(), startWash: vi.fn() }));
vi.mock('@/lib/services/price-approval', () => ({ approvePrice: vi.fn(), returnOrderUnwashed: vi.fn() }));
vi.mock('@/lib/database/order-events', () => ({ addOrderEvent: vi.fn() }));
vi.mock('@/lib/services/customer-emails', () => ({
  sendCleanerConfirmedEmail: vi.fn(),
  sendPriceReceiptEmail: vi.fn(),
  sendOrderPickedUpEmail: vi.fn(),
  sendOrderCancelledEmail: vi.fn(),
  sendPickupRescheduledEmail: vi.fn(),
}));
vi.mock('@/lib/services/staff-emails', () => ({
  sendCleanerNewOrderEmail: vi.fn(),
  sendCleanerPickupRescheduledEmails: vi.fn(),
}));
vi.mock('@/lib/services/order-generation', () => ({ checkAndGenerateNextOrders: vi.fn() }));
vi.mock('@/lib/database/cleaners', () => ({ getAvailableCleanersForCity: vi.fn() }));
vi.mock('@/lib/database/payments', () => ({ getPaymentsByOrderId: vi.fn() }));
vi.mock('@/lib/database/payment-agreements', () => ({ getPaymentAgreementById: vi.fn() }));
vi.mock('@/lib/database/subscriptions', () => ({ getSubscriptionById: vi.fn() }));
vi.mock('@/lib/payments/vipps/service', () => ({
  createChargeForCompletedOrder: vi.fn(),
  stopVippsAgreementForOneTimeOrder: vi.fn(),
}));
vi.mock('@/lib/maps/geocoding', () => ({ geocodeAddress: vi.fn() }));

import { revalidatePath } from 'next/cache';
import { assertRole } from '@/lib/auth/require-role';
import {
  getOrderById,
  assignCleanerToOrder,
  updateOrderAdminFields,
  updateOrderStatusGuarded,
  updateOrderPricingByAdmin,
  updateOrderAdminNotes,
} from '@/lib/database/orders';
import { completeDeliveredOrder } from '@/lib/services/complete-order';
import { markOrderReadyAndCharge } from '@/lib/services/ready-order';
import { startWash, submitWashCount } from '@/lib/services/wash-flow';
import { approvePrice, returnOrderUnwashed } from '@/lib/services/price-approval';
import { addOrderEvent } from '@/lib/database/order-events';
import {
  sendCleanerConfirmedEmail,
  sendOrderCancelledEmail,
  sendOrderPickedUpEmail,
  sendPickupRescheduledEmail,
  sendPriceReceiptEmail,
} from '@/lib/services/customer-emails';
import {
  sendCleanerNewOrderEmail,
  sendCleanerPickupRescheduledEmails,
} from '@/lib/services/staff-emails';
import { checkAndGenerateNextOrders } from '@/lib/services/order-generation';
import { getAvailableCleanersForCity } from '@/lib/database/cleaners';
import { getPaymentsByOrderId } from '@/lib/database/payments';
import { getPaymentAgreementById } from '@/lib/database/payment-agreements';
import { getSubscriptionById } from '@/lib/database/subscriptions';
import {
  createChargeForCompletedOrder,
  stopVippsAgreementForOneTimeOrder,
} from '@/lib/payments/vipps/service';
import { geocodeAddress } from '@/lib/maps/geocoding';
import {
  assignCleanerAction,
  updateOrderDetailsAction,
  adminMarkPickedUpAction,
  adminSubmitWashCountAction,
  adminStartWashAction,
  adminApprovePriceAction,
  adminReturnUnwashedAction,
  adminMarkDeliveredAction,
  retryChargeAction,
  cancelOrderAdminAction,
  overrideOrderPriceAction,
  adminMarkReadyAction,
  updateAdminNotesAction,
  type UpdateOrderDetailsInput,
} from './actions';

const m = (fn: unknown) => fn as Mock;

const ORDER = {
  id: 'ord-1',
  status: 'pending_assignment',
  city: 'Bergen',
  cleaner_id: null,
};

function happyPathMocks() {
  m(assertRole).mockResolvedValue({ auth: { authUserId: 'admin-1' }, error: null });
  m(getOrderById).mockResolvedValue(ORDER);
  m(getAvailableCleanersForCity).mockResolvedValue([
    { id: 'cl-1', display_name: 'Ola Hansen' },
    { id: 'cl-2', display_name: 'Per Rens' },
  ]);
  m(assignCleanerToOrder).mockResolvedValue({ id: 'ord-1' });
}

beforeEach(() => {
  vi.clearAllMocks();
  happyPathMocks();
});

describe('assignCleanerAction', () => {
  it('rejects when the caller is not an admin', async () => {
    m(assertRole).mockResolvedValue({ auth: null, error: 'Ingen tilgang' });

    const result = await assignCleanerAction('ord-1', 'cl-1');

    expect(result).toEqual({ success: false, error: 'Ingen tilgang' });
    expect(assignCleanerToOrder).not.toHaveBeenCalled();
  });

  it('errors when the order does not exist', async () => {
    m(getOrderById).mockResolvedValue(null);

    const result = await assignCleanerAction('ord-x', 'cl-1');

    expect(result).toEqual({ success: false, error: 'Ordren ble ikke funnet' });
  });

  it('rejects orders that are already picked up', async () => {
    m(getOrderById).mockResolvedValue({ ...ORDER, status: 'picked_up' });

    const result = await assignCleanerAction('ord-1', 'cl-1');

    expect(result.success).toBe(false);
    expect(assignCleanerToOrder).not.toHaveBeenCalled();
  });

  it('allows reassignment of a pickup_scheduled order', async () => {
    m(getOrderById).mockResolvedValue({ ...ORDER, status: 'pickup_scheduled', cleaner_id: 'cl-2' });

    const result = await assignCleanerAction('ord-1', 'cl-1');

    expect(result).toEqual({ success: true });
    expect(assignCleanerToOrder).toHaveBeenCalledWith('ord-1', 'cl-1');
    expect(sendCleanerConfirmedEmail).not.toHaveBeenCalled();
  });

  it('rejects reassigning to the cleaner who already has the order', async () => {
    m(getOrderById).mockResolvedValue({ ...ORDER, status: 'pickup_scheduled', cleaner_id: 'cl-1' });

    const result = await assignCleanerAction('ord-1', 'cl-1');

    expect(result.success).toBe(false);
    expect(assignCleanerToOrder).not.toHaveBeenCalled();
  });

  it('rejects a cleaner who is not available in the order city', async () => {
    const result = await assignCleanerAction('ord-1', 'cl-other-city');

    expect(result).toEqual({
      success: false,
      error: 'Renseren er ikke tilgjengelig i denne byen',
    });
    expect(getAvailableCleanersForCity).toHaveBeenCalledWith('Bergen');
    expect(assignCleanerToOrder).not.toHaveBeenCalled();
  });

  it('assigns and revalidates on success', async () => {
    const result = await assignCleanerAction('ord-1', 'cl-1');

    expect(result).toEqual({ success: true });
    expect(assignCleanerToOrder).toHaveBeenCalledWith('ord-1', 'cl-1');
    expect(revalidatePath).toHaveBeenCalledWith('/admin/orders');
    expect(revalidatePath).toHaveBeenCalledWith('/admin/orders/ord-1');
  });

  it('errors when the assignment write fails', async () => {
    m(assignCleanerToOrder).mockResolvedValue(null);

    const result = await assignCleanerAction('ord-1', 'cl-1');

    expect(result).toEqual({ success: false, error: 'Kunne ikke tildele renser' });
    expect(revalidatePath).not.toHaveBeenCalled();
    expect(sendCleanerConfirmedEmail).not.toHaveBeenCalled();
  });

  it('e-mails the customer that a cleaner is confirmed when the order was pending_assignment', async () => {
    const result = await assignCleanerAction('ord-1', 'cl-1');

    expect(result).toEqual({ success: true });
    expect(sendCleanerConfirmedEmail).toHaveBeenCalledTimes(1);
    expect(sendCleanerConfirmedEmail).toHaveBeenCalledWith('ord-1', 'Ola Hansen');
  });

  it('e-mails the newly assigned cleaner «Nytt oppdrag» on a first assignment', async () => {
    const result = await assignCleanerAction('ord-1', 'cl-1');

    expect(result).toEqual({ success: true });
    expect(sendCleanerNewOrderEmail).toHaveBeenCalledTimes(1);
    expect(sendCleanerNewOrderEmail).toHaveBeenCalledWith('ord-1');
  });

  it('e-mails the new cleaner on a re-assignment, and still tells the customer nothing', async () => {
    m(getOrderById).mockResolvedValue({ ...ORDER, status: 'pickup_scheduled', cleaner_id: 'cl-2' });

    const result = await assignCleanerAction('ord-1', 'cl-1');

    expect(result).toEqual({ success: true });
    expect(sendCleanerNewOrderEmail).toHaveBeenCalledWith('ord-1');
    expect(sendCleanerConfirmedEmail).not.toHaveBeenCalled();
  });

  it('sends no «Nytt oppdrag» when the assignment write fails', async () => {
    m(assignCleanerToOrder).mockResolvedValue(null);

    const result = await assignCleanerAction('ord-1', 'cl-1');

    expect(result.success).toBe(false);
    expect(sendCleanerNewOrderEmail).not.toHaveBeenCalled();
  });
});

const EDITABLE_ORDER = {
  id: 'ord-1',
  status: 'pending_assignment',
  city: 'Bergen',
  country: 'Norway',
  cleaner_id: null,
  street: 'Strandgaten 1',
  postal_code: '5004',
  scheduled_date: '2026-09-10',
  delivery_date: '2026-09-12',
};

const VALID_INPUT: UpdateOrderDetailsInput = {
  scheduled_date: '2026-09-10',
  delivery_date: '2026-09-12',
  street: 'Strandgaten 1',
  postal_code: '5004',
};

/** The update payload for VALID_INPUT when the address did not change (no coords). */
const EXPECTED_BASE_UPDATE = {
  scheduled_date: '2026-09-10',
  delivery_date: '2026-09-12',
  street: 'Strandgaten 1',
  postal_code: '5004',
};

describe('updateOrderDetailsAction', () => {
  beforeEach(() => {
    m(getOrderById).mockResolvedValue(EDITABLE_ORDER);
    m(updateOrderAdminFields).mockResolvedValue({ id: 'ord-1' });
    m(geocodeAddress).mockResolvedValue(null);
  });

  it('rejects when the caller is not an admin', async () => {
    m(assertRole).mockResolvedValue({ auth: null, error: 'Ingen tilgang' });

    const result = await updateOrderDetailsAction('ord-1', VALID_INPUT);

    expect(result).toEqual({ success: false, error: 'Ingen tilgang' });
    expect(updateOrderAdminFields).not.toHaveBeenCalled();
  });

  it('errors when the order does not exist', async () => {
    m(getOrderById).mockResolvedValue(null);

    const result = await updateOrderDetailsAction('ord-x', VALID_INPUT);

    expect(result).toEqual({ success: false, error: 'Ordren ble ikke funnet' });
  });

  it('rejects completed and cancelled orders', async () => {
    m(getOrderById).mockResolvedValue({ ...EDITABLE_ORDER, status: 'completed' });

    const result = await updateOrderDetailsAction('ord-1', VALID_INPUT);

    expect(result.success).toBe(false);
    expect(updateOrderAdminFields).not.toHaveBeenCalled();
  });

  it('rejects a pickup-date change after the order is picked up', async () => {
    m(getOrderById).mockResolvedValue({ ...EDITABLE_ORDER, status: 'picked_up' });

    const result = await updateOrderDetailsAction('ord-1', {
      ...VALID_INPUT,
      scheduled_date: '2026-09-11',
    });

    expect(result.success).toBe(false);
    expect(updateOrderAdminFields).not.toHaveBeenCalled();
  });

  it('allows a delivery-date edit on an in-progress order', async () => {
    m(getOrderById).mockResolvedValue({ ...EDITABLE_ORDER, status: 'out_for_delivery' });

    const result = await updateOrderDetailsAction('ord-1', {
      ...VALID_INPUT,
      delivery_date: '2026-09-15',
    });

    expect(result).toEqual({ success: true });
    expect(updateOrderAdminFields).toHaveBeenCalledWith('ord-1', {
      ...EXPECTED_BASE_UPDATE,
      delivery_date: '2026-09-15',
    });
    expect(sendPickupRescheduledEmail).not.toHaveBeenCalled();
  });

  it('rejects a delivery date before the pickup date', async () => {
    const result = await updateOrderDetailsAction('ord-1', {
      ...VALID_INPUT,
      delivery_date: '2026-09-09',
    });

    expect(result).toEqual({
      success: false,
      error: 'Leveringsdato kan ikke være før hentedato',
    });
    expect(updateOrderAdminFields).not.toHaveBeenCalled();
  });

  it('rejects an invalid postal code', async () => {
    const result = await updateOrderDetailsAction('ord-1', {
      ...VALID_INPUT,
      postal_code: '50',
    });

    expect(result).toEqual({ success: false, error: 'Ugyldig postnummer (4 sifre)' });
    expect(updateOrderAdminFields).not.toHaveBeenCalled();
  });

  it('saves without geocoding when the address is unchanged', async () => {
    const result = await updateOrderDetailsAction('ord-1', VALID_INPUT);

    expect(result).toEqual({ success: true });
    expect(geocodeAddress).not.toHaveBeenCalled();
    expect(updateOrderAdminFields).toHaveBeenCalledWith('ord-1', EXPECTED_BASE_UPDATE);
    expect(sendPickupRescheduledEmail).not.toHaveBeenCalled();
  });

  it('re-geocodes and stores coordinates when the address changed', async () => {
    m(geocodeAddress).mockResolvedValue({ latitude: 60.39, longitude: 5.32 });

    const result = await updateOrderDetailsAction('ord-1', {
      ...VALID_INPUT,
      street: 'Nygårdsgaten 5',
    });

    expect(result).toEqual({ success: true });
    expect(geocodeAddress).toHaveBeenCalledWith({
      street: 'Nygårdsgaten 5',
      postal_code: '5004',
      city: 'Bergen',
      country: 'Norway',
    });
    expect(updateOrderAdminFields).toHaveBeenCalledWith('ord-1', {
      ...EXPECTED_BASE_UPDATE,
      street: 'Nygårdsgaten 5',
      latitude: 60.39,
      longitude: 5.32,
    });
  });

  it('saves with NULL coordinates when geocoding an address change fails', async () => {
    m(geocodeAddress).mockResolvedValue(null);

    const result = await updateOrderDetailsAction('ord-1', {
      ...VALID_INPUT,
      postal_code: '5008',
    });

    expect(result).toEqual({ success: true });
    expect(updateOrderAdminFields).toHaveBeenCalledWith('ord-1', {
      ...EXPECTED_BASE_UPDATE,
      postal_code: '5008',
      latitude: null,
      longitude: null,
    });
  });

  it('e-mails the customer when the admin moves the pickup date', async () => {
    const result = await updateOrderDetailsAction('ord-1', {
      ...VALID_INPUT,
      scheduled_date: '2026-09-11',
    });

    expect(result).toEqual({ success: true });
    expect(updateOrderAdminFields).toHaveBeenCalledWith('ord-1', {
      ...EXPECTED_BASE_UPDATE,
      scheduled_date: '2026-09-11',
    });
    expect(sendPickupRescheduledEmail).toHaveBeenCalledTimes(1);
    expect(sendPickupRescheduledEmail).toHaveBeenCalledWith('ord-1', EDITABLE_ORDER, 'admin');
  });

  it('tells the cleaner side when the admin moves the pickup date', async () => {
    await updateOrderDetailsAction('ord-1', {
      ...VALID_INPUT,
      scheduled_date: '2026-09-11',
    });

    expect(sendCleanerPickupRescheduledEmails).toHaveBeenCalledTimes(1);
    expect(sendCleanerPickupRescheduledEmails).toHaveBeenCalledWith('ord-1', EDITABLE_ORDER);
  });

  it('tells the cleaner side nothing when the pickup date is unchanged', async () => {
    await updateOrderDetailsAction('ord-1', {
      ...VALID_INPUT,
      delivery_date: '2026-09-15',
    });

    expect(sendCleanerPickupRescheduledEmails).not.toHaveBeenCalled();
  });

  it('sends no e-mail when a pickup-date change fails to save', async () => {
    m(updateOrderAdminFields).mockResolvedValue(null);

    const result = await updateOrderDetailsAction('ord-1', {
      ...VALID_INPUT,
      scheduled_date: '2026-09-11',
    });

    expect(result).toEqual({ success: false, error: 'Kunne ikke lagre endringene' });
    expect(sendPickupRescheduledEmail).not.toHaveBeenCalled();
    expect(sendCleanerPickupRescheduledEmails).not.toHaveBeenCalled();
  });

  it('errors when the write fails', async () => {
    m(updateOrderAdminFields).mockResolvedValue(null);

    const result = await updateOrderDetailsAction('ord-1', VALID_INPUT);

    expect(result).toEqual({ success: false, error: 'Kunne ikke lagre endringene' });
    expect(revalidatePath).not.toHaveBeenCalled();
    expect(sendPickupRescheduledEmail).not.toHaveBeenCalled();
  });

  it('revalidates the list and the detail page on success', async () => {
    const result = await updateOrderDetailsAction('ord-1', VALID_INPUT);

    expect(result).toEqual({ success: true });
    expect(revalidatePath).toHaveBeenCalledWith('/admin/orders');
    expect(revalidatePath).toHaveBeenCalledWith('/admin/orders/ord-1');
  });
});

describe('adminMarkPickedUpAction', () => {
  it('rejects non-admins', async () => {
    m(assertRole).mockResolvedValue({ auth: null, error: 'Ingen tilgang' });

    const result = await adminMarkPickedUpAction('ord-1');

    expect(result).toEqual({ success: false, error: 'Ingen tilgang' });
    expect(updateOrderStatusGuarded).not.toHaveBeenCalled();
    expect(sendOrderPickedUpEmail).not.toHaveBeenCalled();
  });

  it('moves pickup_scheduled to picked_up', async () => {
    m(updateOrderStatusGuarded).mockResolvedValue({ id: 'ord-1' });

    const result = await adminMarkPickedUpAction('ord-1');

    expect(result).toEqual({ success: true });
    expect(updateOrderStatusGuarded).toHaveBeenCalledWith('ord-1', 'pickup_scheduled', 'picked_up');
    expect(revalidatePath).toHaveBeenCalledWith('/admin/orders/ord-1');
    expect(sendOrderPickedUpEmail).toHaveBeenCalledWith('ord-1', { showPickupTime: false });
  });

  it('errors when the order is no longer waiting for pickup', async () => {
    m(updateOrderStatusGuarded).mockResolvedValue(null);

    const result = await adminMarkPickedUpAction('ord-1');

    expect(result.success).toBe(false);
    expect(sendOrderPickedUpEmail).not.toHaveBeenCalled();
  });
});

describe('adminSubmitWashCountAction', () => {
  const PICKED_UP_ORDER = { id: 'ord-1', status: 'picked_up', needs_ironing: false, promo: null };
  const INPUT = { wash_loads: 2, ironed_bedding_sets: 0, note: '' };

  beforeEach(() => {
    m(getOrderById).mockResolvedValue(PICKED_UP_ORDER);
    m(submitWashCount).mockResolvedValue({ success: true });
  });

  it('rejects non-admins', async () => {
    m(assertRole).mockResolvedValue({ auth: null, error: 'Ingen tilgang' });

    const result = await adminSubmitWashCountAction('ord-1', INPUT);

    expect(result).toEqual({ success: false, error: 'Ingen tilgang' });
    expect(submitWashCount).not.toHaveBeenCalled();
  });

  it('errors when the order does not exist', async () => {
    m(getOrderById).mockResolvedValue(null);

    const result = await adminSubmitWashCountAction('ord-x', INPUT);

    expect(result).toEqual({ success: false, error: 'Ordren ble ikke funnet' });
    expect(submitWashCount).not.toHaveBeenCalled();
  });

  it('counts through the shared service as the admin and revalidates', async () => {
    const result = await adminSubmitWashCountAction('ord-1', INPUT);

    expect(result).toEqual({ success: true });
    expect(submitWashCount).toHaveBeenCalledWith(PICKED_UP_ORDER, INPUT, {
      role: 'admin',
      userId: 'admin-1',
    });
    expect(revalidatePath).toHaveBeenCalledWith('/admin/orders');
    expect(revalidatePath).toHaveBeenCalledWith('/admin/orders/ord-1');
  });

  it('passes a service refusal through without revalidating', async () => {
    m(submitWashCount).mockResolvedValue({ success: false, error: 'Du må registrere minst ett vask' });

    const result = await adminSubmitWashCountAction('ord-1', INPUT);

    expect(result).toEqual({ success: false, error: 'Du må registrere minst ett vask' });
    expect(revalidatePath).not.toHaveBeenCalled();
  });
});

describe('adminStartWashAction', () => {
  beforeEach(() => {
    m(startWash).mockResolvedValue({ success: true });
  });

  it('rejects non-admins', async () => {
    m(assertRole).mockResolvedValue({ auth: null, error: 'Ingen tilgang' });

    const result = await adminStartWashAction('ord-1');

    expect(result).toEqual({ success: false, error: 'Ingen tilgang' });
    expect(startWash).not.toHaveBeenCalled();
  });

  it('starts the wash and revalidates', async () => {
    const result = await adminStartWashAction('ord-1');

    expect(result).toEqual({ success: true });
    expect(startWash).toHaveBeenCalledWith('ord-1', { role: 'admin', userId: 'admin-1' });
    expect(revalidatePath).toHaveBeenCalledWith('/admin/orders/ord-1');
  });

  it('passes a refusal through without revalidating', async () => {
    m(startWash).mockResolvedValue({ success: false, error: 'Ordren er ikke klar til vask — last siden på nytt' });

    const result = await adminStartWashAction('ord-1');

    expect(result.success).toBe(false);
    expect(revalidatePath).not.toHaveBeenCalled();
  });
});

describe('adminApprovePriceAction', () => {
  beforeEach(() => {
    m(approvePrice).mockResolvedValue({ success: true });
  });

  it('rejects non-admins', async () => {
    m(assertRole).mockResolvedValue({ auth: null, error: 'Ingen tilgang' });

    const result = await adminApprovePriceAction('ord-1');

    expect(result).toEqual({ success: false, error: 'Ingen tilgang' });
    expect(approvePrice).not.toHaveBeenCalled();
  });

  it('approves through the shared service as the admin and revalidates', async () => {
    const result = await adminApprovePriceAction('ord-1');

    expect(result).toEqual({ success: true });
    expect(approvePrice).toHaveBeenCalledWith('ord-1', { role: 'admin', userId: 'admin-1' });
    expect(revalidatePath).toHaveBeenCalledWith('/admin/orders');
    expect(revalidatePath).toHaveBeenCalledWith('/admin/orders/ord-1');
  });

  it('passes a refusal through without revalidating', async () => {
    m(approvePrice).mockResolvedValue({
      success: false,
      error: 'Prisen venter ikke lenger på svar — last siden på nytt',
    });

    const result = await adminApprovePriceAction('ord-1');

    expect(result).toEqual({
      success: false,
      error: 'Prisen venter ikke lenger på svar — last siden på nytt',
    });
    expect(revalidatePath).not.toHaveBeenCalled();
  });
});

describe('adminReturnUnwashedAction', () => {
  beforeEach(() => {
    m(getOrderById).mockResolvedValue({ id: 'ord-1', status: 'awaiting_price_approval' });
    m(returnOrderUnwashed).mockResolvedValue({ success: true });
  });

  it('rejects non-admins', async () => {
    m(assertRole).mockResolvedValue({ auth: null, error: 'Ingen tilgang' });

    const result = await adminReturnUnwashedAction('ord-1');

    expect(result).toEqual({ success: false, error: 'Ingen tilgang' });
    expect(returnOrderUnwashed).not.toHaveBeenCalled();
  });

  it('errors when the order does not exist', async () => {
    m(getOrderById).mockResolvedValue(null);

    const result = await adminReturnUnwashedAction('ord-x');

    expect(result).toEqual({ success: false, error: 'Ordren ble ikke funnet' });
    expect(returnOrderUnwashed).not.toHaveBeenCalled();
  });

  it('returns from the status the order is in, as the admin, and revalidates', async () => {
    for (const status of ['awaiting_price_approval', 'price_declined']) {
      m(getOrderById).mockResolvedValue({ id: 'ord-1', status });

      const result = await adminReturnUnwashedAction('ord-1');

      expect(result).toEqual({ success: true });
      expect(returnOrderUnwashed).toHaveBeenLastCalledWith('ord-1', status, {
        role: 'admin',
        userId: 'admin-1',
      });
    }
    expect(revalidatePath).toHaveBeenCalledWith('/admin/orders/ord-1');
  });

  it('refuses every other status', async () => {
    for (const status of ['picked_up', 'ready_to_wash', 'in_cleaning', 'ready_for_delivery', 'completed']) {
      m(getOrderById).mockResolvedValue({ id: 'ord-1', status });

      const result = await adminReturnUnwashedAction('ord-1');

      expect(result.success).toBe(false);
    }
    expect(returnOrderUnwashed).not.toHaveBeenCalled();
    expect(revalidatePath).not.toHaveBeenCalled();
  });
});

describe('adminMarkDeliveredAction', () => {
  it('rejects non-admins', async () => {
    m(assertRole).mockResolvedValue({ auth: null, error: 'Ingen tilgang' });

    const result = await adminMarkDeliveredAction('ord-1');

    expect(result).toEqual({ success: false, error: 'Ingen tilgang' });
    expect(completeDeliveredOrder).not.toHaveBeenCalled();
  });

  it('completes from ready_for_delivery', async () => {
    m(completeDeliveredOrder).mockResolvedValue({ success: true });

    const result = await adminMarkDeliveredAction('ord-1');

    expect(result).toEqual({ success: true });
    expect(completeDeliveredOrder).toHaveBeenCalledWith('ord-1', 'ready_for_delivery');
  });

  it('passes through a completion failure', async () => {
    m(completeDeliveredOrder).mockResolvedValue({ success: false, error: 'feil' });

    const result = await adminMarkDeliveredAction('ord-1');

    expect(result).toEqual({ success: false, error: 'feil' });
  });
});

describe('retryChargeAction', () => {
  const CHARGED_ORDER = {
    id: 'ord-1',
    order_number: 'NC-1001',
    status: 'ready_for_delivery',
    total_cost_ore: 50000,
    payment_agreement_id: 'pa-1',
    subscription_id: null,
  };
  const FAILED_PAYMENT = {
    status: 'failed',
    provider_reference: null,
    created_at: '2026-10-16T10:00:00.000Z',
  };

  beforeEach(() => {
    m(getOrderById).mockResolvedValue(CHARGED_ORDER);
    m(getPaymentsByOrderId).mockResolvedValue([FAILED_PAYMENT]);
    m(getPaymentAgreementById).mockResolvedValue({ id: 'pa-1', status: 'active' });
    m(createChargeForCompletedOrder).mockResolvedValue('pay-2');
  });

  it('rejects non-admins', async () => {
    m(assertRole).mockResolvedValue({ auth: null, error: 'Ingen tilgang' });

    const result = await retryChargeAction('ord-1');

    expect(result).toEqual({ success: false, error: 'Ingen tilgang' });
    expect(createChargeForCompletedOrder).not.toHaveBeenCalled();
  });

  it('errors when the order does not exist', async () => {
    m(getOrderById).mockResolvedValue(null);

    const result = await retryChargeAction('ord-x');

    expect(result).toEqual({ success: false, error: 'Ordren ble ikke funnet' });
  });

  it('rejects an order that has not been marked ready yet', async () => {
    m(getOrderById).mockResolvedValue({ ...CHARGED_ORDER, status: 'in_cleaning' });

    const result = await retryChargeAction('ord-1');

    expect(result.success).toBe(false);
    expect(createChargeForCompletedOrder).not.toHaveBeenCalled();
  });

  it('rejects an order without a positive price', async () => {
    m(getOrderById).mockResolvedValue({ ...CHARGED_ORDER, total_cost_ore: 0 });

    const result = await retryChargeAction('ord-1');

    expect(result).toEqual({ success: false, error: 'Ordren har ingen pris å belaste' });
    expect(createChargeForCompletedOrder).not.toHaveBeenCalled();
  });

  it('rejects when a captured payment already exists', async () => {
    m(getPaymentsByOrderId).mockResolvedValue([
      FAILED_PAYMENT,
      { status: 'captured', provider_reference: 'chr-1', created_at: '2026-10-16T10:05:00.000Z' },
    ]);

    const result = await retryChargeAction('ord-1');

    expect(result.success).toBe(false);
    expect(createChargeForCompletedOrder).not.toHaveBeenCalled();
  });

  it('rejects while a charge is still pending at Vipps (has a provider_reference)', async () => {
    m(getPaymentsByOrderId).mockResolvedValue([
      { status: 'pending', provider_reference: 'chr-1', created_at: '2000-01-01T00:00:00.000Z' },
    ]);

    const result = await retryChargeAction('ord-1');

    expect(result.success).toBe(false);
    expect(createChargeForCompletedOrder).not.toHaveBeenCalled();
  });

  it('allows a retry when the only pending row is an old orphan', async () => {
    m(getPaymentsByOrderId).mockResolvedValue([
      { status: 'pending', provider_reference: null, created_at: '2000-01-01T00:00:00.000Z' },
    ]);

    const result = await retryChargeAction('ord-1');

    expect(result).toEqual({ success: true });
    expect(createChargeForCompletedOrder).toHaveBeenCalledWith('ord-1', 50000, 'NooraCare vask #NC-1001');
  });

  it('rejects when the Vipps agreement is no longer active', async () => {
    m(getPaymentAgreementById).mockResolvedValue({ id: 'pa-1', status: 'stopped' });

    const result = await retryChargeAction('ord-1');

    expect(result).toEqual({
      success: false,
      error: 'Vipps-avtalen er ikke aktiv lenger — kunden kan ikke belastes via Vipps',
    });
    expect(createChargeForCompletedOrder).not.toHaveBeenCalled();
  });

  it("resolves a rolling-window order's agreement through its subscription", async () => {
    m(getOrderById).mockResolvedValue({
      ...CHARGED_ORDER,
      status: 'completed',
      payment_agreement_id: null,
      subscription_id: 'sub-1',
    });
    m(getSubscriptionById).mockResolvedValue({ id: 'sub-1', payment_agreement_id: 'pa-9' });
    m(getPaymentAgreementById).mockResolvedValue({ id: 'pa-9', status: 'active' });

    const result = await retryChargeAction('ord-1');

    expect(result).toEqual({ success: true });
    expect(getSubscriptionById).toHaveBeenCalledWith('sub-1');
    expect(getPaymentAgreementById).toHaveBeenCalledWith('pa-9');
    expect(createChargeForCompletedOrder).toHaveBeenCalledWith('ord-1', 50000, 'NooraCare vask #NC-1001');
  });

  it('creates the charge with no payment rows at all and revalidates', async () => {
    m(getPaymentsByOrderId).mockResolvedValue([]);

    const result = await retryChargeAction('ord-1');

    expect(result).toEqual({ success: true });
    expect(revalidatePath).toHaveBeenCalledWith('/admin/orders');
    expect(revalidatePath).toHaveBeenCalledWith('/admin/orders/ord-1');
  });

  it('charges a delivered order that has no payment row and sends the payment e-mail', async () => {
    m(getOrderById).mockResolvedValue({ ...CHARGED_ORDER, status: 'completed', total_cost_ore: 460730 });
    m(getPaymentsByOrderId).mockResolvedValue([]);

    const result = await retryChargeAction('ord-1');

    expect(result).toEqual({ success: true });
    expect(createChargeForCompletedOrder).toHaveBeenCalledWith('ord-1', 460730, 'NooraCare vask #NC-1001');
    expect(sendPriceReceiptEmail).toHaveBeenCalledWith('ord-1', 'pay-2');
  });

  it('returns the Vipps error when charge creation fails', async () => {
    m(createChargeForCompletedOrder).mockRejectedValue(
      new Error('Vipps create charge failed (500): boom')
    );

    const result = await retryChargeAction('ord-1');

    expect(result).toEqual({
      success: false,
      error: 'Belastningen feilet: Vipps create charge failed (500): boom',
    });
    expect(revalidatePath).toHaveBeenCalledWith('/admin/orders/ord-1');
  });

  it('sends the customer the price e-mail for the new charge', async () => {
    m(getPaymentsByOrderId).mockResolvedValue([]);

    const result = await retryChargeAction('ord-1');

    expect(result).toEqual({ success: true });
    expect(sendPriceReceiptEmail).toHaveBeenCalledWith('ord-1', 'pay-2');
  });
  it('sends no e-mail when the retry itself fails', async () => {
    m(getPaymentsByOrderId).mockResolvedValue([]);
    m(createChargeForCompletedOrder).mockRejectedValue(new Error('Vipps create charge failed (500): boom'));

    const result = await retryChargeAction('ord-1');

    expect(result.success).toBe(false);
    expect(sendPriceReceiptEmail).not.toHaveBeenCalled();
  });
});

describe('cancelOrderAdminAction', () => {
  const CANCELLABLE_ORDER = {
    id: 'ord-1',
    status: 'pickup_scheduled',
    subscription_id: 'sub-1',
    scheduled_date: '2000-01-01', // in the past: proves the 24 h rule does not apply to admins
  };

  beforeEach(() => {
    m(getOrderById).mockResolvedValue(CANCELLABLE_ORDER);
    m(updateOrderStatusGuarded).mockResolvedValue({ id: 'ord-1', status: 'cancelled' });
    m(getSubscriptionById).mockResolvedValue({ id: 'sub-1', status: 'active' });
    m(checkAndGenerateNextOrders).mockResolvedValue(undefined);
  });

  it('rejects non-admins', async () => {
    m(assertRole).mockResolvedValue({ auth: null, error: 'Ingen tilgang' });

    const result = await cancelOrderAdminAction('ord-1', 'Duplikat');

    expect(result).toEqual({ success: false, error: 'Ingen tilgang' });
    expect(updateOrderStatusGuarded).not.toHaveBeenCalled();
  });

  it('requires a reason', async () => {
    const result = await cancelOrderAdminAction('ord-1', '   ');

    expect(result).toEqual({ success: false, error: 'Oppgi en årsak til kanselleringen' });
    expect(getOrderById).not.toHaveBeenCalled();
  });

  it('rejects a reason over 500 characters', async () => {
    const result = await cancelOrderAdminAction('ord-1', 'x'.repeat(501));

    expect(result.success).toBe(false);
    expect(updateOrderStatusGuarded).not.toHaveBeenCalled();
  });

  it('errors when the order does not exist', async () => {
    m(getOrderById).mockResolvedValue(null);

    const result = await cancelOrderAdminAction('ord-x', 'Duplikat');

    expect(result).toEqual({ success: false, error: 'Ordren ble ikke funnet' });
  });

  it('rejects an order that is already picked up', async () => {
    m(getOrderById).mockResolvedValue({ ...CANCELLABLE_ORDER, status: 'in_cleaning' });

    const result = await cancelOrderAdminAction('ord-1', 'Duplikat');

    expect(result).toEqual({
      success: false,
      error: 'Ordren kan ikke kanselleres etter at den er hentet',
    });
    expect(updateOrderStatusGuarded).not.toHaveBeenCalled();
    expect(sendOrderCancelledEmail).not.toHaveBeenCalled();
  });

  it('cancels with the trimmed reason, guarded on the current status, and regenerates the rolling window', async () => {
    const result = await cancelOrderAdminAction('ord-1', '  Kunden møtte ikke opp  ');

    expect(result).toEqual({ success: true });
    expect(updateOrderStatusGuarded).toHaveBeenCalledWith('ord-1', 'pickup_scheduled', 'cancelled', {
      cancellation_reason: 'Kunden møtte ikke opp',
    });
    expect(getSubscriptionById).toHaveBeenCalledWith('sub-1');
    expect(checkAndGenerateNextOrders).toHaveBeenCalledWith('sub-1');
    expect(stopVippsAgreementForOneTimeOrder).not.toHaveBeenCalled();
    expect(sendOrderCancelledEmail).toHaveBeenCalledWith('ord-1');
    expect(revalidatePath).toHaveBeenCalledWith('/admin/orders');
    expect(revalidatePath).toHaveBeenCalledWith('/admin/orders/ord-1');
  });

  it('also cancels a pending_assignment order', async () => {
    m(getOrderById).mockResolvedValue({ ...CANCELLABLE_ORDER, status: 'pending_assignment' });

    const result = await cancelOrderAdminAction('ord-1', 'Svindel');

    expect(result).toEqual({ success: true });
    expect(updateOrderStatusGuarded).toHaveBeenCalledWith('ord-1', 'pending_assignment', 'cancelled', {
      cancellation_reason: 'Svindel',
    });
  });

  it('does not regenerate for a cancelled subscription', async () => {
    m(getSubscriptionById).mockResolvedValue({ id: 'sub-1', status: 'cancelled' });

    const result = await cancelOrderAdminAction('ord-1', 'Duplikat');

    expect(result).toEqual({ success: true });
    expect(checkAndGenerateNextOrders).not.toHaveBeenCalled();
  });

  it('does not look up a subscription for a one-time order', async () => {
    m(getOrderById).mockResolvedValue({ ...CANCELLABLE_ORDER, subscription_id: null });

    const result = await cancelOrderAdminAction('ord-1', 'Duplikat');

    expect(result).toEqual({ success: true });
    expect(getSubscriptionById).not.toHaveBeenCalled();
    expect(checkAndGenerateNextOrders).not.toHaveBeenCalled();
    expect(sendOrderCancelledEmail).toHaveBeenCalledWith('ord-1');
  });

  it('stops the agreement of a one-time order after the cancel write and before the e-mail', async () => {
    m(getOrderById).mockResolvedValue({ ...CANCELLABLE_ORDER, subscription_id: null });

    const result = await cancelOrderAdminAction('ord-1', 'Duplikat');

    expect(result).toEqual({ success: true });
    expect(stopVippsAgreementForOneTimeOrder).toHaveBeenCalledTimes(1);
    expect(stopVippsAgreementForOneTimeOrder).toHaveBeenCalledWith('ord-1');
    expect(m(stopVippsAgreementForOneTimeOrder).mock.invocationCallOrder[0]).toBeGreaterThan(
      m(updateOrderStatusGuarded).mock.invocationCallOrder[0]
    );
    expect(m(stopVippsAgreementForOneTimeOrder).mock.invocationCallOrder[0]).toBeLessThan(
      m(sendOrderCancelledEmail).mock.invocationCallOrder[0]
    );
  });

  it('does not stop the agreement of a one-time order when the guarded write does not apply', async () => {
    m(getOrderById).mockResolvedValue({ ...CANCELLABLE_ORDER, subscription_id: null });
    m(updateOrderStatusGuarded).mockResolvedValue(null);

    const result = await cancelOrderAdminAction('ord-1', 'Duplikat');

    expect(result.success).toBe(false);
    expect(stopVippsAgreementForOneTimeOrder).not.toHaveBeenCalled();
  });

  it('still succeeds when next-order generation throws', async () => {
    m(checkAndGenerateNextOrders).mockRejectedValue(new Error('boom'));

    const result = await cancelOrderAdminAction('ord-1', 'Duplikat');

    expect(result).toEqual({ success: true });
    expect(sendOrderCancelledEmail).toHaveBeenCalledWith('ord-1');
  });

  it('errors when the guarded write does not apply (status changed meanwhile)', async () => {
    m(updateOrderStatusGuarded).mockResolvedValue(null);

    const result = await cancelOrderAdminAction('ord-1', 'Duplikat');

    expect(result).toEqual({
      success: false,
      error: 'Ordren endret status i mellomtiden — last siden på nytt',
    });
    expect(checkAndGenerateNextOrders).not.toHaveBeenCalled();
    expect(revalidatePath).not.toHaveBeenCalled();
    expect(sendOrderCancelledEmail).not.toHaveBeenCalled();
  });
});

describe('overrideOrderPriceAction', () => {
  const IN_CLEANING_ORDER = {
    id: 'ord-1',
    status: 'in_cleaning',
    wash_loads: 2,
    total_cost_ore: 57030,
    ironing_details: null,
    promo: null,
  };
  const FAILED_PAYMENT = {
    status: 'failed',
    provider_reference: null,
    created_at: '2026-10-16T10:00:00.000Z',
  };

  beforeEach(() => {
    m(getOrderById).mockResolvedValue(IN_CLEANING_ORDER);
    m(getPaymentsByOrderId).mockResolvedValue([]);
    m(updateOrderPricingByAdmin).mockResolvedValue({ id: 'ord-1' });
  });

  it('rejects non-admins', async () => {
    m(assertRole).mockResolvedValue({ auth: null, error: 'Ingen tilgang' });

    const result = await overrideOrderPriceAction('ord-1', { wash_loads: 3, pricing_notes: '' });

    expect(result).toEqual({ success: false, error: 'Ingen tilgang' });
    expect(updateOrderPricingByAdmin).not.toHaveBeenCalled();
  });

  it('rejects a wash count below 1 or not an integer', async () => {
    expect((await overrideOrderPriceAction('ord-1', { wash_loads: 0, pricing_notes: '' })).success).toBe(false);
    expect((await overrideOrderPriceAction('ord-1', { wash_loads: 1.5, pricing_notes: '' })).success).toBe(false);
    expect(getOrderById).not.toHaveBeenCalled();
  });

  it('errors when the order does not exist', async () => {
    m(getOrderById).mockResolvedValue(null);

    const result = await overrideOrderPriceAction('ord-x', { wash_loads: 3, pricing_notes: '' });

    expect(result).toEqual({ success: false, error: 'Ordren ble ikke funnet' });
  });

  it('rejects an order that is not counted yet, without reading payments', async () => {
    for (const status of ['pickup_scheduled', 'picked_up', 'awaiting_price_approval', 'price_declined']) {
      m(getOrderById).mockResolvedValue({ ...IN_CLEANING_ORDER, status });

      const result = await overrideOrderPriceAction('ord-1', { wash_loads: 3, pricing_notes: '' });

      expect(result.success).toBe(false);
    }
    expect(getPaymentsByOrderId).not.toHaveBeenCalled();
    expect(updateOrderPricingByAdmin).not.toHaveBeenCalled();
    expect(addOrderEvent).not.toHaveBeenCalled();
  });

  it('allows an override in every counted, undelivered status', async () => {
    for (const status of ['ready_to_wash', 'in_cleaning', 'in_drying', 'in_ironing', 'ready_for_delivery']) {
      m(getOrderById).mockResolvedValue({ ...IN_CLEANING_ORDER, status });

      const result = await overrideOrderPriceAction('ord-1', { wash_loads: 3, pricing_notes: '' });

      expect(result).toEqual({ success: true });
    }
    expect(updateOrderPricingByAdmin).toHaveBeenCalledTimes(5);
  });

  it('refuses an order that is delivered back unwashed', async () => {
    m(getOrderById).mockResolvedValue({
      ...IN_CLEANING_ORDER,
      status: 'ready_for_delivery',
      returned_unwashed: true,
    });

    const result = await overrideOrderPriceAction('ord-1', { wash_loads: 3, pricing_notes: '' });

    expect(result).toEqual({
      success: false,
      error: 'Tøyet leveres tilbake uvasket — ordren har ingen pris å overstyre',
    });
    expect(getPaymentsByOrderId).not.toHaveBeenCalled();
    expect(updateOrderPricingByAdmin).not.toHaveBeenCalled();
  });

  it('rejects when the customer already has a live payment', async () => {
    m(getOrderById).mockResolvedValue({ ...IN_CLEANING_ORDER, status: 'ready_for_delivery' });
    m(getPaymentsByOrderId).mockResolvedValue([
      { status: 'captured', provider_reference: 'chr-1', created_at: '2026-10-16T10:05:00.000Z' },
    ]);

    const result = await overrideOrderPriceAction('ord-1', { wash_loads: 3, pricing_notes: '' });

    expect(result).toEqual({
      success: false,
      error: 'Det er allerede sendt en betaling til Vipps for denne ordren — prisen kan ikke endres',
    });
    expect(updateOrderPricingByAdmin).not.toHaveBeenCalled();
  });

  it('prices with the cleaner formula and stamps the payout from the full price', async () => {
    const result = await overrideOrderPriceAction('ord-1', {
      wash_loads: 3,
      pricing_notes: '  Renseren telte feil  ',
    });

    expect(result).toEqual({ success: true });
    // 3 × 29900 + 10400 + 1830 = 101930; 70 % = 71351
    expect(updateOrderPricingByAdmin).toHaveBeenCalledWith('ord-1', {
      wash_loads: 3,
      ironing_details: null,
      total_cost_ore: 101930,
      cleaner_payout_ore: 71351,
      pricing_notes: 'Renseren telte feil',
      promo: null,
    });
    expect(addOrderEvent).toHaveBeenCalledWith({
      order_id: 'ord-1',
      type: 'price_overridden',
      actor_role: 'admin',
      actor_user_id: 'admin-1',
      data: {
        wash_loads: 3,
        ironed_bedding_sets: 0,
        total_cost_ore: 101930,
        note: 'Renseren telte feil',
      },
    });
    expect(revalidatePath).toHaveBeenCalledWith('/admin/orders');
    expect(revalidatePath).toHaveBeenCalledWith('/admin/orders/ord-1');
  });

  it('applies the order minimum for a single wash and sends no notes when empty', async () => {
    const result = await overrideOrderPriceAction('ord-1', { wash_loads: 1, pricing_notes: '' });

    expect(result).toEqual({ success: true });
    // 29900 + 10400 + 1830 = 42130 < 50000 minimum → 50000; 70 % = 35000
    expect(updateOrderPricingByAdmin).toHaveBeenCalledWith(
      'ord-1',
      expect.objectContaining({ total_cost_ore: 50000, cleaner_payout_ore: 35000, pricing_notes: undefined })
    );
  });

  it('applies the locked promo snapshot to the charge but not the payout', async () => {
    m(getOrderById).mockResolvedValue({
      ...IN_CLEANING_ORDER,
      promo: {
        promo_code_id: 'pc-1',
        code: 'HALV',
        discount_type: 'percentage',
        discount_value: 50,
        max_discount_ore: null,
      },
    });

    const result = await overrideOrderPriceAction('ord-1', { wash_loads: 3, pricing_notes: '' });

    expect(result).toEqual({ success: true });
    expect(updateOrderPricingByAdmin).toHaveBeenCalledWith(
      'ord-1',
      expect.objectContaining({
        total_cost_ore: 50965,
        cleaner_payout_ore: 71351,
        promo: expect.objectContaining({ code: 'HALV', discount_ore: 50965 }),
      })
    );
  });

  it('allows a re-price in ready_for_delivery when the only payment failed', async () => {
    m(getOrderById).mockResolvedValue({ ...IN_CLEANING_ORDER, status: 'ready_for_delivery' });
    m(getPaymentsByOrderId).mockResolvedValue([FAILED_PAYMENT]);

    const result = await overrideOrderPriceAction('ord-1', { wash_loads: 2, pricing_notes: '' });

    expect(result).toEqual({ success: true });
    expect(updateOrderPricingByAdmin).toHaveBeenCalled();
  });

  it('allows a re-price on a delivered order that is not charged (failed charge)', async () => {
    m(getOrderById).mockResolvedValue({ ...IN_CLEANING_ORDER, status: 'completed', total_cost_ore: 460730 });
    m(getPaymentsByOrderId).mockResolvedValue([]);

    const result = await overrideOrderPriceAction('ord-1', { wash_loads: 2, pricing_notes: '' });

    expect(result).toEqual({ success: true });
    // 2 × 29900 + 10400 + 1830 = 72030; 70 % = 50421
    expect(updateOrderPricingByAdmin).toHaveBeenCalledWith(
      'ord-1',
      expect.objectContaining({ wash_loads: 2, total_cost_ore: 72030, cleaner_payout_ore: 50421 })
    );
  });

  it('rejects a delivered order that is already paid', async () => {
    m(getOrderById).mockResolvedValue({ ...IN_CLEANING_ORDER, status: 'completed' });
    m(getPaymentsByOrderId).mockResolvedValue([
      { status: 'captured', provider_reference: 'chr-1', created_at: '2026-10-16T10:05:00.000Z' },
    ]);

    const result = await overrideOrderPriceAction('ord-1', { wash_loads: 3, pricing_notes: '' });

    expect(result.success).toBe(false);
    expect(updateOrderPricingByAdmin).not.toHaveBeenCalled();
  });

  it('rejects a delivered order with a 0 total or no price, and a cancelled order', async () => {
    for (const order of [
      { ...IN_CLEANING_ORDER, status: 'completed', total_cost_ore: 0 },
      { ...IN_CLEANING_ORDER, status: 'completed', total_cost_ore: null },
      { ...IN_CLEANING_ORDER, status: 'cancelled' },
    ]) {
      m(getOrderById).mockResolvedValue(order);

      const result = await overrideOrderPriceAction('ord-1', { wash_loads: 3, pricing_notes: '' });

      expect(result.success).toBe(false);
    }
    expect(getPaymentsByOrderId).not.toHaveBeenCalled();
    expect(updateOrderPricingByAdmin).not.toHaveBeenCalled();
  });

  it('errors when the write fails', async () => {
    m(updateOrderPricingByAdmin).mockResolvedValue(null);

    const result = await overrideOrderPriceAction('ord-1', { wash_loads: 3, pricing_notes: '' });

    expect(result).toEqual({ success: false, error: 'Kunne ikke lagre prisen' });
    expect(revalidatePath).not.toHaveBeenCalled();
    expect(addOrderEvent).not.toHaveBeenCalled();
  });

  describe('ironed bedding sets', () => {
    const IRONING_ORDER = {
      ...IN_CLEANING_ORDER,
      needs_ironing: true,
      ironing_details: { everyday: 0, shirts_dresses: 0, bedding: 1 },
    };

    it('prices the corrected number of ironed sets', async () => {
      m(getOrderById).mockResolvedValue(IRONING_ORDER);

      const result = await overrideOrderPriceAction('ord-1', {
        wash_loads: 2,
        pricing_notes: '',
        ironed_bedding_sets: 2,
      });

      expect(result).toEqual({ success: true });
      // 2 × 29900 + 2 × 5000 + 10400 + 1830 = 82030; 70 % = 57421
      expect(updateOrderPricingByAdmin).toHaveBeenCalledWith(
        'ord-1',
        expect.objectContaining({
          ironing_details: { everyday: 0, shirts_dresses: 0, bedding: 2 },
          total_cost_ore: 82030,
          cleaner_payout_ore: 57421,
        })
      );
      expect(m(addOrderEvent).mock.calls[0][0].data.ironed_bedding_sets).toBe(2);
    });

    it('keeps the stored count when none is sent', async () => {
      m(getOrderById).mockResolvedValue(IRONING_ORDER);

      await overrideOrderPriceAction('ord-1', { wash_loads: 2, pricing_notes: '' });

      // 2 × 29900 + 1 × 5000 + 10400 + 1830 = 77030
      expect(updateOrderPricingByAdmin).toHaveBeenCalledWith(
        'ord-1',
        expect.objectContaining({
          ironing_details: { everyday: 0, shirts_dresses: 0, bedding: 1 },
          total_cost_ore: 77030,
        })
      );
    });

    it('stores no ironing when the count is set to 0', async () => {
      m(getOrderById).mockResolvedValue(IRONING_ORDER);

      await overrideOrderPriceAction('ord-1', { wash_loads: 2, pricing_notes: '', ironed_bedding_sets: 0 });

      // 2 × 29900 + 10400 + 1830 = 72030
      expect(updateOrderPricingByAdmin).toHaveBeenCalledWith(
        'ord-1',
        expect.objectContaining({ ironing_details: null, total_cost_ore: 72030 })
      );
    });

    it('ignores ironed sets on an order without ironing ordered', async () => {
      await overrideOrderPriceAction('ord-1', { wash_loads: 2, pricing_notes: '', ironed_bedding_sets: 3 });

      expect(updateOrderPricingByAdmin).toHaveBeenCalledWith(
        'ord-1',
        expect.objectContaining({ ironing_details: null, total_cost_ore: 72030 })
      );
    });

    it('rejects a count above the cap without saving', async () => {
      m(getOrderById).mockResolvedValue(IRONING_ORDER);

      const result = await overrideOrderPriceAction('ord-1', {
        wash_loads: 2,
        pricing_notes: '',
        ironed_bedding_sets: 16,
      });

      expect(result.success).toBe(false);
      expect(updateOrderPricingByAdmin).not.toHaveBeenCalled();
    });
  });
});

describe('adminMarkReadyAction', () => {
  const PRICED_ORDER = {
    id: 'ord-1',
    order_number: 'NC-1001',
    status: 'in_cleaning',
    wash_loads: 2,
    total_cost_ore: 50000,
  };

  beforeEach(() => {
    m(getOrderById).mockResolvedValue(PRICED_ORDER);
    m(markOrderReadyAndCharge).mockResolvedValue({ success: true });
  });

  it('rejects non-admins', async () => {
    m(assertRole).mockResolvedValue({ auth: null, error: 'Ingen tilgang' });

    const result = await adminMarkReadyAction('ord-1');

    expect(result).toEqual({ success: false, error: 'Ingen tilgang' });
    expect(markOrderReadyAndCharge).not.toHaveBeenCalled();
  });

  it('errors when the order does not exist', async () => {
    m(getOrderById).mockResolvedValue(null);

    const result = await adminMarkReadyAction('ord-x');

    expect(result).toEqual({ success: false, error: 'Ordren ble ikke funnet' });
    expect(markOrderReadyAndCharge).not.toHaveBeenCalled();
  });

  it('hands the loaded order to the shared service and revalidates', async () => {
    const result = await adminMarkReadyAction('ord-1');

    expect(result).toEqual({ success: true });
    expect(markOrderReadyAndCharge).toHaveBeenCalledWith(PRICED_ORDER);
    expect(revalidatePath).toHaveBeenCalledWith('/admin/orders');
    expect(revalidatePath).toHaveBeenCalledWith('/admin/orders/ord-1');
  });

  it('passes chargeFailed through and still revalidates', async () => {
    m(markOrderReadyAndCharge).mockResolvedValue({ success: true, chargeFailed: true });

    const result = await adminMarkReadyAction('ord-1');

    expect(result).toEqual({ success: true, chargeFailed: true });
    expect(revalidatePath).toHaveBeenCalledWith('/admin/orders/ord-1');
  });

  it('passes a service refusal through without revalidating', async () => {
    m(markOrderReadyAndCharge).mockResolvedValue({
      success: false,
      error: 'Pris må beregnes før ordren kan gjøres klar',
    });

    const result = await adminMarkReadyAction('ord-1');

    expect(result).toEqual({ success: false, error: 'Pris må beregnes før ordren kan gjøres klar' });
    expect(revalidatePath).not.toHaveBeenCalled();
  });
});

describe('updateAdminNotesAction', () => {
  beforeEach(() => {
    m(updateOrderAdminNotes).mockResolvedValue({ id: 'ord-1' });
  });

  it('rejects non-admins', async () => {
    m(assertRole).mockResolvedValue({ auth: null, error: 'Ingen tilgang' });

    const result = await updateAdminNotesAction('ord-1', 'hei');

    expect(result).toEqual({ success: false, error: 'Ingen tilgang' });
    expect(updateOrderAdminNotes).not.toHaveBeenCalled();
  });

  it('saves the trimmed notes and revalidates the detail page', async () => {
    const result = await updateAdminNotesAction('ord-1', '  Ringte kunden, ny nøkkelboks  ');

    expect(result).toEqual({ success: true });
    expect(updateOrderAdminNotes).toHaveBeenCalledWith('ord-1', 'Ringte kunden, ny nøkkelboks');
    expect(revalidatePath).toHaveBeenCalledWith('/admin/orders/ord-1');
  });

  it('clears the notes with an empty string', async () => {
    const result = await updateAdminNotesAction('ord-1', '   ');

    expect(result).toEqual({ success: true });
    expect(updateOrderAdminNotes).toHaveBeenCalledWith('ord-1', null);
  });

  it('rejects notes over 2000 characters', async () => {
    const result = await updateAdminNotesAction('ord-1', 'x'.repeat(2001));

    expect(result).toEqual({ success: false, error: 'Notatet kan ha maks 2000 tegn' });
    expect(updateOrderAdminNotes).not.toHaveBeenCalled();
  });

  it('errors when the write fails (unknown order)', async () => {
    m(updateOrderAdminNotes).mockResolvedValue(null);

    const result = await updateAdminNotesAction('ord-x', 'hei');

    expect(result).toEqual({ success: false, error: 'Kunne ikke lagre notatet' });
    expect(revalidatePath).not.toHaveBeenCalled();
  });
});
