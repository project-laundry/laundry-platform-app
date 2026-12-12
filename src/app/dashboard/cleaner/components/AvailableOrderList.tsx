'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { MapPin } from 'lucide-react';
import type { AvailableOrder } from '@/lib/database/orders';
import {
  CLEANER_MIN_PAYOUT_PER_ORDER_ORE,
  PRICING,
  estimatedCleanerPayoutOre,
  formatKr,
} from '@/lib/config/pricing';
import { getPickupTimeRangeLabel } from '@/lib/config/pickup-times';
import { acceptOrderAction } from '../actions';
import { estimateSummary } from '../estimate-summary';
import {
  CONFIRM_BLOCK,
  ConfirmRow,
  ErrorNote,
  PRIMARY_BUTTON,
  useStepAction,
} from '../[orderId]/step-ui';

const BADGE = 'inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium';
const LIST =
  'divide-y divide-cream-dark/60 overflow-hidden rounded-3xl border border-cream-dark/80 bg-warm-white/80 shadow-[var(--shadow-card)] backdrop-blur';
const EMPTY =
  'rounded-3xl border border-cream-dark/80 bg-warm-white/80 px-5 py-6 text-center text-medium-gray shadow-[var(--shadow-card)] backdrop-blur';

/** 'lørdag 24. oktober' — UTC so the server and the browser render the same day. */
function longDate(isoDate: string): string {
  return new Date(isoDate).toLocaleDateString('no-NO', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  });
}

/** One order nobody has taken yet: where, when, what — and «Ta oppdraget». */
function AvailableOrderRow({ order, viewOnly }: { order: AvailableOrder; viewOnly: boolean }) {
  const router = useRouter();
  const { isLoading, error, run } = useStepAction();
  const [confirming, setConfirming] = useState(false);

  const address = `${order.street}, ${order.postal_code} ${order.city}`;
  const mapsUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`;
  const estimate = order.customer_estimate;
  const pickupDay = longDate(order.scheduled_date);

  return (
    <li className="space-y-3 px-5 py-4">
      {/* When — and the cleaner's payout, the one prominent price. */}
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-medium text-dark-gray first-letter:uppercase">{pickupDay}</p>
          <p className="text-sm tabular-nums text-medium-gray">
            Henting kl. {getPickupTimeRangeLabel()} · ordre #{order.order_number}
          </p>
        </div>
        <div className="shrink-0 text-right">
          <p className="text-xs font-medium uppercase tracking-[0.14em] text-medium-gray">Du får</p>
          <p className="font-serif text-2xl font-semibold tabular-nums text-dark-gray">
            {estimate
              ? `ca. ${formatKr(estimatedCleanerPayoutOre(estimate.estimated_total_ore))}`
              : `minst ${formatKr(CLEANER_MIN_PAYOUT_PER_ORDER_ORE)}`}
          </p>
        </div>
      </div>

      <a
        href={mapsUrl}
        target="_blank"
        rel="noopener noreferrer"
        className="flex items-start gap-2 text-sm font-medium text-nordic-blue underline-offset-2 hover:underline"
      >
        <MapPin className="mt-0.5 size-4 shrink-0 text-sea-green" />
        <span>{address}</span>
      </a>

      {estimate && (
        <p className="text-sm text-dark-gray">Kunden oppga: {estimateSummary(estimate)}</p>
      )}

      {/* What the customer pays stays folded away: a tap opens it. A native
          <details> on purpose — hover does not exist on a phone. */}
      <details className="text-sm text-medium-gray">
        <summary className="cursor-pointer font-medium text-nordic-blue underline-offset-2 hover:underline">
          Se hva kunden betaler
        </summary>
        <p className="mt-1.5">
          {estimate
            ? `Kunden har anslått bestillingen til ca. ${formatKr(estimate.estimated_total_ore)}. `
            : ''}
          Du får {PRICING.cleaner_payout_percent} % av den endelige prisen, som settes når du har
          talt opp vasken etter henting. Beløpet over er derfor et anslag.
        </p>
      </details>

      <ErrorNote error={error} />

      {/* «Se som»: the action runs on the admin's own session and would only fail. */}
      {viewOnly ? null : confirming ? (
        <div className={CONFIRM_BLOCK}>
          <p className="text-medium-gray">
            Vil du ta ordre #{order.order_number}? Du henter tøyet {pickupDay} kl.{' '}
            {getPickupTimeRangeLabel()} og leverer det rent tilbake. Kunden får beskjed om at du
            har tatt oppdraget.
          </p>
          <ConfirmRow
            isLoading={isLoading}
            confirmLabel="Ja, ta oppdraget"
            onCancel={() => setConfirming(false)}
            onConfirm={() =>
              run(
                () => acceptOrderAction(order.id),
                () => router.push(`/dashboard/cleaner/${order.id}`)
              )
            }
          />
        </div>
      ) : (
        <button type="button" onClick={() => setConfirming(true)} className={PRIMARY_BUTTON}>
          Ta oppdraget
        </button>
      )}
    </li>
  );
}

/**
 * «Ledige oppdrag»: every order in the cleaner's city that waits for a
 * cleaner. `orders = null` means the read failed — an error line, never an
 * empty list.
 */
export function AvailableOrderList({
  orders,
  city,
  viewOnly,
}: {
  orders: AvailableOrder[] | null;
  city: string;
  viewOnly: boolean;
}) {
  return (
    <section id="ledige-oppdrag" className="scroll-mt-6">
      <div className="mb-2">
        <h2 className="flex items-center gap-2 font-serif text-lg font-semibold text-dark-gray">
          Ledige oppdrag
          {orders !== null && (
            <span className={`${BADGE} bg-sea-green/10 tabular-nums text-sea-green`}>
              {orders.length}
            </span>
          )}
        </h2>
        <p className="mt-0.5 text-sm text-medium-gray">
          Oppdrag i {city} som ingen har tatt ennå. Den første renseren som tar et oppdrag, får
          det.
        </p>
      </div>

      {orders === null ? (
        <p className={EMPTY}>Kunne ikke hente ledige oppdrag. Last siden på nytt.</p>
      ) : orders.length === 0 ? (
        <p className={EMPTY}>
          Ingen ledige oppdrag akkurat nå. Du får en e-post når det kommer et nytt.
        </p>
      ) : (
        <ul className={LIST}>
          {orders.map((order) => (
            <AvailableOrderRow key={order.id} order={order} viewOnly={viewOnly} />
          ))}
        </ul>
      )}
    </section>
  );
}
