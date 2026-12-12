import { describe, it, expect } from 'vitest';
import type { OrderForStaffEmail } from '@/lib/database/orders';
import {
  buildAdminNewCleanerEmail,
  buildAdminNewOrderEmail,
  buildAdminUnmatchedOrdersEmail,
  buildAdminOrderUnassignedEmail,
  buildCleanerEquipmentCheckRejectedEmail,
  buildCleanerEquipmentCheckReminderEmail,
  buildCleanerNewMissionEmail,
  buildCleanerNewOrderEmail,
  buildCleanerPickupRescheduledEmail,
  buildCleanerPriceApprovedEmail,
  buildCleanerPriceDeclinedEmail,
} from './staff-emails';

const OPTIONS = { appUrl: 'https://nooracare.no/' };

/** A one-time order assigned to a cleaner at checkout (2 poser + 1 sett). */
const ORDER: OrderForStaffEmail = {
  id: 'ord-1',
  order_number: 'ABC123',
  customer_id: 'cust-1',
  subscription_id: null,
  payment_agreement_id: 'pa-1',
  cleaner_id: 'cl-1',
  status: 'pickup_scheduled',
  street: 'Storgata 1',
  postal_code: '0150',
  city: 'Oslo',
  country: 'Norge',
  special_instructions_address: 'Ring på hos Hansen, 2. etasje',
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
  assigned_at: '2026-10-20T10:00:00.000Z',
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
  cleaner: {
    display_name: 'Ola Rens',
    user: { email: 'ola@example.com', full_name: 'Ola Hansen' },
  },
};

/** The same order after a decline that found no other cleaner. */
const UNASSIGNED_ORDER: OrderForStaffEmail = {
  ...ORDER,
  cleaner_id: null,
  status: 'pending_assignment',
  assigned_at: null,
  declined_by_cleaner_ids: ['cl-1', 'cl-2'],
  cleaner: null,
};

describe('buildCleanerNewOrderEmail', () => {
  it('tells the cleaner when and where to pick up, what the customer sends, and links to the order page', () => {
    const { subject, text, html } = buildCleanerNewOrderEmail(ORDER, OPTIONS);

    expect(subject).toBe('Nytt oppdrag – henting lørdag 24. oktober 2026 (ordre #ABC123)');
    expect(text).toContain('Hei Ola!');
    expect(text).toContain('Du har fått et nytt oppdrag: ordre #ABC123.');
    expect(text).toContain(
      'HENTING\n\nDato: lørdag 24. oktober 2026\nTid: kl. 15:00–18:00\nAdresse: Storgata 1, 0150 Oslo'
    );
    expect(text).toContain('Henteinstruksjoner: Ring på hos Hansen, 2. etasje');
    expect(text).toContain('KUNDEN HAR OPPGITT\n\nKlær: 2 poser\nSengetøy: 1 sett');
    expect(text).toContain('Åpne oppdraget: https://nooracare.no/dashboard/cleaner/ord-1');
    expect(text).toContain('post@nooracare.no');
    expect(text).not.toContain('/dashboard/settings/emails');
    expect(html).not.toContain('/dashboard/settings/emails');
    expect(html).toContain('<h1');
    expect(html).toContain('Nytt oppdrag');
    expect(html).toContain('href="https://nooracare.no/dashboard/cleaner/ord-1"');
  });

  it('never contains the price estimate', () => {
    const { text, html } = buildCleanerNewOrderEmail(ORDER, OPTIONS);

    expect(text).not.toContain('589');
    expect(html).not.toContain('589');
  });

  it('leaves out the instructions and the estimate section when the order has neither', () => {
    const { text } = buildCleanerNewOrderEmail(
      { ...ORDER, special_instructions_address: null, customer_estimate: null },
      OPTIONS
    );

    expect(text).not.toContain('Henteinstruksjoner');
    expect(text).not.toContain('KUNDEN HAR OPPGITT');
    expect(text).toContain('Åpne oppdraget: https://nooracare.no/dashboard/cleaner/ord-1');
  });
});

describe('buildCleanerNewMissionEmail', () => {
  it('tells the cleaner where and when, what the customer sends, and links to the list', () => {
    const { subject, text, html } = buildCleanerNewMissionEmail(
      UNASSIGNED_ORDER,
      { cleanerFullName: 'Per Olsen' },
      OPTIONS
    );

    expect(subject).toBe('Ledig oppdrag – henting lørdag 24. oktober 2026 (ordre #ABC123)');
    expect(text).toContain('Hei Per!');
    expect(text).toContain('Det har kommet et nytt oppdrag i Oslo: ordre #ABC123.');
    expect(text).toContain(
      'HENTING\n\nDato: lørdag 24. oktober 2026\nTid: kl. 15:00–18:00\nAdresse: Storgata 1, 0150 Oslo'
    );
    expect(text).toContain('KUNDEN HAR OPPGITT\n\nKlær: 2 poser\nSengetøy: 1 sett');
    expect(text).toContain('Se ledige oppdrag: https://nooracare.no/dashboard/cleaner#ledige-oppdrag');
    expect(html).toContain('Ledig oppdrag');
  });

  it('never carries the door instructions, the price estimate or a link to the order page', () => {
    const { text, html } = buildCleanerNewMissionEmail(
      UNASSIGNED_ORDER,
      { cleanerFullName: '' },
      OPTIONS
    );

    expect(text).toContain('Hei!');
    expect(text).not.toContain('Henteinstruksjoner');
    expect(text).not.toContain('Ring på hos Hansen');
    expect(text).not.toContain('589');
    expect(html).not.toContain('/dashboard/cleaner/ord-1');
  });
});

describe('buildCleanerPickupRescheduledEmail', () => {
  it('shows the new and the previous date, the time window and the address, and links to the order page', () => {
    const { subject, text, html } = buildCleanerPickupRescheduledEmail(
      ORDER,
      { previousPickupDate: '2026-10-22' },
      OPTIONS
    );

    expect(subject).toBe('Ny hentedato – lørdag 24. oktober 2026 (ordre #ABC123)');
    expect(text).toContain('Hei Ola!');
    expect(text).toContain('Hentedatoen for ordre #ABC123 er endret.');
    expect(text).toContain(
      'HENTING\n\nNy dato: lørdag 24. oktober 2026\nTidligere dato: torsdag 22. oktober 2026\nTid: kl. 15:00–18:00\nAdresse: Storgata 1, 0150 Oslo'
    );
    expect(text).toContain('Henteinstruksjoner: Ring på hos Hansen, 2. etasje');
    expect(text).toContain('Passer ikke den nye datoen? Gi fra deg oppdraget på oppdragssiden så snart som mulig.');
    expect(text).toContain('Åpne oppdraget: https://nooracare.no/dashboard/cleaner/ord-1');
    expect(text).toContain('post@nooracare.no');
    expect(html).toContain('<h1');
    expect(html).toContain('Ny hentedato');
    expect(html).toContain('href="https://nooracare.no/dashboard/cleaner/ord-1"');
  });

  it('leaves out the instructions when the order has none, and never shows the estimate', () => {
    const { text, html } = buildCleanerPickupRescheduledEmail(
      { ...ORDER, special_instructions_address: null },
      { previousPickupDate: '2026-10-22' },
      OPTIONS
    );

    expect(text).not.toContain('Henteinstruksjoner');
    expect(text).not.toContain('589');
    expect(html).not.toContain('589');
  });
});

describe('buildAdminNewOrderEmail', () => {
  it('lists order number, city, pickup date, cleaner and the admin link', () => {
    const { subject, text } = buildAdminNewOrderEmail(ORDER, OPTIONS);

    expect(subject).toBe('Ny ordre #ABC123 – Oslo, henting lørdag 24. oktober 2026');
    expect(text).toBe(
      [
        'Ny ordre #ABC123',
        '',
        'By: Oslo',
        'Henting: lørdag 24. oktober 2026',
        'Renser: Ola Rens',
        '',
        'https://nooracare.no/admin/orders/ord-1',
        '',
      ].join('\n')
    );
  });

  it('says «ingen renser ennå» in the subject and the text when the order has no cleaner', () => {
    const { subject, text } = buildAdminNewOrderEmail(UNASSIGNED_ORDER, OPTIONS);

    expect(subject).toBe('Ny ordre #ABC123 – Oslo, henting lørdag 24. oktober 2026 – ingen renser ennå');
    expect(text).toContain('Renser: ingen renser ennå');
  });
});

describe('buildAdminOrderUnassignedEmail', () => {
  it('says who declined, how many have declined, and links to the admin order page', () => {
    const { subject, text } = buildAdminOrderUnassignedEmail(
      UNASSIGNED_ORDER,
      { declinedByName: 'Ola Rens' },
      OPTIONS
    );

    expect(subject).toBe('Ordre #ABC123 venter på renser – Oslo, henting lørdag 24. oktober 2026');
    expect(text).toContain('Ola Rens ga fra seg oppdraget. Det ligger under «Ledige oppdrag» for de andre renserne i byen, og kunden har fått beskjed.');
    expect(text).toContain('By: Oslo');
    expect(text).toContain('Henting: lørdag 24. oktober 2026');
    expect(text).toContain('Antall rensere som har gitt fra seg oppdraget: 2');
    expect(text).toContain('https://nooracare.no/admin/orders/ord-1');
  });

  it('falls back to «Renseren» when the name is blank', () => {
    const { text } = buildAdminOrderUnassignedEmail(UNASSIGNED_ORDER, { declinedByName: '  ' }, OPTIONS);

    expect(text).toContain('Renseren ga fra seg oppdraget');
  });
});

describe('buildAdminNewCleanerEmail', () => {
  const CLEANER = {
    id: 'cl-9',
    display_name: ' Kari Vask ',
    full_name: 'Kari Nordmann',
    base_city: 'Bergen',
    business_type: 'individual' as const,
  };

  it('lists display name, full name, city, type and the admin link', () => {
    const { subject, text } = buildAdminNewCleanerEmail(CLEANER, OPTIONS);

    expect(subject).toBe('Ny renser venter på godkjenning – Kari Vask, Bergen');
    expect(text).toBe(
      [
        'Ny renser venter på godkjenning',
        '',
        'Kari Vask har fullført registreringen. Se gjennom opplysningene og godkjenn eller avslå.',
        '',
        'Visningsnavn: Kari Vask',
        'Navn: Kari Nordmann',
        'By: Bergen',
        'Type: Privatperson',
        '',
        'https://nooracare.no/admin/cleaners/cl-9',
        '',
      ].join('\n')
    );
  });

  it('says «Registrert virksomhet» for a business and «ikke oppgitt» for a missing name', () => {
    const { text } = buildAdminNewCleanerEmail(
      { ...CLEANER, business_type: 'business', full_name: ' ' },
      OPTIONS
    );

    expect(text).toContain('Type: Registrert virksomhet');
    expect(text).toContain('Navn: ikke oppgitt');
  });
});

/** The same order counted to 2 washes: the customer pays 720,30 kr, the cleaner gets 504,21 kr. */
const COUNTED_ORDER: OrderForStaffEmail = {
  ...ORDER,
  status: 'ready_to_wash',
  wash_loads: 2,
  total_cost_ore: 72030,
  cleaner_payout_ore: 50421,
};

describe('buildCleanerPriceApprovedEmail', () => {
  it('tells the cleaner to start the wash, with the count, the price and the payout', () => {
    const { subject, text, html } = buildCleanerPriceApprovedEmail(COUNTED_ORDER, 'customer', OPTIONS);

    expect(subject).toBe('Prisen er godkjent – ordre #ABC123');
    expect(text).toContain('Hei Ola!');
    expect(text).toContain('Kunden har godkjent prisen for ordre #ABC123. Du kan starte vasken.');
    expect(text).toContain('Antall vask: 2\nKunden betaler: 720,30 kr\nDu får: 504,21 kr');
    expect(text).toContain('Åpne oppdraget: https://nooracare.no/dashboard/cleaner/ord-1');
    expect(html).toContain('Prisen er godkjent');
  });

  it('says so when NooraCare approved on the customer’s behalf', () => {
    const { text } = buildCleanerPriceApprovedEmail(COUNTED_ORDER, 'admin', OPTIONS);

    expect(text).toContain('NooraCare har godkjent prisen for ordre #ABC123 på vegne av kunden.');
  });
});

describe('buildCleanerPriceDeclinedEmail', () => {
  it('«return»: do not wash, deliver back, no payout', () => {
    const { subject, text } = buildCleanerPriceDeclinedEmail(
      COUNTED_ORDER,
      { choice: 'return', message: null },
      OPTIONS
    );

    expect(subject).toBe('Kunden avslo prisen – lever tøyet tilbake uvasket (ordre #ABC123)');
    expect(text).toContain('vil ha tøyet levert tilbake uvasket');
    expect(text).toContain('Ikke vask tøyet.');
    expect(text).toContain('du får ingen utbetaling for dette oppdraget');
    expect(text).toContain('Åpne oppdraget: https://nooracare.no/dashboard/cleaner/ord-1');
  });

  it("«other»: quotes the customer's text and names the two exits", () => {
    const { subject, text } = buildCleanerPriceDeclinedEmail(
      COUNTED_ORDER,
      { choice: 'other', message: ' Vask bare to maskiner ' },
      OPTIONS
    );

    expect(subject).toBe('Kunden avslo prisen – ordre #ABC123');
    expect(text).toContain('Ikke start vasken.');
    expect(text).toContain('Kunden skriver: «Vask bare to maskiner»');
    expect(text).toContain('tell opp vasken på nytt, eller lever tøyet tilbake uvasket');
    expect(text).toContain('Åpne oppdraget: https://nooracare.no/dashboard/cleaner/ord-1');
  });
});

describe('buildCleanerEquipmentCheckReminderEmail', () => {
  const DETAILS = { fullName: 'Ola Nordmann', dueDate: '2026-12-15', hasDryer: false };

  it('says when the check expires, lists tasks and photos, and links to the check page', () => {
    const email = buildCleanerEquipmentCheckReminderEmail({ ...DETAILS, kind: 'soon' }, OPTIONS);

    expect(email.subject).toBe('Utstyrskontroll innen tirsdag 15. desember 2026');
    expect(email.text).toContain('Hei Ola!');
    expect(email.text).toContain('avløpsfilteret');
    expect(email.text).toContain('Såpeskuffen');
    expect(email.text).toContain('https://nooracare.no/dashboard/cleaner/equipment-check');
    expect(email.text).not.toContain('tørketrommelen');
    expect(email.html).toContain('Utstyrskontroll');
  });

  it('says the check expires today on the expiry day', () => {
    const email = buildCleanerEquipmentCheckReminderEmail({ ...DETAILS, kind: 'due' }, OPTIONS);

    expect(email.subject).toBe('Utstyrskontrollen går ut i dag');
    expect(email.text).toContain('går ut i dag');
    expect(email.text).toContain('ingen nye oppdrag');
  });

  it('adds the dryer task and photo for a cleaner with a dryer', () => {
    const email = buildCleanerEquipmentCheckReminderEmail(
      { ...DETAILS, kind: 'soon', hasDryer: true },
      OPTIONS
    );

    expect(email.text).toContain('Renset lofilteret i tørketrommelen');
    expect(email.text).toContain('Lofilteret i tørketrommelen:');
  });
});

describe('buildCleanerEquipmentCheckRejectedEmail', () => {
  it('carries the reason and the link to a new check', () => {
    const email = buildCleanerEquipmentCheckRejectedEmail(
      { fullName: 'Ola Nordmann', reason: 'Bildet av filteret er uskarpt' },
      OPTIONS
    );

    expect(email.subject).toBe('Utstyrskontrollen ble ikke godkjent');
    expect(email.text).toContain('Bildet av filteret er uskarpt');
    expect(email.text).toContain('https://nooracare.no/dashboard/cleaner/equipment-check');
  });
});

describe('buildAdminUnmatchedOrdersEmail', () => {
  it('lists every order with its reason and the admin link', () => {
    const { subject, text } = buildAdminUnmatchedOrdersEmail(
      [
        { id: 'ord-1', order_number: 'ABC123', city: 'Bergen', scheduled_date: '2026-10-24', reason: 'today' },
        { id: 'ord-2', order_number: 'DEF456', city: 'Bergen', scheduled_date: '2026-10-30', reason: 'waited' },
      ],
      OPTIONS
    );

    expect(subject).toBe('2 oppdrag uten renser');
    expect(text).toContain(
      '- #ABC123 · Bergen · henting lørdag 24. oktober 2026 · henting i dag\n  https://nooracare.no/admin/orders/ord-1'
    );
    expect(text).toContain('- #DEF456 · Bergen · henting fredag 30. oktober 2026 · ventet i over 24 timer');
    expect(text).toContain('Alle som venter: https://nooracare.no/admin/orders?status=venter');
  });
});
