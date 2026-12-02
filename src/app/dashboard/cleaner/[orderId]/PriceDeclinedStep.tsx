'use client';

import { useState } from 'react';
import { Info, Phone } from 'lucide-react';
import { returnUnwashedAction } from '../actions';
import type { OrderPromo } from '@/types/database';
import { CountStep } from './CountStep';
import {
  CARD,
  CONFIRM_BLOCK,
  ConfirmRow,
  ErrorNote,
  PRIMARY_BUTTON,
  SECONDARY_BUTTON,
  STEP_TITLE,
  Warning,
  useStepAction,
} from './step-ui';

interface PriceDeclinedStepProps {
  orderId: string;
  /** What the customer wrote when declining; null when the feed could not be read. */
  customerMessage: string | null;
  customerPhone: string | null;
  /** For the new count — same meaning as on CountStep. */
  needsIroning: boolean;
  initialIronedBeddingSets: number;
  initialWashLoads: number;
  promo: OrderPromo | null;
  estimatedTotalOre: number | null;
}

/**
 * The customer declined the price with a message. Two exits: count again
 * (the count step, same rule as the first count) or deliver the laundry back
 * unwashed.
 */
export function PriceDeclinedStep({
  orderId,
  customerMessage,
  customerPhone,
  needsIroning,
  initialIronedBeddingSets,
  initialWashLoads,
  promo,
  estimatedTotalOre,
}: PriceDeclinedStepProps) {
  const { isLoading, error, run } = useStepAction();
  const [mode, setMode] = useState<'choose' | 'recount' | 'return'>('choose');

  return (
    <>
      <section className={`${CARD} space-y-4`}>
        <div>
          <h2 className={STEP_TITLE}>Kunden avslo prisen</h2>
          <p className="mt-1 text-medium-gray">
            Ikke start vasken. Les hva kunden skriver, og velg hva du gjør.
          </p>
        </div>

        {customerMessage ? (
          <div className="flex items-start gap-2 rounded-2xl bg-cream/70 px-3.5 py-2.5 text-sm text-dark-gray">
            <Info className="mt-0.5 size-4 shrink-0 text-sea-green" />
            <p className="whitespace-pre-line">
              <span className="font-medium">Fra kunden:</span> {customerMessage}
            </p>
          </div>
        ) : (
          <Warning>Vi fant ikke beskjeden fra kunden. Ring kunden før du velger.</Warning>
        )}

        {customerPhone && (
          <a href={`tel:${customerPhone.replace(/\s/g, '')}`} className={SECONDARY_BUTTON}>
            <Phone className="size-4" />
            Ring kunden
          </a>
        )}

        <ErrorNote error={error} />

        {mode === 'return' ? (
          <div className={CONFIRM_BLOCK}>
            <p className="text-medium-gray">
              Bekreft at tøyet leveres tilbake uvasket. Kunden betaler ingenting, og du får ingen
              utbetaling for dette oppdraget. Dette kan ikke angres.
            </p>
            <ConfirmRow
              isLoading={isLoading}
              confirmLabel="Bekreft"
              onCancel={() => setMode('choose')}
              onConfirm={() => run(() => returnUnwashedAction(orderId))}
            />
          </div>
        ) : mode === 'choose' ? (
          <div className="space-y-2">
            <button type="button" onClick={() => setMode('recount')} className={PRIMARY_BUTTON}>
              Tell opp på nytt
            </button>
            <button type="button" onClick={() => setMode('return')} className={SECONDARY_BUTTON}>
              Lever tilbake uvasket
            </button>
          </div>
        ) : (
          <button type="button" onClick={() => setMode('choose')} className={SECONDARY_BUTTON}>
            Avbryt ny opptelling
          </button>
        )}
      </section>

      {mode === 'recount' && (
        <CountStep
          orderId={orderId}
          needsIroning={needsIroning}
          initialIronedBeddingSets={initialIronedBeddingSets}
          initialWashLoads={initialWashLoads}
          promo={promo}
          estimatedTotalOre={estimatedTotalOre}
        />
      )}
    </>
  );
}
