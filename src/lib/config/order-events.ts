// The order feed: every status change and every decision on an order is one
// row in order_events. Pure — the types of the rows and ALL the Norwegian
// wording live here; components never write event text themselves.
//
// status_changed rows are written by the database trigger
// log_order_status_change, never by application code. Everything else is
// written with addOrderEvent (lib/database/order-events.ts).
//
// An event stores counts, amounts, the cleaner's note and the customer's
// message — never an e-mail address or a name.

import { formatKrExact } from '@/lib/config/pricing';

export type OrderEventType =
  | 'status_changed'
  | 'wash_counted'
  | 'price_overridden'
  | 'price_approved'
  | 'price_declined'
  | 'returned_unwashed'
  | 'damage_documented'
  | 'delivery_date_changed';

export type OrderEventActorRole = 'customer' | 'cleaner' | 'admin' | 'system';

/** Who is reading the feed. */
export type OrderEventAudience = 'customer' | 'cleaner' | 'admin';

/** One row of order_events. `data` is JSON and is read defensively. */
export interface OrderEvent {
  id: string;
  order_id: string;
  type: OrderEventType;
  actor_role: OrderEventActorRole;
  actor_user_id: string | null;
  data: Record<string, unknown>;
  created_at: string;
}

export interface WashCountedEventData {
  wash_loads: number;
  ironed_bedding_sets: number;
  /** calculateOrderPrice(...).total_ore — before the promo discount. */
  full_price_ore: number;
  discount_ore: number;
  /** What the customer pays. */
  total_cost_ore: number;
  /** The cleaner's note to the customer; null when empty. */
  note: string | null;
  /** True when the price needs the customer's approval. */
  needs_approval: boolean;
}

export interface PriceOverriddenEventData {
  wash_loads: number;
  ironed_bedding_sets: number;
  total_cost_ore: number;
  note: string | null;
}

export interface PriceDeclinedEventData {
  choice: 'return' | 'other';
  /** The customer's text; null for `return`. */
  message: string | null;
}

export interface DeliveryDateChangedEventData {
  /** ISO dates (YYYY-MM-DD). */
  from: string;
  to: string;
}

export interface DamageDocumentedEventData {
  /** Number of damage reports on the order when the wash started. */
  count: number;
}

/** The `data` of each event type that application code writes. */
export interface OrderEventDataByType {
  wash_counted: WashCountedEventData;
  price_overridden: PriceOverriddenEventData;
  price_approved: Record<string, never>;
  price_declined: PriceDeclinedEventData;
  returned_unwashed: Record<string, never>;
  damage_documented: DamageDocumentedEventData;
  delivery_date_changed: DeliveryDateChangedEventData;
}

/** What addOrderEvent takes. `status_changed` is not in it: the trigger writes those. */
export type NewOrderEvent = {
  [T in keyof OrderEventDataByType]: {
    order_id: string;
    type: T;
    actor_role: Exclude<OrderEventActorRole, 'system'>;
    /** users.id of the person who did it. */
    actor_user_id: string;
    data: OrderEventDataByType[T];
  };
}[keyof OrderEventDataByType];

export interface OrderEventText {
  label: string;
  /** Second line(s); line breaks are kept. */
  detail: string | null;
}

function num(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function str(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

/** '3 maskiner, 2 sett sengetøy strykes' — customers read "maskiner", cleaners and admins "vask". */
function countText(washLoads: number, ironedSets: number, audience: OrderEventAudience): string {
  const unit = audience === 'customer' ? (washLoads === 1 ? 'maskin' : 'maskiner') : 'vask';
  const parts = [`${washLoads} ${unit}`];
  if (ironedSets > 0) parts.push(`${ironedSets} sett sengetøy strykes`);
  return parts.join(', ');
}

/** '4. desember' from an ISO date. */
function dateText(isoDate: string): string {
  return new Date(`${isoDate}T00:00:00Z`).toLocaleDateString('nb-NO', {
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  });
}

function text(label: string, detail: string | null = null): OrderEventText {
  return { label, detail };
}

function statusChangedText(
  from: string | null,
  to: string | null,
  audience: OrderEventAudience
): OrderEventText | null {
  switch (to) {
    case 'pending_assignment':
      // from = null: a new order — every order starts without a cleaner.
      // Otherwise the cleaner gave the order back. The next cleaner has no
      // use for that line.
      if (from === null) {
        if (audience === 'customer') return text('Bestillingen er mottatt');
        return audience === 'admin' ? text('Opprettet – venter på renser') : null;
      }
      if (audience === 'customer') {
        return text('Renseren kan ikke ta oppdraget – vi venter på en ny renser');
      }
      return audience === 'admin' ? text('Renseren ga fra seg oppdraget – venter på ny renser') : null;
    case 'pickup_scheduled':
      if (audience === 'cleaner') return null;
      if (from === null) {
        return text(audience === 'customer' ? 'Bestillingen er mottatt' : 'Opprettet – renser tildelt');
      }
      return text(audience === 'customer' ? 'En renser er bekreftet' : 'Renser tildelt');
    case 'picked_up':
      return text('Tøyet er hentet');
    case 'awaiting_price_approval':
      return text(
        audience === 'customer'
          ? 'Prisen venter på din godkjenning'
          : 'Venter på at kunden godkjenner prisen'
      );
    case 'price_declined':
      // The price_declined event (with the customer's text) says it.
      return null;
    case 'ready_to_wash':
      // The count or the approval says it; only the admin gets the bare status.
      return audience === 'admin' ? text('Klar til vask') : null;
    case 'in_cleaning':
      return text('Vasken er startet');
    case 'in_drying':
      return text('Tørkingen er startet');
    case 'in_ironing':
      return text('Strykingen er startet');
    case 'ready_for_delivery':
      return text('Tøyet er klart for levering');
    case 'out_for_delivery':
      return text('Tøyet er på vei');
    case 'completed':
      return text('Tøyet er levert');
    case 'cancelled':
      return text(audience === 'cleaner' ? 'Ordren er kansellert' : 'Bestillingen er kansellert');
    default:
      return null;
  }
}

/**
 * The Norwegian text of one event for one audience, or null when that
 * audience must not see the event (or the row cannot be read).
 */
export function describeOrderEvent(
  event: OrderEvent,
  audience: OrderEventAudience
): OrderEventText | null {
  const data = event.data ?? {};
  const byAdmin = event.actor_role === 'admin';

  switch (event.type) {
    case 'status_changed':
      return statusChangedText(str(data.from), str(data.to), audience);

    case 'wash_counted': {
      const washLoads = num(data.wash_loads);
      const total = num(data.total_cost_ore);
      if (washLoads === null || total === null) return null;
      const discount = num(data.discount_ore) ?? 0;
      const lines = [
        `${countText(washLoads, num(data.ironed_bedding_sets) ?? 0, audience)} · ${formatKrExact(total)}${
          discount > 0 ? ` etter ${formatKrExact(discount)} i rabatt` : ''
        }`,
      ];
      const note = str(data.note);
      if (note) lines.push(`«${note}»`);
      if (data.needs_approval === true) {
        lines.push(
          audience === 'customer'
            ? 'Prisen er høyere enn estimatet ditt og venter på din godkjenning.'
            : 'Prisen er høyere enn kundens estimat og må godkjennes av kunden.'
        );
      }
      return text(byAdmin ? 'Vasken er talt opp av NooraCare' : 'Vasken er talt opp', lines.join('\n'));
    }

    case 'price_overridden': {
      const washLoads = num(data.wash_loads);
      const total = num(data.total_cost_ore);
      if (washLoads === null || total === null) return null;
      const lines = [
        `${countText(washLoads, num(data.ironed_bedding_sets) ?? 0, audience)} · ${formatKrExact(total)}`,
      ];
      // The admin's note is internal bookkeeping in the feed.
      const note = audience === 'admin' ? str(data.note) : null;
      if (note) lines.push(`«${note}»`);
      return text(
        audience === 'admin' ? 'Prisen er endret av admin' : 'Prisen er endret av NooraCare',
        lines.join('\n')
      );
    }

    case 'price_approved':
      if (byAdmin) {
        return text(
          audience === 'customer'
            ? 'NooraCare godkjente prisen på dine vegne'
            : 'Prisen er godkjent av NooraCare på kundens vegne'
        );
      }
      return text(audience === 'customer' ? 'Du godkjente prisen' : 'Kunden godkjente prisen');

    case 'price_declined': {
      const who = audience === 'customer' ? 'Du' : 'Kunden';
      if (data.choice === 'return') {
        return text(
          audience === 'customer'
            ? 'Du avslo prisen – tøyet leveres tilbake uvasket'
            : 'Kunden avslo prisen – tøyet skal leveres tilbake uvasket'
        );
      }
      const message = str(data.message);
      return text(`${who} avslo prisen`, message ? `«${message}»` : null);
    }

    case 'returned_unwashed':
      return text('Tøyet leveres tilbake uvasket', byAdmin ? 'Registrert av NooraCare' : null);

    case 'damage_documented': {
      const count = num(data.count);
      if (count === null || count < 1) return null;
      return text(
        audience === 'customer'
          ? 'Renseren dokumenterte skader på tøyet før vask'
          : 'Skader på tøyet er dokumentert før vask',
        `${count} ${count === 1 ? 'bilde' : 'bilder'}`
      );
    }
    case 'delivery_date_changed': {
      const from = str(data.from);
      const to = str(data.to);
      if (!from || !to) return null;
      return text('Ny estimert levering', `${dateText(from)} → ${dateText(to)}`);
    }

    default:
      return null;
  }
}
