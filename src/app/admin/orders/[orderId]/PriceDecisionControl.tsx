'use client';

import { useState, useTransition } from 'react';
import { adminApprovePriceAction, adminReturnUnwashedAction } from '../actions';

type Decision = 'approve' | 'return';

const LABELS: Record<Decision, string> = {
  approve: 'Godkjenn på vegne av kunden',
  return: 'Lever tilbake uvasket',
};

const OUTLINE_BUTTON =
  'inline-flex items-center rounded-full border border-cream-dark bg-white px-5 py-2.5 text-sm font-medium text-nordic-blue transition-all hover:border-sea-green hover:text-sea-green active:scale-[0.98] disabled:opacity-60';

/**
 * The admin's two fallbacks while a price above the estimate waits for the
 * customer or is declined: approve on the customer's behalf (only while it
 * waits) and return the laundry unwashed. Two-tap confirm like
 * AdminLogisticsControl; the server actions revalidate this page, so it
 * re-renders on success.
 */
export function PriceDecisionControl({
  orderId,
  canApprove,
}: {
  orderId: string;
  /** True while the order is awaiting_price_approval. */
  canApprove: boolean;
}) {
  const [confirming, setConfirming] = useState<Decision | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function handleConfirm(decision: Decision) {
    setError(null);
    startTransition(async () => {
      const result =
        decision === 'approve'
          ? await adminApprovePriceAction(orderId)
          : await adminReturnUnwashedAction(orderId);
      if (!result.success) {
        setError(result.error || 'Kunne ikke oppdatere ordren');
      }
      setConfirming(null);
    });
  }

  return (
    <div>
      <p className="text-sm text-medium-gray">
        {canApprove
          ? 'Godkjenn bare når kunden har sagt ja til prisen. «Lever tilbake uvasket» setter prisen til 0 kr: kunden betaler ingenting, renseren får ingen utbetaling, og kunden får e-post.'
          : '«Lever tilbake uvasket» setter prisen til 0 kr: kunden betaler ingenting, renseren får ingen utbetaling, og kunden får e-post. Ny opptelling registrerer du i Pris-kortet.'}
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        {confirming === null ? (
          <>
            {canApprove && (
              <button type="button" onClick={() => setConfirming('approve')} className={OUTLINE_BUTTON}>
                {LABELS.approve}
              </button>
            )}
            <button type="button" onClick={() => setConfirming('return')} className={OUTLINE_BUTTON}>
              {LABELS.return}
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              onClick={() => setConfirming(null)}
              disabled={isPending}
              className={OUTLINE_BUTTON}
            >
              Avbryt
            </button>
            <button
              type="button"
              onClick={() => handleConfirm(confirming)}
              disabled={isPending}
              className="inline-flex items-center rounded-full bg-nordic-blue px-5 py-2.5 text-sm font-medium text-white shadow-soft transition-all hover:brightness-110 active:scale-[0.98] disabled:cursor-not-allowed disabled:bg-cream-dark disabled:text-medium-gray disabled:shadow-none"
            >
              {isPending ? 'Oppdaterer...' : `Bekreft: ${LABELS[confirming].toLowerCase()}`}
            </button>
          </>
        )}
      </div>
      {error && <p className="mt-1.5 text-sm text-red-700">{error}</p>}
    </div>
  );
}
