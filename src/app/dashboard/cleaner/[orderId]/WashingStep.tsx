'use client';

import { useState } from 'react';
import { startIroningAction } from '../actions';
import { WASH_RULE_CLEANER_TEXT } from '@/lib/config/washing';
import { MarkReadyControl } from './MarkReadyControl';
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
  /** The customer ordered ironing of bedding (and ironing is on offer): the next step is ironing, not "ready". */
  needsIroning: boolean;
  /** Bedding sets to iron after the wash (0 when none was counted or no ironing was ordered). */
  ironedBeddingSets: number;
  /** orders.total_cost_ore — locked at the count; sent to Vipps when the order is marked ready. */
  totalCostOre: number | null;
  /** What the customer wrote about the laundry itself. */
  washInstructions: string | null;
}

/** «Vasken er ferdig – start stryking» and its confirm (order with ironing). */
function StartIroningControl({ orderId }: { orderId: string }) {
  const { isLoading, error, run } = useStepAction();
  const [confirming, setConfirming] = useState(false);

  return (
    <>
      <ErrorNote error={error} />

      {confirming ? (
        <div className={CONFIRM_BLOCK}>
          <p className="text-medium-gray">
            Bekreft at vasken er ferdig og at du starter strykingen nå.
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
          Vasken er ferdig – start stryking
        </button>
      )}
    </>
  );
}

/**
 * The laundry is being washed. An order without ironing is marked ready from
 * here (which CHARGES the customer the counted price); an order with ironing
 * goes on to the ironing step first.
 */
export function WashingStep({
  orderId,
  washLoads,
  needsIroning,
  ironedBeddingSets,
  totalCostOre,
  washInstructions,
}: WashingStepProps) {
  return (
    <section className={`${CARD} space-y-4`}>
      <div>
        <h2 className={STEP_TITLE}>Tøyet vaskes</h2>
        <p className="mt-1 tabular-nums text-medium-gray">{washLoads} vask</p>
        <p className="mt-1 text-medium-gray">{WASH_RULE_CLEANER_TEXT}</p>
        {needsIroning && (
          <p className="mt-1 tabular-nums text-medium-gray">
            {ironedBeddingSets > 0
              ? `Når vasken er ferdig, stryker du ${ironedBeddingSets} sett sengetøy.`
              : 'Når vasken er ferdig, stryker du sengetøyet.'}
          </p>
        )}
      </div>

      <CustomerWashNote text={washInstructions} />

      {needsIroning ? (
        <StartIroningControl orderId={orderId} />
      ) : (
        <MarkReadyControl orderId={orderId} totalCostOre={totalCostOre} />
      )}
    </section>
  );
}
