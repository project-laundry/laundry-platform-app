'use client';

import { useState } from 'react';
import { startDryingAction } from '../actions';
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
  /** What the customer wrote about the laundry itself. */
  washInstructions: string | null;
}

/**
 * The laundry is being washed. Every order goes on to the drying step from
 * here; nothing is charged yet.
 */
export function WashingStep({ orderId, washLoads, washInstructions }: WashingStepProps) {
  const { isLoading, error, run } = useStepAction();
  const [confirming, setConfirming] = useState(false);

  return (
    <section className={`${CARD} space-y-4`}>
      <div>
        <h2 className={STEP_TITLE}>Tøyet vaskes</h2>
        <p className="mt-1 tabular-nums text-medium-gray">{washLoads} vask</p>
        <p className="mt-1 text-medium-gray">{WASH_RULE_CLEANER_TEXT}</p>
      </div>

      <CustomerWashNote text={washInstructions} />

      <ErrorNote error={error} />

      {confirming ? (
        <div className={CONFIRM_BLOCK}>
          <p className="text-medium-gray">
            Bekreft at vasken er ferdig og at du starter tørkingen nå.
          </p>
          <ConfirmRow
            isLoading={isLoading}
            confirmLabel="Bekreft"
            onCancel={() => setConfirming(false)}
            onConfirm={() => run(() => startDryingAction(orderId))}
          />
        </div>
      ) : (
        <button type="button" onClick={() => setConfirming(true)} className={PRIMARY_BUTTON}>
          Vasken er ferdig – start tørking
        </button>
      )}
    </section>
  );
}
