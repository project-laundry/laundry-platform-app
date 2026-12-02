'use client';

import { useState } from 'react';
import { markOrderReadyForDelivery } from '../actions';
import { formatKrExact } from '@/lib/config/pricing';
import { WASH_RULE_CLEANER_TEXT } from '@/lib/config/washing';
import {
  CARD,
  CONFIRM_BLOCK,
  ConfirmRow,
  CustomerWashNote,
  ErrorNote,
  PRIMARY_BUTTON,
  STEP_TITLE,
  useStepAction,
} from './step-ui';

interface WashingStepProps {
  orderId: string;
  washLoads: number;
  /** Bedding sets to iron before the order is ready (0 when no ironing was ordered). */
  ironedBeddingSets: number;
  /** orders.total_cost_ore — locked at the count; sent to Vipps when the order is marked ready. */
  totalCostOre: number | null;
  /** What the customer wrote about the laundry itself. */
  washInstructions: string | null;
}

/** The laundry is being washed. Marking it ready CHARGES the customer the counted price. */
export function WashingStep({
  orderId,
  washLoads,
  ironedBeddingSets,
  totalCostOre,
  washInstructions,
}: WashingStepProps) {
  const { isLoading, error, run } = useStepAction();
  const [confirming, setConfirming] = useState(false);
  const customerPaysOre = totalCostOre ?? 0;

  return (
    <section className={`${CARD} space-y-4`}>
      <div>
        <h2 className={STEP_TITLE}>Tøyet vaskes</h2>
        <p className="mt-1 tabular-nums text-medium-gray">{washLoads} vask</p>
        <p className="mt-1 text-medium-gray">{WASH_RULE_CLEANER_TEXT}</p>
        {ironedBeddingSets > 0 && (
          <p className="mt-1 text-medium-gray">
            Stryk {ironedBeddingSets} sett sengetøy før du markerer tøyet som klart.
          </p>
        )}
      </div>

      <CustomerWashNote text={washInstructions} />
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
    </section>
  );
}
