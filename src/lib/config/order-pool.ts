// The rule for "this order has waited too long for a cleaner" — the daily
// admin e-mail «Oppdrag uten renser» (/api/cron/unmatched-orders). Pure.

import { todayInOslo, tomorrowInOslo } from '@/lib/utils/date';

/** An order nobody has taken this long after it was placed is reported. */
export const UNMATCHED_ALERT_HOURS = 24;

export type UnmatchedReason = 'overdue' | 'today' | 'tomorrow' | 'waited';

export const UNMATCHED_REASON_TEXT: Record<UnmatchedReason, string> = {
  overdue: 'hentedatoen er passert',
  today: 'henting i dag',
  tomorrow: 'henting i morgen',
  waited: `ventet i over ${UNMATCHED_ALERT_HOURS} timer`,
};

/**
 * Why an order without a cleaner is reported to the admins, or null when it
 * is not (yet). The pickup date wins over the waiting time: an order placed
 * an hour ago with pickup today is reported as 'today'.
 */
export function unmatchedAlertReason(
  order: { scheduled_date: string; created_at: string },
  now: Date = new Date()
): UnmatchedReason | null {
  const today = todayInOslo(now);
  if (order.scheduled_date < today) return 'overdue';
  if (order.scheduled_date === today) return 'today';
  if (order.scheduled_date === tomorrowInOslo(now)) return 'tomorrow';

  const waitedMs = now.getTime() - new Date(order.created_at).getTime();
  return waitedMs > UNMATCHED_ALERT_HOURS * 3_600_000 ? 'waited' : null;
}
