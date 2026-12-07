'use client';

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { AlertCircle, Camera, Check, Loader2, WashingMachine, Wind } from 'lucide-react';
import { useCleanerOnboardingStore } from '@/stores/cleaner-onboarding-store';
import { CleanerFlowSection, CleanerFlowShell } from '@/components/cleaner-flow/CleanerFlowShell';
import { FormInput } from '@/components/forms/FormInput';
import { FormSelect } from '@/components/forms/FormSelect';
import { MACHINE_CONDITION_OPTIONS } from '@/lib/config/cleaner-options';
import { validateYear } from '@/lib/validation/cleaner';
import { fileToJpegBase64, ImageResizeError } from '@/lib/utils/resize-image';
import { saveMachinePhotoAction } from '../../actions';
import type { CleanerMachineCondition } from '@/types/database';

const isWholePositive = (value: string) => /^\d+$/.test(value) && Number(value) > 0;

type PhotoStatus =
  | { kind: 'idle' }
  | { kind: 'working' }
  | { kind: 'saved'; message: string }
  | { kind: 'error'; message: string };

const PHOTO_MESSAGES = {
  // The photo is stored in all three cases; only the pre-fill differs.
  ok: 'Bildet er lagret. Forslag er fylt inn – sjekk at det stemmer, og rett det som er feil.',
  no_machine:
    'Bildet er lagret, men vi fant ingen vaskemaskin i det. Ta et nytt bilde der hele maskinen synes.',
  unavailable: 'Bildet er lagret. Fyll ut feltene under.',
  not_saved: 'Kunne ikke lagre bildet. Prøv igjen.',
  unreadable: 'Kunne ikke lese bildet. Prøv et annet bilde (JPEG eller PNG).',
} as const;

export default function EquipmentPage() {
  // Mount the form only after the store has rehydrated, so its initial state
  // can be seeded from persisted data.
  const hasHydrated = useCleanerOnboardingStore((state) => state._hasHydrated);
  if (!hasHydrated) return null;
  return <EquipmentForm />;
}

function EquipmentForm() {
  const router = useRouter();
  const { cleanerData, updateCleanerData } = useCleanerOnboardingStore();

  const [machineBrand, setMachineBrand] = useState(cleanerData?.machineBrand || '');
  const [machineCapacityKg, setMachineCapacityKg] = useState(cleanerData?.machineCapacityKg || '');
  const [machineYear, setMachineYear] = useState(cleanerData?.machineYear || '');
  const [machineCondition, setMachineCondition] = useState<CleanerMachineCondition | ''>(
    cleanerData?.machineCondition || ''
  );
  const [hasDryer, setHasDryer] = useState<boolean | null>(
    typeof cleanerData?.hasDryer === 'boolean' ? cleanerData.hasDryer : null
  );
  const [photoSaved, setPhotoSaved] = useState(cleanerData?.machinePhotoUploaded === true);

  const [errors, setErrors] = useState<Record<string, string>>({});

  const [photoStatus, setPhotoStatus] = useState<PhotoStatus>({ kind: 'idle' });
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handlePhotoChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    // Reset so picking the same file again re-triggers onChange.
    e.target.value = '';
    if (!file) return;

    setPhotoStatus({ kind: 'working' });

    let imageBase64: string;
    try {
      imageBase64 = await fileToJpegBase64(file);
    } catch (error) {
      setPhotoStatus({
        kind: 'error',
        message:
          error instanceof ImageResizeError ? PHOTO_MESSAGES.unreadable : PHOTO_MESSAGES.not_saved,
      });
      return;
    }

    const result = await saveMachinePhotoAction({ imageBase64 });

    if (!result.saved) {
      setPhotoStatus({ kind: 'error', message: PHOTO_MESSAGES.not_saved });
      return;
    }

    // Stored — remember it right away so a page reload keeps the step complete.
    setPhotoSaved(true);
    updateCleanerData({ machinePhotoUploaded: true });

    if (result.recognition.status === 'ok') {
      // Overwrite each field the model could read; leave the rest as typed.
      const { brandModel, capacityKg, year, condition } = result.recognition.suggestion;
      if (brandModel !== null) setMachineBrand(brandModel);
      if (capacityKg !== null) setMachineCapacityKg(String(capacityKg));
      if (year !== null) setMachineYear(String(year));
      if (condition !== null) setMachineCondition(condition);
      setErrors({});
    }
    setPhotoStatus({ kind: 'saved', message: PHOTO_MESSAGES[result.recognition.status] });
  };

  const validate = (): boolean => {
    const newErrors: Record<string, string> = {};

    if (!photoSaved) {
      newErrors.photo = 'Ta et bilde av vaskemaskinen';
    }

    if (!machineBrand.trim()) {
      newErrors.machineBrand = 'Merke og modell er påkrevd';
    }

    if (!isWholePositive(machineCapacityKg)) {
      newErrors.machineCapacityKg = 'Oppgi kapasiteten i hele kilo';
    }

    if (!validateYear(machineYear)) {
      newErrors.machineYear = 'Oppgi et gyldig årstall (4 siffer)';
    }

    if (!machineCondition) {
      newErrors.machineCondition = 'Velg tilstand';
    }

    if (hasDryer === null) {
      newErrors.hasDryer = 'Velg ja eller nei';
    }

    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!validate() || !machineCondition || hasDryer === null) return;

    updateCleanerData({
      machineBrand: machineBrand.trim(),
      machineCapacityKg,
      machineYear,
      machineCondition,
      machinePhotoUploaded: true,
      hasDryer,
    });

    router.push('/bli-renser/profile');
  };

  const isFormValid =
    photoSaved &&
    machineBrand.trim() !== '' &&
    isWholePositive(machineCapacityKg) &&
    validateYear(machineYear) &&
    machineCondition !== '' &&
    hasDryer !== null;

  const dryerButtonClass = (selected: boolean) =>
    `flex-1 rounded-2xl border px-4 py-3 text-sm font-medium transition-all active:scale-[0.98] ${
      selected
        ? 'border-sea-green bg-sea-green/8 text-dark-gray'
        : 'border-cream-dark bg-white text-dark-gray hover:border-sea-green/50'
    }`;

  return (
    <CleanerFlowShell
      step={3}
      formId="equipment-form"
      ctaLabel="Fortsett til profil"
      canAdvance={isFormValid}
      isSubmitting={photoStatus.kind === 'working'}
      submittingLabel="Lagrer bildet …"
    >
      <form id="equipment-form" onSubmit={handleSubmit}>
        <CleanerFlowSection
          icon={<Camera className="size-5" />}
          title="Ta bilde av maskinen"
          hint="Påkrevd. Bildet lagres, og vi ser på det når vi går gjennom søknaden din. Vi leser også av merke, modell og kapasitet og fyller ut feltene for deg."
        >
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            className="hidden"
            onChange={handlePhotoChange}
            disabled={photoStatus.kind === 'working'}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={photoStatus.kind === 'working'}
            className="inline-flex items-center gap-2 rounded-full border border-cream-dark bg-white px-6 py-3.5 font-medium text-nordic-blue transition-all hover:border-sea-green hover:text-sea-green active:scale-[0.98] disabled:cursor-not-allowed disabled:text-medium-gray"
          >
            {photoStatus.kind === 'working' ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <Camera className="size-4" />
            )}
            {photoStatus.kind === 'working'
              ? 'Lagrer bildet …'
              : photoSaved
                ? 'Ta nytt bilde'
                : 'Ta bilde'}
          </button>

          {photoSaved && photoStatus.kind === 'idle' && (
            <div className="flex items-start gap-2 rounded-2xl bg-cream/70 px-3.5 py-2.5 text-sm text-medium-gray">
              <Check className="mt-0.5 size-4 shrink-0 text-sea-green" />
              <span>Bildet er lagret.</span>
            </div>
          )}

          {photoStatus.kind === 'saved' && (
            <div className="flex items-start gap-2 rounded-2xl bg-cream/70 px-3.5 py-2.5 text-sm text-medium-gray">
              <Check className="mt-0.5 size-4 shrink-0 text-sea-green" />
              <span>{photoStatus.message}</span>
            </div>
          )}

          {photoStatus.kind === 'error' && (
            <div className="flex items-start gap-2 rounded-2xl bg-red-50 px-3.5 py-2.5 text-sm text-red-700">
              <AlertCircle className="mt-0.5 size-4 shrink-0" />
              <span>{photoStatus.message}</span>
            </div>
          )}

          {errors.photo && photoStatus.kind !== 'error' && (
            <p className="text-sm text-red-600">{errors.photo}</p>
          )}
        </CleanerFlowSection>

        <CleanerFlowSection icon={<WashingMachine className="size-5" />} title="Vaskemaskinen" delay={120}>
          <FormInput
            label="Merke og modell"
            value={machineBrand}
            onChange={setMachineBrand}
            placeholder="f.eks. Miele W1 eller Bosch Serie 6"
            required
            error={errors.machineBrand}
          />

          <div className="grid grid-cols-2 gap-3">
            <FormInput
              label="Kapasitet (kg)"
              value={machineCapacityKg}
              onChange={(value) => setMachineCapacityKg(value.replace(/\D/g, '').slice(0, 2))}
              placeholder="f.eks. 8"
              type="tel"
              required
              error={errors.machineCapacityKg}
            />

            <FormInput
              label="Årsmodell"
              value={machineYear}
              onChange={(value) => setMachineYear(value.replace(/\D/g, '').slice(0, 4))}
              placeholder="f.eks. 2022"
              type="tel"
              required
              error={errors.machineYear}
            />
          </div>

          <FormSelect
            label="Tilstand"
            value={machineCondition}
            onChange={(value) => setMachineCondition(value as CleanerMachineCondition | '')}
            placeholder="Velg tilstand"
            options={MACHINE_CONDITION_OPTIONS}
            required
            error={errors.machineCondition}
          />
        </CleanerFlowSection>

        <CleanerFlowSection
          icon={<Wind className="size-5" />}
          title="Har du tørketrommel?"
          hint="Har du en, tar du også med lofilteret i utstyrskontrollen."
          delay={180}
        >
          <div className="flex gap-3">
            <button
              type="button"
              aria-pressed={hasDryer === true}
              onClick={() => setHasDryer(true)}
              className={dryerButtonClass(hasDryer === true)}
            >
              Ja
            </button>
            <button
              type="button"
              aria-pressed={hasDryer === false}
              onClick={() => setHasDryer(false)}
              className={dryerButtonClass(hasDryer === false)}
            >
              Nei
            </button>
          </div>
          {errors.hasDryer && <p className="text-sm text-red-600">{errors.hasDryer}</p>}
        </CleanerFlowSection>
      </form>
    </CleanerFlowShell>
  );
}
