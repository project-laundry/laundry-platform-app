'use client';

// The «Estimert levering» row of «Om ordren» for an order the cleaner can
// still change the estimate of (from pickup until delivery): the date, an
// «Endre» link and — after a tap — a date field with «Lagre» / «Avbryt».
// page.tsx renders the plain row instead when the date cannot be changed.

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { updateDeliveryDateAction } from '../actions';
import { ErrorNote, PRIMARY_BUTTON, SECONDARY_BUTTON } from './step-ui';

interface DeliveryDateRowProps {
  orderId: string;
  /** orders.delivery_date (YYYY-MM-DD). */
  deliveryDate: string;
  /** The same date as the page formats every date in «Om ordren». */
  dateLabel: string;
  /** First and last date that can be picked (deliveryEstimateRange), YYYY-MM-DD. */
  min: string;
  max: string;
}

const INPUT =
  'w-full rounded-2xl border border-cream-dark bg-white px-4 py-3 tabular-nums text-dark-gray outline-none transition-colors focus:border-sea-green focus:ring-2 focus:ring-sea-green/20 disabled:cursor-not-allowed disabled:bg-cream/50 disabled:text-medium-gray';

export function DeliveryDateRow({ orderId, deliveryDate, dateLabel, min, max }: DeliveryDateRowProps) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(deliveryDate);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const open = () => {
    // Start on the current estimate, or on the first date that can be picked
    // when the estimate is outside the range (it has passed).
    setValue(deliveryDate >= min && deliveryDate <= max ? deliveryDate : min);
    setError(null);
    setEditing(true);
  };

  const save = () => {
    setError(null);
    startTransition(async () => {
      try {
        const result = await updateDeliveryDateAction(orderId, value);
        if (!result.success) {
          setError(result.error || 'Kunne ikke lagre datoen');
          return;
        }
        setEditing(false);
        router.refresh();
      } catch {
        setError('En feil oppstod');
      }
    });
  };

  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-4 px-5 py-3">
      <dt className="shrink-0 text-sm text-medium-gray">Estimert levering</dt>
      <dd className="min-w-0 text-right text-dark-gray">
        <span className="tabular-nums">{dateLabel}</span>
        {!editing && (
          <button
            type="button"
            onClick={open}
            className="ml-3 font-medium text-sea-green underline-offset-2 hover:underline"
          >
            Endre
          </button>
        )}
      </dd>
      {editing && (
        <dd className="mt-3 basis-full space-y-3 animate-in fade-in slide-in-from-top-1 duration-300">
          <label className="block">
            <span className="mb-1.5 block text-sm font-medium text-dark-gray">Ny estimert levering</span>
            <input
              type="date"
              required
              min={min}
              max={max}
              value={value}
              disabled={isPending}
              onChange={(event) => setValue(event.target.value)}
              className={INPUT}
            />
          </label>
          <p className="text-sm text-medium-gray">Kunden får en e-post om den nye datoen.</p>
          <ErrorNote error={error} />
          <div className="flex gap-3">
            <button
              type="button"
              onClick={() => setEditing(false)}
              disabled={isPending}
              className={`${SECONDARY_BUTTON} flex-1`}
            >
              Avbryt
            </button>
            <button
              type="button"
              onClick={save}
              disabled={isPending || value === '' || value === deliveryDate}
              className={`${PRIMARY_BUTTON} flex-1`}
            >
              {isPending ? 'Lagrer...' : 'Lagre'}
            </button>
          </div>
        </dd>
      )}
    </div>
  );
}
