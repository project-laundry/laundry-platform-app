import { describe, it, expect } from 'vitest';
import type { OrderForCustomerEmail } from '@/lib/database/orders';
import { deliveryEmailSentence } from '@/lib/config/delivery';
import { buildDeliveryDateChangedEmail, buildCleanerConfirmedEmail, buildOrderCancelledEmail, buildPickupRescheduledEmail, buildCleanerWithdrewEmail, buildOrderConfirmationEmail, buildOrderPickedUpEmail, buildPickupReminderEmail, buildPaymentFailedEmail, buildOrderDeliveredEmail, buildEvaluationRequestEmail, buildPriceReceiptEmail, buildWashCountedEmail, buildPriceApprovalEmail, buildReturnedUnwashedEmail, formatKrExact, formatLongDate } from './customer-emails';

const OPTIONS = { appUrl: 'https://nooracare.no/' };

/** A one-time order — the only kind sold while SUBSCRIPTIONS_OFFERED is false — unpriced, with the checkout estimate (2 poser + 1 sett = 589,30 kr). */
const ORDER: OrderForCustomerEmail = {
  id: 'ord-1',
  order_number: 'ABC123',
  customer_id: 'cust-1',
  subscription_id: null,
  payment_agreement_id: 'pa-1',
  cleaner_id: null,
  status: 'pending_assignment',
  street: 'Storgata 1',
  postal_code: '0150',
  city: 'Oslo',
  country: 'Norge',
  special_instructions_address: null,
  latitude: null,
  longitude: null,
  scheduled_date: '2026-10-24',
  delivery_date: '2026-10-27',
  special_instructions: null,
  delivery_if_absent: null,
  delivery_instructions: null,
  needs_ironing: false,
  customer_estimate: {
    bags: 2,
    bedding_sets: 1,
    iron_everyday_items: 0,
    iron_formal_items: 0,
    iron_bedding: false,
    estimated_total_ore: 58930,
  },
  wash_loads: 0,
  ironing_details: null,
  actual_weight_kg: null,
  pricing_notes: null,
  price_calculated_at: null,
  total_cost_ore: null,
  cleaner_payout_ore: null,
  promo: null,
  declined_by_cleaner_ids: null,
  assigned_at: null,
  picked_up_at: null,
  awaiting_price_approval_at: null,
  price_declined_at: null,
  ready_to_wash_at: null,
  in_cleaning_at: null,
  in_drying_at: null,
  in_ironing_at: null,
  ready_for_delivery_at: null,
  out_for_delivery_at: null,
  returned_unwashed: false,
  completed_at: null,
  cancelled_at: null,
  cancellation_reason: null,
  admin_notes: null,
  mission_accepted_at: null,
  created_at: '2026-10-20T10:00:00.000Z',
  updated_at: '2026-10-20T10:00:00.000Z',
  customer: { email_preferences: {}, user: { email: 'kari@example.com', full_name: 'Kari Nordmann' } },
  subscription: null,
  cleaner: null,
};

/** The same order with a cleaner matched at checkout — the normal confirmed case. */
const SCHEDULED_ORDER: OrderForCustomerEmail = {
  ...ORDER,
  cleaner_id: 'cl-1',
  status: 'pickup_scheduled',
  assigned_at: '2026-10-20T10:00:00.000Z',
};

/** The dormant variant: the first order of a weekly subscription. */
const SUBSCRIPTION_ORDER: OrderForCustomerEmail = {
  ...SCHEDULED_ORDER,
  subscription_id: 'sub-1',
  subscription: { frequency: 'weekly', status: 'active' },
};

describe('formatting helpers', () => {
  it('formats a long Norwegian date and exact kroner', () => {
    expect(formatLongDate('2026-10-24')).toBe('lørdag 24. oktober 2026');
    expect(formatKrExact(41840)).toBe('418,40 kr');
    expect(formatKrExact(50000)).toBe('500 kr');
    expect(formatKrExact(0)).toBe('0 kr');
  });
});

describe('buildOrderConfirmationEmail', () => {
  it('lists bedding ironing when the customer ordered it', () => {
    const { text } = buildOrderConfirmationEmail(
      {
        ...ORDER,
        customer_estimate: {
          bags: 2,
          bedding_sets: 1,
          iron_everyday_items: 0,
          iron_formal_items: 0,
          iron_bedding: true,
          estimated_total_ore: 63930,
        },
      },
      OPTIONS
    );

    expect(text).toContain('Sengetøy: 1 sett\nStryking av sengetøy: 1 sett');
  });

  it('does not mention ironing when it was not ordered', () => {
    expect(buildOrderConfirmationEmail(ORDER, OPTIONS).text).not.toContain('Stryking');
  });

  it('confirms a one-time order with pickup, items and estimate, and never mentions a subscription', () => {
    const { subject, text, html } = buildOrderConfirmationEmail(SCHEDULED_ORDER, OPTIONS);

    expect(subject).toBe('Bestilling #ABC123 er bekreftet – henting lørdag 24. oktober 2026');
    expect(text).toContain('Hei Kari!');
    expect(text).toContain('Hentingen din er bekreftet');
    expect(text).toContain('Dato: lørdag 24. oktober 2026');
    expect(text).toContain('Adresse: Storgata 1, 0150 Oslo');
    expect(text).toContain('DET DU SENDER\n\nKlær: 2 poser\nSengetøy: 1 sett');
    expect(text).toContain('PRIS\n\nEstimat: ca. 589 kr');
    // No explanatory text about the estimate.
    expect(text).not.toMatch(/Estimatet er veiledende|endelige prisen settes av renseren/);
    expect(text).toContain('Se bestillingen: https://nooracare.no/orders/details/ord-1');
    expect(text).toContain('post@nooracare.no');
    expect(text).not.toContain('ABONNEMENT');
    expect(text).not.toContain('/dashboard/subscription');
    expect(text).not.toContain('abonnement');
    expect(html).toContain('<h1');
    expect(html).toContain('href="https://nooracare.no/orders/details/ord-1"');
    expect(html).toContain('Hei Kari!');
  });

  it('adds the frequency and the cancel link for a subscription order (dormant path)', () => {
    const { text } = buildOrderConfirmationEmail(SUBSCRIPTION_ORDER, OPTIONS);

    expect(text).toContain('Abonnementet ditt er i gang, og første henting er bekreftet.');
    expect(text).toContain('ABONNEMENT');
    expect(text).toContain('Henting ukentlig.');
    expect(text).toContain('https://nooracare.no/dashboard/subscription');
  });

  it('shows the discount and the estimate after it when a promo code is locked on the order', () => {
    const { text } = buildOrderConfirmationEmail(
      {
        ...ORDER,
        promo: { promo_code_id: 'promo-1', code: 'WELCOME', discount_type: 'percentage', discount_value: 20, max_discount_ore: null },
      },
      OPTIONS
    );

    expect(text).toContain('PRIS\n\nEstimat før rabatt: ca. 589 kr\nRabatt (WELCOME): −118 kr\nEstimat: ca. 471 kr');
    expect(text).not.toContain('trekkes fra den endelige prisen');
  });

  it('keeps the promo sentence for an order with a promo code but no checkout estimate', () => {
    const { text } = buildOrderConfirmationEmail(
      {
        ...ORDER,
        customer_estimate: null,
        promo: { promo_code_id: 'promo-1', code: 'WELCOME', discount_type: 'percentage', discount_value: 20, max_discount_ore: null },
      },
      OPTIONS
    );

    expect(text).toContain('PRIS\n\nRabattkoden WELCOME trekkes fra den endelige prisen.');
    expect(text).not.toContain('Estimat');
  });

  it('skips the items rows and the whole price section for an order without a checkout estimate', () => {
    const { text } = buildOrderConfirmationEmail({ ...ORDER, customer_estimate: null }, OPTIONS);

    expect(text).not.toContain('DET DU SENDER');
    expect(text).not.toContain('Estimat');
    expect(text).not.toContain('PRIS');
  });

  it('confirms the pickup and adds that a cleaner is being assigned when the order has none (pending_assignment)', () => {
    const { subject, text, html } = buildOrderConfirmationEmail(ORDER, OPTIONS);

    // The date the customer chose stands; only the cleaner is missing.
    expect(subject).toBe('Bestilling #ABC123 er bekreftet – henting lørdag 24. oktober 2026');
    expect(text).toContain(
      'Hentingen din er bekreftet. Oppdraget er sendt til godkjente rensere i området – du trenger ikke gjøre noe, og du får en e-post så snart en renser har tatt det.'
    );
    expect(text).toContain('Dato: lørdag 24. oktober 2026\nAdresse: Storgata 1, 0150 Oslo');
    expect(text).not.toMatch(/ikke bekreftet|Ønsket hentedato/i);
    expect(text).not.toMatch(/24 timer|innen/i);
    expect(html).toContain('Bestillingen din er bekreftet');
    // The rest of the confirmation is unchanged.
    expect(text).toContain('Estimat: ca. 589 kr');
    expect(text).toContain('Se bestillingen: https://nooracare.no/orders/details/ord-1');
  });

  it('keeps the subscription section but not the "er i gang … bekreftet" intro for a pending subscription order', () => {
    const { text } = buildOrderConfirmationEmail({ ...SUBSCRIPTION_ORDER, status: 'pending_assignment' }, OPTIONS);

    expect(text).toContain('Oppdraget er sendt til godkjente rensere i området');
    expect(text).not.toContain('første henting er bekreftet');
    expect(text).toContain('Henting ukentlig.');
  });

  it('escapes customer-controlled text in the HTML', () => {
    const { html, text } = buildOrderConfirmationEmail(
      { ...ORDER, street: 'Storgata <1> & "A"', customer: { email_preferences: {}, user: { email: 'x@example.com', full_name: '' } } },
      OPTIONS
    );

    expect(html).toContain('Storgata &lt;1&gt; &amp; &quot;A&quot;');
    expect(html).not.toContain('<1>');
    expect(text).toContain('Hei!');
  });
});

const WELCOME_PROMO = {
  promo_code_id: 'promo-1',
  code: 'WELCOME',
  discount_type: 'percentage' as const,
  discount_value: 20,
  max_discount_ore: null,
  discount_ore: 14406,
};

/** The same order priced by the cleaner: 2 machines (598) + 104 + 18,30 = 720,30 kr; WELCOME 20 % → −144,06 → 576,24 kr. */
const PRICED_ORDER: OrderForCustomerEmail = {
  ...ORDER,
  status: 'ready_for_delivery',
  wash_loads: 2,
  total_cost_ore: 57624,
  cleaner_payout_ore: 50421,
  pricing_notes: 'Mye sengetøy, delt i to maskiner',
  price_calculated_at: '2026-10-25T14:00:00.000Z',
  promo: WELCOME_PROMO,
};

describe('buildWashCountedEmail', () => {
  const COUNTED_ORDER: OrderForCustomerEmail = { ...PRICED_ORDER, status: 'ready_to_wash' };

  it('lists the count, the price lines, the promo deduction and the note, without the checkout estimate', () => {
    const { subject, text, html } = buildWashCountedEmail(COUNTED_ORDER, OPTIONS);

    expect(subject).toBe('Vasken er talt opp – 576,24 kr for bestilling #ABC123');
    expect(text).toContain('Renseren har talt opp vasken din.');
    expect(text).toContain('BESTILLING #ABC123');
    expect(text).toContain('Vask – 2 maskiner à 299 kr: 598 kr');
    expect(text).toContain('Henting og levering: 104 kr');
    expect(text).toContain('Servicegebyr: 18,30 kr');
    expect(text).toContain('Rabatt (WELCOME): −144,06 kr');
    expect(text).toContain('Totalt: 576,24 kr');
    expect(text).not.toContain('Minstepris');
    expect(text).not.toMatch(/estimat/i);
    expect(text).toContain('Fra renseren: «Mye sengetøy, delt i to maskiner»');
    expect(text).toContain('576,24 kr trekkes via Vipps-avtalen din når tøyet er ferdig vasket');
    expect(text).toContain('https://nooracare.no/orders/details/ord-1');
    expect(html).toContain('Vasken er talt opp');
  });

  it('shows the ironing line and the minimum when they apply, and no note line without a note', () => {
    const ironed = buildWashCountedEmail(
      {
        ...COUNTED_ORDER,
        ironing_details: { everyday: 0, shirts_dresses: 0, bedding: 2 },
        total_cost_ore: 82030,
        promo: null,
        pricing_notes: null,
      },
      OPTIONS
    ).text;

    expect(ironed).toContain('Stryking: 100 kr');
    expect(ironed).toContain('Totalt: 820,30 kr');
    expect(ironed).not.toContain('Fra renseren');

    const minimum = buildWashCountedEmail(
      { ...COUNTED_ORDER, wash_loads: 1, total_cost_ore: 50000, promo: null, pricing_notes: '   ' },
      OPTIONS
    ).text;

    expect(minimum).toContain('Vask – 1 maskin à 299 kr: 299 kr');
    expect(minimum).toContain('Minstepris per bestilling: 500 kr');
    expect(minimum).toContain('Totalt: 500 kr');
    expect(minimum).not.toContain('Fra renseren');
  });

  it('shows only the total when the stored price does not match the formula', () => {
    const { text } = buildWashCountedEmail({ ...COUNTED_ORDER, total_cost_ore: 12345, promo: null }, OPTIONS);

    expect(text).toContain('Totalt: 123,45 kr');
    expect(text).not.toContain('Servicegebyr');
  });

  it('says nothing is drawn for a 0-total order', () => {
    const { subject, text } = buildWashCountedEmail(
      { ...COUNTED_ORDER, total_cost_ore: 0, promo: { ...WELCOME_PROMO, discount_value: 100, discount_ore: 72030 } },
      OPTIONS
    );

    expect(subject).toBe('Vasken er talt opp – 0 kr for bestilling #ABC123');
    expect(text).toContain('Rabatt (WELCOME): −720,30 kr');
    expect(text).toContain('Totalt: 0 kr');
    expect(text).toContain('ingenting trekkes');
  });
});

describe('buildPriceApprovalEmail', () => {
  /** PRICED_ORDER: full price 720,30 kr against an estimate of 589,30 kr; WELCOME 20 % → 576,24 kr. */
  const WAITING_ORDER: OrderForCustomerEmail = { ...PRICED_ORDER, status: 'awaiting_price_approval' };

  it('asks for approval with the note, the price lines, the estimate and a link to the order page', () => {
    const { subject, text, html } = buildPriceApprovalEmail(WAITING_ORDER, OPTIONS);

    expect(subject).toBe('Godkjenn prisen for bestilling #ABC123 – 576,24 kr');
    expect(text).toContain('Hei Kari!');
    expect(text).toContain('prisen ble høyere enn estimatet ditt. Vasken starter ikke før du har svart.');
    expect(text).toContain('Fra renseren: «Mye sengetøy, delt i to maskiner»');
    expect(text).toContain('Vask – 2 maskiner à 299 kr: 598 kr');
    expect(text).toContain('Rabatt (WELCOME): −144,06 kr');
    expect(text).toContain('Totalt: 576,24 kr');
    expect(text).toContain('Estimatet ditt: ca. 589 kr');
    expect(text).toContain('velg «Godkjenn» eller «Avslå»');
    expect(text).toContain('få tøyet levert tilbake uvasket uten å betale noe');
    expect(text).toContain('trekkes 576,24 kr via Vipps-avtalen din når tøyet er ferdig vasket');
    expect(text).toContain('Du får en påminnelse hver dag til du har svart.');
    expect(text).toContain('Se prisen og svar: https://nooracare.no/orders/details/ord-1');
    expect(html).toContain('Godkjenn prisen før vasken starter');
  });

  it('the reminder opens differently, keeps the price and promises no further reminder', () => {
    const { subject, text, html } = buildPriceApprovalEmail(WAITING_ORDER, OPTIONS, 'reminder');

    expect(subject).toBe('Påminnelse: prisen for bestilling #ABC123 venter på svaret ditt');
    expect(text).toContain('Vi venter fortsatt på svaret ditt.');
    expect(text).toContain('Fra renseren: «Mye sengetøy, delt i to maskiner»');
    expect(text).toContain('Totalt: 576,24 kr');
    expect(text).not.toContain('Du får en påminnelse hver dag');
    expect(text).toContain('Se prisen og svar: https://nooracare.no/orders/details/ord-1');
    expect(html).toContain('Prisen venter på svaret ditt');
  });

  it('leaves out the note line without a note and the estimate row without an estimate', () => {
    const { text } = buildPriceApprovalEmail(
      { ...WAITING_ORDER, pricing_notes: '  ', customer_estimate: null },
      OPTIONS
    );

    expect(text).not.toContain('Fra renseren');
    expect(text).not.toContain('Estimatet ditt');
  });

  it('says nothing is drawn when the discount covers the whole price', () => {
    const { text } = buildPriceApprovalEmail(
      { ...WAITING_ORDER, total_cost_ore: 0, promo: { ...WELCOME_PROMO, discount_value: 100, discount_ore: 72030 } },
      OPTIONS
    );

    expect(text).toContain('dekker rabatten hele beløpet');
    expect(text).not.toContain('trekkes 0 kr');
  });
});

describe('buildReturnedUnwashedEmail', () => {
  const RETURNED_ORDER: OrderForCustomerEmail = {
    ...PRICED_ORDER,
    status: 'ready_for_delivery',
    wash_loads: 0,
    total_cost_ore: 0,
    cleaner_payout_ore: 0,
    returned_unwashed: true,
  };

  it('says the laundry comes back unwashed, that nothing is charged, and where it is delivered', () => {
    const { subject, text, html } = buildReturnedUnwashedEmail(RETURNED_ORDER, OPTIONS);

    expect(subject).toBe('Tøyet leveres tilbake uvasket – bestilling #ABC123');
    expect(text).toContain('Hei Kari!');
    expect(text).toContain('Tøyet ditt for bestilling #ABC123 blir levert tilbake uvasket.');
    expect(text).toContain('Du betaler ingenting for denne bestillingen');
    expect(text).toContain('Renseren leverer tøyet tilbake til Storgata 1, 0150 Oslo.');
    expect(text).toContain('Se bestillingen: https://nooracare.no/orders/details/ord-1');
    expect(text).not.toContain('Mye sengetøy');
    expect(text).not.toContain('576,24');
    expect(html).toContain('Tøyet leveres tilbake uvasket');
  });

  it("adds the customer's choice for delivery when nobody is home", () => {
    const { text } = buildReturnedUnwashedEmail(
      { ...RETURNED_ORDER, delivery_if_absent: 'leave_at_door' },
      OPTIONS
    );

    expect(text).toContain(deliveryEmailSentence('leave_at_door'));
  });
});

describe('buildPriceReceiptEmail', () => {
  const CHANGE_NOTE = 'Vil du endre dette? Det kan du gjøre på bestillingssiden frem til tøyet er levert.';

  it('is short: laundry done, the amount sent to Vipps and the reference — no price lines, no note', () => {
    const { subject, text } = buildPriceReceiptEmail(PRICED_ORDER, { provider_reference: 'chr-1' }, OPTIONS);

    expect(subject).toBe('Tøyet ditt er ferdig vasket – bestilling #ABC123');
    expect(text).toContain('Tøyet ditt er ferdig vasket og klart for levering.');
    expect(text).toContain('Betalingen på 576,24 kr for bestilling #ABC123 er sendt til Vipps.');
    expect(text).toContain('trekkes automatisk via Vipps-avtalen din i løpet av et par dager');
    expect(text).toContain('Vipps-referanse: chr-1');
    expect(text).not.toContain('Servicegebyr');
    expect(text).not.toContain('Rabatt');
    expect(text).not.toContain('Fra renseren');
    expect(text).not.toMatch(/estimat/i);
  });

  it('says nothing is charged for a 0-total order', () => {
    const { subject, text } = buildPriceReceiptEmail({ ...PRICED_ORDER, total_cost_ore: 0 }, null, OPTIONS);

    expect(subject).toBe('Tøyet ditt er ferdig vasket – bestilling #ABC123');
    expect(text).toContain('Du skal ikke betale noe for bestilling #ABC123');
    expect(text).not.toContain('er sendt til Vipps');
    expect(text).not.toContain('Vipps-referanse');
  });

  it('leaves out the reference when the payment row could not be read', () => {
    const { text } = buildPriceReceiptEmail(PRICED_ORDER, null, OPTIONS);

    expect(text).toContain('er sendt til Vipps');
    expect(text).not.toContain('Vipps-referanse');
  });

  it('repeats the "leave at the door" choice and the delivery note while the order awaits delivery', () => {
    const { text, html } = buildPriceReceiptEmail(
      { ...PRICED_ORDER, delivery_if_absent: 'leave_at_door', delivery_instructions: '  Sett posen i boden  ' },
      { provider_reference: 'chr-1' },
      OPTIONS
    );

    expect(text).toContain(
      'Renseren leverer tøyet tilbake til Storgata 1. Hvis du ikke er hjemme, setter renseren tøyet utenfor døra, slik du har valgt.'
    );
    expect(text).toContain('Din beskjed om levering: Sett posen i boden');
    expect(text).toContain(CHANGE_NOTE);
    expect(html).toContain('Din beskjed om levering: Sett posen i boden');
  });

  it('leaves out the note line when there is no note', () => {
    const { text } = buildPriceReceiptEmail(
      { ...PRICED_ORDER, delivery_if_absent: 'leave_at_door', delivery_instructions: null },
      { provider_reference: 'chr-1' },
      OPTIONS
    );

    expect(text).toContain('Hvis du ikke er hjemme, setter renseren tøyet utenfor døra, slik du har valgt.');
    expect(text).not.toContain('Din beskjed om levering');
    expect(text).toContain(CHANGE_NOTE);
  });

  it('has no delivery section on an order from before the choice existed', () => {
    const { text } = buildPriceReceiptEmail(PRICED_ORDER, { provider_reference: 'chr-1' }, OPTIONS);

    expect(text).not.toContain('Hvis du ikke er hjemme');
    expect(text).not.toContain(CHANGE_NOTE);
  });

  it('is a plain payment notice on a re-charge after the order is delivered', () => {
    const { subject, text } = buildPriceReceiptEmail(
      { ...PRICED_ORDER, status: 'completed', delivery_if_absent: 'leave_at_door', delivery_instructions: 'Sett posen i boden' },
      { provider_reference: 'chr-2' },
      OPTIONS
    );

    expect(subject).toBe('Betalingen er sendt til Vipps – bestilling #ABC123');
    expect(text).toContain('Betalingen på 576,24 kr for bestilling #ABC123 er sendt til Vipps.');
    expect(text).toContain('Vipps-referanse: chr-2');
    expect(text).not.toContain('ferdig vasket');
    expect(text).not.toContain('Hvis du ikke er hjemme');
    expect(text).not.toContain('Din beskjed om levering');
    expect(text).not.toContain(CHANGE_NOTE);
  });
});

describe('buildPaymentFailedEmail', () => {
  it('names the order and amount, states the retry policy and the Vipps reference', () => {
    const { subject, text } = buildPaymentFailedEmail(
      { ...ORDER, status: 'ready_for_delivery', wash_loads: 2, total_cost_ore: 57624 },
      { amount_ore: 57624, provider_reference: 'chr-1' },
      OPTIONS
    );

    expect(subject).toBe('Betalingen for bestilling #ABC123 gikk ikke gjennom');
    expect(text).toContain('Vi fikk dessverre ikke trukket 576,24 kr for bestilling #ABC123 via Vipps.');
    expect(text).toContain('HVA SKJER NÅ');
    expect(text).toContain('Dette påvirker ikke leveringen av tøyet ditt.');
    expect(text).toContain('nytt forsøk på å trekke beløpet i løpet av noen dager');
    expect(text).toContain('Vipps-referanse: chr-1');
    expect(text).toContain('Se bestillingen: https://nooracare.no/orders/details/ord-1');
  });

  it('omits the reference row when the payment has none', () => {
    const { text } = buildPaymentFailedEmail(ORDER, { amount_ore: 50000, provider_reference: null }, OPTIONS);

    expect(text).toContain('trukket 500 kr for bestilling #ABC123');
    expect(text).not.toContain('Vipps-referanse');
  });
});

/** A one-time order the cleaner has just delivered: priced at 576,24 kr. */
const DELIVERED_ORDER: OrderForCustomerEmail = {
  ...ORDER,
  status: 'completed',
  subscription_id: null,
  subscription: null,
  wash_loads: 2,
  total_cost_ore: 57624,
  completed_at: '2026-10-27T15:00:00.000Z',
};

describe('customer e-mail footer', () => {
  it('links to the e-mail settings in text and html', () => {
    const { text, html } = buildOrderConfirmationEmail(ORDER, OPTIONS);

    expect(text).toContain('Endre hvilke e-poster du får: https://nooracare.no/dashboard/settings/emails');
    expect(html).toContain('href="https://nooracare.no/dashboard/settings/emails"');
  });
});

describe('buildOrderDeliveredEmail', () => {
  it('does not ask for the evaluation — that is its own e-mail', () => {
    const { text, html } = buildOrderDeliveredEmail(DELIVERED_ORDER, [], OPTIONS);

    expect(text).not.toContain('/evaluering/');
    expect(html).not.toContain('/evaluering/');
    expect(text).not.toContain('HVORDAN VAR VASKEN?');
  });

  it('says when and where the laundry was delivered and links to the order', () => {
    const { subject, text, html } = buildOrderDeliveredEmail(DELIVERED_ORDER, [], OPTIONS);

    expect(subject).toBe('Tøyet ditt er levert – bestilling #ABC123');
    expect(text).toContain('Hei Kari!');
    expect(text).toContain('Tøyet ditt er levert, og bestilling #ABC123 er fullført.');
    expect(text).toContain('LEVERING\n\nLevert: tirsdag 27. oktober 2026\nAdresse: Storgata 1, 0150 Oslo');
    expect(text).toContain('Se bestillingen: https://nooracare.no/orders/details/ord-1');
    expect(html).toContain('<h1');
    expect(html).toContain('href="https://nooracare.no/orders/details/ord-1"');
  });

  it('says the laundry was delivered back unwashed for a returned order', () => {
    const { text } = buildOrderDeliveredEmail(
      { ...DELIVERED_ORDER, wash_loads: 0, total_cost_ore: 0, returned_unwashed: true },
      [],
      OPTIONS
    );

    expect(text).toContain('Tøyet ditt er levert tilbake uvasket, og bestilling #ABC123 er avsluttet.');
    expect(text).not.toContain('er fullført');
  });

  it('says the amount will be charged while the Vipps charge is still pending', () => {
    const { text } = buildOrderDeliveredEmail(
      DELIVERED_ORDER,
      [{ status: 'pending', amount_ore: 57624, provider_reference: 'chr-1' }],
      OPTIONS
    );

    expect(text).toContain(
      'BETALING\n\n576,24 kr trekkes automatisk via Vipps-avtalen din i løpet av et par dager. Du trenger ikke gjøre noe.'
    );
  });

  it('says the amount has been charged once the payment is captured, even next to an older failed row', () => {
    const { text } = buildOrderDeliveredEmail(
      DELIVERED_ORDER,
      [
        { status: 'captured', amount_ore: 57624, provider_reference: 'chr-2' },
        { status: 'failed', amount_ore: 57624, provider_reference: 'chr-1' },
      ],
      OPTIONS
    );

    expect(text).toContain('BETALING\n\n576,24 kr er trukket via Vipps-avtalen din.');
    expect(text).not.toContain('trekkes automatisk');
  });

  it('says nothing is charged for a 0-total order', () => {
    const { text } = buildOrderDeliveredEmail({ ...DELIVERED_ORDER, total_cost_ore: 0 }, [], OPTIONS);

    expect(text).toContain('BETALING\n\nIngenting trekkes fra Vipps-avtalen din for denne bestillingen.');
  });

  it('stays silent about payment when the charge failed, was never created or was refunded', () => {
    const silent = [
      [{ status: 'failed' as const, amount_ore: 57624, provider_reference: 'chr-1' }],
      [{ status: 'pending' as const, amount_ore: 57624, provider_reference: null }],
      [{ status: 'refunded' as const, amount_ore: 57624, provider_reference: 'chr-1' }],
      [{ status: 'cancelled' as const, amount_ore: 57624, provider_reference: 'chr-1' }],
      [],
    ];

    for (const payments of silent) {
      const { text } = buildOrderDeliveredEmail(DELIVERED_ORDER, payments, OPTIONS);

      expect(text).not.toContain('BETALING');
      expect(text).not.toContain('Vipps');
      expect(text).not.toContain('576,24');
    }
  });

  it('never mentions a subscription for a one-time order', () => {
    const { text } = buildOrderDeliveredEmail(DELIVERED_ORDER, [], OPTIONS);

    expect(text).not.toContain('bonnement');
    expect(text).not.toContain('Neste henting');
  });

  it('tells an active subscriber that the next pickup is set up automatically, without a date', () => {
    const { text } = buildOrderDeliveredEmail(
      { ...DELIVERED_ORDER, subscription_id: 'sub-1', subscription: { frequency: 'weekly', status: 'active' } },
      [],
      OPTIONS
    );

    expect(text).toContain(
      'Abonnementet ditt fortsetter. Neste henting settes opp automatisk, og du finner datoen på Min side: https://nooracare.no/dashboard'
    );
  });

  it('adds no subscription paragraph when the subscription is cancelled', () => {
    const { text } = buildOrderDeliveredEmail(
      { ...DELIVERED_ORDER, subscription_id: 'sub-1', subscription: { frequency: 'weekly', status: 'cancelled' } },
      [],
      OPTIONS
    );

    expect(text).not.toContain('Neste henting');
  });
});

describe('buildEvaluationRequestEmail', () => {
  it('asks the first question with one link per score', () => {
    const { subject, text, html } = buildEvaluationRequestEmail(DELIVERED_ORDER, true, OPTIONS);

    expect(subject).toBe('Hvordan var vasken? – bestilling #ABC123');
    expect(text).toContain('Hei Kari!');
    expect(text).toContain(
      'Tøyet fra bestilling #ABC123 ble levert tirsdag 27. oktober 2026. Vi vil gjerne høre hvordan det gikk.'
    );
    expect(text).toContain('Hvor fornøyd er du med vasken totalt?');
    for (const score of [1, 2, 3, 4, 5]) {
      expect(text).toContain(`${score}: https://nooracare.no/evaluering/ord-1?satisfaction=${score}`);
      expect(html).toContain(`href="https://nooracare.no/evaluering/ord-1?satisfaction=${score}"`);
    }
    expect(text).toContain('1 = Lite fornøyd, 5 = Veldig fornøyd');
    expect(html).toContain('Lite fornøyd');
    expect(html).toContain('Veldig fornøyd');
    expect(html).not.toContain('<form');
    expect(html).not.toContain('<input');
  });

  it('uses the full-form text while the customer still gets the first-time questions', () => {
    const { text } = buildEvaluationRequestEmail(DELIVERED_ORDER, true, OPTIONS);

    expect(text).toContain('ca. 2 minutter');
    expect(text).toContain('sette riktig pris');
  });

  it('uses the short-form text afterwards', () => {
    const { text } = buildEvaluationRequestEmail(DELIVERED_ORDER, false, OPTIONS);

    expect(text).toContain('under ett minutt');
    expect(text).not.toContain('sette riktig pris');
  });

  it('has no order button and keeps the e-mail settings link', () => {
    const { text } = buildEvaluationRequestEmail(DELIVERED_ORDER, false, OPTIONS);

    expect(text).not.toContain('Se bestillingen');
    expect(text).toContain('Endre hvilke e-poster du får: https://nooracare.no/dashboard/settings/emails');
  });
});

/** A one-time order just collected by cleaner "Ola Hansen" at 14:32 Oslo time (12:32 UTC, CEST). */
const PICKED_UP_ORDER: OrderForCustomerEmail = {
  ...ORDER,
  subscription_id: null,
  subscription: null,
  cleaner_id: 'cl-1',
  status: 'picked_up',
  picked_up_at: '2026-10-24T12:32:00.000Z',
  cleaner: { display_name: 'Ola Hansen' },
};

describe('buildOrderPickedUpEmail', () => {
  it('says who picked up the laundry and when and what happens next, without any estimate text', () => {
    const { subject, text, html } = buildOrderPickedUpEmail(
      PICKED_UP_ORDER,
      { showPickupTime: true },
      OPTIONS
    );

    expect(subject).toBe('Tøyet ditt er hentet – bestilling #ABC123');
    expect(text).toContain('Hei Kari!');
    expect(text).toContain(
      'Ola Hansen, renseren din, hentet tøyet ditt lørdag 24. oktober kl. 14:32.'
    );
    expect(text).toContain('HVA SKJER NÅ');
    expect(text).toContain('Du får en e-post når prisen er satt, og en ny når tøyet er levert.');
    expect(text).not.toMatch(/estimat|589/i);
    expect(text).toContain('Se bestillingen: https://nooracare.no/orders/details/ord-1');
    expect(html).toContain('Tøyet ditt er hentet</h1>');
    expect(html).toContain('href="https://nooracare.no/orders/details/ord-1"');
  });

  it('never shows a delivery date, a deadline or subscription wording', () => {
    const { text } = buildOrderPickedUpEmail(
      {
        ...PICKED_UP_ORDER,
        subscription_id: 'sub-1',
        subscription: { frequency: 'weekly', status: 'active' },
      },
      { showPickupTime: true },
      OPTIONS
    );

    expect(text).not.toContain('27. oktober');
    expect(text).not.toContain('innen');
    expect(text.toLowerCase()).not.toContain('abonnement');
    expect(text.toLowerCase()).not.toContain('nabo');
  });

  it('leaves the time out for the admin fallback', () => {
    const { text } = buildOrderPickedUpEmail(PICKED_UP_ORDER, { showPickupTime: false }, OPTIONS);

    expect(text).toContain('Ola Hansen, renseren din, har hentet tøyet ditt.');
    expect(text).not.toContain('kl.');
    expect(text).not.toContain('24. oktober');
  });

  it('leaves the time out when picked_up_at is missing', () => {
    const { text } = buildOrderPickedUpEmail(
      { ...PICKED_UP_ORDER, picked_up_at: null },
      { showPickupTime: true },
      OPTIONS
    );

    expect(text).toContain('Ola Hansen, renseren din, har hentet tøyet ditt.');
  });

  it('trims the display name and falls back to «Renseren din» without a cleaner or with a blank name', () => {
    const none = buildOrderPickedUpEmail(
      { ...PICKED_UP_ORDER, cleaner_id: null, cleaner: null },
      { showPickupTime: true },
      OPTIONS
    );
    const blank = buildOrderPickedUpEmail(
      { ...PICKED_UP_ORDER, cleaner: { display_name: '  ' } },
      { showPickupTime: false },
      OPTIONS
    );
    const padded = buildOrderPickedUpEmail(
      { ...PICKED_UP_ORDER, cleaner: { display_name: '  Bergen Vask ' } },
      { showPickupTime: false },
      OPTIONS
    );

    expect(none.text).toContain('Renseren din hentet tøyet ditt lørdag 24. oktober kl. 14:32.');
    expect(blank.text).toContain('Renseren din har hentet tøyet ditt.');
    expect(padded.text).toContain('Bergen Vask, renseren din, har hentet tøyet ditt.');
  });

  it('uses Oslo time across midnight and escapes the cleaner name in the HTML', () => {
    const { text, html } = buildOrderPickedUpEmail(
      {
        ...PICKED_UP_ORDER,
        picked_up_at: '2026-10-24T22:05:00.000Z',
        cleaner: { display_name: '<b>Ola</b> Hansen' },
      },
      { showPickupTime: true },
      OPTIONS
    );

    expect(text).toContain('hentet tøyet ditt søndag 25. oktober kl. 00:05.');
    expect(html).toContain('&lt;b&gt;Ola&lt;/b&gt; Hansen, renseren din,');
    expect(html).not.toContain('<b>Ola</b>');
  });
});

/** The same order the evening before pickup: a cleaner is assigned and the customer left both notes. */
const PICKUP_REMINDER_ORDER: OrderForCustomerEmail = {
  ...ORDER,
  status: 'pickup_scheduled',
  cleaner_id: 'cl-1',
  scheduled_date: '2026-11-24',
  delivery_date: '2026-11-26',
  special_instructions_address: 'Portkode 1234, posen står i gangen',
  special_instructions: 'Vask på 30 grader',
  subscription_id: null,
  subscription: null,
  cleaner: { display_name: 'Anna' },
};

describe('buildPickupReminderEmail', () => {
  it('tells the customer who comes when, repeats address and notes, and links to the order', () => {
    const { subject, text, html } = buildPickupReminderEmail(PICKUP_REMINDER_ORDER, OPTIONS);

    expect(subject).toBe('Vi henter tøyet ditt i morgen – sett posen klar');
    expect(text).toContain('Hei Kari!');
    expect(text).toContain(
      'Anna henter tøyet ditt i morgen, tirsdag 24. november 2026, mellom kl. 15:00 og 18:00. Sett posen klar før kl. 15:00.'
    );
    expect(text).toContain(
      'HENTING\n\nDato: tirsdag 24. november 2026\nTid: kl. 15:00–18:00\nAdresse: Storgata 1, 0150 Oslo\nRenser: Anna'
    );
    expect(text).toContain('Henteinstruksjoner: Portkode 1234, posen står i gangen');
    expect(text).toContain('Vaskeinstruksjoner: Vask på 30 grader');
    expect(text).not.toContain('Du har ikke lagt inn noen beskjeder');
    expect(text).toContain('Du kan fortsatt endre adresse og beskjeder på bestillingssiden.');
    expect(text).toContain('Se eller endre bestillingen: https://nooracare.no/orders/details/ord-1');
    expect(html).toContain('Vi henter tøyet ditt i morgen</h1>');
    expect(html).toContain('href="https://nooracare.no/orders/details/ord-1"');
  });

  it('says so when the customer left no notes', () => {
    const { text } = buildPickupReminderEmail(
      { ...PICKUP_REMINDER_ORDER, special_instructions_address: null, special_instructions: '   ' },
      OPTIONS
    );

    expect(text).toContain('Du har ikke lagt inn noen beskjeder til renseren.');
    expect(text).not.toContain('Henteinstruksjoner:');
    expect(text).not.toContain('Vaskeinstruksjoner:');
  });

  it('falls back to "Vi" when the order has no cleaner row', () => {
    const { text } = buildPickupReminderEmail({ ...PICKUP_REMINDER_ORDER, cleaner: null }, OPTIONS);

    expect(text).toContain('Vi henter tøyet ditt i morgen, tirsdag 24. november 2026');
    expect(text).not.toContain('Renser:');
  });

  it('never offers cancellation or mentions a subscription', () => {
    const { text } = buildPickupReminderEmail(
      { ...PICKUP_REMINDER_ORDER, subscription_id: 'sub-1', subscription: { frequency: 'weekly', status: 'active' } },
      OPTIONS
    );

    expect(text.toLowerCase()).not.toContain('kanseller');
    expect(text.toLowerCase()).not.toContain('avbestill');
    expect(text.toLowerCase()).not.toContain('abonnement');
  });

  it('escapes customer-written notes in the HTML', () => {
    const { html } = buildPickupReminderEmail(
      { ...PICKUP_REMINDER_ORDER, special_instructions_address: 'Ring på <Hansen> & "Olsen"' },
      OPTIONS
    );

    expect(html).toContain('Ring på &lt;Hansen&gt; &amp; &quot;Olsen&quot;');
    expect(html).not.toContain('<Hansen>');
  });
});

describe('buildOrderCancelledEmail', () => {
  const ONE_TIME: OrderForCustomerEmail = {
    ...ORDER,
    status: 'cancelled',
    subscription_id: null,
    subscription: null,
  };

  it('confirms a customer cancellation of a one-time order: nothing charged, no subscription or Vipps wording', () => {
    const { subject, text, html } = buildOrderCancelledEmail(ONE_TIME, { nextPickupDate: null }, OPTIONS);

    expect(subject).toBe('Bestilling #ABC123 er kansellert');
    expect(text).toContain('Hei Kari!');
    expect(text).toContain('Vi bekrefter at bestilling #ABC123 er kansellert. Tøyet blir ikke hentet.');
    expect(text).toContain('KANSELLERT HENTING\n\nDato: lørdag 24. oktober 2026\nAdresse: Storgata 1, 0150 Oslo');
    expect(text).toContain('Ingenting er trukket for denne bestillingen, og du blir ikke belastet for den.');
    expect(text).toContain('Se bestillingen: https://nooracare.no/orders/details/ord-1');
    expect(text).not.toContain('Årsak');
    expect(text).not.toMatch(/abonnement/i);
    expect(text).not.toContain('Vipps');
    expect(html).toContain('Bestillingen er kansellert');
    expect(html).toContain('href="https://nooracare.no/orders/details/ord-1"');
  });

  it('shows the admin reason, escaped in the HTML, and says NooraCare cancelled', () => {
    const { text, html } = buildOrderCancelledEmail(
      { ...ONE_TIME, cancellation_reason: '  Duplikat av <forrige> bestilling  ' },
      { nextPickupDate: null },
      OPTIONS
    );

    expect(text).toContain('Vi har kansellert bestilling #ABC123. Tøyet blir ikke hentet.');
    expect(text).toContain('Årsak: Duplikat av <forrige> bestilling');
    expect(text).not.toContain('Vi bekrefter');
    expect(html).toContain('Årsak: Duplikat av &lt;forrige&gt; bestilling');
    expect(html).not.toContain('<forrige>');
  });

  it('names the next pickup when the subscription continues', () => {
    const { text } = buildOrderCancelledEmail(
      { ...ORDER, status: 'cancelled', subscription: { frequency: 'weekly', status: 'active' } },
      { nextPickupDate: '2026-10-31' },
      OPTIONS
    );

    expect(text).toContain('ABONNEMENT\n\nAbonnementet ditt fortsetter. Neste henting er lørdag 31. oktober 2026.');
  });

  it('falls back to "settes opp automatisk" when no next pickup is known', () => {
    const { text } = buildOrderCancelledEmail(
      { ...ORDER, status: 'cancelled', subscription: { frequency: 'weekly', status: 'active' } },
      { nextPickupDate: null },
      OPTIONS
    );

    expect(text).toContain('Abonnementet ditt fortsetter. Neste henting settes opp automatisk, og du finner den på Min side.');
  });

  it('says the subscription is cancelled when the customer cancelled it too, and ignores a next pickup', () => {
    const { text } = buildOrderCancelledEmail(
      { ...ORDER, status: 'cancelled', subscription_id: 'sub-1', subscription: { frequency: 'weekly', status: 'cancelled' } },
      { nextPickupDate: '2026-10-31' },
      OPTIONS
    );

    expect(text).toContain('Abonnementet ditt er sagt opp, så det settes ikke opp flere hentinger.');
    expect(text).not.toContain('Neste henting');
  });
});

describe('buildPickupRescheduledEmail', () => {
  const MOVED: OrderForCustomerEmail = { ...ORDER, scheduled_date: '2026-10-27' };

  it('says NooraCare moved the pickup, with new date, previous date and address, and invites a reply', () => {
    const { subject, text, html } = buildPickupRescheduledEmail(
      MOVED,
      { previousPickupDate: '2026-10-24' },
      OPTIONS
    );

    expect(subject).toBe('Ny hentedato for bestilling #ABC123: tirsdag 27. oktober 2026');
    expect(text).toContain('Hei Kari!');
    expect(text).toContain('Vi har endret hentedatoen for bestilling #ABC123.');
    expect(text).toContain(
      'HENTING\n\nNy dato: tirsdag 27. oktober 2026\nTidligere dato: lørdag 24. oktober 2026\nAdresse: Storgata 1, 0150 Oslo'
    );
    expect(text).toContain('Passer ikke den nye datoen? Gi oss beskjed ved å svare på denne e-posten.');
    expect(text).toContain('Se bestillingen: https://nooracare.no/orders/details/ord-1');
    expect(text).not.toContain('Henteinstruksjoner');
    expect(text).not.toContain('Vi bekrefter');
    expect(text).not.toMatch(/abonnement/i);
    expect(html).toContain('Ny hentedato');
  });

  it('includes the pickup instructions when the order has them, escaped in the HTML', () => {
    const { text, html } = buildPickupRescheduledEmail(
      { ...MOVED, special_instructions_address: 'Ring på hos "Hansen" & vent' },
      { previousPickupDate: '2026-10-24' },
      OPTIONS
    );

    expect(text).toContain('Henteinstruksjoner: Ring på hos "Hansen" & vent');
    expect(html).toContain('Henteinstruksjoner: Ring på hos &quot;Hansen&quot; &amp; vent');
  });
});

describe('buildDeliveryDateChangedEmail', () => {
  const AT_CLEANER: OrderForCustomerEmail = {
    ...ORDER,
    status: 'in_cleaning',
    cleaner_id: 'cl-1',
    cleaner: { display_name: ' Ola Hansen ' },
  };
  const CHANGE = { previousDate: '2026-10-27', newDate: '2026-10-29' };

  it('states the new and the previous estimate, the window and the address', () => {
    const { subject, text, html } = buildDeliveryDateChangedEmail(AT_CLEANER, CHANGE, OPTIONS);

    expect(subject).toBe('Ny estimert levering for bestilling #ABC123: torsdag 29. oktober 2026');
    expect(text).toContain('Hei Kari!');
    expect(text).toContain(
      'Ola Hansen, renseren din, har satt en ny estimert leveringsdato for bestilling #ABC123.'
    );
    expect(text).toContain(
      'LEVERING\n\nNy estimert levering: torsdag 29. oktober 2026\nTidligere estimat: tirsdag 27. oktober 2026\nTid: kl. 15:00–18:00\nAdresse: Storgata 1, 0150 Oslo'
    );
    expect(text).toContain('Se bestillingen: https://nooracare.no/orders/details/ord-1');
    expect(text).toContain('Endre hvilke e-poster du får: https://nooracare.no/dashboard/settings/emails');
    expect(html).toContain('Ny estimert levering</h1>');
  });

  it('says the date is an estimate and promises nothing', () => {
    const { text } = buildDeliveryDateChangedEmail(AT_CLEANER, CHANGE, OPTIONS);

    expect(text).toContain('Datoen er et estimat og ikke en garantert leveringsdato.');
    expect(text).not.toMatch(/innen|senest|lover|garanterer/i);
    expect(text.toLowerCase()).not.toContain('abonnement');
    expect(text.toLowerCase()).not.toContain('nabo');
  });

  it('takes both dates from the change, not from the order row', () => {
    const { subject, text } = buildDeliveryDateChangedEmail(
      { ...AT_CLEANER, delivery_date: '2026-11-05' },
      CHANGE,
      OPTIONS
    );

    expect(subject).toContain('torsdag 29. oktober 2026');
    expect(text).not.toContain('5. november');
  });

  it('falls back to «Renseren din» without a cleaner name', () => {
    const { text } = buildDeliveryDateChangedEmail(
      { ...AT_CLEANER, cleaner: { display_name: '  ' } },
      CHANGE,
      OPTIONS
    );

    expect(text).toContain('Renseren din har satt en ny estimert leveringsdato for bestilling #ABC123.');
  });
});

describe('buildCleanerConfirmedEmail', () => {
  it('confirms the pickup with date, address, the cleaner display name and the order link', () => {
    const { subject, text, html } = buildCleanerConfirmedEmail(SCHEDULED_ORDER, 'Ola Hansen', OPTIONS);

    expect(subject).toBe('Renseren din er på plass – henting lørdag 24. oktober 2026 (bestilling #ABC123)');
    expect(text).toContain('Hei Kari!');
    expect(text).toContain(
      'Renseren din er på plass. Ola Hansen, en godkjent renser i området, henter tøyet ditt lørdag 24. oktober 2026.'
    );
    expect(text).toContain('Dato: lørdag 24. oktober 2026\nAdresse: Storgata 1, 0150 Oslo\nRenser: Ola Hansen');
    expect(text).toContain('Du trenger ikke gjøre noe mer.');
    expect(text).toContain('Se bestillingen: https://nooracare.no/orders/details/ord-1');
    expect(text).toContain('post@nooracare.no');
    expect(text).not.toMatch(/nabo|abonnement/i);
    expect(html).toContain('Renseren din er på plass');
    expect(text).not.toContain('Hentingen din er bekreftet');
    expect(html).toContain('href="https://nooracare.no/orders/details/ord-1"');
  });

  it('trims the display name', () => {
    const { text } = buildCleanerConfirmedEmail(SCHEDULED_ORDER, '  Bergen Vask  ', OPTIONS);

    expect(text).toContain('Renser: Bergen Vask');
  });

  it('shows the date the order has now', () => {
    const { subject, text } = buildCleanerConfirmedEmail(
      { ...SCHEDULED_ORDER, scheduled_date: '2026-10-27' },
      'Ola',
      OPTIONS
    );

    expect(subject).toContain('tirsdag 27. oktober 2026');
    expect(text).toContain('Dato: tirsdag 27. oktober 2026');
  });

  it('leaves the name out when the display name is blank', () => {
    const { text } = buildCleanerConfirmedEmail(SCHEDULED_ORDER, '   ', OPTIONS);

    expect(text).toContain(
      'Renseren din er på plass. En godkjent renser i området henter tøyet ditt lørdag 24. oktober 2026.'
    );
    expect(text).not.toContain('Renser:');
  });

  it('escapes the cleaner name in the HTML', () => {
    const { html } = buildCleanerConfirmedEmail(SCHEDULED_ORDER, '<b>Ola</b> Vask', OPTIONS);

    expect(html).toContain('&lt;b&gt;Ola&lt;/b&gt;');
    expect(html).not.toContain('<b>Ola</b>');
  });
});

describe('buildCleanerWithdrewEmail', () => {
  it('says the cleaner cannot take the mission, that the order stands, and promises no deadline', () => {
    const { subject, text, html } = buildCleanerWithdrewEmail(ORDER, OPTIONS);

    expect(subject).toBe('Renseren kan ikke ta oppdraget – bestilling #ABC123');
    expect(text).toContain(
      'Renseren som skulle hente tøyet ditt lørdag 24. oktober 2026, kan dessverre ikke ta oppdraget likevel.'
    );
    expect(text).toContain('Bestillingen din står som før.');
    expect(text).toContain('Dato: lørdag 24. oktober 2026\nAdresse: Storgata 1, 0150 Oslo');
    expect(text).toContain('Se bestillingen: https://nooracare.no/orders/details/ord-1');
    expect(text).toContain('/dashboard/settings/emails');
    expect(text).not.toMatch(/24 timer|innen/i);
    expect(html).toContain('Renseren kan ikke ta oppdraget');
  });
});
