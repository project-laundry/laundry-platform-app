import { describe, it, expect } from 'vitest';
import { buildAdminDigest } from './admin-digest';
import type { AdminAttention, AttentionOrder } from '@/lib/database/admin-attention';

const NOW = new Date('2026-10-17T06:00:00.000Z'); // lørdag 17. oktober 2026 in Oslo

const emptyAttention: AdminAttention = {
  today: '2026-10-17',
  pickupsToday: [],
  deliveriesToday: [],
  overduePickups: [],
  readyTooLong: [],
  preWashStuck: [],
  pendingAssignment: [],
  paymentsToFollowUp: [],
  ordersNotCharged: [],
  subscriptionsWithoutOrder: [],
  agreementsWithoutOrder: [],
  cleanersWithoutEquipmentCheck: [],
};

const order: AttentionOrder = {
  id: 'ord-1',
  order_number: 'ABC123',
  status: 'pickup_scheduled',
  scheduled_date: '2026-10-15',
  delivery_date: '2026-10-17',
  city: 'Bergen',
  created_at: '2026-10-10T08:00:00.000Z',
  picked_up_at: null,
  ready_for_delivery_at: null,
  customer: { user: { full_name: 'Kari Nordmann' } },
  cleaner: { id: 'cl-1', display_name: 'Ola' },
};

describe('buildAdminDigest', () => {
  it('says there is nothing to follow up when every list is empty', () => {
    const { subject, text } = buildAdminDigest(emptyAttention, {
      appUrl: 'https://nooracare.no/',
      now: NOW,
    });

    expect(subject).toBe('NooraCare lørdag 17. oktober: ingenting å følge opp');
    expect(text).toContain('I DAG – henting (0)\nIngen hentinger i dag.');
    expect(text).toContain('Oversikt: https://nooracare.no/admin');
  });

  it('counts problems (not today\'s schedule) in the subject and links each row', () => {
    const { subject, text } = buildAdminDigest(
      {
        ...emptyAttention,
        pickupsToday: [{ ...order, id: 'ord-0', order_number: 'TODAY1', scheduled_date: '2026-10-17' }],
        overduePickups: [order],
        paymentsToFollowUp: [
          {
            id: 'pay-1',
            status: 'failed',
            amount_ore: 59900,
            provider_reference: 'chr-1',
            failure_reason: 'Avvist',
            created_at: '2026-10-16T10:00:00.000Z',
            customer: { user: { full_name: 'Per Hansen' } },
            order: { id: 'ord-9', order_number: 'PAY999' },
          },
        ],
      },
      { appUrl: 'https://nooracare.no', now: NOW }
    );

    expect(subject).toBe('NooraCare lørdag 17. oktober: 2 å følge opp');
    expect(text).toContain('FORSINKET – ikke hentet (1)');
    expect(text).toContain('- #ABC123 Kari Nordmann · Bergen · Ola · 2 d forsinket\n  https://nooracare.no/admin/orders/ord-1');
    expect(text).toContain('- 599 kr Per Hansen · #PAY999 · Feilet: Avvist\n  https://nooracare.no/admin/orders/ord-9');
    expect(text).toContain('- #TODAY1 Kari Nordmann · Bergen · Ola · Planlagt henting');
  });

  it('lists uncharged orders and cancelled charges under the payment heading', () => {
    const { subject, text } = buildAdminDigest(
      {
        ...emptyAttention,
        ordersNotCharged: [
          {
            id: 'ord-5',
            order_number: 'NOROW0',
            status: 'ready_for_delivery',
            total_cost_ore: 59800,
            ready_for_delivery_at: '2026-10-16T09:00:00.000Z',
            created_at: '2026-10-10T08:00:00.000Z',
            customer: { user: { full_name: 'Kari Nordmann' } },
          },
          {
            id: 'ord-6',
            order_number: 'NOROW1',
            status: 'completed',
            total_cost_ore: 50000,
            ready_for_delivery_at: '2026-10-15T09:00:00.000Z',
            created_at: '2026-10-10T08:00:00.000Z',
            customer: { user: { full_name: 'Ola Olsen' } },
          },
        ],
        paymentsToFollowUp: [
          {
            id: 'pay-2',
            status: 'cancelled',
            amount_ore: 59800,
            provider_reference: 'chr-2',
            failure_reason: null,
            created_at: '2026-10-16T10:00:00.000Z',
            customer: { user: { full_name: 'Per Hansen' } },
            order: { id: 'ord-9', order_number: 'PAY999' },
          },
        ],
      },
      { appUrl: 'https://nooracare.no', now: NOW }
    );

    expect(subject).toBe('NooraCare lørdag 17. oktober: 3 å følge opp');
    expect(text).toContain('BETALINGER Å FØLGE OPP (3)');
    expect(text).toContain(
      '- 598 kr Kari Nordmann · #NOROW0 · Ikke belastet – trykk «Belast på nytt»\n  https://nooracare.no/admin/orders/ord-5'
    );
    expect(text).toContain(
      '- 500 kr Ola Olsen · #NOROW1 · Ikke belastet – trykk «Belast på nytt»\n  https://nooracare.no/admin/orders/ord-6'
    );
    expect(text).toContain(
      '- 598 kr Per Hansen · #PAY999 · Kansellert hos Vipps – ordren er ikke betalt\n  https://nooracare.no/admin/orders/ord-9'
    );
  });

  it('marks the payment section as not loaded when the uncharged-orders query failed', () => {
    const { subject, text } = buildAdminDigest(
      { ...emptyAttention, ordersNotCharged: null },
      { appUrl: 'https://nooracare.no', now: NOW }
    );

    expect(subject).toBe(
      'NooraCare lørdag 17. oktober: ingenting å følge opp – noen lister kunne ikke hentes'
    );
    expect(text).toContain('BETALINGER Å FØLGE OPP (?)\n!! Kunne ikke hente denne listen – sjekk /admin');
  });

  it('marks a failed query in the body and the subject', () => {
    const { subject, text } = buildAdminDigest(
      { ...emptyAttention, pendingAssignment: null },
      { appUrl: 'https://nooracare.no', now: NOW }
    );

    expect(subject).toBe(
      'NooraCare lørdag 17. oktober: ingenting å følge opp – noen lister kunne ikke hentes'
    );
    expect(text).toContain('VENTER PÅ TILDELING (?)\n!! Kunne ikke hente denne listen – sjekk /admin');
  });

  it('lists picked-up orders whose wash has not started, with their status, and counts them', () => {
    const { subject, text } = buildAdminDigest(
      {
        ...emptyAttention,
        preWashStuck: [
          { ...order, status: 'price_declined', picked_up_at: '2026-10-15T06:00:00.000Z' },
        ],
      },
      { appUrl: 'https://nooracare.no', now: NOW }
    );

    expect(subject).toBe('NooraCare lørdag 17. oktober: 1 å følge opp');
    expect(text).toContain('HENTET, IKKE STARTET VASK (OVER 24 TIMER) (1)');
    expect(text).toContain(
      '- #ABC123 Kari Nordmann · Bergen · Ola · Pris avslått · hentet for 2 d siden\n  https://nooracare.no/admin/orders/ord-1'
    );
  });

  it('marks the pre-wash list as not loaded when its query failed', () => {
    const { subject, text } = buildAdminDigest(
      { ...emptyAttention, preWashStuck: null },
      { appUrl: 'https://nooracare.no', now: NOW }
    );

    expect(subject).toContain('noen lister kunne ikke hentes');
    expect(text).toContain(
      'HENTET, IKKE STARTET VASK (OVER 24 TIMER) (?)\n!! Kunne ikke hente denne listen – sjekk /admin'
    );
  });

  it('lists cleaners without a valid equipment check and counts them as problems', () => {
    const { subject, text } = buildAdminDigest(
      {
        ...emptyAttention,
        cleanersWithoutEquipmentCheck: [
          { id: 'cl-1', display_name: 'Ola', base_city: 'Bergen', active_orders: 2, issue: 'Ingen kontroll gjort' },
        ],
      },
      { appUrl: 'https://nooracare.no/', now: NOW }
    );

    expect(subject).toContain('1 å følge opp');
    expect(text).toContain('UTSTYRSKONTROLL MANGLER – FÅR IKKE NYE OPPDRAG (1)');
    expect(text).toContain('- Ola · Bergen · Ingen kontroll gjort · 2 aktive oppdrag');
    expect(text).toContain('https://nooracare.no/admin/cleaners/cl-1');
  });
});
