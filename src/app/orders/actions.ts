"use server";

import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { createSubscription, getActiveSubscriptionByCustomerId, getSubscriptionById } from "@/lib/database/subscriptions";
import { createPaymentAgreement, getPaymentAgreementByProviderId, getPaymentAgreementsByCustomerId } from "@/lib/database/payment-agreements";
import { getCustomerByUserId } from "@/lib/database/customers";
import { validatePromoCode } from "@/lib/database/promo-codes";
import { calculateCustomerEstimate, oreToNok, withoutUnofferedIroning, type PromoTerms } from "@/lib/config/pricing";
import {
  findAvailableCleaner,
  getAvailableWeekdaysForCity,
} from "@/lib/database/cleaners";
import { createVippsAgreement, stopVippsAgreementForOneTimeOrder } from "@/lib/payments/vipps/service";
import { isVippsForceAcceptAllowed, pickVippsTestPhone } from "@/lib/payments/vipps/config";
import { createVippsRecurringClient } from "@/lib/payments/vipps/recurring-client";
import { getWeekdayFromDate, isWeekdayInSchedule, addDays, toISODateString, todayInOslo, daysBetweenISODates } from "@/lib/utils/date";
import { MAX_DAYS_AHEAD, validateCheckoutInput } from "@/lib/validation/checkout";
import {
  DAYS_PICKUP_TO_DELIVERY,
  RESCHEDULE_CLOSED_TEXT,
  canCancelOrderSelf,
  canReschedulePickupSelf,
  earliestPickupDate,
  selfCancelClosedText,
} from "@/lib/config/order-timing";
import { COMPANY } from "@/lib/config/company";
import { OFFERED_CITIES, serviceAreaText } from "@/lib/config/postal-codes";
import { TERMS_VERSION } from "@/lib/config/terms";
import { deliveryInputError, deliveryNote } from "@/lib/config/delivery";
import { washInstructionsError } from "@/lib/config/washing";
import { SUBSCRIPTIONS_OFFERED } from "@/lib/config/subscriptions";
import { translateFrequency } from "@/lib/utils/i18n";
import {
  getMostRecentOrderAddressByCustomerId,
  getOrderByPaymentAgreementId,
  getOrderWithDetailsByIdAndCustomerId,
  updateOrderStatus,
} from "@/lib/database/orders";
import { geocodeAddress, validateAddress, type AddressValidationReason } from "@/lib/maps/geocoding";
import { isRateLimited } from "@/lib/utils/rate-limit";
import { checkAndGenerateNextOrders } from "@/lib/services/order-generation";
import { sendOrderCancelledEmail, sendPickupRescheduledEmail } from "@/lib/services/customer-emails";
import { sendCleanerPickupRescheduledEmails } from "@/lib/services/staff-emails";
import { approvePrice, declinePrice } from "@/lib/services/price-approval";
import type { PriceDeclineInput } from "@/lib/config/price-approval";
import { cancelSubscriptionAction } from "@/app/dashboard/subscription/actions";
import { validatePostalCode } from "@/lib/validation/cleaner";
import type {
  Weekday,
  SubscriptionFrequency,
  SubscriptionOrderDefaults,
  CustomerEstimate,
  OrderPromo,
  DeliveryIfAbsent,
  TermsConsent,
} from "@/types/database";
import { PRE_PICKUP_STATUSES } from "@/lib/utils/order-status";
import type { OrderSelection } from "@/types/order-flow";

export interface CreateSubscriptionInput {
  location: 'Bergen' | 'Oslo';
  selection: OrderSelection; // What the customer plans to send each pickup
  isRecurring: boolean;
  frequency?: SubscriptionFrequency;
  firstPickupDate: string; // ISO date
  pickupAddress: {
    street: string;
    postalCode: string;
    city: string;
    country: string;
    specialInstructions?: string;
  };
  /** What the cleaner does at delivery when nobody is home. Required. */
  deliveryIfAbsent: DeliveryIfAbsent;
  /** Optional free-text delivery note (max 500 characters). */
  deliveryInstructions?: string;
  /** Optional free text about the laundry itself (max 500 characters) —
   *  stored as the order's special_instructions and shown to the cleaner. */
  washInstructions?: string;
  promoCode?: string;
  /** The customer ticked the checkout consent box (sales terms + privacy policy
   *  + express request to start within the withdrawal period). Must be exactly
   *  `true`; the action rejects anything else. */
  termsAccepted: boolean;
}

/** Clamp a count to a sane integer range — never trust client input. */
function sanitizeCount(value: number, max: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(max, Math.floor(value)));
}

function sanitizeSelection(sel: OrderSelection): OrderSelection {
  const beddingSets = sanitizeCount(sel.beddingSets, 12);
  return withoutUnofferedIroning({
    bags: sanitizeCount(sel.bags, 12),
    beddingSets,
    everydayItems: sanitizeCount(sel.everydayItems, 120),
    formalItems: sanitizeCount(sel.formalItems, 120),
    ironBedding: beddingSets > 0 && sel.ironBedding === true,
  });
}

export interface CreateSubscriptionResult {
  redirectUrl?: string;
  agreementId?: string;
  error?: string;
  displayError?: string;
}

/**
 * Create a new order checkout with Vipps agreement
 * Called from the order confirmation page
 *
 * Flow:
 * 1. Create PaymentAgreement record (required for all checkouts)
 * 2. If recurring: create Subscription linked to PaymentAgreement
 * 3. Store terms_consent (always), and order_defaults if one-time, on PaymentAgreement.provider_metadata
 * 4. Create Vipps recurring agreement
 * 5. Return Vipps checkout URL for user to approve
 * 6. Webhook activates agreement and creates orders
 */
export async function createSubscriptionAction(
  input: CreateSubscriptionInput,
): Promise<CreateSubscriptionResult> {
  const supabase = await createClient();

  // Get current user
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return { error: "Not authenticated" };
  }

  // Get customer record
  const customer = await getCustomerByUserId(user.id);
  if (!customer) {
    return { error: "Customer not found" };
  }

  // Consent is required before anything else happens — strict boolean check,
  // never trust the client. The snapshot uses the server clock and the server's
  // TERMS_VERSION so a tampered or stale client cannot forge either value.
  if (input.termsAccepted !== true) {
    return {
      displayError: "Du må akseptere salgsvilkårene for å fortsette",
      error: "Terms not accepted",
    };
  }
  const termsConsent: TermsConsent = {
    terms_version: TERMS_VERSION,
    accepted_at: new Date().toISOString(),
    early_start_requested: true,
  };

  // Address, service area and pickup date: the webhook builds the order from
  // these after the customer has approved in Vipps, so reject bad values now.
  const inputError = validateCheckoutInput(input, todayInOslo());
  if (inputError) {
    return { displayError: inputError, error: "Invalid checkout input" };
  }
  const availableWeekdays = await getAvailableWeekdaysForCity(input.location);
  if (!availableWeekdays.includes(getWeekdayFromDate(input.firstPickupDate))) {
    return {
      displayError: "Ingen rensere er tilgjengelige denne dagen. Velg en ny hentedato.",
      error: "No cleaner available on pickup weekday",
    };
  }
  const street = input.pickupAddress.street.trim();
  const specialInstructions = input.pickupAddress.specialInstructions?.trim() || undefined;
  const deliveryInstructions = deliveryNote(input.deliveryIfAbsent, input.deliveryInstructions) ?? undefined;
  const washInstructions = input.washInstructions?.trim() || undefined;

  // Sanitize the customer's selection and recompute the estimate server-side —
  // never trust a client-supplied total.
  const selection = sanitizeSelection(input.selection);
  const estimate = calculateCustomerEstimate(selection);
  if (!estimate.hasItems) {
    return { displayError: "Velg noe å vaske først", error: "Empty selection" };
  }

  // Ironing preference is implied by the selection
  const needsIroning =
    selection.everydayItems > 0 ||
    selection.formalItems > 0 ||
    (selection.ironBedding && selection.beddingSets > 0);

  const customerEstimate: CustomerEstimate = {
    bags: selection.bags,
    bedding_sets: selection.beddingSets,
    iron_everyday_items: selection.everydayItems,
    iron_formal_items: selection.formalItems,
    iron_bedding: selection.ironBedding,
    estimated_total_ore: estimate.totalOre,
  };

  // Validate promo code (if provided) and lock its discount terms.
  // Re-validated server-side here even though the UI validates inline — never trust the client.
  let promoSnapshot: OrderPromo | null = null;
  if (input.promoCode?.trim()) {
    const promoResult = await validatePromoCode(input.promoCode, customer.id);
    if (!promoResult.valid || !promoResult.promo) {
      return {
        displayError: promoResult.error || "Ugyldig rabattkode",
        error: "Invalid promo code",
      };
    }
    promoSnapshot = promoResult.promo;
  }

  // Determine the subscription frequency
  // - For recurring orders: use the selected frequency
  // - For single orders: 'on_demand' (no subscription created)
  // While subscriptions aren't offered (SUBSCRIPTIONS_OFFERED = false) every
  // checkout is a single order, whatever the client sent — a browser that
  // persisted `isRecurring: true` before the choice was hidden, or a
  // hand-crafted request, must not be able to create a subscription.
  const frequency: SubscriptionFrequency =
    SUBSCRIPTIONS_OFFERED && input.isRecurring && input.frequency
      ? input.frequency
      : 'on_demand';

  const isRecurring = frequency !== 'on_demand';

  // Recurring orders: a customer can hold one subscription at a time.
  // - 'active' blocks a new checkout.
  // - 'pending_payment' is an abandoned Vipps checkout. The partial unique index
  //   idx_subscriptions_one_active_per_customer counts pending_payment rows, so
  //   the stale row must be cancelled before a new subscription can be inserted.
  //   cancelSubscriptionAction re-checks ownership, cancels the row (it has no
  //   orders yet) and stops the old Vipps agreement best-effort.
  if (isRecurring) {
    const existingSubscription = await getActiveSubscriptionByCustomerId(customer.id);
    if (existingSubscription?.status === 'active') {
      return { displayError: "Du har allerede et aktivt abonnement", error: "Customer already has an active subscription" };
    }
    if (existingSubscription) {
      const discarded = await cancelSubscriptionAction(existingSubscription.id);
      if (!discarded.success) {
        return { displayError: "Kunne ikke starte en ny bestilling. Prøv igjen.", error: "Failed to discard pending subscription" };
      }
    }
  }

  // For Vipps agreement, we need a billing interval
  // 'on_demand' (single orders) uses 'monthly' as Vipps requires an interval
  const vippsFrequency: 'weekly' | 'biweekly' | 'monthly' =
    frequency === 'on_demand' ? 'monthly' : frequency;

  // Find available cleaner
  const cleaner = await findAvailableCleaner(
    input.location,
    new Date(input.firstPickupDate),
  );

  // Create Vipps FLEXIBLE agreement (NO price parameter)
  const frequencyNorwegian = translateFrequency(frequency);

  const agreementResponse = await createVippsAgreement({
    productName: `NooraCare - Vask`,
    productDescription: `${frequencyNorwegian} henting i ${input.location}`,
    frequency: vippsFrequency, // Vipps requires a billing interval
  });

  // Build complete order defaults object
  // Geocode the pickup address once here so the coordinates propagate onto every
  // generated order (the generator copies initial_address). Null on failure.
  const pickupCoords = await geocodeAddress({
    street,
    postal_code: input.pickupAddress.postalCode,
    city: input.pickupAddress.city,
    country: input.pickupAddress.country,
  });

  const orderDefaults: SubscriptionOrderDefaults = {
    initial_address: {
      street,
      postal_code: input.pickupAddress.postalCode,
      city: input.pickupAddress.city,
      country: input.pickupAddress.country,
      special_instructions: specialInstructions,
      latitude: pickupCoords?.latitude ?? null,
      longitude: pickupCoords?.longitude ?? null,
    },
    location_city: input.location,
    special_instructions: washInstructions,
    default_needs_ironing: needsIroning,
    default_cleaner_id: cleaner?.id || null,
    first_pickup_date: input.firstPickupDate,
    customer_estimate: customerEstimate,
    delivery_if_absent: input.deliveryIfAbsent,
    delivery_instructions: deliveryInstructions,
  };

  // Build payment agreement metadata.
  // - terms_consent (always): what the customer accepted at checkout and when
  // - one-time orders: store order_defaults here (no subscription to hold them)
  // - promo snapshot (if any): stored here so the discount survives until first-order generation
  const providerMetadata: Record<string, unknown> = {
    terms_consent: termsConsent,
  };
  if (!isRecurring) {
    providerMetadata.order_defaults = orderDefaults;
  }
  if (promoSnapshot) {
    providerMetadata.promo = promoSnapshot;
  }

  // 1. Create PaymentAgreement (required for all checkouts)
  const paymentAgreement = await createPaymentAgreement({
    customer_id: customer.id,
    provider_agreement_id: agreementResponse.agreementId,
    provider_metadata: providerMetadata,
  });

  if (!paymentAgreement) {
    return { error: "Failed to create payment agreement" };
  }

  // 2. If recurring: create Subscription linked to PaymentAgreement
  if (isRecurring) {
    const subscription = await createSubscription({
      customer_id: customer.id,
      frequency,
      payment_agreement_id: paymentAgreement.id,
      order_defaults: orderDefaults,
    });

    if (!subscription) {
      return { error: "Failed to create subscription" };
    }
  }

  return {
    redirectUrl: agreementResponse.vippsConfirmationUrl,
    agreementId: agreementResponse.agreementId,
  };
}

export type CheckoutStatus = 'active' | 'pending' | 'cancelled' | 'unknown';

export interface CheckoutStatusResult {
  status: CheckoutStatus;
  /** Whether the checkout set up a recurring subscription (vs. a one-time
   *  order). One-time agreements carry their order_defaults in
   *  provider_metadata; recurring ones keep them on the subscription. */
  recurring?: boolean;
}

/**
 * Resolve the status of the customer's latest checkout after they return from
 * the Vipps app.
 *
 * Vipps redirects everyone back to the same merchantRedirectUrl regardless of
 * outcome (approved, cancelled on the landing page, or still activating) and
 * appends no status param, so the page polls this action instead.
 *
 * The source of truth is OUR database, not Vipps' live agreement status: the
 * agreement-activated webhook is what activates the agreement and creates the
 * first order, and "Bestillingen er bekreftet" must only be shown once that
 * has happened. Vipps saying ACTIVE while our row is still pending just means
 * the webhook hasn't landed (yet) — report pending so the page keeps polling.
 *
 *   DB active  + first order exists → 'active'
 *   DB active  + no order yet       → 'pending' (webhook mid-flight)
 *   DB stopped / expired            → 'cancelled'
 *   DB pending                      → ask Vipps, only to detect an abort:
 *                                      STOPPED/EXPIRED → 'cancelled',
 *                                      anything else or unreachable → 'pending'
 *
 * The agreement ID isn't passed back in the URL, so we look up the customer's
 * most recently created payment agreement — the one they just started checkout
 * with.
 */
export async function getCheckoutStatusAction(): Promise<CheckoutStatusResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return { status: 'unknown' };
  }

  const customer = await getCustomerByUserId(user.id);
  if (!customer) {
    return { status: 'unknown' };
  }

  const agreements = await getPaymentAgreementsByCustomerId(customer.id);
  const latest = agreements[0];
  if (!latest) {
    return { status: 'unknown' };
  }

  const recurring = !latest.provider_metadata?.order_defaults;

  if (latest.status === 'active') {
    // The webhook flips the agreement to active before it inserts the first
    // order; only report success once the order is really there.
    const firstOrder = await getOrderByPaymentAgreementId(latest.id);
    return { status: firstOrder ? 'active' : 'pending', recurring };
  }

  if (latest.status === 'stopped' || latest.status === 'expired') {
    return { status: 'cancelled', recurring };
  }

  // Still pending in our DB. Ask Vipps only to detect an abort — a user who
  // backs out on the Vipps landing page leaves the agreement STOPPED/EXPIRED
  // there before (or without) any webhook reaching us.
  try {
    const vipps = createVippsRecurringClient();
    const agreement = await vipps.getAgreement(latest.provider_agreement_id);
    if (agreement.status === 'STOPPED' || agreement.status === 'EXPIRED') {
      return { status: 'cancelled', recurring };
    }
  } catch (error) {
    console.error('Failed to fetch Vipps agreement status:', error);
  }

  // Vipps PENDING, Vipps ACTIVE with the webhook not landed yet, or Vipps
  // unreachable: keep polling.
  return { status: 'pending', recurring };
}

export interface ValidatePromoCodeResult {
  valid: boolean;
  error?: string;
  discountLabel?: string; // e.g. "20% rabatt" or "100 kr rabatt"
  /** Discount terms, so the confirm page can show the discounted estimate. */
  terms?: PromoTerms;
}

/**
 * Validate a promo code for the current customer (inline check on the confirm page).
 * This is advisory UX only — createSubscriptionAction re-validates server-side at checkout.
 */
export async function validatePromoCodeAction(
  code: string,
): Promise<ValidatePromoCodeResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return { valid: false, error: "Ikke autentisert" };
  }

  const customer = await getCustomerByUserId(user.id);
  if (!customer) {
    return { valid: false, error: "Fant ikke kunde" };
  }

  // Rate limited per account (#118) so promo codes cannot be guessed in bulk.
  if (await isRateLimited('promo-check', user.id)) {
    return { valid: false, error: "For mange forsøk. Prøv igjen om noen minutter." };
  }

  const result = await validatePromoCode(code, customer.id);
  if (!result.valid || !result.promo) {
    return { valid: false, error: result.error };
  }

  const discountLabel =
    result.promo.discount_type === "percentage"
      ? `${result.promo.discount_value}% rabatt`
      : `${oreToNok(result.promo.discount_value)} kr rabatt`;

  return {
    valid: true,
    discountLabel,
    terms: {
      discount_type: result.promo.discount_type,
      discount_value: result.promo.discount_value,
      max_discount_ore: result.promo.max_discount_ore,
    },
  };
}

/**
 * Force accept a Vipps agreement (explicit opt-in, Vipps test API only)
 * Bypasses manual approval in Vipps app for testing purposes
 *
 * Flow:
 * 1. Checks the opt-in gate (NEXT_PUBLIC_VIPPS_ALLOW_FORCE_ACCEPT=true AND the
 *    Vipps test API — see isVippsForceAcceptAllowed). Production never sets the
 *    flag, so this always refuses there.
 * 2. Verifies the caller owns the agreement
 * 3. Calls Vipps forceAcceptAgreement API with a whitelisted Vipps test phone
 *    (picked deterministically per customer, see pickVippsTestPhone)
 * 4. Polls subscription status until webhook activates it
 * 5. Returns success or error
 *
 * @param agreementId - The Vipps agreement ID to force accept
 * @returns { success: boolean, error?: string }
 */
export async function forceAcceptAgreementAction(
  agreementId: string
): Promise<{ success: boolean; error?: string }> {
  try {
    // 1. Explicit opt-in only — never inferred from a hostname or URL.
    if (!isVippsForceAcceptAllowed()) {
      return {
        success: false,
        error: 'Auto-godkjenning er ikke aktivert i dette miljøet',
      };
    }

    // 2. Get authenticated user
    const supabase = await createClient();
    const {
      data: { user: authUser },
    } = await supabase.auth.getUser();

    if (!authUser) {
      return {
        success: false,
        error: 'Ikke autentisert',
      };
    }

    // 3. Get payment agreement to verify ownership
    const paymentAgreement = await getPaymentAgreementByProviderId(agreementId);
    if (!paymentAgreement) {
      return {
        success: false,
        error: 'Avtale ikke funnet',
      };
    }

    // Verify customer ownership
    const customer = await getCustomerByUserId(authUser.id);
    if (!customer || customer.id !== paymentAgreement.customer_id) {
      return {
        success: false,
        error: 'Ikke autorisert',
      };
    }

    // 4. Call Vipps forceAcceptAgreement API with a whitelisted Vipps test user.
    // The phone the tester typed at signup is not a Vipps test user, so it
    // can't be used here.
    const vippsClient = createVippsRecurringClient();
    await vippsClient.forceAcceptAgreement(agreementId, pickVippsTestPhone(customer.id));

    // 5. Poll payment agreement status until active (max 30 seconds)
    const maxAttempts = 30;
    const delayMs = 1000; // 1 second between attempts

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      // Wait before checking (except first attempt)
      if (attempt > 0) {
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }

      // Check payment agreement status
      const updatedAgreement = await getPaymentAgreementByProviderId(agreementId);
      if (updatedAgreement?.status === 'active') {
        return {
          success: true,
        };
      }
    }

    // Timeout - webhook didn't activate subscription in time
    return {
      success: false,
      error: 'Avtalen ble godkjent, men aktivering tok for lang tid. Sjekk status i dashbordet.',
    };
  } catch (error) {
    console.error('Force accept agreement failed:', error);
    return {
      success: false,
      error: error instanceof Error ? error.message : 'En feil oppstod',
    };
  }
}

/**
 * Get available weekdays for a city based on cleaner availability
 */
export async function getAvailableWeekdaysAction(
  city: string,
): Promise<Weekday[]> {
  return getAvailableWeekdaysForCity(city);
}

export interface PickupPrefill {
  street: string;
  postalCode: string;
  specialInstructions: string;
}

/**
 * Best-effort prefill for the pickup step: the address of the logged-in
 * customer's most recent order. Returns null (never throws) when the user is
 * logged out, has no customer record, or has never ordered — the pickup form
 * simply starts empty in those cases.
 */
export async function getPickupPrefillAction(): Promise<PickupPrefill | null> {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return null;

    const customer = await getCustomerByUserId(user.id);
    if (!customer) return null;

    const address = await getMostRecentOrderAddressByCustomerId(customer.id);
    if (!address) return null;

    return {
      street: address.street,
      postalCode: address.postal_code,
      specialInstructions: address.special_instructions_address ?? '',
    };
  } catch (error) {
    console.error('Error building pickup prefill:', error);
    return null;
  }
}

export interface ActionResult {
  success: boolean;
  error?: string;
}

export interface CancelOrderResult {
  success: boolean;
  error?: string;
  nextOrderId?: string;
}

/**
 * Update special instructions for an order
 * Customer can only update before pickup (pending_assignment, pickup_scheduled)
 */
export async function updateOrderSpecialInstructionsAction(
  orderId: string,
  specialInstructions: string
): Promise<ActionResult> {
  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();

    if (!user) {
      return { success: false, error: 'Du er logget ut. Logg inn på nytt og prøv igjen.' };
    }

    const customer = await getCustomerByUserId(user.id);
    if (!customer) {
      return { success: false, error: 'Vi fant ikke kundeprofilen din. Logg inn på nytt og prøv igjen.' };
    }

    const order = await getOrderWithDetailsByIdAndCustomerId(orderId, customer.id);
    if (!order) {
      return { success: false, error: 'Vi fant ikke bestillingen. Last siden på nytt og prøv igjen.' };
    }

    if (!PRE_PICKUP_STATUSES.includes(order.status)) {
      return {
        success: false,
        error: 'Kan ikke redigere instruksjoner etter henting'
      };
    }

    const lengthError = washInstructionsError(specialInstructions);
    if (lengthError) {
      return { success: false, error: lengthError };
    }

    const adminClient = createAdminClient();
    const { error } = await adminClient
      .from('orders')
      .update({ special_instructions: specialInstructions.trim() || null })
      .eq('id', orderId);

    if (error) {
      console.error('Error updating special instructions:', error);
      return { success: false, error: 'Vi klarte ikke å lagre instruksjonene. Prøv igjen.' };
    }

    return { success: true };
  } catch (error) {
    console.error('Error updating special instructions:', error);
    return { success: false, error: 'Noe gikk galt. Prøv igjen.' };
  }
}

export interface UpdateOrderDeliveryInput {
  ifAbsent: DeliveryIfAbsent;
  instructions: string;
}

/**
 * Update what the cleaner does at delivery when nobody is home, and the
 * optional delivery note. Unlike the other customer edits this stays open
 * after pickup: allowed until the order is delivered (completed) or cancelled.
 */
export async function updateOrderDeliveryAction(
  orderId: string,
  input: UpdateOrderDeliveryInput
): Promise<ActionResult> {
  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();

    if (!user) {
      return { success: false, error: 'Du er logget ut. Logg inn på nytt og prøv igjen.' };
    }

    const customer = await getCustomerByUserId(user.id);
    if (!customer) {
      return { success: false, error: 'Vi fant ikke kundeprofilen din. Logg inn på nytt og prøv igjen.' };
    }

    const order = await getOrderWithDetailsByIdAndCustomerId(orderId, customer.id);
    if (!order) {
      return { success: false, error: 'Vi fant ikke bestillingen. Last siden på nytt og prøv igjen.' };
    }

    if (order.status === 'completed' || order.status === 'cancelled') {
      return { success: false, error: 'Leveringsvalget kan ikke lenger endres' };
    }

    const inputError = deliveryInputError(input?.ifAbsent, input?.instructions);
    if (inputError) {
      return { success: false, error: inputError };
    }


    const adminClient = createAdminClient();
    const { error } = await adminClient
      .from('orders')
      .update({
        delivery_if_absent: input.ifAbsent,
        delivery_instructions: deliveryNote(input.ifAbsent, input.instructions),
      })
      .eq('id', orderId);

    if (error) {
      console.error('Error updating delivery choice:', error);
      return { success: false, error: 'Vi klarte ikke å lagre leveringsvalget. Prøv igjen.' };
    }

    return { success: true };
  } catch (error) {
    console.error('Error updating delivery choice:', error);
    return { success: false, error: 'Noe gikk galt. Prøv igjen.' };
  }
}

/**
 * Update the order selection (bags, bedding sets, ironing) for a single order.
 * Customer can only update before pickup (pending_assignment, pickup_scheduled).
 * Applies to this order only — subscription order_defaults are untouched.
 */
export async function updateOrderSelectionAction(
  orderId: string,
  selection: OrderSelection
): Promise<ActionResult> {
  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();

    if (!user) {
      return { success: false, error: 'Du er logget ut. Logg inn på nytt og prøv igjen.' };
    }

    const customer = await getCustomerByUserId(user.id);
    if (!customer) {
      return { success: false, error: 'Vi fant ikke kundeprofilen din. Logg inn på nytt og prøv igjen.' };
    }

    const order = await getOrderWithDetailsByIdAndCustomerId(orderId, customer.id);
    if (!order) {
      return { success: false, error: 'Vi fant ikke bestillingen. Last siden på nytt og prøv igjen.' };
    }

    if (!PRE_PICKUP_STATUSES.includes(order.status)) {
      return {
        success: false,
        error: 'Kan ikke endre bestillingen etter henting'
      };
    }

    const sanitized = sanitizeSelection(selection);
    const estimate = calculateCustomerEstimate(sanitized);
    if (!estimate.hasItems) {
      return { success: false, error: 'Velg noe å vaske først' };
    }

    // Ironing preference is implied by the selection, same as at checkout —
    // written together with the estimate so the two can't drift.
    const needsIroning =
      sanitized.everydayItems > 0 ||
      sanitized.formalItems > 0 ||
      (sanitized.ironBedding && sanitized.beddingSets > 0);

    const customerEstimate: CustomerEstimate = {
      bags: sanitized.bags,
      bedding_sets: sanitized.beddingSets,
      iron_everyday_items: sanitized.everydayItems,
      iron_formal_items: sanitized.formalItems,
      iron_bedding: sanitized.ironBedding,
      estimated_total_ore: estimate.totalOre,
    };

    const adminClient = createAdminClient();
    const { error } = await adminClient
      .from('orders')
      .update({ needs_ironing: needsIroning, customer_estimate: customerEstimate })
      .eq('id', orderId);

    if (error) {
      console.error('Error updating order selection:', error);
      return { success: false, error: 'Vi klarte ikke å lagre endringen. Prøv igjen.' };
    }

    return { success: true };
  } catch (error) {
    console.error('Error updating order selection:', error);
    return { success: false, error: 'Noe gikk galt. Prøv igjen.' };
  }
}

export interface UpdateOrderAddressInput {
  street: string;
  postalCode: string;
  city: string;
  specialInstructionsAddress?: string | null;
}

export interface ValidatePickupAddressInput {
  street: string;
  postalCode: string;
  city: string;
}

export interface ValidatePickupAddressResult {
  valid: boolean;
  reason?: AddressValidationReason;
}

/**
 * Validate a customer-typed pickup address at the address step.
 *
 * Confirms the street actually resolves to a precise location (postal code and
 * service area are already validated client-side). Fails open: if geocoding is
 * unavailable, the address is allowed through so customers are never blocked by
 * a missing key or a transient outage.
 */
export async function validatePickupAddressAction(
  input: ValidatePickupAddressInput
): Promise<ValidatePickupAddressResult> {
  const result = await validateAddress({
    street: input.street,
    postal_code: input.postalCode,
    city: input.city,
    country: 'Norway',
  });

  return { valid: result.valid, reason: result.reason };
}

/**
 * Update address and address-specific instructions for an order
 * Customer can only update before pickup (pending_assignment, pickup_scheduled)
 */
export async function updateOrderAddressAction(
  orderId: string,
  addressData: UpdateOrderAddressInput
): Promise<ActionResult> {
  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();

    if (!user) {
      return { success: false, error: 'Du er logget ut. Logg inn på nytt og prøv igjen.' };
    }

    const customer = await getCustomerByUserId(user.id);
    if (!customer) {
      return { success: false, error: 'Vi fant ikke kundeprofilen din. Logg inn på nytt og prøv igjen.' };
    }

    const order = await getOrderWithDetailsByIdAndCustomerId(orderId, customer.id);
    if (!order) {
      return { success: false, error: 'Vi fant ikke bestillingen. Last siden på nytt og prøv igjen.' };
    }

    if (!PRE_PICKUP_STATUSES.includes(order.status)) {
      return {
        success: false,
        error: 'Kan ikke endre adresse etter henting'
      };
    }

    // Validate street
    const trimmedStreet = addressData.street.trim();
    if (!trimmedStreet || trimmedStreet.length < 3) {
      return { success: false, error: 'Gateadresse må være minst 3 tegn' };
    }
    if (trimmedStreet.length > 200) {
      return { success: false, error: 'Gateadresse kan ikke være mer enn 200 tegn' };
    }

    // Validate postal code
    if (!validatePostalCode(addressData.postalCode)) {
      return { success: false, error: 'Postnummer må være 4 siffer' };
    }

    // Validate city
    if (!(OFFERED_CITIES as readonly string[]).includes(addressData.city)) {
      return { success: false, error: `By må være ${serviceAreaText('eller')}` };
    }

    // Validate address instructions (optional)
    if (addressData.specialInstructionsAddress && addressData.specialInstructionsAddress.length > 500) {
      return { success: false, error: 'Adresseinstruksjoner kan ikke være mer enn 500 tegn' };
    }

    // Validate that the address resolves to a precise location (blocks typo'd /
    // non-existent streets). Reuse the coordinates from validation so the order's
    // coordinates stay in sync without a second geocoding call.
    const validation = await validateAddress({
      street: trimmedStreet,
      postal_code: addressData.postalCode,
      city: addressData.city,
      country: order.country,
    });

    if (!validation.valid) {
      return {
        success: false,
        error:
          validation.reason === 'not_found'
            ? 'Vi fant ikke denne adressen. Sjekk gateadresse og postnummer.'
            : 'Vi klarte ikke å finne nøyaktig denne adressen. Dobbeltsjekk gateadressen.',
      };
    }

    const adminClient = createAdminClient();
    const { error } = await adminClient
      .from('orders')
      .update({
        street: trimmedStreet,
        postal_code: addressData.postalCode,
        city: addressData.city,
        special_instructions_address: addressData.specialInstructionsAddress || null,
        latitude: validation.coordinates?.latitude ?? null,
        longitude: validation.coordinates?.longitude ?? null,
      })
      .eq('id', orderId);

    if (error) {
      console.error('Error updating address:', error);
      return { success: false, error: 'Vi klarte ikke å lagre adressen. Prøv igjen.' };
    }

    return { success: true };
  } catch (error) {
    console.error('Error updating address:', error);
    return { success: false, error: 'Noe gikk galt. Prøv igjen.' };
  }
}

/**
 * Cancel an order - customer can only cancel before pickup
 * Allowed statuses: pending_assignment, pickup_scheduled
 *
 * @param orderId - The order ID to cancel
 * @param alsoCancelSubscription - If true, also cancel the subscription (stops all future orders + Vipps agreement)
 */
export async function cancelOrderAction(
  orderId: string,
  alsoCancelSubscription: boolean = false
): Promise<CancelOrderResult> {
  try {
    // Get current user
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();

    if (!user) {
      return { success: false, error: 'Du er logget ut. Logg inn på nytt og prøv igjen.' };
    }

    // Get customer
    const customer = await getCustomerByUserId(user.id);
    if (!customer) {
      return { success: false, error: 'Vi fant ikke kundeprofilen din. Logg inn på nytt og prøv igjen.' };
    }

    // Get order and verify ownership
    const order = await getOrderWithDetailsByIdAndCustomerId(orderId, customer.id);
    if (!order) {
      return { success: false, error: 'Vi fant ikke bestillingen. Last siden på nytt og prøv igjen.' };
    }

    // Verify order status is cancellable
    if (!PRE_PICKUP_STATUSES.includes(order.status)) {
      return {
        success: false,
        error: 'Bestillingen kan ikke lenger kanselleres. Last siden på nytt for å se status.'
      };
    }

    // Self-cancellation closes at midnight (Norwegian time) at the start of
    // the day before the pickup day — the rule of the sales terms, section 7.
    // CancelOrderButton uses the same function.
    if (!canCancelOrderSelf(order.scheduled_date)) {
      return {
        success: false,
        error: `${selfCancelClosedText(order.scheduled_date)} Ta kontakt med oss på ${COMPANY.email}, så hjelper vi deg.`
      };
    }

    const cancelled = await updateOrderStatus(orderId, 'cancelled');
    if (!cancelled) {
      return { success: false, error: 'Vi klarte ikke å kansellere bestillingen. Prøv igjen.' };
    }

    // One-time order: nothing will ever be charged on its Vipps agreement, so
    // stop it now (#144). Never throws — a failed stop is logged and the
    // cancellation stands.
    if (!order.subscription_id) {
      await stopVippsAgreementForOneTimeOrder(orderId);
    }

    // If user wants to cancel subscription along with order
    if (alsoCancelSubscription && order.subscription_id) {
      const result = await cancelSubscriptionAction(order.subscription_id);
      // The order IS cancelled at this point, whatever the subscription step
      // returned — confirm it (#29). Sent after that step so the e-mail reads
      // the subscription's real status. Never throws.
      await sendOrderCancelledEmail(orderId);
      return result;
    }

    // If order belongs to active subscription, generate next order to maintain rolling window
    let nextOrderId: string | undefined;
    if (order.subscription_id) {
      const subscription = await getSubscriptionById(order.subscription_id);
      if (subscription && subscription.status === 'active') {
        try {
          await checkAndGenerateNextOrders(order.subscription_id);

          // Query for the newly created order
          const adminClient = createAdminClient();
          const { data: nextOrder } = await adminClient
            .from('orders')
            .select('id')
            .eq('subscription_id', order.subscription_id)
            .not('status', 'in', '(completed,cancelled)')
            .order('scheduled_date', { ascending: true })
            .limit(1)
            .single();

          if (nextOrder) {
            nextOrderId = nextOrder.id;
          }
        } catch (genError) {
          console.error('Error generating next order after cancellation:', genError);
          // Don't fail the cancellation if next order generation fails
        }
      }
    }

    // Cancellation e-mail (#29) — after the rolling window ran, so it can
    // name the next pickup of a subscription. Never throws.
    await sendOrderCancelledEmail(orderId);

    return { success: true, nextOrderId };
  } catch (error) {
    console.error('Error cancelling order:', error);
    return { success: false, error: 'Noe gikk galt. Last siden på nytt og sjekk om bestillingen er kansellert.' };
  }
}

export interface UpdatePickupDateResult {
  success: boolean;
  error?: string;
  newPickupDate?: string;
  newDeliveryDate?: string;
  cleanerChanged?: boolean;
  newCleanerName?: string;
}

/**
 * Update pickup date for an order
 * Customer can only update before pickup (pending_assignment, pickup_scheduled)
 * Automatically updates delivery date (pickup + 2 days)
 * Smart cleaner reassignment: keeps cleaner if they work on new day, otherwise finds new cleaner
 */
export async function updateOrderPickupDateAction(
  orderId: string,
  newPickupDate: string
): Promise<UpdatePickupDateResult> {
  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();

    if (!user) {
      return { success: false, error: 'Du er logget ut. Logg inn på nytt og prøv igjen.' };
    }

    const customer = await getCustomerByUserId(user.id);
    if (!customer) {
      return { success: false, error: 'Vi fant ikke kundeprofilen din. Logg inn på nytt og prøv igjen.' };
    }

    const order = await getOrderWithDetailsByIdAndCustomerId(orderId, customer.id);
    if (!order) {
      return { success: false, error: 'Vi fant ikke bestillingen. Last siden på nytt og prøv igjen.' };
    }

    // Verify order status is editable
    if (!PRE_PICKUP_STATUSES.includes(order.status)) {
      return {
        success: false,
        error: 'Kan ikke endre hentedato etter at ordren er hentet'
      };
    }

    // From midnight (Norwegian time) at the start of the pickup day the
    // customer can no longer move the date: the cleaner has planned the day.
    // The reschedule page and RescheduleButton use the same function. Admins
    // are not bound by this (updateOrderDetailsAction).
    if (!canReschedulePickupSelf(order.scheduled_date)) {
      return {
        success: false,
        error: `${RESCHEDULE_CLOSED_TEXT} Ta kontakt med oss på ${COMPANY.email}, så hjelper vi deg.`
      };
    }

    // The new date must be bookable right now (same rule as the order flow;
    // ISO dates compare correctly as strings).
    const pickupDate = new Date(newPickupDate);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(newPickupDate) || newPickupDate < earliestPickupDate()) {
      return {
        success: false,
        error: 'Hentedatoen er ikke lenger tilgjengelig. Velg en ny dato.'
      };
    }

    // Same upper bound as checkout (validateCheckoutInput).
    if (daysBetweenISODates(todayInOslo(), newPickupDate) > MAX_DAYS_AHEAD) {
      return {
        success: false,
        error: `Hentedatoen kan ikke være mer enn ${MAX_DAYS_AHEAD} dager frem i tid.`
      };
    }

    // Validate weekday has cleaner availability in order's city
    const newWeekday = getWeekdayFromDate(newPickupDate);
    const availableWeekdays = await getAvailableWeekdaysForCity(order.city);

    if (!availableWeekdays.includes(newWeekday)) {
      return {
        success: false,
        error: 'Ingen rensere tilgjengelig på denne dagen'
      };
    }

    // Calculate new delivery date
    const newDeliveryDate = toISODateString(addDays(pickupDate, DAYS_PICKUP_TO_DELIVERY));

    // Smart cleaner reassignment: keep the current cleaner if they work on the
    // new weekday, otherwise hand the order to one who does. The cleaner row is
    // already joined by getOrderWithDetailsByIdAndCustomerId (order.cleaner), so
    // no extra query is needed.
    let newCleanerId = order.cleaner_id;
    let cleanerChanged = false;
    let newCleanerName: string | undefined;

    if (order.cleaner_id && order.cleaner) {
      const cleanerWorksOnNewDay = isWeekdayInSchedule(order.cleaner.weekly_schedule, newWeekday);

      if (!cleanerWorksOnNewDay) {
        const newCleaner = await findAvailableCleaner(order.city, pickupDate);
        if (!newCleaner) {
          return {
            success: false,
            error: 'Ingen rensere tilgjengelig på denne dagen. Vennligst velg en annen dato.'
          };
        }
        newCleanerId = newCleaner.id;
        cleanerChanged = true;
        newCleanerName = newCleaner.display_name;
      }
    }

    // Update order. cleaner_id / assigned_at are only written when the cleaner
    // actually changed, so an unchanged assignment keeps its original timestamp.
    const adminClient = createAdminClient();
    const { error } = await adminClient
      .from('orders')
      .update({
        scheduled_date: newPickupDate,
        delivery_date: newDeliveryDate,
        ...(cleanerChanged
          ? { cleaner_id: newCleanerId, assigned_at: new Date().toISOString() }
          : {}),
      })
      .eq('id', orderId);

    if (error) {
      console.error('Error updating pickup date:', error);
      return { success: false, error: 'Kunne ikke oppdatere hentedato' };
    }

    // New-pickup-date e-mail (#29). `order` is the row as read BEFORE the
    // write: its scheduled_date is the old date and its updated_at keys the
    // send. Sends nothing when the date is unchanged. Never throws.
    await sendPickupRescheduledEmail(orderId, order, 'customer');

    // Tell the cleaner(s): «Ny hentedato» to the cleaner who keeps the order,
    // or «Oppdraget er flyttet» to the previous cleaner plus «Nytt oppdrag»
    // to the new one. Same `order` (the row BEFORE the write). Never throws.
    await sendCleanerPickupRescheduledEmails(orderId, order);

    return {
      success: true,
      newPickupDate,
      newDeliveryDate,
      cleanerChanged,
      newCleanerName,
    };
  } catch (error) {
    console.error('Error updating pickup date:', error);
    return { success: false, error: 'En feil oppstod' };
  }
}

/**
 * The customer approves a price above their estimate (the approval card on
 * the order page): the order goes awaiting_price_approval → ready_to_wash and
 * the cleaner is e-mailed (approvePrice in lib/services/price-approval.ts).
 * Real session only — never the «Se som» viewer.
 */
export async function approvePriceAction(orderId: string): Promise<ActionResult> {
  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();

    if (!user) {
      return { success: false, error: 'Du er logget ut. Logg inn på nytt og prøv igjen.' };
    }

    const customer = await getCustomerByUserId(user.id);
    if (!customer) {
      return { success: false, error: 'Vi fant ikke kundeprofilen din. Logg inn på nytt og prøv igjen.' };
    }

    const order = await getOrderWithDetailsByIdAndCustomerId(orderId, customer.id);
    if (!order) {
      return { success: false, error: 'Vi fant ikke bestillingen. Last siden på nytt og prøv igjen.' };
    }

    if (order.status !== 'awaiting_price_approval') {
      return { success: false, error: 'Prisen venter ikke lenger på svar. Last siden på nytt.' };
    }

    return await approvePrice(order.id, { role: 'customer', userId: user.id });
  } catch (error) {
    console.error('Error approving price:', error);
    return { success: false, error: 'Noe gikk galt. Prøv igjen.' };
  }
}

/**
 * The customer declines a price above their estimate: «Lever tøyet tilbake
 * uvasket» (free — the order goes straight to ready_for_delivery) or «Annet»
 * with a required text (the order goes to price_declined and the cleaner
 * follows up). The rule and both writes live in declinePrice
 * (lib/services/price-approval.ts). Real session only.
 */
export async function declinePriceAction(
  orderId: string,
  input: PriceDeclineInput
): Promise<ActionResult> {
  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();

    if (!user) {
      return { success: false, error: 'Du er logget ut. Logg inn på nytt og prøv igjen.' };
    }

    const customer = await getCustomerByUserId(user.id);
    if (!customer) {
      return { success: false, error: 'Vi fant ikke kundeprofilen din. Logg inn på nytt og prøv igjen.' };
    }

    const order = await getOrderWithDetailsByIdAndCustomerId(orderId, customer.id);
    if (!order) {
      return { success: false, error: 'Vi fant ikke bestillingen. Last siden på nytt og prøv igjen.' };
    }

    if (order.status !== 'awaiting_price_approval') {
      return { success: false, error: 'Prisen venter ikke lenger på svar. Last siden på nytt.' };
    }

    return await declinePrice(order.id, input, { role: 'customer', userId: user.id });
  } catch (error) {
    console.error('Error declining price:', error);
    return { success: false, error: 'Noe gikk galt. Prøv igjen.' };
  }
}
