import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { buildDateChips, toLocalISODate } from './date-chips';
import { MIN_DAYS_NOTICE } from '@/lib/config/order-timing';

describe('toLocalISODate', () => {
  it('formats a local midnight as its own calendar day', () => {
    // The regression this guards: toISOString() renders local midnight in UTC,
    // which in UTC+ timezones (like Norway) lands on the PREVIOUS day — a chip
    // labeled "Tir. 1. Sep" then stored 2026-08-31.
    expect(toLocalISODate(new Date(2026, 8, 1))).toBe('2026-09-01');
    expect(toLocalISODate(new Date(2026, 0, 5))).toBe('2026-01-05');
  });
});

describe('buildDateChips', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    // Thursday 2026-08-27, mid-morning local time
    vi.setSystemTime(new Date(2026, 7, 27, 9, 0, 0));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('starts today before the same-day cutoff and returns 10 consecutive days, weekend included', () => {
    const chips = buildDateChips();

    expect(chips).toHaveLength(10);
    expect(chips[0].iso).toBe('2026-08-27'); // same-day pickup, it is 09:00
    expect(chips[2].iso).toBe('2026-08-29'); // a Saturday
    expect(chips[9].iso).toBe('2026-09-05');
  });

  it('starts tomorrow once the same-day cutoff has passed', () => {
    vi.setSystemTime(new Date(2026, 7, 27, 16, 30, 0));

    expect(buildDateChips()[0].iso).toBe('2026-08-28');
  });

  it('stores an iso date matching the day the chip displays', () => {
    for (const chip of buildDateChips()) {
      const [, , day] = chip.iso.split('-').map(Number);
      expect(chip.day).toContain(String(day));
    }
  });

  it('never offers a date closer than the minimum notice', () => {
    const chips = buildDateChips();
    const earliest = new Date(2026, 7, 27 + MIN_DAYS_NOTICE);

    expect(new Date(chips[0].iso).getTime()).toBeGreaterThanOrEqual(earliest.getTime());
  });
});
