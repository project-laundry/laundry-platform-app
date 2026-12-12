'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Camera, Loader2 } from 'lucide-react';
import { addDamageReportAction, deleteDamageReportAction } from '../actions';
import { DamageReportList } from '@/components/orders/DamageReportList';
import {
  DAMAGE_NOTE_MAX_LENGTH,
  DAMAGE_REPORTS_MAX_PER_ORDER,
  type DamageReportView,
} from '@/lib/config/damage-reports';
import { fileToJpegBase64, ImageResizeError } from '@/lib/utils/resize-image';
import { CARD, ErrorNote, PRIMARY_BUTTON, SECONDARY_BUTTON } from './step-ui';

/** A photo that is taken but not saved yet. */
interface Draft {
  /** Made up here; the report and its photo are stored under it. */
  reportId: string;
  /** Raw base64 JPEG from fileToJpegBase64. */
  imageBase64: string;
  note: string;
}

interface DamageReportsCardProps {
  orderId: string;
  /** The order's reports, oldest first; null when they could not be read. */
  reports: DamageReportView[] | null;
  /** True from pickup until the wash starts (and never in «Se som»). */
  editable: boolean;
}

/**
 * «Skader på tøyet»: the cleaner photographs a damaged piece before the wash
 * and can add a note. One report = one photo + an optional note. After the
 * wash has started the card only lists what was documented.
 */
export function DamageReportsCard({ orderId, reports, editable }: DamageReportsCardProps) {
  const router = useRouter();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [isReading, setIsReading] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [isRemoving, setIsRemoving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const count = reports?.length ?? 0;
  const atLimit = count >= DAMAGE_REPORTS_MAX_PER_ORDER;
  const canAdd = editable && reports !== null && !atLimit && !draft;

  const handlePhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    // Reset so picking the same file again re-triggers onChange.
    e.target.value = '';
    if (!file) return;

    setError(null);
    setIsReading(true);
    try {
      const imageBase64 = await fileToJpegBase64(file);
      setDraft({ reportId: crypto.randomUUID(), imageBase64, note: '' });
    } catch (resizeError) {
      setError(
        resizeError instanceof ImageResizeError
          ? 'Kunne ikke lese bildet. Prøv et annet bilde.'
          : 'Kunne ikke lese bildet. Prøv igjen.'
      );
    } finally {
      setIsReading(false);
    }
  };

  const saveDraft = async () => {
    if (!draft || isSaving) return;
    setIsSaving(true);
    setError(null);
    try {
      const result = await addDamageReportAction(orderId, {
        reportId: draft.reportId,
        imageBase64: draft.imageBase64,
        note: draft.note,
      });
      if (!result.success) {
        setError(result.error || 'Kunne ikke lagre skaden. Prøv igjen.');
        return;
      }
      setDraft(null);
      router.refresh();
    } catch {
      setError('En feil oppstod');
    } finally {
      setIsSaving(false);
    }
  };

  const removeReport = async (reportId: string) => {
    if (isRemoving) return;
    setIsRemoving(true);
    setError(null);
    try {
      const result = await deleteDamageReportAction(orderId, reportId);
      if (!result.success) {
        setError(result.error || 'Kunne ikke fjerne skaden. Prøv igjen.');
        return;
      }
      setRemovingId(null);
      router.refresh();
    } catch {
      setError('En feil oppstod');
    } finally {
      setIsRemoving(false);
    }
  };

  return (
    <section className={`${CARD} space-y-4`}>
      <div>
        <h2 className="font-serif text-lg font-semibold text-dark-gray">Skader på tøyet</h2>
        <p className="mt-1 text-sm text-medium-gray">
          {editable
            ? 'Ser du hull, flekker, misfarging eller annen skade? Ta bilde av plagget før du vasker. Kunden og NooraCare ser bildene og notatene.'
            : 'Dokumentert før vask. Kunden og NooraCare ser bildene og notatene.'}
        </p>
      </div>

      {reports === null ? (
        <ErrorNote error="Kunne ikke hente skadene. Last siden på nytt." />
      ) : count === 0 ? (
        !draft && <p className="text-sm text-medium-gray">Ingen skader er registrert.</p>
      ) : (
        <DamageReportList
          reports={reports}
          renderAction={
            editable
              ? (report) =>
                  removingId === report.id ? (
                    <span className="mt-1 flex items-center gap-4">
                      <button
                        type="button"
                        onClick={() => removeReport(report.id)}
                        disabled={isRemoving}
                        className="font-medium text-red-700 underline-offset-2 hover:underline disabled:opacity-60"
                      >
                        {isRemoving ? 'Fjerner...' : 'Ja, fjern'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setRemovingId(null)}
                        disabled={isRemoving}
                        className="font-medium text-medium-gray underline-offset-2 hover:underline disabled:opacity-60"
                      >
                        Avbryt
                      </button>
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setError(null);
                        setRemovingId(report.id);
                      }}
                      className="mt-1 font-medium text-sea-green underline-offset-2 hover:underline"
                    >
                      Fjern
                    </button>
                  )
              : undefined
          }
        />
      )}

      {draft && (
        <div className="space-y-3 rounded-2xl border border-cream-dark bg-white p-4">
          {/* eslint-disable-next-line @next/next/no-img-element -- preview of the photo just taken, from memory */}
          <img
            src={`data:image/jpeg;base64,${draft.imageBase64}`}
            alt="Bildet du tok av skaden"
            className="max-h-64 w-full rounded-xl object-contain"
          />
          <label className="block">
            <span className="mb-1.5 block text-sm font-medium text-dark-gray">Notat (valgfritt)</span>
            <textarea
              value={draft.note}
              onChange={(e) => setDraft({ ...draft, note: e.target.value })}
              disabled={isSaving}
              rows={2}
              maxLength={DAMAGE_NOTE_MAX_LENGTH}
              placeholder="F.eks. hull i venstre erme på blå genser"
              className="w-full resize-none rounded-2xl border border-cream-dark bg-white px-4 py-3 text-dark-gray outline-none transition-colors placeholder:text-medium-gray/60 focus:border-sea-green focus:ring-2 focus:ring-sea-green/20 disabled:bg-cream/50"
            />
          </label>
          <div className="flex gap-3">
            <button
              type="button"
              onClick={() => {
                setDraft(null);
                setError(null);
              }}
              disabled={isSaving}
              className={`${SECONDARY_BUTTON} flex-1`}
            >
              Avbryt
            </button>
            <button
              type="button"
              onClick={saveDraft}
              disabled={isSaving}
              className={`${PRIMARY_BUTTON} flex-1`}
            >
              {isSaving ? 'Lagrer...' : 'Lagre skade'}
            </button>
          </div>
        </div>
      )}

      <ErrorNote error={error} />

      {canAdd && (
        <label
          className={`${SECONDARY_BUTTON} cursor-pointer ${
            isReading ? 'pointer-events-none opacity-60' : ''
          }`}
        >
          {isReading ? <Loader2 className="size-5 animate-spin" /> : <Camera className="size-5" />}
          {isReading ? 'Leser bildet...' : 'Ta bilde av skade'}
          <input
            type="file"
            accept="image/*"
            capture="environment"
            className="hidden"
            disabled={isReading}
            onChange={handlePhoto}
          />
        </label>
      )}

      {editable && reports !== null && atLimit && (
        <p className="text-sm text-medium-gray">
          Du har registrert {DAMAGE_REPORTS_MAX_PER_ORDER} skader, som er maks på én ordre. Kontakt
          NooraCare hvis det er flere.
        </p>
      )}
    </section>
  );
}
