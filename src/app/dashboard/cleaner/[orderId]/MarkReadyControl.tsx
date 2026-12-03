'use client';

import { useState } from 'react';
import { markOrderReadyForDelivery } from '../actions';
import { formatKrExact } from '@/lib/config/pricing';
import { CONFIRM_BLOCK, ConfirmRow, ErrorNote, PRIMARY_BUTTON, useStepAction } from './step-ui';

/**
 * «Tøyet er klart til levering» and its confirm. Confirming CHARGES the
 * customer the counted price (markOrderReadyForDelivery). The last control of
 * the washing step (order without ironing) and of the ironing step — rendered
 * as direct children of the step's card, so the card's spacing applies.
 */
export function MarkReadyControl({
  orderId,
  totalCostOre,
}: {
  orderId: string;
  /** orders.total_cost_ore — locked at the count; sent to Vipps when the order is marked ready. */
  totalCostOre: number | null;
}) {
  const { isLoading, error, run } = useStepAction();
  const [confirming, setConfirming] = useState(false);
  const customerPaysOre = totalCostOre ?? 0;

  return (
    <>
      <ErrorNote error={error} />

      {confirming ? (
        <div className={CONFIRM_BLOCK}>
          <p className="text-medium-gray">
            {customerPaysOre > 0 ? (
              <>
                Kunden får beskjed om at tøyet er klart, og Vipps trekker{' '}
                <span className="font-semibold tabular-nums text-dark-gray">
                  {formatKrExact(customerPaysOre)}
                </span>{' '}
                i løpet av et par dager.
              </>
            ) : (
              'Kunden får beskjed om at tøyet er klart. Rabatten dekker hele beløpet, så kunden belastes ikke.'
            )}{' '}
            Dette kan ikke angres.
          </p>
          <ConfirmRow
            isLoading={isLoading}
            confirmLabel={customerPaysOre > 0 ? 'Bekreft og belast' : 'Bekreft'}
            onCancel={() => setConfirming(false)}
            onConfirm={() => run(() => markOrderReadyForDelivery(orderId))}
          />
        </div>
      ) : (
        <button type="button" onClick={() => setConfirming(true)} className={PRIMARY_BUTTON}>
          Tøyet er klart til levering
        </button>
      )}
    </>
  );
}
