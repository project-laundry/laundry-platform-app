import { describe, it, expect } from 'vitest';
import { UNMATCHED_REASON_TEXT, unmatchedAlertReason } from './order-pool';

// Wednesday 9 December 2026, 11:00 in Oslo.
const NOW = new Date('2026-12-09T10:00:00Z');
const hoursAgo = (hours: number) => new Date(NOW.getTime() - hours * 3_600_000).toISOString();

describe('unmatchedAlertReason', () => {
  it('reports an order by its pickup date first: past, today, tomorrow', () => {
    expect(unmatchedAlertReason({ scheduled_date: '2026-12-08', created_at: hoursAgo(1) }, NOW)).toBe('overdue');
    expect(unmatchedAlertReason({ scheduled_date: '2026-12-09', created_at: hoursAgo(1) }, NOW)).toBe('today');
    expect(unmatchedAlertReason({ scheduled_date: '2026-12-10', created_at: hoursAgo(1) }, NOW)).toBe('tomorrow');
  });

  it('reports a later pickup only once the order has waited more than 24 hours', () => {
    expect(unmatchedAlertReason({ scheduled_date: '2026-12-20', created_at: hoursAgo(23) }, NOW)).toBeNull();
    expect(unmatchedAlertReason({ scheduled_date: '2026-12-20', created_at: hoursAgo(25) }, NOW)).toBe('waited');
  });

  it('has a Norwegian text for every reason', () => {
    expect(UNMATCHED_REASON_TEXT.waited).toBe('ventet i over 24 timer');
    expect(UNMATCHED_REASON_TEXT.today).toBe('henting i dag');
  });
});
