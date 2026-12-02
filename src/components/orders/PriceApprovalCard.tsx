'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { AlertCircle, Info } from 'lucide-react';
import { approvePriceAction, declinePriceAction } from '@/app/orders/actions';
import { formatKr, formatKrExact } from '@/lib/config/pricing';
import {
  PRICE_DECLINE_MESSAGE_LABEL,
  PRICE_DECLINE_MESSAGE_MAX_LENGTH,
  PRICE_DECLINE_MESSAGE_PLACEHOLDER,
  PRICE_DECLINE_OPTIONS,
  priceDeclineInputError,
  type PriceDeclineChoice,
} from '@/lib/config/price-approval';

interface PriceApprovalCardProps {
  orderId: string;
  washLoads: number;
  /** Bedding sets to iron (0 when none). */
  ironedBeddingSets: number;
  /** What the customer pays — after the promo discount. */
  totalCostOre: number;
  /** The promo discount in øre (0 = none) and its code. */
  discountOre: number;
  promoCode: string | null;
  /** The customer's own estimate from checkout (before any promo); null on an order without one. */
  estimatedTotalOre: number | null;
  /** The cleaner's note — why the price is higher. */
  note: string | null;
  /** «Se som»: an admin is looking at the customer's page — no buttons. */
  viewOnly: boolean;
}

const PRIMARY =
  'inline-flex flex-1 items-center justify-center gap-2 rounded-full bg-nordic-blue px-5 py-3 font-medium text-white shadow-soft transition-all hover:brightness-110 active:scale-[0.98] disabled:cursor-not-allowed disabled:bg-cream-dark disabled:text-medium-gray disabled:shadow-none';
const SECONDARY =
  'inline-flex flex-1 items-center justify-center gap-2 rounded-full border border-cream-dark bg-white px-5 py-3 font-medium text-nordic-blue transition-all hover:border-sea-green hover:text-sea-green active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-60';

/**
 * The customer's answer to a price above their estimate — shown at the top of
 * the order page while the order is awaiting_price_approval. «Godkjenn» is
 * one tap; «Avslå» opens the two ways to decline. The wash does not start
 * until the customer has answered.
 */
export function PriceApprovalCard({
  orderId,
  washLoads,
  ironedBeddingSets,
  totalCostOre,
  discountOre,
  promoCode,
  estimatedTotalOre,
  note,
  viewOnly,
}: PriceApprovalCardProps) {
  const router = useRouter();
  const [declining, setDeclining] = useState(false);
  const [choice, setChoice] = useState<PriceDeclineChoice | null>(null);
  const [message, setMessage] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (action: () => Promise<{ success: boolean; error?: string }>) => {
    setIsLoading(true);
    setError(null);
    try {
      const result = await action();
      if (!result.success) {
        setError(result.error || 'Noe gikk galt. Prøv igjen.');
        setIsLoading(false);
        return;
      }
      // The status changed: the refreshed page no longer renders this card.
      router.refresh();
    } catch {
      setError('Noe gikk galt. Prøv igjen.');
      setIsLoading(false);
    }
  };

  const declineReady =
    choice !== null && priceDeclineInputError({ choice, message }) === null;

  return (
    <div className="rounded-3xl border border-amber-200 bg-warm-white/80 p-5 shadow-[var(--shadow-card)] backdrop-blur">
      <h2 className="font-serif text-xl font-semibold text-dark-gray">
        Godkjenn prisen før vasken starter
      </h2>
      <p className="mt-1 text-sm text-medium-gray">
        Renseren har talt opp vasken, og prisen ble høyere enn estimatet ditt. Vasken starter
        ikke før du har svart.
      </p>

      {note && (
        <div className="mt-3 flex items-start gap-2 rounded-2xl bg-cream/70 px-3.5 py-2.5 text-sm text-dark-gray">
          <Info className="mt-0.5 size-4 shrink-0 text-sea-green" />
          <p className="whitespace-pre-line">
            <span className="font-medium">Fra renseren:</span> {note}
          </p>
        </div>
      )}

      <dl className="mt-3 space-y-1.5 text-sm tabular-nums">
        <div className="flex items-center justify-between gap-3">
          <dt className="text-medium-gray">Talt opp</dt>
          <dd className="text-dark-gray">
            {washLoads} {washLoads === 1 ? 'maskin' : 'maskiner'}
            {ironedBeddingSets > 0 ? ` · ${ironedBeddingSets} sett sengetøy strykes` : ''}
          </dd>
        </div>
        {estimatedTotalOre !== null && (
          <div className="flex items-center justify-between gap-3">
            <dt className="text-medium-gray">Estimatet ditt</dt>
            <dd className="text-dark-gray">ca. {formatKr(estimatedTotalOre)}</dd>
          </div>
        )}
        {discountOre > 0 && (
          <>
            <div className="flex items-center justify-between gap-3">
              <dt className="text-medium-gray">Pris</dt>
              <dd className="text-dark-gray">{formatKrExact(totalCostOre + discountOre)}</dd>
            </div>
            <div className="flex items-center justify-between gap-3 text-sea-green">
              <dt>Rabatt{promoCode ? ` (${promoCode})` : ''}</dt>
              <dd>−{formatKrExact(discountOre)}</dd>
            </div>
          </>
        )}
        <div className="flex items-baseline justify-between gap-3 border-t border-cream-dark/60 pt-2">
          <dt className="font-medium text-dark-gray">Du betaler</dt>
          <dd className="font-serif text-2xl font-semibold text-dark-gray">
            {formatKrExact(totalCostOre)}
          </dd>
        </div>
      </dl>
      <p className="mt-1 text-xs text-medium-gray">
        Beløpet trekkes via Vipps først når tøyet er ferdig vasket.
      </p>

      {error && (
        <div
          role="alert"
          className="mt-3 flex items-start gap-2 rounded-2xl bg-red-50 px-3.5 py-2.5 text-sm text-red-700"
        >
          <AlertCircle className="mt-0.5 size-4 shrink-0" />
          <p>{error}</p>
        </div>
      )}

      {viewOnly ? (
        <div className="mt-4 flex items-start gap-2 rounded-2xl bg-cream/70 px-3.5 py-2.5 text-sm text-medium-gray">
          <Info className="mt-0.5 size-4 shrink-0 text-sea-green" />
          <p>Bare kunden kan godkjenne eller avslå her.</p>
        </div>
      ) : declining ? (
        <div className="mt-4 space-y-3 animate-in fade-in slide-in-from-top-1 duration-300">
          <p className="text-sm font-medium text-dark-gray">Hva vil du gjøre i stedet?</p>
          <div className="grid gap-3 sm:grid-cols-2">
            {PRICE_DECLINE_OPTIONS.map((option) => {
              const active = choice === option.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  aria-pressed={active}
                  disabled={isLoading}
                  onClick={() => setChoice(option.value)}
                  className={`rounded-2xl border px-4 py-3 text-left transition-all disabled:cursor-not-allowed disabled:opacity-60 ${
                    active
                      ? 'border-sea-green bg-sea-green/8'
                      : 'border-cream-dark bg-white hover:border-sea-green/50'
                  }`}
                >
                  <p className="font-medium text-dark-gray">{option.title}</p>
                  <p className="text-sm text-medium-gray">{option.subtitle}</p>
                </button>
              );
            })}
          </div>
          {choice === 'other' && (
            <label className="block">
              <span className="mb-1.5 block text-sm font-medium text-dark-gray">
                {PRICE_DECLINE_MESSAGE_LABEL}
              </span>
              <textarea
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                disabled={isLoading}
                rows={3}
                autoFocus
                maxLength={PRICE_DECLINE_MESSAGE_MAX_LENGTH}
                placeholder={PRICE_DECLINE_MESSAGE_PLACEHOLDER}
                className="w-full resize-none rounded-2xl border border-cream-dark bg-white px-4 py-3 text-dark-gray outline-none transition-colors placeholder:text-medium-gray/60 focus:border-sea-green focus:ring-2 focus:ring-sea-green/20 disabled:bg-cream/50"
              />
              <span className="mt-1 block text-xs text-medium-gray">
                Renseren leser teksten din og følger opp.
              </span>
            </label>
          )}
          <div className="flex gap-2">
            <button
              type="button"
              disabled={isLoading}
              onClick={() => {
                setDeclining(false);
                setChoice(null);
                setError(null);
              }}
              className={SECONDARY}
            >
              Avbryt
            </button>
            <button
              type="button"
              disabled={isLoading || !declineReady}
              onClick={() => {
                if (choice === null) return;
                run(() => declinePriceAction(orderId, { choice, message }));
              }}
              className={PRIMARY}
            >
              {isLoading ? 'Sender...' : choice === 'return' ? 'Bekreft: lever uvasket' : 'Send svaret'}
            </button>
          </div>
        </div>
      ) : (
        <div className="mt-4 flex gap-2">
          <button
            type="button"
            disabled={isLoading}
            onClick={() => setDeclining(true)}
            className={SECONDARY}
          >
            Avslå
          </button>
          <button
            type="button"
            disabled={isLoading}
            onClick={() => run(() => approvePriceAction(orderId))}
            className={PRIMARY}
          >
            {isLoading ? 'Sender...' : `Godkjenn ${formatKrExact(totalCostOre)}`}
          </button>
        </div>
      )}
    </div>
  );
}
