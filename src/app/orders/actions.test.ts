import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { Mock } from 'vitest';

// --- Mock every dependency the actions reach (Supabase, Vipps, DB layer) ---
const getUser = vi.fn();
vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({ auth: { getUser } })),
}));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: vi.fn() }));
vi.mock('@/lib/database/customers', () => ({ getCustomerByUserId: vi.fn() }));
vi.mock('@/lib/database/promo-codes', () => ({ validatePromoCode: vi.fn() }));
vi.mock('@/lib/database/subscriptions', () => ({
  createSubscription: vi.fn(),
  getActiveSubscriptionByCustomerId: vi.fn(),
  getSubscriptionById: vi.fn(),
}));
vi.mock('@/lib/database/payment-agreements', () => ({
  createPaymentAgreement: vi.fn(),
  getPaymentAgreementByProviderId: vi.fn(),
  getPaymentAgreementsByCustomerId: vi.fn(),
}));
vi.mock('@/lib/database/cleaners', () => ({
  findAvailableCleaner: vi.fn(),
  getAvailableWeekdaysForCity: vi.fn(),
}));
vi.mock('@/lib/payments/vipps/service', () => ({
  createVippsAgreement: vi.fn(),
  cancelVippsAgreement: vi.fn(),
  stopVippsAgreementForOneTimeOrder: vi.fn(),
}));
vi.mock('@/lib/payments/vipps/config', () => ({
  isVippsForceAcceptAllowed: vi.fn(),
  pickVippsTestPhone: vi.fn(),
}));
vi.mock('@/lib/payments/vipps/recurring-client', () => ({ createVippsRecurringClient: vi.fn() }));
vi.mock('@/lib/database/orders', () => ({
  getMostRecentOrderAddressByCustomerId: vi.fn(),
  getOrderByPaymentAgreementId: vi.fn(),
  getOrderWithDetailsByIdAndCustomerId: vi.fn(),
  updateOrderStatus: vi.fn(),
}));
vi.mock('@/lib/services/order-generation', () => ({ checkAndGenerateNextOrders: vi.fn() }));
vi.mock('@/lib/services/customer-emails', () => ({
  sendOrderCancelledEmail: vi.fn(),
  sendPickupRescheduledEmail: vi.fn(),
}));
vi.mock('@/lib/services/staff-emails', () => ({ sendCleanerPickupRescheduledEmails: vi.fn() }));
vi.mock('@/lib/services/price-approval', () => ({ approvePrice: vi.fn(), declinePrice: vi.fn() }));
vi.mock('@/app/dashboard/subscription/actions', () => ({ cancelSubscriptionAction: vi.fn() }));

// SUBSCRIPTIONS_OFFERED is a constant (false in the first version). The getter
// lets each test choose the value: `true` by default so the recurring checkout
// path stays covered, `false` in the "subscriptions not offered" block.
const flags = vi.hoisted(() => ({ subscriptionsOffered: true }));
vi.mock('@/lib/config/subscriptions', () => ({
  get SUBSCRIPTIONS_OFFERED() {
    return flags.subscriptionsOffered;
  },
}));

import { createAdminClient } from '@/lib/supabase/admin';
import { getCustomerByUserId } from '@/lib/database/customers';
import {
  getMostRecentOrderAddressByCustomerId,
  getOrderByPaymentAgreementId,
  getOrderWithDetailsByIdAndCustomerId,
  updateOrderStatus,
} from '@/lib/database/orders';
import { calculateCustomerEstimate } from '@/lib/config/pricing';
import type { OrderSelection } from '@/types/order-flow';
import { TERMS_VERSION } from '@/lib/config/terms';
import { validatePromoCode } from '@/lib/database/promo-codes';
import { createSubscription, getActiveSubscriptionByCustomerId, getSubscriptionById } from '@/lib/database/subscriptions';
import { createPaymentAgreement, getPaymentAgreementByProviderId, getPaymentAgreementsByCustomerId } from '@/lib/database/payment-agreements';
import { findAvailableCleaner, getAvailableWeekdaysForCity } from '@/lib/database/cleaners';
import { createVippsAgreement, stopVippsAgreementForOneTimeOrder } from '@/lib/payments/vipps/service';
import { createVippsRecurringClient } from '@/lib/payments/vipps/recurring-client';
import { isVippsForceAcceptAllowed, pickVippsTestPhone } from '@/lib/payments/vipps/config';
import { cancelSubscriptionAction } from '@/app/dashboard/subscription/actions';
import { sendOrderCancelledEmail, sendPickupRescheduledEmail } from '@/lib/services/customer-emails';
import { sendCleanerPickupRescheduledEmails } from '@/lib/services/staff-emails';
import { approvePrice, declinePrice } from '@/lib/services/price-approval';
import { todayInOslo, tomorrowInOslo } from '@/lib/utils/date';
import {
  createSubscriptionAction,
  forceAcceptAgreementAction,
  validatePromoCodeAction,
  getCheckoutStatusAction,
  getPickupPrefillAction,
  updateOrderSelectionAction,
  updateOrderSpecialInstructionsAction,
  updateOrderDeliveryAction,
  updateOrderAddressAction,
  cancelOrderAction,
  updateOrderPickupDateAction,
  approvePriceAction,
  declinePriceAction,
  type CreateSubscriptionInput,
} from './actions';

const m = (fn: unknown) => fn as Mock;

const PROMO = {
  promo_code_id: 'promo-1',
  code: 'WELCOME',
  discount_type: 'percentage' as const,
  discount_value: 20,
  max_discount_ore: null,
};

const ALL_PICKUP_WEEKDAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];

/** A pickup date the checkout validation accepts: a few days from now. */
const PICKUP_DATE = new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10);

const baseInput: CreateSubscriptionInput = {
  location: 'Bergen',
  selection: {
    bags: 2,
    beddingSets: 1,
    everydayItems: 0,
    formalItems: 3,
    ironBedding: false,
  },
  isRecurring: true,
  frequency: 'weekly',
  firstPickupDate: PICKUP_DATE,
  pickupAddress: {
    street: 'Storgata 1',
    postalCode: '5003',
    city: 'Bergen',
    country: 'Norge',
    specialInstructions: 'Ring på',
  },
  deliveryIfAbsent: 'leave_at_door',
  termsAccepted: true,
};

/** Wire the common happy-path return values; individual tests override as needed. */
function happyPathMocks() {
  getUser.mockResolvedValue({ data: { user: { id: 'user-1' } } });
  m(getCustomerByUserId).mockResolvedValue({ id: 'cust-1' });
  m(getActiveSubscriptionByCustomerId).mockResolvedValue(null);
  m(getAvailableWeekdaysForCity).mockResolvedValue([...ALL_PICKUP_WEEKDAYS]);
  m(findAvailableCleaner).mockResolvedValue({ id: 'cleaner-1', display_name: 'Kari' });
  m(createVippsAgreement).mockResolvedValue({
    agreementId: 'agr-1',
    vippsConfirmationUrl: 'https://vipps.example/redirect',
  });
  m(createPaymentAgreement).mockResolvedValue({ id: 'pa-1' });
  m(createSubscription).mockResolvedValue({ id: 'sub-1' });
}

beforeEach(() => {
  vi.clearAllMocks();
  flags.subscriptionsOffered = true;
});

describe('createSubscriptionAction — auth & customer guards', () => {
  it('rejects an unauthenticated user', async () => {
    getUser.mockResolvedValue({ data: { user: null } });
    const result = await createSubscriptionAction(baseInput);
    expect(result.error).toBe('Not authenticated');
    expect(createPaymentAgreement).not.toHaveBeenCalled();
  });

  it('rejects when no customer record exists', async () => {
    getUser.mockResolvedValue({ data: { user: { id: 'user-1' } } });
    m(getCustomerByUserId).mockResolvedValue(null);
    const result = await createSubscriptionAction(baseInput);
    expect(result.error).toBe('Customer not found');
  });
});

describe('createSubscriptionAction — address and date validation', () => {
  const withAddress = (pickupAddress: Partial<CreateSubscriptionInput['pickupAddress']>) => ({
    ...baseInput,
    pickupAddress: { ...baseInput.pickupAddress, ...pickupAddress },
  });

  it.each([
    ['a malformed postal code', withAddress({ postalCode: '01500' })],
    ['a postal code outside the service area', withAddress({ postalCode: '7010' })],
    ['an Oslo postal code while only Bergen is offered', withAddress({ postalCode: '0150' })],
    ['a too-short street', withAddress({ street: ' A ' })],
    ['too-long pickup instructions', withAddress({ specialInstructions: 'x'.repeat(501) })],
    ['too-long wash instructions', { ...baseInput, washInstructions: 'x'.repeat(501) }],
    ['a missing delivery choice', { ...baseInput, deliveryIfAbsent: undefined as unknown as 'leave_at_door' }],
    ['an unknown delivery choice', { ...baseInput, deliveryIfAbsent: 'neighbour' as unknown as 'leave_at_door' }],
    ['a too-long delivery note', { ...baseInput, deliveryIfAbsent: 'other' as const, deliveryInstructions: 'x'.repeat(501) }],
    ['«Annet» without a note', { ...baseInput, deliveryIfAbsent: 'other' as const, deliveryInstructions: '   ' }],
    ['an unparseable date', { ...baseInput, firstPickupDate: 'i morgen' }],
    ['a pickup date in the past', { ...baseInput, firstPickupDate: '2020-01-06' }],
    ['a pickup date yesterday', { ...baseInput, firstPickupDate: new Date(Date.now() - 86_400_000 * 2).toISOString().slice(0, 10) }],
    ['an unknown city', { ...baseInput, location: 'Trondheim' as 'Bergen' }],
  ])('rejects %s before any Vipps agreement is created', async (_label, input) => {
    happyPathMocks();

    const result = await createSubscriptionAction(input);

    expect(result.error).toBe('Invalid checkout input');
    expect(result.displayError).toBeTruthy();
    expect(createVippsAgreement).not.toHaveBeenCalled();
    expect(createPaymentAgreement).not.toHaveBeenCalled();
  });

  it('rejects a weekday no cleaner in the city works', async () => {
    happyPathMocks();
    m(getAvailableWeekdaysForCity).mockResolvedValue([]);

    const result = await createSubscriptionAction(baseInput);

    expect(result.error).toBe('No cleaner available on pickup weekday');
    expect(createVippsAgreement).not.toHaveBeenCalled();
  });

  it('stores the trimmed street', async () => {
    happyPathMocks();

    await createSubscriptionAction(withAddress({ street: '  Storgata 1  ' }));

    expect(createSubscription).toHaveBeenCalledWith(
      expect.objectContaining({
        order_defaults: expect.objectContaining({
          initial_address: expect.objectContaining({ street: 'Storgata 1' }),
        }),
      })
    );
  });

  it('stores «Annet» and the trimmed delivery note in order_defaults', async () => {
    happyPathMocks();

    await createSubscriptionAction({
      ...baseInput,
      deliveryIfAbsent: 'other',
      deliveryInstructions: '  Sett posen i boden  ',
    });

    expect(createSubscription).toHaveBeenCalledWith(
      expect.objectContaining({
        order_defaults: expect.objectContaining({
          delivery_if_absent: 'other',
          delivery_instructions: 'Sett posen i boden',
        }),
      })
    );
  });

  it('stores the trimmed wash instructions in order_defaults', async () => {
    happyPathMocks();

    await createSubscriptionAction({ ...baseInput, washInstructions: '  Håndklær på 60 grader  ' });

    expect(createSubscription).toHaveBeenCalledWith(
      expect.objectContaining({
        order_defaults: expect.objectContaining({ special_instructions: 'Håndklær på 60 grader' }),
      })
    );
  });

  it('drops the delivery note for every choice but «Annet»', async () => {
    happyPathMocks();

    await createSubscriptionAction({
      ...baseInput,
      deliveryIfAbsent: 'leave_at_door',
      deliveryInstructions: 'Sett posen i boden',
    });

    expect(createSubscription).toHaveBeenCalledWith(
      expect.objectContaining({
        order_defaults: expect.objectContaining({
          delivery_if_absent: 'leave_at_door',
          delivery_instructions: undefined,
        }),
      })
    );
  });
});

describe('createSubscriptionAction — promo handling', () => {
  it('aborts checkout when the promo code is invalid', async () => {
    happyPathMocks();
    m(validatePromoCode).mockResolvedValue({ valid: false, error: 'Ugyldig rabattkode' });

    const result = await createSubscriptionAction({ ...baseInput, promoCode: 'BADCODE' });

    expect(result.displayError).toBe('Ugyldig rabattkode');
    expect(result.error).toBe('Invalid promo code');
    expect(createPaymentAgreement).not.toHaveBeenCalled();
  });

  it('locks a valid promo snapshot into the payment agreement metadata', async () => {
    happyPathMocks();
    m(validatePromoCode).mockResolvedValue({ valid: true, promo: PROMO });

    await createSubscriptionAction({ ...baseInput, promoCode: 'WELCOME' });

    expect(createPaymentAgreement).toHaveBeenCalledWith(
      expect.objectContaining({ provider_metadata: expect.objectContaining({ promo: PROMO }) })
    );
  });
});

describe('createSubscriptionAction — terms consent', () => {
  it('rejects a checkout without consent before touching Vipps or the database', async () => {
    happyPathMocks();

    const result = await createSubscriptionAction({ ...baseInput, termsAccepted: false });

    expect(result.displayError).toBe('Du må akseptere salgsvilkårene for å fortsette');
    expect(result.error).toBe('Terms not accepted');
    expect(validatePromoCode).not.toHaveBeenCalled();
    expect(createVippsAgreement).not.toHaveBeenCalled();
    expect(createPaymentAgreement).not.toHaveBeenCalled();
    expect(createSubscription).not.toHaveBeenCalled();
  });

  it('rejects a truthy non-boolean consent value (strict check, never trust the client)', async () => {
    happyPathMocks();

    const result = await createSubscriptionAction({
      ...baseInput,
      termsAccepted: 'yes' as unknown as boolean,
    });

    expect(result.error).toBe('Terms not accepted');
    expect(createVippsAgreement).not.toHaveBeenCalled();
  });

  it('stamps terms_consent with the server version, a server timestamp and the early-start request', async () => {
    happyPathMocks();
    const before = Date.now();

    await createSubscriptionAction(baseInput);

    const metadata = m(createPaymentAgreement).mock.calls[0][0].provider_metadata as {
      terms_consent: { terms_version: string; accepted_at: string; early_start_requested: boolean };
    };
    expect(metadata.terms_consent.terms_version).toBe(TERMS_VERSION);
    expect(metadata.terms_consent.early_start_requested).toBe(true);
    // ISO-8601 round-trip proves it is a real timestamp, taken now, by the server
    const acceptedAt = new Date(metadata.terms_consent.accepted_at);
    expect(acceptedAt.toISOString()).toBe(metadata.terms_consent.accepted_at);
    expect(acceptedAt.getTime()).toBeGreaterThanOrEqual(before);
    expect(acceptedAt.getTime()).toBeLessThanOrEqual(Date.now());
  });

  it('keeps terms_consent alongside order_defaults and promo on a one-time checkout', async () => {
    happyPathMocks();
    m(validatePromoCode).mockResolvedValue({ valid: true, promo: PROMO });

    await createSubscriptionAction({ ...baseInput, isRecurring: false, frequency: undefined, promoCode: 'WELCOME' });

    expect(createPaymentAgreement).toHaveBeenCalledWith(
      expect.objectContaining({
        provider_metadata: expect.objectContaining({
          terms_consent: expect.objectContaining({ terms_version: TERMS_VERSION, early_start_requested: true }),
          order_defaults: expect.objectContaining({ location_city: 'Bergen' }),
          promo: PROMO,
        }),
      })
    );
  });
});

describe('createSubscriptionAction — recurring orders', () => {
  it('blocks a second active subscription', async () => {
    happyPathMocks();
    m(getActiveSubscriptionByCustomerId).mockResolvedValue({ id: 'existing-sub', status: 'active' });

    const result = await createSubscriptionAction(baseInput);

    expect(result.displayError).toBe('Du har allerede et aktivt abonnement');
    expect(createVippsAgreement).not.toHaveBeenCalled();
  });

  it('discards an abandoned pending_payment subscription and continues checkout', async () => {
    happyPathMocks();
    m(getActiveSubscriptionByCustomerId).mockResolvedValue({ id: 'stale-sub', status: 'pending_payment' });
    m(cancelSubscriptionAction).mockResolvedValue({ success: true, hasInFlightOrder: false });

    const result = await createSubscriptionAction(baseInput);

    expect(cancelSubscriptionAction).toHaveBeenCalledWith('stale-sub');
    expect(createSubscription).toHaveBeenCalledOnce();
    expect(result).toEqual({ redirectUrl: 'https://vipps.example/redirect', agreementId: 'agr-1' });
  });

  it('aborts checkout when the stale pending subscription cannot be discarded', async () => {
    happyPathMocks();
    m(getActiveSubscriptionByCustomerId).mockResolvedValue({ id: 'stale-sub', status: 'pending_payment' });
    m(cancelSubscriptionAction).mockResolvedValue({ success: false, error: 'Kunne ikke kansellere abonnementet' });

    const result = await createSubscriptionAction(baseInput);

    expect(result.displayError).toBe('Kunne ikke starte en ny bestilling. Prøv igjen.');
    expect(createVippsAgreement).not.toHaveBeenCalled();
    expect(createSubscription).not.toHaveBeenCalled();
  });

  it('creates a payment agreement + subscription and returns the Vipps redirect', async () => {
    happyPathMocks();

    const result = await createSubscriptionAction(baseInput);

    expect(createVippsAgreement).toHaveBeenCalledWith(expect.objectContaining({ frequency: 'weekly' }));
    expect(createPaymentAgreement).toHaveBeenCalledWith(
      expect.objectContaining({
        customer_id: 'cust-1',
        provider_agreement_id: 'agr-1',
        provider_metadata: expect.objectContaining({
          terms_consent: expect.objectContaining({ terms_version: TERMS_VERSION }),
        }),
      })
    );
    // Recurring checkouts keep order_defaults on the subscription, not the agreement
    expect(m(createPaymentAgreement).mock.calls[0][0].provider_metadata).not.toHaveProperty('order_defaults');
    expect(createSubscription).toHaveBeenCalledWith(
      expect.objectContaining({
        customer_id: 'cust-1',
        frequency: 'weekly',
        payment_agreement_id: 'pa-1',
        order_defaults: expect.objectContaining({
          first_pickup_date: PICKUP_DATE,
          default_cleaner_id: 'cleaner-1',
          // Ironing isn't offered yet: the 3 formal items are dropped
          default_needs_ironing: false,
          customer_estimate: expect.objectContaining({
            bags: 2,
            bedding_sets: 1,
            iron_formal_items: 0,
            // 2*29900 + 1*29900 + 10400 + 1830 = 101930
            estimated_total_ore: 101930,
          }),
        }),
      })
    );
    expect(result).toEqual({ redirectUrl: 'https://vipps.example/redirect', agreementId: 'agr-1' });
  });

  it('rejects an empty selection before touching Vipps', async () => {
    happyPathMocks();

    const result = await createSubscriptionAction({
      ...baseInput,
      selection: { bags: 0, beddingSets: 0, everydayItems: 0, formalItems: 0, ironBedding: false },
    });

    expect(result.displayError).toBe('Velg noe å vaske først');
    expect(createVippsAgreement).not.toHaveBeenCalled();
    expect(createPaymentAgreement).not.toHaveBeenCalled();
  });

  it('derives default_needs_ironing: false for a wash-only selection', async () => {
    happyPathMocks();

    await createSubscriptionAction({
      ...baseInput,
      selection: { bags: 2, beddingSets: 0, everydayItems: 0, formalItems: 0, ironBedding: false },
    });

    expect(createSubscription).toHaveBeenCalledWith(
      expect.objectContaining({
        order_defaults: expect.objectContaining({ default_needs_ironing: false }),
      })
    );
  });

  it('keeps bedding ironing: needs ironing, the choice and 50 kr per set in the estimate', async () => {
    happyPathMocks();

    await createSubscriptionAction({
      ...baseInput,
      selection: { bags: 2, beddingSets: 1, everydayItems: 0, formalItems: 0, ironBedding: true },
    });

    expect(createSubscription).toHaveBeenCalledWith(
      expect.objectContaining({
        order_defaults: expect.objectContaining({
          default_needs_ironing: true,
          customer_estimate: expect.objectContaining({
            bedding_sets: 1,
            iron_bedding: true,
            // 2*29900 + 1*29900 + 1*5000 + 10400 + 1830 = 106930
            estimated_total_ore: 106930,
          }),
        }),
      })
    );
  });

  it('surfaces a failure to create the subscription', async () => {
    happyPathMocks();
    m(createSubscription).mockResolvedValue(null);

    const result = await createSubscriptionAction(baseInput);
    expect(result.error).toBe('Failed to create subscription');
  });
});

describe('createSubscriptionAction — one-time orders', () => {
  const oneTimeInput: CreateSubscriptionInput = { ...baseInput, isRecurring: false, frequency: undefined };

  it('stores order_defaults on the agreement, uses a monthly Vipps interval, and creates no subscription', async () => {
    happyPathMocks();

    const result = await createSubscriptionAction(oneTimeInput);

    // Vipps requires an interval; one-time orders borrow 'monthly'
    expect(createVippsAgreement).toHaveBeenCalledWith(expect.objectContaining({ frequency: 'monthly' }));
    // no duplicate-subscription check for one-time orders
    expect(getActiveSubscriptionByCustomerId).not.toHaveBeenCalled();
    expect(createPaymentAgreement).toHaveBeenCalledWith(
      expect.objectContaining({
        provider_metadata: expect.objectContaining({
          order_defaults: expect.objectContaining({
            location_city: 'Bergen',
            customer_estimate: expect.objectContaining({ bags: 2 }),
          }),
        }),
      })
    );
    expect(createSubscription).not.toHaveBeenCalled();
    expect(result.redirectUrl).toBe('https://vipps.example/redirect');
  });

  it('surfaces a failure to create the payment agreement', async () => {
    happyPathMocks();
    m(createPaymentAgreement).mockResolvedValue(null);

    const result = await createSubscriptionAction(oneTimeInput);
    expect(result.error).toBe('Failed to create payment agreement');
  });
});

describe('createSubscriptionAction — subscriptions not offered', () => {
  beforeEach(() => {
    flags.subscriptionsOffered = false;
  });

  it('turns a recurring request into a one-time checkout: no subscription, order_defaults on the agreement', async () => {
    happyPathMocks();

    // baseInput asks for a weekly subscription (isRecurring: true)
    const result = await createSubscriptionAction(baseInput);

    expect(createSubscription).not.toHaveBeenCalled();
    // one-time orders borrow the 'monthly' Vipps interval
    expect(createVippsAgreement).toHaveBeenCalledWith(expect.objectContaining({ frequency: 'monthly' }));
    expect(createPaymentAgreement).toHaveBeenCalledWith(
      expect.objectContaining({
        provider_metadata: expect.objectContaining({
          order_defaults: expect.objectContaining({
            location_city: 'Bergen',
            first_pickup_date: PICKUP_DATE,
          }),
        }),
      })
    );
    expect(result).toEqual({ redirectUrl: 'https://vipps.example/redirect', agreementId: 'agr-1' });
  });

  it('skips the one-subscription-per-customer check, so an existing subscription neither blocks checkout nor gets cancelled', async () => {
    happyPathMocks();
    m(getActiveSubscriptionByCustomerId).mockResolvedValue({ id: 'existing-sub', status: 'active' });

    const result = await createSubscriptionAction(baseInput);

    expect(getActiveSubscriptionByCustomerId).not.toHaveBeenCalled();
    expect(cancelSubscriptionAction).not.toHaveBeenCalled();
    expect(result.redirectUrl).toBe('https://vipps.example/redirect');
  });
});

describe('validatePromoCodeAction', () => {
  it('requires authentication', async () => {
    getUser.mockResolvedValue({ data: { user: null } });
    expect(await validatePromoCodeAction('WELCOME')).toEqual({ valid: false, error: 'Ikke autentisert' });
  });

  it('returns the validation error for an invalid code', async () => {
    getUser.mockResolvedValue({ data: { user: { id: 'user-1' } } });
    m(getCustomerByUserId).mockResolvedValue({ id: 'cust-1' });
    m(validatePromoCode).mockResolvedValue({ valid: false, error: 'Rabattkoden har utløpt' });

    expect(await validatePromoCodeAction('OLD')).toEqual({ valid: false, error: 'Rabattkoden har utløpt' });
  });

  it('builds a percentage discount label', async () => {
    getUser.mockResolvedValue({ data: { user: { id: 'user-1' } } });
    m(getCustomerByUserId).mockResolvedValue({ id: 'cust-1' });
    m(validatePromoCode).mockResolvedValue({ valid: true, promo: PROMO });

    expect(await validatePromoCodeAction('WELCOME')).toEqual({
      valid: true,
      discountLabel: '20% rabatt',
      terms: { discount_type: 'percentage', discount_value: 20, max_discount_ore: null },
    });
  });

  it('builds a fixed-amount discount label in kroner', async () => {
    getUser.mockResolvedValue({ data: { user: { id: 'user-1' } } });
    m(getCustomerByUserId).mockResolvedValue({ id: 'cust-1' });
    m(validatePromoCode).mockResolvedValue({
      valid: true,
      promo: { ...PROMO, discount_type: 'fixed', discount_value: 10000 }, // 10000 øre = 100 kr
    });

    expect(await validatePromoCodeAction('HUNDRED')).toEqual({
      valid: true,
      discountLabel: '100 kr rabatt',
      terms: { discount_type: 'fixed', discount_value: 10000, max_discount_ore: null },
    });
  });
});

describe('getCheckoutStatusAction', () => {
  const getAgreement = vi.fn();

  /** Authenticate a customer whose latest agreement has the given DB status. */
  function withLatestAgreement(dbStatus: string, providerMetadata: Record<string, unknown> | null = null) {
    getUser.mockResolvedValue({ data: { user: { id: 'user-1' } } });
    m(getCustomerByUserId).mockResolvedValue({ id: 'cust-1' });
    m(getPaymentAgreementsByCustomerId).mockResolvedValue([
      { id: 'pa-1', provider_agreement_id: 'agr-1', status: dbStatus, provider_metadata: providerMetadata },
    ]);
    m(createVippsRecurringClient).mockReturnValue({ getAgreement });
    m(getOrderByPaymentAgreementId).mockResolvedValue(null);
  }

  it('returns "unknown" for an unauthenticated user', async () => {
    getUser.mockResolvedValue({ data: { user: null } });
    expect(await getCheckoutStatusAction()).toEqual({ status: 'unknown' });
    expect(getPaymentAgreementsByCustomerId).not.toHaveBeenCalled();
  });

  it('returns "unknown" when no customer record exists', async () => {
    getUser.mockResolvedValue({ data: { user: { id: 'user-1' } } });
    m(getCustomerByUserId).mockResolvedValue(null);
    expect(await getCheckoutStatusAction()).toEqual({ status: 'unknown' });
  });

  it('returns "unknown" when the customer has no agreements', async () => {
    getUser.mockResolvedValue({ data: { user: { id: 'user-1' } } });
    m(getCustomerByUserId).mockResolvedValue({ id: 'cust-1' });
    m(getPaymentAgreementsByCustomerId).mockResolvedValue([]);
    expect(await getCheckoutStatusAction()).toEqual({ status: 'unknown' });
  });

  it('reports "active" once the DB agreement is active AND the first order exists, without asking Vipps', async () => {
    withLatestAgreement('active');
    m(getOrderByPaymentAgreementId).mockResolvedValue({ id: 'ord-1' });

    expect(await getCheckoutStatusAction()).toEqual({ status: 'active', recurring: true });
    expect(getOrderByPaymentAgreementId).toHaveBeenCalledWith('pa-1');
    expect(getAgreement).not.toHaveBeenCalled();
  });

  it('reports "pending" while the DB agreement is active but the first order does not exist yet', async () => {
    withLatestAgreement('active');
    m(getOrderByPaymentAgreementId).mockResolvedValue(null);

    expect(await getCheckoutStatusAction()).toEqual({ status: 'pending', recurring: true });
    expect(getAgreement).not.toHaveBeenCalled();
  });

  it('reports "cancelled" for a stopped DB agreement without asking Vipps', async () => {
    withLatestAgreement('stopped');
    expect(await getCheckoutStatusAction()).toEqual({ status: 'cancelled', recurring: true });
    expect(getAgreement).not.toHaveBeenCalled();
  });

  it('reports "cancelled" for an expired DB agreement without asking Vipps', async () => {
    withLatestAgreement('expired');
    expect(await getCheckoutStatusAction()).toEqual({ status: 'cancelled', recurring: true });
    expect(getAgreement).not.toHaveBeenCalled();
  });

  it('while the DB agreement is pending, maps Vipps STOPPED (user aborted) to "cancelled"', async () => {
    withLatestAgreement('pending');
    getAgreement.mockResolvedValue({ status: 'STOPPED' });
    expect(await getCheckoutStatusAction()).toEqual({ status: 'cancelled', recurring: true });
    expect(getAgreement).toHaveBeenCalledWith('agr-1');
  });

  it('while the DB agreement is pending, maps Vipps EXPIRED to "cancelled"', async () => {
    withLatestAgreement('pending');
    getAgreement.mockResolvedValue({ status: 'EXPIRED' });
    expect(await getCheckoutStatusAction()).toEqual({ status: 'cancelled', recurring: true });
  });

  it('never reports "active" from Vipps alone: DB pending + Vipps ACTIVE is "pending" (webhook not landed)', async () => {
    withLatestAgreement('pending');
    getAgreement.mockResolvedValue({ status: 'ACTIVE' });
    expect(await getCheckoutStatusAction()).toEqual({ status: 'pending', recurring: true });
    expect(getOrderByPaymentAgreementId).not.toHaveBeenCalled();
  });

  it('while the DB agreement is pending, maps Vipps PENDING to "pending"', async () => {
    withLatestAgreement('pending');
    getAgreement.mockResolvedValue({ status: 'PENDING' });
    expect(await getCheckoutStatusAction()).toEqual({ status: 'pending', recurring: true });
  });

  it('stays "pending" when Vipps is unreachable', async () => {
    withLatestAgreement('pending');
    getAgreement.mockRejectedValue(new Error('network down'));
    expect(await getCheckoutStatusAction()).toEqual({ status: 'pending', recurring: true });
  });

  it('checks the most recently created agreement', async () => {
    getUser.mockResolvedValue({ data: { user: { id: 'user-1' } } });
    m(getCustomerByUserId).mockResolvedValue({ id: 'cust-1' });
    // getPaymentAgreementsByCustomerId returns newest-first; the latest is [0]
    m(getPaymentAgreementsByCustomerId).mockResolvedValue([
      { id: 'pa-2', provider_agreement_id: 'agr-2', status: 'pending', provider_metadata: null },
      { id: 'pa-1', provider_agreement_id: 'agr-1', status: 'active', provider_metadata: null },
    ]);
    m(createVippsRecurringClient).mockReturnValue({ getAgreement });
    getAgreement.mockResolvedValue({ status: 'STOPPED' });

    expect(await getCheckoutStatusAction()).toEqual({ status: 'cancelled', recurring: true });
    expect(getAgreement).toHaveBeenCalledWith('agr-2');
    expect(getOrderByPaymentAgreementId).not.toHaveBeenCalled();
  });

  it('reports a one-time checkout (order_defaults on the agreement) as not recurring', async () => {
    withLatestAgreement('active', { order_defaults: { first_pickup_date: '2026-10-20' } });
    m(getOrderByPaymentAgreementId).mockResolvedValue({ id: 'ord-1' });

    expect(await getCheckoutStatusAction()).toEqual({ status: 'active', recurring: false });
  });
});

describe('forceAcceptAgreementAction', () => {
  const forceAcceptAgreement = vi.fn();

  it('refuses before touching auth, the DB or Vipps when force-accept is not allowed', async () => {
    m(isVippsForceAcceptAllowed).mockReturnValue(false);

    const result = await forceAcceptAgreementAction('agr-1');

    expect(result).toEqual({
      success: false,
      error: 'Auto-godkjenning er ikke aktivert i dette miljøet',
    });
    expect(getUser).not.toHaveBeenCalled();
    expect(getPaymentAgreementByProviderId).not.toHaveBeenCalled();
    expect(createVippsRecurringClient).not.toHaveBeenCalled();
    expect(forceAcceptAgreement).not.toHaveBeenCalled();
  });

  it('force-accepts with the whitelisted test phone and resolves once the webhook activated the agreement', async () => {
    m(isVippsForceAcceptAllowed).mockReturnValue(true);
    getUser.mockResolvedValue({ data: { user: { id: 'user-1' } } });
    m(getCustomerByUserId).mockResolvedValue({ id: 'cust-1' });
    m(getPaymentAgreementByProviderId)
      .mockResolvedValueOnce({ id: 'pa-1', customer_id: 'cust-1', status: 'pending' }) // ownership check
      .mockResolvedValueOnce({ id: 'pa-1', customer_id: 'cust-1', status: 'active' }); // first poll
    m(createVippsRecurringClient).mockReturnValue({ forceAcceptAgreement });
    m(pickVippsTestPhone).mockReturnValue('4746170809');

    const result = await forceAcceptAgreementAction('agr-1');

    expect(result).toEqual({ success: true });
    expect(pickVippsTestPhone).toHaveBeenCalledWith('cust-1');
    expect(forceAcceptAgreement).toHaveBeenCalledWith('agr-1', '4746170809');
  });
});

describe('getPickupPrefillAction', () => {
  it('returns null when not authenticated', async () => {
    getUser.mockResolvedValue({ data: { user: null } });
    expect(await getPickupPrefillAction()).toBeNull();
    expect(getMostRecentOrderAddressByCustomerId).not.toHaveBeenCalled();
  });

  it('returns null when the user has no customer record', async () => {
    getUser.mockResolvedValue({ data: { user: { id: 'user-1' } } });
    m(getCustomerByUserId).mockResolvedValue(null);
    expect(await getPickupPrefillAction()).toBeNull();
  });

  it('returns null when the customer has no previous orders', async () => {
    getUser.mockResolvedValue({ data: { user: { id: 'user-1' } } });
    m(getCustomerByUserId).mockResolvedValue({ id: 'cust-1' });
    m(getMostRecentOrderAddressByCustomerId).mockResolvedValue(null);
    expect(await getPickupPrefillAction()).toBeNull();
  });

  it('maps the most recent order address to prefill fields', async () => {
    getUser.mockResolvedValue({ data: { user: { id: 'user-1' } } });
    m(getCustomerByUserId).mockResolvedValue({ id: 'cust-1' });
    m(getMostRecentOrderAddressByCustomerId).mockResolvedValue({
      street: 'Storgata 1',
      postal_code: '5003',
      special_instructions_address: 'Ring på',
    });
    expect(await getPickupPrefillAction()).toEqual({
      street: 'Storgata 1',
      postalCode: '5003',
      specialInstructions: 'Ring på',
    });
    expect(getMostRecentOrderAddressByCustomerId).toHaveBeenCalledWith('cust-1');
  });

  it('maps a null instructions field to an empty string', async () => {
    getUser.mockResolvedValue({ data: { user: { id: 'user-1' } } });
    m(getCustomerByUserId).mockResolvedValue({ id: 'cust-1' });
    m(getMostRecentOrderAddressByCustomerId).mockResolvedValue({
      street: 'Storgata 1',
      postal_code: '5003',
      special_instructions_address: null,
    });
    const result = await getPickupPrefillAction();
    expect(result?.specialInstructions).toBe('');
  });
});

describe('updateOrderSelectionAction', () => {
  const eqMock = vi.fn();
  const updateMock = vi.fn(() => ({ eq: eqMock }));

  const selection: OrderSelection = {
    bags: 2,
    beddingSets: 1,
    everydayItems: 0,
    formalItems: 3,
    ironBedding: false,
  };

  /** Authenticated customer owning an editable order; tests override as needed. */
  function withEditableOrder(status = 'pickup_scheduled') {
    getUser.mockResolvedValue({ data: { user: { id: 'user-1' } } });
    m(getCustomerByUserId).mockResolvedValue({ id: 'cust-1' });
    m(getOrderWithDetailsByIdAndCustomerId).mockResolvedValue({ id: 'order-1', status });
    eqMock.mockResolvedValue({ error: null });
    m(createAdminClient).mockReturnValue({ from: vi.fn(() => ({ update: updateMock })) });
  }

  it('rejects an unauthenticated user', async () => {
    getUser.mockResolvedValue({ data: { user: null } });
    const result = await updateOrderSelectionAction('order-1', selection);
    expect(result).toEqual({ success: false, error: 'Du er logget ut. Logg inn på nytt og prøv igjen.' });
    expect(updateMock).not.toHaveBeenCalled();
  });

  it('rejects when no customer record exists', async () => {
    getUser.mockResolvedValue({ data: { user: { id: 'user-1' } } });
    m(getCustomerByUserId).mockResolvedValue(null);
    const result = await updateOrderSelectionAction('order-1', selection);
    expect(result).toEqual({ success: false, error: 'Vi fant ikke kundeprofilen din. Logg inn på nytt og prøv igjen.' });
  });

  it("rejects an order that isn't the customer's", async () => {
    getUser.mockResolvedValue({ data: { user: { id: 'user-1' } } });
    m(getCustomerByUserId).mockResolvedValue({ id: 'cust-1' });
    m(getOrderWithDetailsByIdAndCustomerId).mockResolvedValue(null);
    const result = await updateOrderSelectionAction('order-1', selection);
    expect(result).toEqual({ success: false, error: 'Vi fant ikke bestillingen. Last siden på nytt og prøv igjen.' });
  });

  it('rejects editing after pickup', async () => {
    withEditableOrder('picked_up');
    const result = await updateOrderSelectionAction('order-1', selection);
    expect(result).toEqual({ success: false, error: 'Kan ikke endre bestillingen etter henting' });
    expect(updateMock).not.toHaveBeenCalled();
  });

  it('rejects an empty selection', async () => {
    withEditableOrder();
    const result = await updateOrderSelectionAction('order-1', {
      bags: 0,
      beddingSets: 0,
      everydayItems: 0,
      formalItems: 0,
      ironBedding: false,
    });
    expect(result).toEqual({ success: false, error: 'Velg noe å vaske først' });
    expect(updateMock).not.toHaveBeenCalled();
  });

  it('writes needs_ironing and the recomputed estimate together, dropping unoffered ironing', async () => {
    withEditableOrder();

    const result = await updateOrderSelectionAction('order-1', selection);

    expect(result).toEqual({ success: true });
    expect(updateMock).toHaveBeenCalledWith({
      // Ironing isn't offered yet: the 3 formal items are dropped
      needs_ironing: false,
      customer_estimate: {
        bags: 2,
        bedding_sets: 1,
        iron_everyday_items: 0,
        iron_formal_items: 0,
        iron_bedding: false,
        estimated_total_ore: calculateCustomerEstimate({ ...selection, formalItems: 0 }).totalOre,
      },
    });
    expect(eqMock).toHaveBeenCalledWith('id', 'order-1');
  });

  it('sanitizes ironBedding without bedding sets and derives needs_ironing: false', async () => {
    withEditableOrder();

    await updateOrderSelectionAction('order-1', {
      bags: 1,
      beddingSets: 0,
      everydayItems: 0,
      formalItems: 0,
      ironBedding: true,
    });

    expect(updateMock).toHaveBeenCalledWith(
      expect.objectContaining({
        needs_ironing: false,
        customer_estimate: expect.objectContaining({ iron_bedding: false }),
      })
    );
  });

  it('stores bedding ironing: needs_ironing true and the ironing in the estimate', async () => {
    withEditableOrder();

    await updateOrderSelectionAction('order-1', { ...selection, ironBedding: true });

    expect(updateMock).toHaveBeenCalledWith({
      needs_ironing: true,
      customer_estimate: {
        bags: 2,
        bedding_sets: 1,
        iron_everyday_items: 0,
        // The 3 formal items are dropped: ironing of clothes is not offered
        iron_formal_items: 0,
        iron_bedding: true,
        // 2*29900 + 1*29900 + 1*5000 + 10400 + 1830 = 106930
        estimated_total_ore: 106930,
      },
    });
  });

  it('clamps out-of-range counts before persisting', async () => {
    withEditableOrder();

    await updateOrderSelectionAction('order-1', {
      bags: -3,
      beddingSets: 1,
      everydayItems: 999,
      formalItems: 0,
      ironBedding: false,
    });

    expect(updateMock).toHaveBeenCalledWith(
      expect.objectContaining({
        customer_estimate: expect.objectContaining({ bags: 0, bedding_sets: 1, iron_everyday_items: 0 }),
      })
    );
  });

  it('surfaces a database failure', async () => {
    withEditableOrder();
    eqMock.mockResolvedValue({ error: { message: 'boom' } });

    const result = await updateOrderSelectionAction('order-1', selection);
    expect(result).toEqual({ success: false, error: 'Vi klarte ikke å lagre endringen. Prøv igjen.' });
  });
});

describe('updateOrderPickupDateAction', () => {
  const eqMock = vi.fn();
  const updateMock = vi.fn(() => ({ eq: eqMock }));

  const ALL_WEEKDAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'] as const;
  const WORKS_EVERY_DAY = { mon: true, tue: true, wed: true, thu: true, fri: true, sat: true, sun: true };
  const WORKS_NEVER = { mon: false, tue: false, wed: false, thu: false, fri: false, sat: false, sun: false };

  // Dates relative to today (Norwegian calendar): the action compares against
  // the real clock (pickup-day cutoff, earliest date, 60 days ahead).
  const plusDays = (isoDate: string, days: number) =>
    new Date(Date.parse(isoDate) + days * 86_400_000).toISOString().slice(0, 10);
  const OLD_DATE = plusDays(todayInOslo(), 5);
  const NEW_DATE = plusDays(todayInOslo(), 7);
  const NEW_DELIVERY_DATE = plusDays(NEW_DATE, 2);

  /** Authenticated customer owning a pickup_scheduled order with an assigned cleaner. */
  function withScheduledOrder(
    weeklySchedule = WORKS_EVERY_DAY,
    status = 'pickup_scheduled',
    scheduledDate = OLD_DATE
  ) {
    getUser.mockResolvedValue({ data: { user: { id: 'user-1' } } });
    m(getCustomerByUserId).mockResolvedValue({ id: 'cust-1' });
    m(getOrderWithDetailsByIdAndCustomerId).mockResolvedValue({
      id: 'order-1',
      status,
      scheduled_date: scheduledDate,
      updated_at: '2029-12-01T10:00:00+00:00',
      city: 'Bergen',
      cleaner_id: 'cleaner-1',
      cleaner: { id: 'cleaner-1', display_name: 'Kari', weekly_schedule: weeklySchedule },
    });
    m(getAvailableWeekdaysForCity).mockResolvedValue([...ALL_WEEKDAYS]);
    eqMock.mockResolvedValue({ error: null });
    m(createAdminClient).mockReturnValue({ from: vi.fn(() => ({ update: updateMock })) });
  }

  it('rejects rescheduling after pickup', async () => {
    withScheduledOrder(WORKS_EVERY_DAY, 'picked_up');

    const result = await updateOrderPickupDateAction('order-1', NEW_DATE);

    expect(result).toEqual({ success: false, error: 'Kan ikke endre hentedato etter at ordren er hentet' });
    expect(updateMock).not.toHaveBeenCalled();
    expect(sendPickupRescheduledEmail).not.toHaveBeenCalled();
    expect(sendCleanerPickupRescheduledEmails).not.toHaveBeenCalled();
  });

  it('refuses on the pickup day itself and tells the customer to contact us', async () => {
    withScheduledOrder(WORKS_EVERY_DAY, 'pickup_scheduled', todayInOslo());

    const result = await updateOrderPickupDateAction('order-1', NEW_DATE);

    expect(result).toEqual({
      success: false,
      error:
        'Du kan ikke lenger endre hentedatoen selv. Det er mulig til og med dagen før hentedagen. Ta kontakt med oss på post@nooracare.no, så hjelper vi deg.',
    });
    expect(updateMock).not.toHaveBeenCalled();
    expect(sendPickupRescheduledEmail).not.toHaveBeenCalled();
    expect(sendCleanerPickupRescheduledEmails).not.toHaveBeenCalled();
  });

  it('refuses when the pickup day is already past', async () => {
    withScheduledOrder(WORKS_EVERY_DAY, 'pending_assignment', plusDays(todayInOslo(), -1));

    const result = await updateOrderPickupDateAction('order-1', NEW_DATE);

    expect(result.success).toBe(false);
    expect(result.error).toContain('Du kan ikke lenger endre hentedatoen selv.');
    expect(updateMock).not.toHaveBeenCalled();
  });

  it('still allows a change the day before the pickup day', async () => {
    withScheduledOrder(WORKS_EVERY_DAY, 'pickup_scheduled', tomorrowInOslo());

    const result = await updateOrderPickupDateAction('order-1', NEW_DATE);

    expect(result.success).toBe(true);
    expect(updateMock).toHaveBeenCalled();
  });

  it('rejects a new date more than 60 days ahead (same limit as checkout)', async () => {
    withScheduledOrder();

    const result = await updateOrderPickupDateAction('order-1', plusDays(todayInOslo(), 61));

    expect(result).toEqual({
      success: false,
      error: 'Hentedatoen kan ikke være mer enn 60 dager frem i tid.',
    });
    expect(updateMock).not.toHaveBeenCalled();
    expect(sendCleanerPickupRescheduledEmails).not.toHaveBeenCalled();
  });

  it('accepts a new date exactly 60 days ahead', async () => {
    withScheduledOrder();

    const result = await updateOrderPickupDateAction('order-1', plusDays(todayInOslo(), 60));

    expect(result.success).toBe(true);
  });

  it('rejects a new date in the past', async () => {
    withScheduledOrder();

    const result = await updateOrderPickupDateAction('order-1', plusDays(todayInOslo(), -1));

    expect(result).toEqual({
      success: false,
      error: 'Hentedatoen er ikke lenger tilgjengelig. Velg en ny dato.',
    });
    expect(updateMock).not.toHaveBeenCalled();
  });

  it('rejects a weekday with no cleaners in the city', async () => {
    withScheduledOrder();
    m(getAvailableWeekdaysForCity).mockResolvedValue([]);

    const result = await updateOrderPickupDateAction('order-1', NEW_DATE);

    expect(result).toEqual({ success: false, error: 'Ingen rensere tilgjengelig på denne dagen' });
    expect(updateMock).not.toHaveBeenCalled();
  });

  it('keeps the cleaner and writes only the new dates when they work on the new day', async () => {
    withScheduledOrder(WORKS_EVERY_DAY);

    const result = await updateOrderPickupDateAction('order-1', NEW_DATE);

    expect(findAvailableCleaner).not.toHaveBeenCalled();
    expect(updateMock).toHaveBeenCalledWith({ scheduled_date: NEW_DATE, delivery_date: NEW_DELIVERY_DATE });
    expect(eqMock).toHaveBeenCalledWith('id', 'order-1');
    expect(sendPickupRescheduledEmail).toHaveBeenCalledWith(
      'order-1',
      expect.objectContaining({ scheduled_date: OLD_DATE, updated_at: '2029-12-01T10:00:00+00:00' }),
      'customer'
    );
    expect(result).toEqual({
      success: true,
      newPickupDate: NEW_DATE,
      newDeliveryDate: NEW_DELIVERY_DATE,
      cleanerChanged: false,
      newCleanerName: undefined,
    });
  });

  it('notifies the cleaner side after the write, with the order as it was before the write', async () => {
    withScheduledOrder(WORKS_EVERY_DAY);

    await updateOrderPickupDateAction('order-1', NEW_DATE);

    expect(sendCleanerPickupRescheduledEmails).toHaveBeenCalledTimes(1);
    expect(sendCleanerPickupRescheduledEmails).toHaveBeenCalledWith(
      'order-1',
      expect.objectContaining({
        scheduled_date: OLD_DATE,
        cleaner_id: 'cleaner-1',
        updated_at: '2029-12-01T10:00:00+00:00',
      })
    );
    expect(m(sendCleanerPickupRescheduledEmails).mock.invocationCallOrder[0]).toBeGreaterThan(
      eqMock.mock.invocationCallOrder[0]
    );
  });

  it('reassigns to an available cleaner when the current one does not work on the new day', async () => {
    withScheduledOrder(WORKS_NEVER);
    m(findAvailableCleaner).mockResolvedValue({ id: 'cleaner-2', display_name: 'Ola' });

    const result = await updateOrderPickupDateAction('order-1', NEW_DATE);

    expect(findAvailableCleaner).toHaveBeenCalledWith('Bergen', expect.any(Date));
    expect(updateMock).toHaveBeenCalledWith(
      expect.objectContaining({
        scheduled_date: NEW_DATE,
        delivery_date: NEW_DELIVERY_DATE,
        cleaner_id: 'cleaner-2',
        assigned_at: expect.any(String),
      })
    );
    expect(result).toMatchObject({ success: true, cleanerChanged: true, newCleanerName: 'Ola' });
    // The previous cleaner id travels in the "before" row, so the service can
    // tell the old cleaner and the new one.
    expect(sendCleanerPickupRescheduledEmails).toHaveBeenCalledWith(
      'order-1',
      expect.objectContaining({ cleaner_id: 'cleaner-1', scheduled_date: OLD_DATE })
    );
  });

  it('fails when no replacement cleaner is available', async () => {
    withScheduledOrder(WORKS_NEVER);
    m(findAvailableCleaner).mockResolvedValue(null);

    const result = await updateOrderPickupDateAction('order-1', NEW_DATE);

    expect(result).toEqual({
      success: false,
      error: 'Ingen rensere tilgjengelig på denne dagen. Vennligst velg en annen dato.',
    });
    expect(updateMock).not.toHaveBeenCalled();
    expect(sendPickupRescheduledEmail).not.toHaveBeenCalled();
    expect(sendCleanerPickupRescheduledEmails).not.toHaveBeenCalled();
  });

  it('surfaces a database failure', async () => {
    withScheduledOrder();
    eqMock.mockResolvedValue({ error: { message: 'boom' } });

    const result = await updateOrderPickupDateAction('order-1', NEW_DATE);

    expect(result).toEqual({ success: false, error: 'Kunne ikke oppdatere hentedato' });
    expect(sendPickupRescheduledEmail).not.toHaveBeenCalled();
    expect(sendCleanerPickupRescheduledEmails).not.toHaveBeenCalled();
  });
});

describe('cancelOrderAction — cancellation e-mail', () => {
  /** Authenticated customer owning a one-time order whose pickup is years away (outside the 24 h window). */
  function withCancellableOrder(overrides: Record<string, unknown> = {}) {
    getUser.mockResolvedValue({ data: { user: { id: 'user-1' } } });
    m(getCustomerByUserId).mockResolvedValue({ id: 'cust-1' });
    m(getOrderWithDetailsByIdAndCustomerId).mockResolvedValue({
      id: 'order-1',
      status: 'pickup_scheduled',
      subscription_id: null,
      scheduled_date: '2030-01-04',
      ...overrides,
    });
    m(updateOrderStatus).mockResolvedValue({ id: 'order-1', status: 'cancelled' });
  }

  it('e-mails the customer after a one-time order is cancelled', async () => {
    withCancellableOrder();

    const result = await cancelOrderAction('order-1');

    expect(result).toEqual({ success: true });
    expect(updateOrderStatus).toHaveBeenCalledWith('order-1', 'cancelled');
    expect(sendOrderCancelledEmail).toHaveBeenCalledTimes(1);
    expect(sendOrderCancelledEmail).toHaveBeenCalledWith('order-1');
  });

  it('e-mails after the subscription step when only this order of a subscription is cancelled', async () => {
    withCancellableOrder({ subscription_id: 'sub-1' });
    m(getSubscriptionById).mockResolvedValue({ id: 'sub-1', status: 'cancelled' });

    const result = await cancelOrderAction('order-1');

    expect(result).toEqual({ success: true });
    expect(cancelSubscriptionAction).not.toHaveBeenCalled();
    expect(sendOrderCancelledEmail).toHaveBeenCalledWith('order-1');
  });

  it('still e-mails when the customer cancels the subscription along with the order', async () => {
    withCancellableOrder({ subscription_id: 'sub-1' });
    m(cancelSubscriptionAction).mockResolvedValue({ success: true });

    const result = await cancelOrderAction('order-1', true);

    expect(result).toEqual({ success: true });
    expect(cancelSubscriptionAction).toHaveBeenCalledWith('sub-1');
    expect(sendOrderCancelledEmail).toHaveBeenCalledTimes(1);
    expect(sendOrderCancelledEmail).toHaveBeenCalledWith('order-1');
  });

  it('sends nothing for an order that is already picked up', async () => {
    withCancellableOrder({ status: 'in_cleaning' });

    const result = await cancelOrderAction('order-1');

    expect(result.success).toBe(false);
    expect(updateOrderStatus).not.toHaveBeenCalled();
    expect(sendOrderCancelledEmail).not.toHaveBeenCalled();
  });

  it('refuses on the pickup day and says when self-cancellation closed', async () => {
    withCancellableOrder({ scheduled_date: todayInOslo() });

    const result = await cancelOrderAction('order-1');

    expect(result.success).toBe(false);
    expect(result.error).toMatch(
      /^Du kan ikke lenger avbestille selv\. Fristen var midnatt natt til .+, dagen før hentedagen\. Ta kontakt med oss på post@nooracare\.no, så hjelper vi deg\.$/
    );
    expect(updateOrderStatus).not.toHaveBeenCalled();
    expect(sendOrderCancelledEmail).not.toHaveBeenCalled();
  });

  it('refuses the day before the pickup day', async () => {
    withCancellableOrder({ scheduled_date: tomorrowInOslo() });

    const result = await cancelOrderAction('order-1');

    expect(result.success).toBe(false);
    expect(result.error).toContain('Du kan ikke lenger avbestille selv.');
    expect(updateOrderStatus).not.toHaveBeenCalled();
    expect(sendOrderCancelledEmail).not.toHaveBeenCalled();
  });

  it('allows cancelling two days before the pickup day', async () => {
    const twoDaysAhead = new Date(Date.parse(todayInOslo()) + 2 * 86_400_000).toISOString().slice(0, 10);
    withCancellableOrder({ scheduled_date: twoDaysAhead });

    const result = await cancelOrderAction('order-1');

    expect(result).toEqual({ success: true });
    expect(updateOrderStatus).toHaveBeenCalledWith('order-1', 'cancelled');
  });

  it('sends nothing when the cancel write fails', async () => {
    withCancellableOrder();
    m(updateOrderStatus).mockResolvedValue(null);

    const result = await cancelOrderAction('order-1');

    expect(result).toEqual({ success: false, error: 'Vi klarte ikke å kansellere bestillingen. Prøv igjen.' });
    expect(sendOrderCancelledEmail).not.toHaveBeenCalled();
  });
});

describe('cancelOrderAction — one-time agreement stop', () => {
  /** Authenticated customer owning a one-time order whose pickup is years away (outside the 24 h window). */
  function withCancellableOrder(overrides: Record<string, unknown> = {}) {
    getUser.mockResolvedValue({ data: { user: { id: 'user-1' } } });
    m(getCustomerByUserId).mockResolvedValue({ id: 'cust-1' });
    m(getOrderWithDetailsByIdAndCustomerId).mockResolvedValue({
      id: 'order-1',
      status: 'pickup_scheduled',
      subscription_id: null,
      scheduled_date: '2030-01-04',
      ...overrides,
    });
    m(updateOrderStatus).mockResolvedValue({ id: 'order-1', status: 'cancelled' });
  }

  it('stops the agreement of a one-time order after the cancel write and before the e-mail', async () => {
    withCancellableOrder();

    const result = await cancelOrderAction('order-1');

    expect(result).toEqual({ success: true });
    expect(stopVippsAgreementForOneTimeOrder).toHaveBeenCalledTimes(1);
    expect(stopVippsAgreementForOneTimeOrder).toHaveBeenCalledWith('order-1');
    expect(m(stopVippsAgreementForOneTimeOrder).mock.invocationCallOrder[0]).toBeGreaterThan(
      m(updateOrderStatus).mock.invocationCallOrder[0]
    );
    expect(m(stopVippsAgreementForOneTimeOrder).mock.invocationCallOrder[0]).toBeLessThan(
      m(sendOrderCancelledEmail).mock.invocationCallOrder[0]
    );
  });

  it('does not run the one-time stop when only this order of a subscription is cancelled', async () => {
    withCancellableOrder({ subscription_id: 'sub-1' });
    m(getSubscriptionById).mockResolvedValue({ id: 'sub-1', status: 'cancelled' });

    const result = await cancelOrderAction('order-1');

    expect(result).toEqual({ success: true });
    expect(stopVippsAgreementForOneTimeOrder).not.toHaveBeenCalled();
  });

  it('does not run the one-time stop when the subscription is cancelled along with the order', async () => {
    withCancellableOrder({ subscription_id: 'sub-1' });
    m(cancelSubscriptionAction).mockResolvedValue({ success: true });

    await cancelOrderAction('order-1', true);

    expect(stopVippsAgreementForOneTimeOrder).not.toHaveBeenCalled();
  });

  it('does not stop anything when the order cannot be cancelled', async () => {
    withCancellableOrder({ status: 'in_cleaning' });

    const result = await cancelOrderAction('order-1');

    expect(result.success).toBe(false);
    expect(stopVippsAgreementForOneTimeOrder).not.toHaveBeenCalled();
  });

  it('does not stop anything when the cancel write fails', async () => {
    withCancellableOrder();
    m(updateOrderStatus).mockResolvedValue(null);

    const result = await cancelOrderAction('order-1');

    expect(result).toEqual({ success: false, error: 'Vi klarte ikke å kansellere bestillingen. Prøv igjen.' });
    expect(stopVippsAgreementForOneTimeOrder).not.toHaveBeenCalled();
  });
});

describe('order edit and cancel actions — customer-facing error texts', () => {
  const LOGGED_OUT = 'Du er logget ut. Logg inn på nytt og prøv igjen.';
  const NO_CUSTOMER = 'Vi fant ikke kundeprofilen din. Logg inn på nytt og prøv igjen.';
  const NO_ORDER = 'Vi fant ikke bestillingen. Last siden på nytt og prøv igjen.';
  const address = { street: 'Storgata 1', postalCode: '5003', city: 'Bergen' };

  it('tells a signed-out customer to log in again', async () => {
    getUser.mockResolvedValue({ data: { user: null } });

    expect(await updateOrderSpecialInstructionsAction('order-1', 'Vask kaldt')).toEqual({ success: false, error: LOGGED_OUT });
    expect(await updateOrderAddressAction('order-1', address)).toEqual({ success: false, error: LOGGED_OUT });
    expect(await cancelOrderAction('order-1')).toEqual({ success: false, error: LOGGED_OUT });
  });

  it('answers in Norwegian when the customer record is missing', async () => {
    getUser.mockResolvedValue({ data: { user: { id: 'user-1' } } });
    m(getCustomerByUserId).mockResolvedValue(null);

    expect(await updateOrderSpecialInstructionsAction('order-1', 'Vask kaldt')).toEqual({ success: false, error: NO_CUSTOMER });
    expect(await updateOrderAddressAction('order-1', address)).toEqual({ success: false, error: NO_CUSTOMER });
    expect(await cancelOrderAction('order-1')).toEqual({ success: false, error: NO_CUSTOMER });
  });

  it("answers in Norwegian for an order that isn't the customer's", async () => {
    getUser.mockResolvedValue({ data: { user: { id: 'user-1' } } });
    m(getCustomerByUserId).mockResolvedValue({ id: 'cust-1' });
    m(getOrderWithDetailsByIdAndCustomerId).mockResolvedValue(null);

    expect(await updateOrderSpecialInstructionsAction('order-1', 'Vask kaldt')).toEqual({ success: false, error: NO_ORDER });
    expect(await updateOrderAddressAction('order-1', address)).toEqual({ success: false, error: NO_ORDER });
    expect(await cancelOrderAction('order-1')).toEqual({ success: false, error: NO_ORDER });
  });

  it('never shows the internal status when the order can no longer be cancelled', async () => {
    getUser.mockResolvedValue({ data: { user: { id: 'user-1' } } });
    m(getCustomerByUserId).mockResolvedValue({ id: 'cust-1' });
    m(getOrderWithDetailsByIdAndCustomerId).mockResolvedValue({
      id: 'order-1',
      status: 'in_cleaning',
      subscription_id: null,
      scheduled_date: '2030-01-04',
    });

    const result = await cancelOrderAction('order-1');

    expect(result).toEqual({
      success: false,
      error: 'Bestillingen kan ikke lenger kanselleres. Last siden på nytt for å se status.',
    });
    expect(result.error).not.toContain('in_cleaning');
    expect(updateOrderStatus).not.toHaveBeenCalled();
  });

  it('answers in Norwegian when saving the wash instructions fails', async () => {
    getUser.mockResolvedValue({ data: { user: { id: 'user-1' } } });
    m(getCustomerByUserId).mockResolvedValue({ id: 'cust-1' });
    m(getOrderWithDetailsByIdAndCustomerId).mockResolvedValue({ id: 'order-1', status: 'pickup_scheduled' });
    const eqMock = vi.fn().mockResolvedValue({ error: { message: 'boom' } });
    m(createAdminClient).mockReturnValue({ from: vi.fn(() => ({ update: vi.fn(() => ({ eq: eqMock })) })) });

    const result = await updateOrderSpecialInstructionsAction('order-1', 'Vask kaldt');

    expect(result).toEqual({ success: false, error: 'Vi klarte ikke å lagre instruksjonene. Prøv igjen.' });
  });

  it('answers in Norwegian when an action throws', async () => {
    getUser.mockRejectedValue(new Error('network down'));

    expect(await updateOrderSpecialInstructionsAction('order-1', 'Vask kaldt')).toEqual({
      success: false,
      error: 'Noe gikk galt. Prøv igjen.',
    });
    expect(await updateOrderSelectionAction('order-1', {
      bags: 1,
      beddingSets: 0,
      everydayItems: 0,
      formalItems: 0,
      ironBedding: false,
    })).toEqual({ success: false, error: 'Noe gikk galt. Prøv igjen.' });
    expect(await updateOrderAddressAction('order-1', address)).toEqual({
      success: false,
      error: 'Noe gikk galt. Prøv igjen.',
    });
    expect(await cancelOrderAction('order-1')).toEqual({
      success: false,
      error: 'Noe gikk galt. Last siden på nytt og sjekk om bestillingen er kansellert.',
    });
  });
});

describe('updateOrderDeliveryAction', () => {
  const input = { ifAbsent: 'other' as const, instructions: '  Sett posen i boden  ' };

  /** A signed-in customer who owns order-1 in the given status, and a DB write that answers `error`. */
  function withOrder(status: string, error: { message: string } | null = null) {
    getUser.mockResolvedValue({ data: { user: { id: 'user-1' } } });
    m(getCustomerByUserId).mockResolvedValue({ id: 'cust-1' });
    m(getOrderWithDetailsByIdAndCustomerId).mockResolvedValue({ id: 'order-1', status });
    const eqMock = vi.fn().mockResolvedValue({ error });
    const updateMock = vi.fn(() => ({ eq: eqMock }));
    m(createAdminClient).mockReturnValue({ from: vi.fn(() => ({ update: updateMock })) });
    return { updateMock, eqMock };
  }

  it.each(['pending_assignment', 'pickup_scheduled', 'in_cleaning', 'ready_for_delivery'])(
    'saves the choice and the trimmed note while the order is %s',
    async (status) => {
      const { updateMock, eqMock } = withOrder(status);

      const result = await updateOrderDeliveryAction('order-1', input);

      expect(result).toEqual({ success: true });
      expect(updateMock).toHaveBeenCalledWith({
        delivery_if_absent: 'other',
        delivery_instructions: 'Sett posen i boden',
      });
      expect(eqMock).toHaveBeenCalledWith('id', 'order-1');
    }
  );

  it('clears the note when the choice is not «Annet»', async () => {
    const { updateMock } = withOrder('in_cleaning');

    await updateOrderDeliveryAction('order-1', { ifAbsent: 'leave_at_door', instructions: 'Sett posen i boden' });

    expect(updateMock).toHaveBeenCalledWith({
      delivery_if_absent: 'leave_at_door',
      delivery_instructions: null,
    });
  });

  it.each(['completed', 'cancelled'])('refuses once the order is %s', async (status) => {
    withOrder(status);

    const result = await updateOrderDeliveryAction('order-1', input);

    expect(result).toEqual({ success: false, error: 'Leveringsvalget kan ikke lenger endres' });
    expect(createAdminClient).not.toHaveBeenCalled();
  });

  it('refuses an unknown choice and a too-long note without writing', async () => {
    withOrder('pickup_scheduled');

    expect(
      await updateOrderDeliveryAction('order-1', {
        ifAbsent: 'neighbour' as unknown as 'leave_at_door',
        instructions: '',
      })
    ).toEqual({ success: false, error: 'Velg hva vi gjør hvis du ikke er hjemme ved levering' });
    expect(
      await updateOrderDeliveryAction('order-1', { ifAbsent: 'other', instructions: 'x'.repeat(501) })
    ).toEqual({ success: false, error: 'Beskjed om levering kan ikke være mer enn 500 tegn' });
    expect(
      await updateOrderDeliveryAction('order-1', { ifAbsent: 'other', instructions: '  ' })
    ).toEqual({ success: false, error: 'Skriv hva vi skal gjøre hvis du ikke er hjemme' });
    expect(createAdminClient).not.toHaveBeenCalled();
  });

  it('answers in Norwegian for a signed-out customer and for an order that is not theirs', async () => {
    getUser.mockResolvedValue({ data: { user: null } });
    expect(await updateOrderDeliveryAction('order-1', input)).toEqual({
      success: false,
      error: 'Du er logget ut. Logg inn på nytt og prøv igjen.',
    });

    getUser.mockResolvedValue({ data: { user: { id: 'user-1' } } });
    m(getCustomerByUserId).mockResolvedValue({ id: 'cust-1' });
    m(getOrderWithDetailsByIdAndCustomerId).mockResolvedValue(null);
    expect(await updateOrderDeliveryAction('order-1', input)).toEqual({
      success: false,
      error: 'Vi fant ikke bestillingen. Last siden på nytt og prøv igjen.',
    });
  });

  it('answers in Norwegian when the write fails', async () => {
    withOrder('pickup_scheduled', { message: 'boom' });

    expect(await updateOrderDeliveryAction('order-1', input)).toEqual({
      success: false,
      error: 'Vi klarte ikke å lagre leveringsvalget. Prøv igjen.',
    });
  });
});

describe('approvePriceAction / declinePriceAction', () => {
  const DECLINE = { choice: 'other' as const, message: 'Vask bare to maskiner' };

  /** A signed-in customer who owns order-1 in the given status. */
  function withOrder(status: string) {
    getUser.mockResolvedValue({ data: { user: { id: 'user-1' } } });
    m(getCustomerByUserId).mockResolvedValue({ id: 'cust-1' });
    m(getOrderWithDetailsByIdAndCustomerId).mockResolvedValue({ id: 'order-1', status });
  }

  beforeEach(() => {
    vi.clearAllMocks();
    m(approvePrice).mockResolvedValue({ success: true });
    m(declinePrice).mockResolvedValue({ success: true });
  });

  it('approves through the service as the customer', async () => {
    withOrder('awaiting_price_approval');

    const result = await approvePriceAction('order-1');

    expect(result).toEqual({ success: true });
    expect(getOrderWithDetailsByIdAndCustomerId).toHaveBeenCalledWith('order-1', 'cust-1');
    expect(approvePrice).toHaveBeenCalledWith('order-1', { role: 'customer', userId: 'user-1' });
  });

  it('declines through the service with the input, as the customer', async () => {
    withOrder('awaiting_price_approval');

    const result = await declinePriceAction('order-1', DECLINE);

    expect(result).toEqual({ success: true });
    expect(declinePrice).toHaveBeenCalledWith('order-1', DECLINE, { role: 'customer', userId: 'user-1' });
  });

  it('passes a refusal from the service through', async () => {
    withOrder('awaiting_price_approval');
    m(declinePrice).mockResolvedValue({ success: false, error: 'Skriv hva du ønsker' });

    const result = await declinePriceAction('order-1', { choice: 'other', message: '' });

    expect(result).toEqual({ success: false, error: 'Skriv hva du ønsker' });
  });

  it.each(['picked_up', 'ready_to_wash', 'price_declined', 'ready_for_delivery'])(
    'refuses both while the order is %s',
    async (status) => {
      withOrder(status);

      const approved = await approvePriceAction('order-1');
      const declined = await declinePriceAction('order-1', DECLINE);

      expect(approved).toEqual({ success: false, error: 'Prisen venter ikke lenger på svar. Last siden på nytt.' });
      expect(declined).toEqual({ success: false, error: 'Prisen venter ikke lenger på svar. Last siden på nytt.' });
      expect(approvePrice).not.toHaveBeenCalled();
      expect(declinePrice).not.toHaveBeenCalled();
    }
  );

  it("refuses another customer's order", async () => {
    withOrder('awaiting_price_approval');
    m(getOrderWithDetailsByIdAndCustomerId).mockResolvedValue(null);

    const result = await approvePriceAction('order-1');

    expect(result).toEqual({
      success: false,
      error: 'Vi fant ikke bestillingen. Last siden på nytt og prøv igjen.',
    });
    expect(approvePrice).not.toHaveBeenCalled();
  });

  it('refuses a signed-out visitor', async () => {
    getUser.mockResolvedValue({ data: { user: null } });

    const approved = await approvePriceAction('order-1');
    const declined = await declinePriceAction('order-1', DECLINE);

    expect(approved).toEqual({ success: false, error: 'Du er logget ut. Logg inn på nytt og prøv igjen.' });
    expect(declined).toEqual({ success: false, error: 'Du er logget ut. Logg inn på nytt og prøv igjen.' });
    expect(approvePrice).not.toHaveBeenCalled();
    expect(declinePrice).not.toHaveBeenCalled();
  });

  it('answers with a plain error when the service throws', async () => {
    withOrder('awaiting_price_approval');
    m(approvePrice).mockRejectedValue(new Error('boom'));
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});

    const result = await approvePriceAction('order-1');

    expect(result).toEqual({ success: false, error: 'Noe gikk galt. Prøv igjen.' });
    consoleError.mockRestore();
  });
});
