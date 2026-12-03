'use client';

import { useState, useTransition } from 'react';
import { EQUIPMENT_CHECK_REJECTION_REASON_MAX } from '@/lib/config/equipment-check';
import { rejectEquipmentCheckAction } from '../actions';

/**
 * «Avvis kontrollen» — two-step like CleanerRejectControl: the first tap opens
 * the reason textarea, «Bekreft avvisning» submits. The server action
 * re-validates and revalidates the page, so the check re-renders as rejected.
 */
export function EquipmentCheckRejectControl({
  cleanerId,
  checkId,
}: {
  cleanerId: string;
  checkId: string;
}) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function handleConfirm() {
    setError(null);
    startTransition(async () => {
      const result = await rejectEquipmentCheckAction(cleanerId, checkId, reason);
      if (!result.success) {
        setError(result.error || 'Noe gikk galt');
        return;
      }
      setOpen(false);
      setReason('');
    });
  }

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex items-center rounded-full border border-red-200 bg-white px-4 py-2 text-sm font-medium text-red-600 transition-all hover:border-red-400 active:scale-[0.98]"
      >
        Avvis kontrollen
      </button>
    );
  }

  return (
    <div className="animate-in fade-in slide-in-from-top-1 duration-300">
      <label htmlFor="equipment-check-rejection-reason" className="block text-sm font-medium text-dark-gray">
        Begrunnelse (sendes til renseren)
      </label>
      <textarea
        id="equipment-check-rejection-reason"
        value={reason}
        onChange={(e) => setReason(e.target.value.slice(0, EQUIPMENT_CHECK_REJECTION_REASON_MAX))}
        disabled={isPending}
        rows={3}
        maxLength={EQUIPMENT_CHECK_REJECTION_REASON_MAX}
        placeholder="F.eks. bildet av avløpsfilteret viser ikke filteret"
        className="mt-1.5 w-full resize-none rounded-2xl border border-cream-dark bg-white px-4 py-3 text-sm text-dark-gray outline-none transition-colors placeholder:text-medium-gray/60 focus:border-sea-green focus:ring-2 focus:ring-sea-green/20 disabled:bg-cream/50 disabled:text-medium-gray"
      />
      <p className="mt-1 text-xs text-medium-gray">
        {reason.length}/{EQUIPMENT_CHECK_REJECTION_REASON_MAX}
      </p>
      <p className="mt-1 text-xs text-medium-gray">
        Renseren får ingen nye oppdrag før en ny kontroll er sendt inn.
      </p>
      <div className="mt-2 flex gap-2">
        <button
          type="button"
          onClick={() => {
            setOpen(false);
            setError(null);
          }}
          disabled={isPending}
          className="inline-flex items-center rounded-full border border-cream-dark bg-white px-4 py-2 text-sm font-medium text-nordic-blue transition-all active:scale-[0.98] disabled:opacity-60"
        >
          Avbryt
        </button>
        <button
          type="button"
          onClick={handleConfirm}
          disabled={isPending || reason.trim().length === 0}
          className="inline-flex items-center rounded-full bg-red-600 px-4 py-2 text-sm font-medium text-white shadow-soft transition-all hover:brightness-110 active:scale-[0.98] disabled:cursor-not-allowed disabled:bg-cream-dark disabled:text-medium-gray disabled:shadow-none"
        >
          {isPending ? 'Avviser...' : 'Bekreft avvisning'}
        </button>
      </div>
      {error && <p className="mt-1.5 text-sm text-red-700">{error}</p>}
    </div>
  );
}
