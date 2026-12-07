import { describe, it, expect } from 'vitest';
import {
  EQUIPMENT_CHECK_INTERVAL_DAYS,
  equipmentCheckDueDate,
  equipmentCheckPhotos,
  equipmentCheckReminderKind,
  equipmentCheckStatus,
  equipmentCheckStatusText,
  equipmentCheckSubmissionError,
  equipmentCheckTasks,
  filterByValidEquipmentCheck,
  isEquipmentPhotoKind,
} from './equipment-check';

const NOW = new Date('2026-12-10T12:00:00.000Z');
const daysAgo = (days: number) => new Date(NOW.getTime() - days * 86_400_000).toISOString();

const check = (submittedDaysAgo: number, rejected = false) => ({
  submitted_at: daysAgo(submittedDaysAgo),
  rejected_at: rejected ? daysAgo(0) : null,
  rejection_reason: rejected ? 'Filteret synes ikke' : null,
});

const newCleaner = { approved_at: daysAgo(5), machine_photo_path: 'user-1/registration.jpg' };
const oldCleaner = { approved_at: daysAgo(5), machine_photo_path: null };

describe('equipmentCheckTasks / equipmentCheckPhotos', () => {
  it('leaves the dryer items out for a cleaner without a dryer', () => {
    expect(equipmentCheckTasks(false).map((t) => t.id)).not.toContain('dryer_lint_filter');
    expect(equipmentCheckTasks(true).map((t) => t.id)).toContain('dryer_lint_filter');
    expect(equipmentCheckPhotos(false).map((p) => p.kind)).toEqual(['drum', 'filter', 'drawer']);
    expect(equipmentCheckPhotos(true).map((p) => p.kind)).toEqual([
      'drum',
      'filter',
      'drawer',
      'dryer_filter',
    ]);
  });

  it('recognises photo kinds', () => {
    expect(isEquipmentPhotoKind('filter')).toBe(true);
    expect(isEquipmentPhotoKind('../filter')).toBe(false);
    expect(isEquipmentPhotoKind(undefined)).toBe(false);
  });
});

describe('equipmentCheckSubmissionError', () => {
  const all = equipmentCheckTasks(false).map((t) => t.id);

  it('accepts every required task ticked and ignores unknown ids', () => {
    expect(equipmentCheckSubmissionError([...all, 'made_up'], false)).toBeNull();
  });

  it('rejects a missing task, a missing dryer task and a non-array', () => {
    expect(equipmentCheckSubmissionError(all.slice(1), false)).not.toBeNull();
    expect(equipmentCheckSubmissionError(all, true)).not.toBeNull();
    expect(equipmentCheckSubmissionError('hot_wash', false)).not.toBeNull();
  });
});

describe('equipmentCheckStatus', () => {
  it('is valid for the interval from the newest check', () => {
    const status = equipmentCheckStatus(oldCleaner, check(EQUIPMENT_CHECK_INTERVAL_DAYS - 1), NOW);
    expect(status.state).toBe('valid');
  });

  it('expires exactly when the interval has passed', () => {
    expect(equipmentCheckStatus(oldCleaner, check(EQUIPMENT_CHECK_INTERVAL_DAYS), NOW).state).toBe(
      'expired'
    );
  });

  it('is rejected when the newest check is rejected, however fresh', () => {
    expect(equipmentCheckStatus(newCleaner, check(0, true), NOW)).toEqual({
      state: 'rejected',
      reason: 'Filteret synes ikke',
    });
  });

  it('counts the approval as the start for a cleaner registered with a photo', () => {
    expect(equipmentCheckStatus(newCleaner, null, NOW).state).toBe('valid');
    expect(
      equipmentCheckStatus({ ...newCleaner, approved_at: daysAgo(20) }, null, NOW).state
    ).toBe('expired');
  });

  it('is missing for a cleaner without a check and without a stored photo', () => {
    expect(equipmentCheckStatus(oldCleaner, null, NOW)).toEqual({ state: 'missing' });
  });

  it('ignores the approval once a check exists', () => {
    expect(equipmentCheckStatus(newCleaner, check(20), NOW).state).toBe('expired');
  });
});

describe('filterByValidEquipmentCheck', () => {
  it('keeps only the cleaners with a valid check', () => {
    const cleaners = [
      { id: 'valid', ...oldCleaner },
      { id: 'expired', ...oldCleaner },
      { id: 'none', ...oldCleaner },
      { id: 'new', ...newCleaner },
    ];
    const latest = new Map([
      ['valid', check(1)],
      ['expired', check(30)],
    ]);

    expect(filterByValidEquipmentCheck(cleaners, latest, NOW).map((c) => c.id)).toEqual([
      'valid',
      'new',
    ]);
  });
});

describe('equipmentCheckReminderKind', () => {
  // Submitted 2026-12-01 12:00 UTC → expires 2026-12-15 (Oslo).
  const status = equipmentCheckStatus(
    oldCleaner,
    { submitted_at: '2026-12-01T12:00:00.000Z', rejected_at: null, rejection_reason: null },
    NOW
  );

  it('knows the expiry day in the Oslo calendar', () => {
    expect(equipmentCheckDueDate(status)).toBe('2026-12-15');
  });

  it('says soon three days before, due on the day, and nothing otherwise', () => {
    expect(equipmentCheckReminderKind(status, '2026-12-12')).toBe('soon');
    expect(equipmentCheckReminderKind(status, '2026-12-15')).toBe('due');
    expect(equipmentCheckReminderKind(status, '2026-12-11')).toBeNull();
    expect(equipmentCheckReminderKind(status, '2026-12-13')).toBeNull();
    expect(equipmentCheckReminderKind(status, '2026-12-16')).toBeNull();
  });

  it('still says due when the check ran out earlier the same day', () => {
    const expired = equipmentCheckStatus(
      oldCleaner,
      { submitted_at: '2026-12-01T05:00:00.000Z', rejected_at: null, rejection_reason: null },
      new Date('2026-12-15T07:00:00.000Z')
    );
    expect(expired.state).toBe('expired');
    expect(equipmentCheckReminderKind(expired, '2026-12-15')).toBe('due');
  });

  it('sends nothing for a rejected or missing check', () => {
    expect(equipmentCheckReminderKind({ state: 'missing' }, '2026-12-15')).toBeNull();
    expect(equipmentCheckReminderKind({ state: 'rejected', reason: 'x' }, '2026-12-15')).toBeNull();
  });
});

describe('equipmentCheckStatusText', () => {
  it('describes every state', () => {
    expect(equipmentCheckStatusText({ state: 'missing' })).toBe('Ingen kontroll gjort');
    expect(equipmentCheckStatusText({ state: 'rejected', reason: 'x' })).toBe(
      'Siste kontroll er avvist'
    );
    expect(
      equipmentCheckStatusText({ state: 'valid', validUntil: new Date('2026-12-15T12:00:00Z') })
    ).toBe('Gyldig til 15. desember');
  });
});
