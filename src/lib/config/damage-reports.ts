// Damage reports: what the cleaner documents about damaged laundry before the
// wash starts — one photo and an optional note per report. Pure: the limits,
// the note rule and the shape the pages render. The cleaner can add and remove
// reports while the order is in PRE_WASH_STATUSES (lib/utils/order-status.ts);
// from the wash start on they are read-only.

/** Reports per order. */
export const DAMAGE_REPORTS_MAX_PER_ORDER = 10;

/** Characters in the note of one report (same limit as the DB constraint). */
export const DAMAGE_NOTE_MAX_LENGTH = 500;

/** One report as the pages show it. `photoUrl` is a signed URL valid for one
 *  hour; null when it could not be signed. */
export interface DamageReportView {
  id: string;
  note: string | null;
  /** ISO timestamp. */
  createdAt: string;
  photoUrl: string | null;
}

/** The note to store: trimmed, or null when it is empty or not a string. */
export function damageNote(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

/** Norwegian error for a note that is too long, or null. An empty note is fine. */
export function damageNoteError(value: unknown): string | null {
  const note = damageNote(value);
  if (note !== null && note.length > DAMAGE_NOTE_MAX_LENGTH) {
    return `Notatet kan ha maks ${DAMAGE_NOTE_MAX_LENGTH} tegn`;
  }
  return null;
}
