'use client';

import { useState } from 'react';
import { startWashAction } from '../actions';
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

interface StartWashStepProps {
  orderId: string;
  washLoads: number;
  /** Bedding sets to iron (0 when no ironing was ordered). */
  ironedBeddingSets: number;
  /** What the customer wrote about the laundry itself. */
  washInstructions: string | null;
}

/** Counted and priced — the next tap starts the wash. */
export function StartWashStep({
  orderId,
  washLoads,
  ironedBeddingSets,
  washInstructions,
}: StartWashStepProps) {
  const { isLoading, error, run } = useStepAction();
  const [confirming, setConfirming] = useState(false);

  return (
    <section className={`${CARD} space-y-4`}>
      <div>
        <h2 className={STEP_TITLE}>Klar til vask</h2>
        <p className="mt-1 tabular-nums text-medium-gray">
          {washLoads} vask
          {ironedBeddingSets > 0 ? ` · ${ironedBeddingSets} sett sengetøy skal strykes` : ''}. Kunden
          har fått prisen.
        </p>
        <p className="mt-1 text-medium-gray">{WASH_RULE_CLEANER_TEXT}</p>
      </div>

      <CustomerWashNote text={washInstructions} />
      <ErrorNote error={error} />

      {confirming ? (
        <div className={CONFIRM_BLOCK}>
          <p className="text-medium-gray">Bekreft at du starter vasken nå.</p>
          <ConfirmRow
            isLoading={isLoading}
            confirmLabel="Bekreft"
            onCancel={() => setConfirming(false)}
            onConfirm={() => run(() => startWashAction(orderId))}
          />
        </div>
      ) : (
        <button type="button" onClick={() => setConfirming(true)} className={PRIMARY_BUTTON}>
          Start vask
        </button>
      )}
    </section>
  );
}
