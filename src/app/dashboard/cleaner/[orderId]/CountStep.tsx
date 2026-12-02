'use client';

import { useState } from 'react';
import { Minus, Plus } from 'lucide-react';
import { submitWashCountAction } from '../actions';
import { IroningQuantityInput } from '../components/IroningQuantityInput';
import {
  calculateOrderPrice,
  computeDiscountOre,
  getEmptyIroningDetails,
  isPriceAboveEstimate,
  formatKr,
  formatKrExact,
  MAX_WASH_LOADS_PER_ORDER,
  PRICING,
} from '@/lib/config/pricing';
import { WASH_NOTE_MAX_LENGTH } from '@/lib/config/washing';
import type { OrderPromo } from '@/types/database';
import {
  CARD,
  CONFIRM_BLOCK,
  ConfirmRow,
  ErrorNote,
  PRIMARY_BUTTON,
  STEPPER_BUTTON,
  STEP_TITLE,
  Warning,
  useStepAction,
} from './step-ui';

interface CountStepProps {
  orderId: string;
  /** The customer ordered ironing of bedding (and ironing is on offer). */
  needsIroning: boolean;
  /** Where the ironing counter starts: the bedding sets the customer ordered ironed. */
  initialIronedBeddingSets: number;
  promo: OrderPromo | null;
  /** The customer's checkout estimate in øre (before promo); null on an order without one. */
  estimatedTotalOre: number | null;
  /** A new count after the customer declined: start from the previous count. */
  initialWashLoads?: number;
}

/**
 * Count the washes right after pickup. Sending the count sets the price,
 * e-mails it to the customer and makes the order ready to wash — the count
 * cannot be changed by the cleaner afterwards.
 */
export function CountStep({
  orderId,
  needsIroning,
  initialIronedBeddingSets,
  promo,
  estimatedTotalOre,
  initialWashLoads = 0,
}: CountStepProps) {
  const { isLoading, error, run } = useStepAction();
  const [confirming, setConfirming] = useState(false);
  const [washLoads, setWashLoads] = useState(initialWashLoads);
  const [ironedBeddingSets, setIronedBeddingSets] = useState(initialIronedBeddingSets);
  const [note, setNote] = useState('');
  const [showNote, setShowNote] = useState(false);

  // Display only — the server calculates the price again (submitWashCount).
  const price = calculateOrderPrice({
    wash_loads: washLoads,
    ironing_details: needsIroning
      ? { ...getEmptyIroningDetails(), bedding: ironedBeddingSets }
      : null,
  });
  const discountOre = promo ? computeDiscountOre(price.total_ore, promo) : 0;
  const customerPaysOre = Math.max(0, price.total_ore - discountOre);
  // Same rule as the server (submitWashCount): the FULL price against the estimate.
  const needsApproval = washLoads > 0 && isPriceAboveEstimate(price.total_ore, estimatedTotalOre);
  const noteMissing = needsApproval && note.trim() === '';

  return (
    <section className={`${CARD} space-y-4`}>
      <div>
        <h2 className={STEP_TITLE}>Tell opp vasken</h2>
        <p className="mt-1 text-medium-gray">
          Tell opp før du starter. Én vask er én full maskin, inntil 5 kg. Hver pose vaskes for seg, og sengetøy vaskes for seg og teller som egen vask.
        </p>
      </div>

      <div className="flex items-center justify-between gap-4">
        <div>
          <p className="font-medium text-dark-gray">Antall vask</p>
          <p className="text-sm tabular-nums text-medium-gray">
            {formatKr(PRICING.price_per_load_ore)} per vask
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            aria-label="Færre"
            onClick={() => setWashLoads(Math.max(0, washLoads - 1))}
            disabled={confirming || washLoads === 0}
            className={STEPPER_BUTTON}
          >
            <Minus className="size-5" />
          </button>
          <span
            aria-live="polite"
            className="w-10 text-center font-serif text-2xl font-semibold tabular-nums text-dark-gray"
          >
            {washLoads}
          </span>
          <button
            type="button"
            aria-label="Flere"
            onClick={() => setWashLoads(washLoads + 1)}
            disabled={confirming || washLoads >= MAX_WASH_LOADS_PER_ORDER}
            className={STEPPER_BUTTON}
          >
            <Plus className="size-5" />
          </button>
        </div>
      </div>

      {needsIroning && (
        <div className="border-t border-cream-dark/60 pt-4">
          <p className="font-medium text-dark-gray">Stryking</p>
          <p className="text-sm text-medium-gray">
            Kunden har bestilt stryking av sengetøy. Tell opp settene som skal strykes.
          </p>
          <IroningQuantityInput
            category="bedding"
            value={ironedBeddingSets}
            onChange={setIronedBeddingSets}
            disabled={confirming}
            max={MAX_WASH_LOADS_PER_ORDER}
          />
        </div>
      )}

      {washLoads > 0 && (
        <div className="rounded-2xl border border-dashed border-sea-green/40 bg-sea-green/5 px-4 py-3 tabular-nums">
          <div className="flex items-baseline justify-between gap-3">
            <span className="font-medium text-dark-gray">Du får</span>
            <span className="font-serif text-2xl font-semibold text-dark-gray">
              {formatKrExact(price.cleaner_payout_ore)}
            </span>
          </div>
          <div className="mt-1 flex justify-between gap-3 text-sm text-medium-gray">
            <span>Kunden betaler</span>
            <span>{formatKrExact(customerPaysOre)}</span>
          </div>
          <details className="mt-2 text-sm text-medium-gray">
            <summary className="cursor-pointer font-medium text-sea-green">Vis utregning</summary>
            <dl className="mt-2 space-y-1">
              <div className="flex justify-between gap-3">
                <dt>{washLoads} vask</dt>
                <dd>{formatKrExact(price.loads_subtotal_ore)}</dd>
              </div>
              {price.ironing_subtotal_ore > 0 && (
                <div className="flex justify-between gap-3">
                  <dt>Stryking</dt>
                  <dd>{formatKrExact(price.ironing_subtotal_ore)}</dd>
                </div>
              )}
              <div className="flex justify-between gap-3">
                <dt>Henting og levering</dt>
                <dd>{formatKrExact(price.pickup_delivery_ore)}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt>Serviceavgift</dt>
                <dd>{formatKrExact(price.service_fee_ore)}</dd>
              </div>
              <div className="flex justify-between gap-3 border-t border-sea-green/20 pt-1 text-dark-gray">
                <dt>{price.minimum_applied ? 'Totalt (minstebeløp)' : 'Totalt'}</dt>
                <dd>{formatKrExact(price.total_ore)}</dd>
              </div>
              {discountOre > 0 && (
                <div className="flex justify-between gap-3">
                  <dt>Rabatt{promo ? ` (${promo.code})` : ''}</dt>
                  <dd>−{formatKrExact(discountOre)}</dd>
                </div>
              )}
            </dl>
            <p className="mt-2">
              Du får {PRICING.cleaner_payout_percent} % av totalen
              {discountOre > 0 ? ' – rabatten dekkes av NooraCare, ikke av deg.' : '.'}
            </p>
          </details>
        </div>
      )}

      {needsApproval && (
        <Warning>
          Prisen er høyere enn kundens estimat
          {estimatedTotalOre !== null ? ` (ca. ${formatKr(estimatedTotalOre)})` : ''}. Kunden må
          godkjenne prisen før du kan starte vasken. Skriv hvorfor i notatet.
        </Warning>
      )}

      {showNote || needsApproval ? (
        <label className="block">
          <span className="mb-1.5 block text-sm font-medium text-dark-gray">
            {needsApproval ? 'Notat til kunden (må fylles ut)' : 'Notat til kunden (valgfritt)'}
          </span>
          <textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            disabled={confirming}
            rows={2}
            maxLength={WASH_NOTE_MAX_LENGTH}
            placeholder="F.eks. hvorfor det ble flere vask enn ventet"
            className="w-full resize-none rounded-2xl border border-cream-dark bg-white px-4 py-3 text-dark-gray outline-none transition-colors placeholder:text-medium-gray/60 focus:border-sea-green focus:ring-2 focus:ring-sea-green/20 disabled:bg-cream/50"
          />
          <span className="mt-1 block text-sm text-medium-gray">
            Kunden får notatet i e-posten, akkurat slik du skriver det.
          </span>
        </label>
      ) : (
        <button
          type="button"
          onClick={() => setShowNote(true)}
          className="font-medium text-sea-green underline-offset-2 hover:underline"
        >
          Legg til notat til kunden
        </button>
      )}

      <ErrorNote error={error} />

      {confirming ? (
        <div className={CONFIRM_BLOCK}>
          {needsApproval ? (
            <p className="text-medium-gray">
              Kunden får en e-post med notatet ditt, antall vask og prisen (
              <span className="font-semibold tabular-nums text-dark-gray">
                {formatKrExact(customerPaysOre)}
              </span>
              ), og må godkjenne før du kan starte vasken. Du får e-post når kunden har svart.
            </p>
          ) : (
            <p className="text-medium-gray">
              Kunden får en e-post med antall vask og prisen
              {customerPaysOre > 0 ? (
                <>
                  {' '}
                  (<span className="font-semibold tabular-nums text-dark-gray">
                    {formatKrExact(customerPaysOre)}
                  </span>
                  ). Kunden belastes først når tøyet er klart.
                </>
              ) : (
                '. Rabatten dekker hele beløpet, så kunden belastes ikke.'
              )}{' '}
              Antall vask kan ikke endres etterpå.
            </p>
          )}
          <ConfirmRow
            isLoading={isLoading}
            confirmLabel={needsApproval ? 'Send til kunden' : 'Bekreft opptelling'}
            onCancel={() => setConfirming(false)}
            onConfirm={() =>
              run(() =>
                submitWashCountAction(orderId, {
                  wash_loads: washLoads,
                  ironed_bedding_sets: needsIroning ? ironedBeddingSets : 0,
                  note: note.trim(),
                })
              )
            }
          />
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setConfirming(true)}
          disabled={washLoads === 0 || noteMissing}
          className={PRIMARY_BUTTON}
        >
          {washLoads === 0
            ? 'Tell opp vasken først'
            : noteMissing
              ? 'Skriv et notat til kunden først'
              : needsApproval
                ? 'Send til kunden for godkjenning'
                : 'Send opptellingen'}
        </button>
      )}
    </section>
  );
}
