'use client';

import { useState } from 'react';
import { Check } from 'lucide-react';
import { markOrderDeliveredAction } from '../actions';
import { formatKrExact } from '@/lib/config/pricing';
import { deliveryCleanerText } from '@/lib/config/delivery';
import { getPickupTimeRangeLabel } from '@/lib/config/pickup-times';
import type { DeliveryIfAbsent } from '@/types/database';
import {
  CARD,
  CONFIRM_BLOCK,
  ConfirmRow,
  Door,
  ErrorNote,
  PRIMARY_BUTTON,
  STEP_TITLE,
  Warning,
  useStepAction,
  type OrderDoor,
} from './step-ui';

interface DeliverStepProps {
  orderId: string;
  customerFirstName: string;
  door: OrderDoor;
  /** The customer's answer for delivery when nobody is home (null on orders from before the question existed) and their delivery note. */
  delivery: { ifAbsent: DeliveryIfAbsent | null; instructions: string | null };
  /** orders.total_cost_ore — the amount sent to Vipps at the ready step (drawn on the due date, not at once). */
  totalCostOre: number | null;
  /**
   * True when the ready-step charge failed and no later payment replaced it:
   * the customer has NOT paid. Computed by the page from the payment rows.
   */
  chargeFailed: boolean;
  /** orders.returned_unwashed — the customer declined the price and the laundry goes back as it is. */
  returnedUnwashed: boolean;
}

/** Deliver back to the customer. */
export function DeliverStep({
  orderId,
  customerFirstName,
  door,
  delivery,
  totalCostOre,
  chargeFailed,
  returnedUnwashed,
}: DeliverStepProps) {
  const { isLoading, error, run } = useStepAction();
  const [confirming, setConfirming] = useState(false);

  return (
    <section className={`${CARD} space-y-4`}>
      <div>
        <h2 className={STEP_TITLE}>
          {returnedUnwashed
            ? `Lever tøyet uvasket tilbake til ${customerFirstName}`
            : `Lever tøyet til ${customerFirstName}`}
        </h2>
        {/* Same window as the pickup (pickup-times.ts) */}
        <p className="mt-1 tabular-nums text-medium-gray">kl. {getPickupTimeRangeLabel()}</p>
      </div>

      {returnedUnwashed ? (
        <Warning>
          Tøyet skal ikke vaskes. Kunden betaler ingenting, og du får ingen utbetaling for dette
          oppdraget.
        </Warning>
      ) : chargeFailed ? (
        <Warning>
          Belastningen av kunden feilet. Admin følger opp betalingen – du leverer tøyet som normalt.
        </Warning>
      ) : (
        <p className="flex items-center gap-2 text-sm text-sea-green">
          <Check className="size-4 shrink-0" />
          {totalCostOre !== null && totalCostOre > 0
            ? `Betalingen på ${formatKrExact(totalCostOre)} er sendt til Vipps`
            : 'Kunden skal ikke betale noe for denne ordren'}
        </p>
      )}

      <Door door={door} instructionsLabel="Kundens beskjed ved henting" />

      {delivery.ifAbsent ? (
        <div className="rounded-2xl border border-dashed border-sea-green/40 bg-sea-green/5 px-4 py-3 text-sm text-dark-gray">
          <p className="font-medium">Hvis kunden ikke er hjemme</p>
          <p className="mt-0.5">{deliveryCleanerText(delivery.ifAbsent)}</p>
          {delivery.instructions && (
            <p className="mt-2 whitespace-pre-line">
              <span className="font-medium">Beskjed fra kunden om levering:</span>{' '}
              {delivery.instructions}
            </p>
          )}
        </div>
      ) : (
        <Warning>{deliveryCleanerText(null)}</Warning>
      )}
      <ErrorNote error={error} />

      {confirming ? (
        <div className={CONFIRM_BLOCK}>
          <p className="text-medium-gray">Bekreft at tøyet er levert. Dette kan ikke angres.</p>
          <ConfirmRow
            isLoading={isLoading}
            confirmLabel="Bekreft levering"
            onCancel={() => setConfirming(false)}
            onConfirm={() => run(() => markOrderDeliveredAction(orderId))}
          />
        </div>
      ) : (
        <button type="button" onClick={() => setConfirming(true)} className={PRIMARY_BUTTON}>
          Tøyet er levert
        </button>
      )}
    </section>
  );
}
