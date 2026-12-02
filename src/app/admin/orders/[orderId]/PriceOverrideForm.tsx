'use client';

import { useMemo, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { AlertCircle, Check } from 'lucide-react';
import { adminSubmitWashCountAction, overrideOrderPriceAction } from '../actions';
import {
  calculateOrderPrice,
  applyPromoDiscount,
  formatKr,
  getEmptyIroningDetails,
  isPriceAboveEstimate,
  MAX_WASH_LOADS_PER_ORDER,
} from '@/lib/config/pricing';
import { WASH_NOTE_MAX_LENGTH } from '@/lib/config/washing';
import type { OrderPromo } from '@/types/database';

const inputClass =
  'w-full rounded-2xl border border-cream-dark bg-white px-4 py-3 text-dark-gray outline-none transition-colors placeholder:text-medium-gray/60 focus:border-sea-green focus:ring-2 focus:ring-sea-green/20 disabled:cursor-not-allowed disabled:bg-cream/50 disabled:text-medium-gray';

/**
 * The admin's two price forms, with the same inputs and the same formula as
 * the cleaner's count (wash count → calculateOrderPrice → promo discount):
 *
 * - `mode="count"` — the wash count on the cleaner's behalf, while the order
 *   is picked_up (adminSubmitWashCountAction): moves the order to "ready to
 *   wash" and e-mails the customer the count and the price.
 * - `mode="override"` — corrects the price of an already counted order
 *   (overrideOrderPriceAction): no status change, no e-mail, no charge.
 *
 * The preview is computed client-side with the same two functions the server
 * uses, so what the admin sees is what gets stored. The page decides when
 * each mode is shown; the server actions re-validate all of it.
 */
export function PriceOverrideForm({
  orderId,
  mode,
  initialWashLoads,
  initialNotes,
  ironedBeddingSets,
  promo,
  estimatedTotalOre,
}: {
  orderId: string;
  mode: 'count' | 'override';
  initialWashLoads: number;
  initialNotes: string | null;
  /** Bedding sets to iron, to start from; null when the customer did not order
   *  ironing — the field is then not shown and ironing is not priced. */
  ironedBeddingSets: number | null;
  promo: OrderPromo | null;
  /** The customer's checkout estimate in øre (before promo). Only read in count mode. */
  estimatedTotalOre?: number | null;
}) {
  const router = useRouter();
  const [washLoads, setWashLoads] = useState(Math.max(1, initialWashLoads));
  const [ironedSets, setIronedSets] = useState(ironedBeddingSets ?? 0);
  const [notes, setNotes] = useState(initialNotes ?? '');
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [isPending, startTransition] = useTransition();

  const isCount = mode === 'count';

  const preview = useMemo(() => {
    const breakdown = calculateOrderPrice({
      wash_loads: washLoads,
      ironing_details:
        ironedBeddingSets === null ? null : { ...getEmptyIroningDetails(), bedding: ironedSets },
    });
    const { total_cost_ore } = applyPromoDiscount(breakdown.total_ore, promo);
    return {
      total_cost_ore,
      full_price_ore: breakdown.total_ore,
      cleaner_payout_ore: breakdown.cleaner_payout_ore,
      minimum_applied: breakdown.minimum_applied,
    };
  }, [washLoads, ironedSets, ironedBeddingSets, promo]);

  // Same rule as the server (submitWashCount). An override never asks the customer.
  const needsApproval = isCount && isPriceAboveEstimate(preview.full_price_ore, estimatedTotalOre);

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    startTransition(async () => {
      const result = isCount
        ? await adminSubmitWashCountAction(orderId, {
            wash_loads: washLoads,
            ironed_bedding_sets: ironedBeddingSets !== null ? ironedSets : 0,
            note: notes,
          })
        : await overrideOrderPriceAction(orderId, {
            wash_loads: washLoads,
            pricing_notes: notes,
            ...(ironedBeddingSets !== null ? { ironed_bedding_sets: ironedSets } : {}),
          });
      if (!result.success) {
        setError(result.error || 'Noe gikk galt');
        return;
      }
      setSaved(true);
      router.refresh();
    });
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-3">
      <div className="grid grid-cols-2 gap-3">
        <label className="block">
          <span className="mb-1.5 block text-sm font-medium text-dark-gray">Antall vask</span>
          <input
            type="number"
            min={1}
            max={MAX_WASH_LOADS_PER_ORDER}
            step={1}
            required
            value={washLoads}
            onChange={(e) => {
              setSaved(false);
              const value = parseInt(e.target.value, 10);
              if (!Number.isNaN(value) && value >= 1) setWashLoads(value);
            }}
            className={inputClass}
          />
        </label>
        <div className="block">
          <span className="mb-1.5 block text-sm font-medium text-dark-gray">
            {isCount ? 'Pris' : 'Ny pris'}
          </span>
          <p className="py-3 text-lg font-semibold tabular-nums text-dark-gray">
            {formatKr(preview.total_cost_ore)}
          </p>
          <p className="text-xs text-medium-gray">
            Renserens andel {formatKr(preview.cleaner_payout_ore)}
            {preview.minimum_applied && ' · minstepris'}
            {promo && ` · rabattkode ${promo.code}`}
          </p>
        </div>
      </div>

      {ironedBeddingSets !== null && (
        <label className="block">
          <span className="mb-1.5 block text-sm font-medium text-dark-gray">
            Sengetøysett til stryking
          </span>
          <input
            type="number"
            min={0}
            max={MAX_WASH_LOADS_PER_ORDER}
            step={1}
            required
            value={ironedSets}
            onChange={(e) => {
              setSaved(false);
              const value = parseInt(e.target.value, 10);
              if (!Number.isNaN(value) && value >= 0) setIronedSets(value);
            }}
            className={inputClass}
          />
        </label>
      )}

      {needsApproval && (
        <div className="flex items-start gap-2 rounded-2xl bg-amber-50 px-3.5 py-2.5 text-sm text-amber-800">
          <AlertCircle className="mt-0.5 size-4 shrink-0" />
          <p>
            Prisen er høyere enn kundens estimat
            {typeof estimatedTotalOre === 'number' ? ` (${formatKr(estimatedTotalOre)})` : ''}. Kunden
            må godkjenne den før vasken, og notatet må fylles ut.
          </p>
        </div>
      )}

      <label className="block">
        <span className="mb-1.5 block text-sm font-medium text-dark-gray">
          {isCount ? (needsApproval ? 'Notat til kunden (må fylles ut)' : 'Notat til kunden') : 'Prisnotat'}
        </span>
        <input
          value={notes}
          required={needsApproval}
          maxLength={WASH_NOTE_MAX_LENGTH}
          onChange={(e) => {
            setSaved(false);
            setNotes(e.target.value);
          }}
          placeholder={
            isCount
              ? needsApproval
                ? 'Hvorfor prisen ble høyere — kunden får notatet i e-posten'
                : 'Valgfritt — kunden får notatet i e-posten'
              : 'Valgfritt — f.eks. hvorfor prisen ble endret'
          }
          className={inputClass}
        />
      </label>

      {error && (
        <div className="flex items-start gap-2 rounded-2xl bg-red-50 px-3.5 py-2.5 text-sm text-red-700">
          <AlertCircle className="mt-0.5 size-4 shrink-0" />
          <p>{error}</p>
        </div>
      )}

      <div className="flex items-center gap-3">
        <button
          type="submit"
          disabled={isPending}
          className="inline-flex items-center rounded-full border border-cream-dark bg-white px-5 py-2.5 text-sm font-medium text-nordic-blue transition-all hover:border-sea-green hover:text-sea-green active:scale-[0.98] disabled:opacity-60"
        >
          {isPending
            ? 'Lagrer...'
            : isCount
              ? needsApproval
                ? `Send til kunden for godkjenning ${formatKr(preview.total_cost_ore)}`
                : `Registrer opptelling ${formatKr(preview.total_cost_ore)}`
              : `Lagre pris ${formatKr(preview.total_cost_ore)}`}
        </button>
        {saved && (
          <span className="inline-flex items-center gap-1.5 text-sm font-medium text-sea-green">
            <Check className="size-4" />
            Lagret
          </span>
        )}
      </div>
    </form>
  );
}
