'use client';

import { Phone } from 'lucide-react';
import { formatKrExact } from '@/lib/config/pricing';
import { CARD, SECONDARY_BUTTON, STEP_TITLE } from './step-ui';

interface AwaitingApprovalStepProps {
  washLoads: number;
  /** Bedding sets to iron (0 when none). */
  ironedBeddingSets: number;
  /** What the customer pays, as sent for approval. */
  totalCostOre: number | null;
  /** The cleaner's own note to the customer. */
  note: string | null;
  customerPhone: string | null;
}

/**
 * The price is above the customer's estimate and waits for their answer.
 * Nothing to do for the cleaner — the count cannot be changed here.
 */
export function AwaitingApprovalStep({
  washLoads,
  ironedBeddingSets,
  totalCostOre,
  note,
  customerPhone,
}: AwaitingApprovalStepProps) {
  return (
    <section className={`${CARD} space-y-4`}>
      <div>
        <h2 className={STEP_TITLE}>Venter på svar fra kunden</h2>
        <p className="mt-1 text-medium-gray">
          Prisen er høyere enn kundens estimat, så kunden må godkjenne den. Ikke start vasken
          ennå. Kunden har fått e-post og får en påminnelse hver dag. Du får e-post når kunden har
          svart.
        </p>
      </div>

      <div className="rounded-2xl border border-dashed border-sea-green/40 bg-sea-green/5 px-4 py-3 text-dark-gray">
        <p className="font-medium tabular-nums">
          {washLoads} vask
          {ironedBeddingSets > 0 ? ` · ${ironedBeddingSets} sett sengetøy skal strykes` : ''}
          {totalCostOre !== null ? ` · ${formatKrExact(totalCostOre)}` : ''}
        </p>
        {note && (
          <p className="mt-1 whitespace-pre-line text-sm text-medium-gray">
            <span className="font-medium text-dark-gray">Notatet ditt:</span> {note}
          </p>
        )}
      </div>

      {customerPhone && (
        <a href={`tel:${customerPhone.replace(/\s/g, '')}`} className={SECONDARY_BUTTON}>
          <Phone className="size-4" />
          Ring kunden
        </a>
      )}
    </section>
  );
}
