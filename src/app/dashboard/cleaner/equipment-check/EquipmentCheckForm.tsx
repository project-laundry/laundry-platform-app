'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { AlertCircle, Camera, Check, ListChecks, Loader2 } from 'lucide-react';
import { FormCheckbox } from '@/components/forms/FormCheckbox';
import {
  EQUIPMENT_CHECK_INTERVAL_DAYS,
  equipmentCheckPhotos,
  equipmentCheckTasks,
  type EquipmentPhotoKind,
} from '@/lib/config/equipment-check';
import { fileToJpegBase64, ImageResizeError } from '@/lib/utils/resize-image';
import { submitEquipmentCheckAction, uploadEquipmentCheckPhotoAction } from './actions';

type PhotoState =
  | { kind: 'uploading' }
  | { kind: 'done'; previewUrl: string }
  | { kind: 'error'; message: string };

const sectionClass =
  'mt-5 rounded-3xl border border-cream-dark/80 bg-warm-white/80 p-5 shadow-[var(--shadow-card)] backdrop-blur';

export function EquipmentCheckForm({ hasDryer }: { hasDryer: boolean }) {
  const router = useRouter();
  const tasks = equipmentCheckTasks(hasDryer);
  const photos = equipmentCheckPhotos(hasDryer);

  // One id per opened form: the photos are stored under it and the check gets it as its id.
  const [checkId, setCheckId] = useState(() => crypto.randomUUID());
  const [checkedTasks, setCheckedTasks] = useState<string[]>([]);
  const [photoStates, setPhotoStates] = useState<Partial<Record<EquipmentPhotoKind, PhotoState>>>({});
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);

  const toggleTask = (taskId: string, checked: boolean) => {
    setCheckedTasks((prev) =>
      checked ? [...prev.filter((id) => id !== taskId), taskId] : prev.filter((id) => id !== taskId)
    );
  };

  const setPhotoState = (kind: EquipmentPhotoKind, state: PhotoState) => {
    setPhotoStates((prev) => {
      const previous = prev[kind];
      if (previous?.kind === 'done') URL.revokeObjectURL(previous.previewUrl);
      return { ...prev, [kind]: state };
    });
  };

  const handlePhoto = async (kind: EquipmentPhotoKind, e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    // Reset so picking the same file again re-triggers onChange.
    e.target.value = '';
    if (!file) return;

    setError(null);
    setPhotoState(kind, { kind: 'uploading' });

    let imageBase64: string;
    try {
      imageBase64 = await fileToJpegBase64(file);
    } catch (resizeError) {
      setPhotoState(kind, {
        kind: 'error',
        message:
          resizeError instanceof ImageResizeError
            ? 'Kunne ikke lese bildet. Prøv et annet bilde.'
            : 'Kunne ikke lagre bildet. Prøv igjen.',
      });
      return;
    }

    const result = await uploadEquipmentCheckPhotoAction({ checkId, kind, imageBase64 });
    if (!result.success) {
      setPhotoState(kind, {
        kind: 'error',
        message: result.error || 'Kunne ikke lagre bildet. Prøv igjen.',
      });
      return;
    }
    setPhotoState(kind, { kind: 'done', previewUrl: URL.createObjectURL(file) });
  };

  const allTasksChecked = tasks.every((task) => checkedTasks.includes(task.id));
  const allPhotosDone = photos.every((photo) => photoStates[photo.kind]?.kind === 'done');
  const anyUploading = photos.some((photo) => photoStates[photo.kind]?.kind === 'uploading');
  const canSubmit = allTasksChecked && allPhotosDone && !anyUploading && !isSubmitting;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;

    setIsSubmitting(true);
    setError(null);
    const result = await submitEquipmentCheckAction({ checkId, confirmedTaskIds: checkedTasks });
    setIsSubmitting(false);

    if (!result.success) {
      setError(result.error || 'Kunne ikke lagre kontrollen. Prøv igjen.');
      return;
    }
    setSubmitted(true);
    router.refresh();
  };

  const startOver = () => {
    for (const state of Object.values(photoStates)) {
      if (state?.kind === 'done') URL.revokeObjectURL(state.previewUrl);
    }
    setCheckId(crypto.randomUUID());
    setCheckedTasks([]);
    setPhotoStates({});
    setError(null);
    setSubmitted(false);
  };

  if (submitted) {
    return (
      <div className={`${sectionClass} text-center`}>
        <span className="mx-auto flex size-12 items-center justify-center rounded-full bg-sea-green/12 text-sea-green">
          <Check className="size-6" />
        </span>
        <h2 className="mt-3 font-serif text-lg font-semibold text-dark-gray">Kontrollen er sendt inn</h2>
        <p className="mt-1 text-sm text-medium-gray">
          Den er gyldig i {EQUIPMENT_CHECK_INTERVAL_DAYS} dager. Du får en e-post før den går ut.
        </p>
        <button
          type="button"
          onClick={startOver}
          className="mt-4 text-sm font-medium text-sea-green underline-offset-2 hover:underline"
        >
          Send inn en ny kontroll
        </button>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit}>
      <section className={sectionClass}>
        <div className="flex items-center gap-3">
          <span className="flex size-9 items-center justify-center rounded-full bg-sea-green/12 text-sea-green">
            <ListChecks className="size-5" />
          </span>
          <h2 className="font-serif text-lg font-semibold text-dark-gray">Dette har jeg gjort</h2>
        </div>
        <div className="mt-4 space-y-2">
          {tasks.map((task) => (
            <FormCheckbox
              key={task.id}
              checked={checkedTasks.includes(task.id)}
              onChange={(checked) => toggleTask(task.id, checked)}
              label={task.label}
            />
          ))}
        </div>
      </section>

      <section className={sectionClass}>
        <div className="flex items-center gap-3">
          <span className="flex size-9 items-center justify-center rounded-full bg-sea-green/12 text-sea-green">
            <Camera className="size-5" />
          </span>
          <h2 className="font-serif text-lg font-semibold text-dark-gray">Bilder</h2>
        </div>
        <ul className="mt-4 space-y-3">
          {photos.map((photo) => {
            const state = photoStates[photo.kind];
            return (
              <li
                key={photo.kind}
                className="flex items-center gap-3 rounded-2xl border border-cream-dark bg-white px-4 py-3"
              >
                {state?.kind === 'done' ? (
                  // eslint-disable-next-line @next/next/no-img-element -- local object URL preview of the photo just taken
                  <img
                    src={state.previewUrl}
                    alt=""
                    className="size-14 shrink-0 rounded-xl object-cover"
                  />
                ) : (
                  <span className="flex size-14 shrink-0 items-center justify-center rounded-xl bg-cream text-medium-gray">
                    {state?.kind === 'uploading' ? (
                      <Loader2 className="size-5 animate-spin" />
                    ) : (
                      <Camera className="size-5" />
                    )}
                  </span>
                )}
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-dark-gray">{photo.title}</p>
                  <p className="text-sm text-medium-gray">{photo.hint}</p>
                  {state?.kind === 'error' && (
                    <p className="mt-1 text-sm text-red-600">{state.message}</p>
                  )}
                </div>
                <label
                  className={`shrink-0 cursor-pointer rounded-full border border-cream-dark bg-white px-4 py-2 text-sm font-medium text-nordic-blue transition-all hover:border-sea-green hover:text-sea-green active:scale-[0.98] ${
                    state?.kind === 'uploading' || isSubmitting ? 'pointer-events-none opacity-60' : ''
                  }`}
                >
                  {state?.kind === 'done' ? 'Ta nytt' : 'Ta bilde'}
                  <input
                    type="file"
                    accept="image/*"
                    capture="environment"
                    className="hidden"
                    disabled={state?.kind === 'uploading' || isSubmitting}
                    onChange={(e) => handlePhoto(photo.kind, e)}
                  />
                </label>
              </li>
            );
          })}
        </ul>
      </section>

      {error && (
        <div className="mt-5 flex items-start gap-2 rounded-2xl bg-red-50 px-3.5 py-2.5 text-sm text-red-700">
          <AlertCircle className="mt-0.5 size-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <button
        type="submit"
        disabled={!canSubmit}
        className="mt-5 inline-flex w-full items-center justify-center gap-2 rounded-full bg-nordic-blue px-6 py-3.5 font-medium text-white shadow-soft transition-all hover:brightness-110 active:scale-[0.98] disabled:cursor-not-allowed disabled:bg-cream-dark disabled:text-medium-gray disabled:shadow-none"
      >
        {isSubmitting ? 'Sender inn…' : 'Send inn kontrollen'}
      </button>
      {!canSubmit && !isSubmitting && (
        <p className="mt-2 text-center text-sm text-medium-gray">
          Kryss av alle punktene og ta alle bildene for å sende inn.
        </p>
      )}
    </form>
  );
}
