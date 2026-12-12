import { describe, it, expect } from 'vitest';
import { DAMAGE_NOTE_MAX_LENGTH, damageNote, damageNoteError } from './damage-reports';

describe('damageNote', () => {
  it('trims the note', () => {
    expect(damageNote('  Hull i ermet  ')).toBe('Hull i ermet');
  });

  it('is null for an empty note and for anything that is not a string', () => {
    expect(damageNote('   ')).toBeNull();
    expect(damageNote('')).toBeNull();
    expect(damageNote(undefined)).toBeNull();
    expect(damageNote(42)).toBeNull();
  });
});

describe('damageNoteError', () => {
  it('accepts no note and a note of the maximum length', () => {
    expect(damageNoteError('')).toBeNull();
    expect(damageNoteError(undefined)).toBeNull();
    expect(damageNoteError('a'.repeat(DAMAGE_NOTE_MAX_LENGTH))).toBeNull();
  });

  it('rejects a note that is too long', () => {
    expect(damageNoteError('a'.repeat(DAMAGE_NOTE_MAX_LENGTH + 1))).toBe(
      'Notatet kan ha maks 500 tegn'
    );
  });
});
