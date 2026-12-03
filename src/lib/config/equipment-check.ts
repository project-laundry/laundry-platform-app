// The cleaner equipment check: how often, which tasks, which photos, and the
// ONE rule for whether a cleaner's check is valid. Pure — no I/O.
//
// A cleaner without a valid check gets no new orders (the gate lives in
// lib/database/cleaners.ts). Validity is always computed from the newest
// check and the approval date; nothing about it is stored.

import { daysBetweenISODates, todayInOslo } from '@/lib/utils/date';
import type { CleanerEquipmentCheck } from '@/types/database';

/** Days a submitted check is valid. The one place the interval lives. */
export const EQUIPMENT_CHECK_INTERVAL_DAYS = 14;

/** The "soon" e-mail goes out this many days before the check expires. */
export const EQUIPMENT_CHECK_REMINDER_DAYS_BEFORE = 3;

/** Max length of the admin's reason when rejecting a check (DB CHECK of the same size). */
export const EQUIPMENT_CHECK_REJECTION_REASON_MAX = 500;

export const EQUIPMENT_CHECK_PATH = '/dashboard/cleaner/equipment-check';

export interface EquipmentCheckTask {
  id: string;
  label: string;
  /** Only for cleaners with a tumble dryer. */
  dryerOnly?: true;
}

/** Never reuse an id for a different task: ids are stored on every check. */
export const EQUIPMENT_CHECK_TASKS: readonly EquipmentCheckTask[] = [
  {
    id: 'hot_wash',
    label:
      'Kjørt en tom vask på 90 °C (eller maskinens renseprogram) med maskinrens eller sitronsyre',
  },
  {
    id: 'drain_filter',
    label: 'Tatt ut og skylt avløpsfilteret nederst på vaskemaskinen, og tørket av filterhuset',
  },
  { id: 'detergent_drawer', label: 'Vasket såpeskuffen og tørket av rommet bak den' },
  {
    id: 'door_seal',
    label: 'Tørket av gummilisten i døren, også inni folden, og fjernet hår, lo og mugg',
  },
  { id: 'drum_glass', label: 'Tørket av trommelen og dørglasset' },
  {
    id: 'surfaces',
    label: 'Tørket av toppen og fronten på maskinen og flaten der rent tøy brettes',
  },
  { id: 'air_dry', label: 'Latt døren og såpeskuffen stå åpne så maskinen tørker' },
  { id: 'dryer_lint_filter', label: 'Renset lofilteret i tørketrommelen', dryerOnly: true },
];

export type EquipmentPhotoKind = 'drum' | 'filter' | 'drawer' | 'dryer_filter';

export interface EquipmentCheckPhoto {
  kind: EquipmentPhotoKind;
  title: string;
  hint: string;
  dryerOnly?: true;
}

export const EQUIPMENT_CHECK_PHOTOS: readonly EquipmentCheckPhoto[] = [
  {
    kind: 'drum',
    title: 'Maskinen med åpen dør',
    hint: 'Hele fronten, så trommelen og gummilisten synes.',
  },
  {
    kind: 'filter',
    title: 'Avløpsfilteret',
    hint: 'Hold det rene filteret ved siden av den åpne filterluken.',
  },
  {
    kind: 'drawer',
    title: 'Såpeskuffen',
    hint: 'Skuffen trukket ut, så det tomme rommet bak synes.',
  },
  {
    kind: 'dryer_filter',
    title: 'Lofilteret i tørketrommelen',
    hint: 'Filteret tatt ut, ved siden av tørketrommelen.',
    dryerOnly: true,
  },
];

/** The tasks this cleaner must tick. */
export function equipmentCheckTasks(hasDryer: boolean): EquipmentCheckTask[] {
  return EQUIPMENT_CHECK_TASKS.filter((task) => hasDryer || !task.dryerOnly);
}

/** The photos this cleaner must take. */
export function equipmentCheckPhotos(hasDryer: boolean): EquipmentCheckPhoto[] {
  return EQUIPMENT_CHECK_PHOTOS.filter((photo) => hasDryer || !photo.dryerOnly);
}

export function isEquipmentPhotoKind(value: unknown): value is EquipmentPhotoKind {
  return EQUIPMENT_CHECK_PHOTOS.some((photo) => photo.kind === value);
}

/**
 * Null when every task this cleaner must do is ticked; otherwise the
 * Norwegian error. Extra or unknown ids are ignored.
 */
export function equipmentCheckSubmissionError(
  confirmedTaskIds: unknown,
  hasDryer: boolean
): string | null {
  if (!Array.isArray(confirmedTaskIds)) {
    return 'Kryss av for alle punktene på listen';
  }
  const missing = equipmentCheckTasks(hasDryer).some((task) => !confirmedTaskIds.includes(task.id));
  return missing ? 'Kryss av for alle punktene på listen' : null;
}

export type EquipmentCheckStatus =
  | { state: 'valid'; validUntil: Date }
  | { state: 'expired'; validUntil: Date }
  | { state: 'rejected'; reason: string }
  | { state: 'missing' };

/** The two cleaner columns the rule reads. */
export interface EquipmentCheckSubject {
  approved_at: string | null;
  machine_photo_path: string | null;
}

export type LatestEquipmentCheck = Pick<
  CleanerEquipmentCheck,
  'submitted_at' | 'rejected_at' | 'rejection_reason'
>;

/**
 * THE rule. `latestCheck` is the cleaner's newest check, or null when they
 * have none.
 * - Newest check rejected → 'rejected'.
 * - Newest check not rejected → valid for EQUIPMENT_CHECK_INTERVAL_DAYS from submitted_at.
 * - No check, registered with a stored machine photo and approved → the
 *   approval counts as the start (valid for the interval from approved_at).
 * - No check and no stored photo (profiles from before this feature) → 'missing'.
 */
export function equipmentCheckStatus(
  cleaner: EquipmentCheckSubject,
  latestCheck: LatestEquipmentCheck | null,
  now: Date = new Date()
): EquipmentCheckStatus {
  let start: string | null;
  if (latestCheck) {
    if (latestCheck.rejected_at) {
      return { state: 'rejected', reason: latestCheck.rejection_reason ?? '' };
    }
    start = latestCheck.submitted_at;
  } else {
    start = cleaner.machine_photo_path ? cleaner.approved_at : null;
  }
  if (!start) return { state: 'missing' };

  const validUntil = new Date(
    new Date(start).getTime() + EQUIPMENT_CHECK_INTERVAL_DAYS * 86_400_000
  );
  return now.getTime() < validUntil.getTime()
    ? { state: 'valid', validUntil }
    : { state: 'expired', validUntil };
}

/** Keeps the cleaners whose equipment check is valid right now. */
export function filterByValidEquipmentCheck<T extends EquipmentCheckSubject & { id: string }>(
  cleaners: T[],
  latestChecks: Map<string, LatestEquipmentCheck>,
  now: Date = new Date()
): T[] {
  return cleaners.filter(
    (cleaner) =>
      equipmentCheckStatus(cleaner, latestChecks.get(cleaner.id) ?? null, now).state === 'valid'
  );
}

/** The Oslo calendar day (YYYY-MM-DD) the check expires; null when there is no expiry. */
export function equipmentCheckDueDate(status: EquipmentCheckStatus): string | null {
  return status.state === 'valid' || status.state === 'expired'
    ? todayInOslo(status.validUntil)
    : null;
}

/**
 * Which reminder e-mail (if any) the cleaner gets on `today` (YYYY-MM-DD, Oslo):
 * 'soon' EQUIPMENT_CHECK_REMINDER_DAYS_BEFORE days before the expiry day,
 * 'due' on the expiry day itself.
 */
export function equipmentCheckReminderKind(
  status: EquipmentCheckStatus,
  today: string
): 'soon' | 'due' | null {
  const dueDate = equipmentCheckDueDate(status);
  if (!dueDate) return null;
  const daysLeft = daysBetweenISODates(today, dueDate);
  if (daysLeft === 0) return 'due';
  if (status.state === 'valid' && daysLeft === EQUIPMENT_CHECK_REMINDER_DAYS_BEFORE) return 'soon';
  return null;
}

/** "16. desember" in the Oslo calendar. */
export function formatEquipmentCheckDay(date: Date): string {
  return new Intl.DateTimeFormat('nb-NO', {
    day: 'numeric',
    month: 'long',
    timeZone: 'Europe/Oslo',
  }).format(date);
}

/** One neutral status line — admin cleaner page, admin overview and digest. */
export function equipmentCheckStatusText(status: EquipmentCheckStatus): string {
  switch (status.state) {
    case 'valid':
      return `Gyldig til ${formatEquipmentCheckDay(status.validUntil)}`;
    case 'expired':
      return `Utløp ${formatEquipmentCheckDay(status.validUntil)}`;
    case 'rejected':
      return 'Siste kontroll er avvist';
    case 'missing':
      return 'Ingen kontroll gjort';
  }
}
