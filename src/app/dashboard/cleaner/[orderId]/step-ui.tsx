'use client';

// Shared pieces of the cleaner's order steps: one file per step lives next to
// this one, and page.tsx picks the step from order.status.

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { AlertCircle, Info, Navigation, Phone } from 'lucide-react';
import { FormCheckbox } from '@/components/forms/FormCheckbox';
import type { ChecklistItem } from '@/lib/config/washing';

/** The customer's door — shown on the pickup and delivery steps. */
export interface OrderDoor {
  street: string;
  postalCode: string;
  city: string;
  instructions: string | null;
  mapsUrl: string;
  phone: string | null;
}

export const CARD =
  'rounded-3xl border border-cream-dark/80 bg-warm-white/80 p-5 shadow-[var(--shadow-card)] backdrop-blur';

export const PRIMARY_BUTTON =
  'inline-flex w-full items-center justify-center gap-2 rounded-full bg-nordic-blue px-6 py-3.5 font-medium text-white shadow-soft transition-all hover:brightness-110 active:scale-[0.98] disabled:cursor-not-allowed disabled:bg-cream-dark disabled:text-medium-gray disabled:shadow-none';

export const SECONDARY_BUTTON =
  'inline-flex w-full items-center justify-center gap-2 rounded-full border border-cream-dark bg-white px-6 py-3.5 font-medium text-nordic-blue transition-all hover:border-sea-green hover:text-sea-green active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-60';

export const DESTRUCTIVE_BUTTON =
  'inline-flex w-full items-center justify-center gap-2 rounded-full bg-red-600 px-6 py-3.5 font-medium text-white shadow-soft transition-all hover:brightness-110 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-60';

export const STEPPER_BUTTON =
  'flex size-11 items-center justify-center rounded-full border border-cream-dark bg-white text-nordic-blue shadow-sm transition-all hover:border-sea-green hover:text-sea-green active:scale-90 disabled:cursor-not-allowed disabled:text-cream-dark disabled:active:scale-100';

export const STEP_TITLE = 'font-serif text-2xl font-semibold text-dark-gray';

/** Wrapper of the text + ConfirmRow shown after the first tap. */
export const CONFIRM_BLOCK = 'space-y-3 animate-in fade-in slide-in-from-top-1 duration-300';

export function Warning({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex items-start gap-2 rounded-2xl bg-amber-50 px-3.5 py-2.5 text-sm text-amber-800">
      <AlertCircle className="mt-0.5 size-4 shrink-0" />
      <p>{children}</p>
    </div>
  );
}

/** The error of the last action, or nothing. */
export function ErrorNote({ error }: { error: string | null }) {
  if (!error) return null;
  return (
    <div className="flex items-start gap-2 rounded-2xl bg-red-50 px-3.5 py-2.5 text-sm text-red-700">
      <AlertCircle className="mt-0.5 size-4 shrink-0" />
      <p>{error}</p>
    </div>
  );
}

/** What the customer wrote about the laundry itself (orders.special_instructions). */
export function CustomerWashNote({ text }: { text: string | null }) {
  if (!text) return null;
  return (
    <div className="flex items-start gap-2 rounded-2xl bg-cream/70 px-3.5 py-2.5 text-sm text-dark-gray">
      <Info className="mt-0.5 size-4 shrink-0 text-sea-green" />
      <p className="whitespace-pre-line">
        <span className="font-medium">Fra kunden:</span> {text}
      </p>
    </div>
  );
}

/**
 * Address, pickup instructions and the two things to do with them.
 * `instructionsLabel` names the note where it could be misread — on the
 * delivery step the note was written for the pickup.
 */
export function Door({ door, instructionsLabel }: { door: OrderDoor; instructionsLabel?: string }) {
  return (
    <div className="space-y-3">
      <div>
        <p className="font-medium text-dark-gray">{door.street}</p>
        <p className="text-sm text-medium-gray">
          {door.postalCode} {door.city}
        </p>
      </div>
      {door.instructions && (
        <div className="flex items-start gap-2 rounded-2xl bg-cream/70 px-3.5 py-2.5 text-sm text-dark-gray">
          <Info className="mt-0.5 size-4 shrink-0 text-sea-green" />
          <div>
            {instructionsLabel && <p className="font-medium">{instructionsLabel}</p>}
            <p className="whitespace-pre-line">{door.instructions}</p>
          </div>
        </div>
      )}
      <div className="flex gap-2">
        <a
          href={door.mapsUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-full border border-cream-dark bg-white px-4 py-2.5 text-sm font-medium text-nordic-blue transition-all hover:border-sea-green hover:text-sea-green"
        >
          <Navigation className="size-4" />
          Veibeskrivelse
        </a>
        {door.phone && (
          <a
            href={`tel:${door.phone.replace(/\s/g, '')}`}
            className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-full border border-cream-dark bg-white px-4 py-2.5 text-sm font-medium text-nordic-blue transition-all hover:border-sea-green hover:text-sea-green"
          >
            <Phone className="size-4" />
            Ring kunden
          </a>
        )}
      </div>
    </div>
  );
}

/**
 * A list the cleaner has to tick before the step's button works. Nothing is
 * stored: the ticks live in the step's state and are gone on reload.
 */
export function useChecklist(items: ChecklistItem[]) {
  const [checked, setChecked] = useState<boolean[]>(() => items.map(() => false));
  const toggle = (index: number, value: boolean) =>
    setChecked((previous) => previous.map((old, i) => (i === index ? value : old)));
  return { checked, toggle, allChecked: checked.every(Boolean) };
}

export function Checklist({
  title,
  items,
  checked,
  onToggle,
}: {
  title: string;
  items: ChecklistItem[];
  checked: boolean[];
  onToggle: (index: number, value: boolean) => void;
}) {
  return (
    <div className="space-y-2">
      <p className="text-sm font-medium text-dark-gray">{title}</p>
      {items.map((item, index) => (
        <FormCheckbox
          key={item.label}
          checked={checked[index] ?? false}
          onChange={(value) => onToggle(index, value)}
          label={item.label}
          description={item.description}
        />
      ))}
    </div>
  );
}

/** Second tap of every step: the same two buttons, in the primary button's place. */
export function ConfirmRow({
  isLoading,
  confirmLabel,
  onCancel,
  onConfirm,
}: {
  isLoading: boolean;
  confirmLabel: string;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <div className="flex gap-3">
      <button type="button" onClick={onCancel} disabled={isLoading} className={`${SECONDARY_BUTTON} flex-1`}>
        Avbryt
      </button>
      <button type="button" onClick={onConfirm} disabled={isLoading} className={`${PRIMARY_BUTTON} flex-1`}>
        {isLoading ? 'Oppdaterer...' : confirmLabel}
      </button>
    </div>
  );
}

/**
 * Runs one server action of a step: loading flag, the action's error text,
 * and — on success — a refresh of the page (the status changed, so page.tsx
 * renders the next step) unless `onDone` does something else.
 */
export function useStepAction() {
  const router = useRouter();
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (
    action: () => Promise<{ success: boolean; error?: string }>,
    onDone?: () => void
  ) => {
    setIsLoading(true);
    setError(null);
    try {
      const result = await action();
      if (!result.success) {
        setError(result.error || 'Kunne ikke oppdatere ordren');
        return;
      }
      if (onDone) onDone();
      else router.refresh();
    } catch {
      setError('En feil oppstod');
    } finally {
      setIsLoading(false);
    }
  };

  return { isLoading, error, run };
}
