import { describe, it, expect } from 'vitest';
import { formatKrExact } from '@/lib/config/pricing';
import {
  describeOrderEvent,
  type OrderEvent,
  type OrderEventActorRole,
  type OrderEventType,
} from './order-events';

function event(
  type: OrderEventType,
  data: Record<string, unknown>,
  actor_role: OrderEventActorRole = 'system'
): OrderEvent {
  return {
    id: 'ev-1',
    order_id: 'ord-1',
    type,
    actor_role,
    actor_user_id: actor_role === 'system' ? null : 'user-1',
    data,
    created_at: '2026-12-02T10:00:00.000Z',
  };
}

const COUNT = {
  wash_loads: 3,
  ironed_bedding_sets: 0,
  full_price_ore: 101930,
  discount_ore: 0,
  total_cost_ore: 101930,
  note: null,
  needs_approval: false,
};

describe('describeOrderEvent — status_changed', () => {
  it('tells the customer and the admin that the order was created, and the cleaner nothing', () => {
    const created = event('status_changed', { from: null, to: 'pending_assignment' });

    expect(describeOrderEvent(created, 'customer')).toEqual({ label: 'Bestillingen er mottatt', detail: null });
    expect(describeOrderEvent(created, 'admin')).toEqual({ label: 'Opprettet – venter på renser', detail: null });
    expect(describeOrderEvent(created, 'cleaner')).toBeNull();
  });

  it('tells the customer and the admin that the cleaner gave the order back, and the cleaner nothing', () => {
    const givenBack = event('status_changed', { from: 'pickup_scheduled', to: 'pending_assignment' });

    expect(describeOrderEvent(givenBack, 'admin')?.label).toBe('Renseren ga fra seg oppdraget – venter på ny renser');
    expect(describeOrderEvent(givenBack, 'customer')?.label).toBe(
      'Renseren kan ikke ta oppdraget – vi venter på en ny renser'
    );
    expect(describeOrderEvent(givenBack, 'cleaner')).toBeNull();
  });

  it('tells an order created with a cleaner apart from a later assignment', () => {
    const createdAssigned = event('status_changed', { from: null, to: 'pickup_scheduled' });
    const assignedLater = event('status_changed', { from: 'pending_assignment', to: 'pickup_scheduled' });

    expect(describeOrderEvent(createdAssigned, 'customer')?.label).toBe('Bestillingen er mottatt');
    expect(describeOrderEvent(createdAssigned, 'admin')?.label).toBe('Opprettet – renser tildelt');
    expect(describeOrderEvent(assignedLater, 'customer')?.label).toBe('En renser er bekreftet');
    expect(describeOrderEvent(assignedLater, 'admin')?.label).toBe('Renser tildelt');
    expect(describeOrderEvent(assignedLater, 'cleaner')).toBeNull();
  });

  it('names the steps everybody sees', () => {
    const to = (status: string) => event('status_changed', { from: null, to: status });

    expect(describeOrderEvent(to('picked_up'), 'customer')?.label).toBe('Tøyet er hentet');
    expect(describeOrderEvent(to('in_cleaning'), 'cleaner')?.label).toBe('Vasken er startet');
    expect(describeOrderEvent(to('in_drying'), 'customer')?.label).toBe('Tørkingen er startet');
    expect(describeOrderEvent(to('in_ironing'), 'customer')?.label).toBe('Strykingen er startet');
    expect(describeOrderEvent(to('ready_for_delivery'), 'admin')?.label).toBe('Tøyet er klart for levering');
    expect(describeOrderEvent(to('out_for_delivery'), 'customer')?.label).toBe('Tøyet er på vei');
    expect(describeOrderEvent(to('completed'), 'customer')?.label).toBe('Tøyet er levert');
    expect(describeOrderEvent(to('cancelled'), 'customer')?.label).toBe('Bestillingen er kansellert');
    expect(describeOrderEvent(to('cancelled'), 'cleaner')?.label).toBe('Ordren er kansellert');
  });

  it('leaves ready_to_wash to the count event, except for the admin', () => {
    const ready = event('status_changed', { from: 'picked_up', to: 'ready_to_wash' });

    expect(describeOrderEvent(ready, 'admin')?.label).toBe('Klar til vask');
    expect(describeOrderEvent(ready, 'customer')).toBeNull();
    expect(describeOrderEvent(ready, 'cleaner')).toBeNull();
  });

  it('words the price approval statuses per audience and hides the declined status row', () => {
    const waiting = event('status_changed', { from: 'picked_up', to: 'awaiting_price_approval' });
    const declined = event('status_changed', { from: 'awaiting_price_approval', to: 'price_declined' });

    expect(describeOrderEvent(waiting, 'customer')?.label).toBe('Prisen venter på din godkjenning');
    expect(describeOrderEvent(waiting, 'cleaner')?.label).toBe('Venter på at kunden godkjenner prisen');
    expect(describeOrderEvent(declined, 'admin')).toBeNull();
  });

  it('skips a row it cannot read', () => {
    expect(describeOrderEvent(event('status_changed', {}), 'admin')).toBeNull();
    expect(describeOrderEvent(event('status_changed', { from: null, to: 'no_such_status' }), 'admin')).toBeNull();
  });
});

describe('describeOrderEvent — wash_counted', () => {
  it('counts machines for the customer and washes for the cleaner and admin', () => {
    const counted = event('wash_counted', COUNT, 'cleaner');

    expect(describeOrderEvent(counted, 'customer')).toEqual({
      label: 'Vasken er talt opp',
      detail: `3 maskiner · ${formatKrExact(101930)}`,
    });
    expect(describeOrderEvent(counted, 'cleaner')?.detail).toBe(`3 vask · ${formatKrExact(101930)}`);
    expect(describeOrderEvent(counted, 'admin')?.detail).toBe(`3 vask · ${formatKrExact(101930)}`);
  });

  it('uses the singular for one machine', () => {
    const counted = event('wash_counted', { ...COUNT, wash_loads: 1, total_cost_ore: 50000 }, 'cleaner');

    expect(describeOrderEvent(counted, 'customer')?.detail).toBe(`1 maskin · ${formatKrExact(50000)}`);
  });

  it('adds the bedding sets to iron, the discount and the note', () => {
    const counted = event(
      'wash_counted',
      {
        ...COUNT,
        wash_loads: 2,
        ironed_bedding_sets: 2,
        full_price_ore: 82030,
        discount_ore: 41015,
        total_cost_ore: 41015,
        note: 'Mye sengetøy',
      },
      'cleaner'
    );

    expect(describeOrderEvent(counted, 'customer')?.detail).toBe(
      `2 maskiner, 2 sett sengetøy strykes · ${formatKrExact(41015)} etter ${formatKrExact(41015)} i rabatt\n«Mye sengetøy»`
    );
  });

  it('says when an admin counted', () => {
    expect(describeOrderEvent(event('wash_counted', COUNT, 'admin'), 'customer')?.label).toBe(
      'Vasken er talt opp av NooraCare'
    );
  });

  it('says that the price needs approval', () => {
    const counted = event('wash_counted', { ...COUNT, needs_approval: true }, 'cleaner');

    expect(describeOrderEvent(counted, 'customer')?.detail).toContain(
      'Prisen er høyere enn estimatet ditt og venter på din godkjenning.'
    );
    expect(describeOrderEvent(counted, 'cleaner')?.detail).toContain(
      'Prisen er høyere enn kundens estimat og må godkjennes av kunden.'
    );
  });

  it('skips a count without figures', () => {
    expect(describeOrderEvent(event('wash_counted', { note: 'x' }, 'cleaner'), 'admin')).toBeNull();
  });
});

describe('describeOrderEvent — the other events', () => {
  it('shows a price override, with the admin note only to the admin', () => {
    const overridden = event(
      'price_overridden',
      { wash_loads: 2, ironed_bedding_sets: 0, total_cost_ore: 72030, note: 'Renseren telte feil' },
      'admin'
    );

    expect(describeOrderEvent(overridden, 'admin')).toEqual({
      label: 'Prisen er endret av admin',
      detail: `2 vask · ${formatKrExact(72030)}\n«Renseren telte feil»`,
    });
    expect(describeOrderEvent(overridden, 'customer')).toEqual({
      label: 'Prisen er endret av NooraCare',
      detail: `2 maskiner · ${formatKrExact(72030)}`,
    });
    expect(describeOrderEvent(overridden, 'cleaner')?.label).toBe('Prisen er endret av NooraCare');
  });

  it('words an approval by who approved and who reads', () => {
    expect(describeOrderEvent(event('price_approved', {}, 'customer'), 'customer')?.label).toBe('Du godkjente prisen');
    expect(describeOrderEvent(event('price_approved', {}, 'customer'), 'cleaner')?.label).toBe('Kunden godkjente prisen');
    expect(describeOrderEvent(event('price_approved', {}, 'admin'), 'customer')?.label).toBe(
      'NooraCare godkjente prisen på dine vegne'
    );
    expect(describeOrderEvent(event('price_approved', {}, 'admin'), 'admin')?.label).toBe(
      'Prisen er godkjent av NooraCare på kundens vegne'
    );
  });

  it('words a decline by the choice, with the message for "other"', () => {
    const giveBack = event('price_declined', { choice: 'return', message: null }, 'customer');
    const other = event('price_declined', { choice: 'other', message: 'Ta bare to maskiner' }, 'customer');

    expect(describeOrderEvent(giveBack, 'customer')?.label).toBe('Du avslo prisen – tøyet leveres tilbake uvasket');
    expect(describeOrderEvent(giveBack, 'cleaner')?.label).toBe(
      'Kunden avslo prisen – tøyet skal leveres tilbake uvasket'
    );
    expect(describeOrderEvent(other, 'cleaner')).toEqual({
      label: 'Kunden avslo prisen',
      detail: '«Ta bare to maskiner»',
    });
    expect(describeOrderEvent(other, 'customer')?.label).toBe('Du avslo prisen');
  });

  it('shows a return and a new delivery date', () => {
    expect(describeOrderEvent(event('returned_unwashed', {}, 'cleaner'), 'customer')).toEqual({
      label: 'Tøyet leveres tilbake uvasket',
      detail: null,
    });
    expect(describeOrderEvent(event('returned_unwashed', {}, 'admin'), 'cleaner')?.detail).toBe(
      'Registrert av NooraCare'
    );
    expect(
      describeOrderEvent(event('delivery_date_changed', { from: '2026-12-04', to: '2026-12-06' }, 'cleaner'), 'customer')
    ).toEqual({ label: 'Ny estimert levering', detail: '4. desember → 6. desember' });
    expect(describeOrderEvent(event('delivery_date_changed', { from: '2026-12-04' }, 'cleaner'), 'customer')).toBeNull();
  });

  it('shows documented damage with the number of photos', () => {
    const one = event('damage_documented', { count: 1 }, 'cleaner');
    const three = event('damage_documented', { count: 3 }, 'admin');

    expect(describeOrderEvent(one, 'customer')).toEqual({
      label: 'Renseren dokumenterte skader på tøyet før vask',
      detail: '1 bilde',
    });
    expect(describeOrderEvent(three, 'cleaner')).toEqual({
      label: 'Skader på tøyet er dokumentert før vask',
      detail: '3 bilder',
    });
    expect(describeOrderEvent(three, 'admin')?.label).toBe('Skader på tøyet er dokumentert før vask');
    expect(describeOrderEvent(event('damage_documented', {}, 'cleaner'), 'customer')).toBeNull();
    expect(describeOrderEvent(event('damage_documented', { count: 0 }, 'cleaner'), 'admin')).toBeNull();
  });

  it('skips an unknown event type', () => {
    expect(describeOrderEvent(event('no_such_event' as OrderEventType, {}), 'admin')).toBeNull();
  });
});
