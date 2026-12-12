'use client';

import { useState } from 'react';
import { startIroningAction } from '../actions';
import { dryingCleanerText } from '@/lib/config/washing';
import { MarkReadyControl } from './MarkReadyControl';
import {
  CARD,
  CONFIRM_BLOCK,
  ConfirmRow,
  ErrorNote,
  PRIMARY_BUTTON,
  STEP_TITLE,
  useStepAction,
} from './step-ui';

interface DryingStepProps {
  orderId: string;
  /** cleaners.has_dryer — picks the drying instructions. */
  hasDryer: boolean;
  /** The customer ordered ironing of bedding (and ironing is on offer): the next step is ironing, not "ready". */
  needsIroning: boolean;
  /** Bedding sets to iron after the drying (0 when none was counted or no ironing was ordered). */
  ironedBeddingSets: number;
  /** orders.total_cost_ore — locked at the count; sent to Vipps when the order is marked ready. */
  totalCostOre: number | null;
}

/** «Tørkingen er ferdig – start stryking» and its confirm (order with ironing). */
function StartIroningControl({ orderId }: { orderId: string }) {
  const { isLoading, error, run } = useStepAction();
  const [confirming, setConfirming] = useState(false);

  return (
    <>
      <ErrorNote error={error} />

      {confirming ? (
        <div className={CONFIRM_BLOCK}>
          <p className="text-medium-gray">
            Bekreft at tøyet er tørt og at du starter strykingen nå.
          </p>
          <ConfirmRow
            isLoading={isLoading}
            confirmLabel="Bekreft"
            onCancel={() => setConfirming(false)}
            onConfirm={() => run(() => startIroningAction(orderId))}
          />
        </div>
      ) : (
        <button type="button" onClick={() => setConfirming(true)} className={PRIMARY_BUTTON}>
          Tørkingen er ferdig – start stryking
        </button>
      )}
    </>
  );
}

/**
 * The laundry is being dried — in the tumble dryer or hung up, depending on
 * the cleaner's equipment. An order without ironing is marked ready from here
 * (which CHARGES the customer the counted price); an order with ironing goes
 * on to the ironing step first.
 */
export function DryingStep({
  orderId,
  hasDryer,
  needsIroning,
  ironedBeddingSets,
  totalCostOre,
}: DryingStepProps) {
  return (
    <section className={`${CARD} space-y-4`}>
      <div>
        <h2 className={STEP_TITLE}>Tøyet tørkes</h2>
        <p className="mt-1 text-medium-gray">{dryingCleanerText(hasDryer)}</p>
        {needsIroning && (
          <p className="mt-1 tabular-nums text-medium-gray">
            {ironedBeddingSets > 0
              ? `Når tøyet er tørt, stryker du ${ironedBeddingSets} sett sengetøy.`
              : 'Når tøyet er tørt, stryker du sengetøyet.'}
          </p>
        )}
      </div>

      {needsIroning ? (
        <StartIroningControl orderId={orderId} />
      ) : (
        <MarkReadyControl orderId={orderId} totalCostOre={totalCostOre} />
      )}
    </section>
  );
}
