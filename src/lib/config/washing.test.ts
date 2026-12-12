import { describe, it, expect } from 'vitest';
import { READY_CHECKLIST, dryingCleanerText, startWashChecklist } from './washing';

describe('startWashChecklist', () => {
  it('has six items when the customer wrote no wash instructions', () => {
    const items = startWashChecklist(false);
    expect(items).toHaveLength(6);
    expect(items.some((item) => item.label.includes('vaskeinstrukser'))).toBe(false);
  });

  it('asks the cleaner to check for damage right after the pockets', () => {
    const items = startWashChecklist(false);
    expect(items[0]).toEqual({ label: 'Lommene er sjekket og tømt' });
    expect(items[1]).toEqual({
      label: 'Alt tøyet er sjekket for skader – skadede plagg er fotografert og dokumentert',
    });
  });

  it('starts with the wash-instructions item when the customer wrote some', () => {
    const items = startWashChecklist(true);
    expect(items).toHaveLength(7);
    expect(items[0].label).toBe('Jeg har lest kundens vaskeinstrukser for denne ordren');
    expect(items.slice(1)).toEqual(startWashChecklist(false));
  });

  it('states both wash temperatures and ends with the detergent item', () => {
    const items = startWashChecklist(false);
    expect(items.some((item) => item.label.includes('30 grader, sengetøy 60 grader'))).toBe(true);
    expect(items[items.length - 1]).toEqual({
      label: 'Riktig mengde vaskemiddel – følg doseringen på flasken',
    });
  });

  it('has unique labels (they are the React keys)', () => {
    const labels = startWashChecklist(true).map((item) => item.label);
    expect(new Set(labels).size).toBe(labels.length);
  });
});

describe('READY_CHECKLIST', () => {
  it('has the four items, with unique labels', () => {
    expect(READY_CHECKLIST.map((item) => item.label)).toEqual([
      'Tøyet er helt tørt',
      'Trommelen og tørkestedet er sjekket for gjenglemte plagg',
      'Tøyet er pent brettet og ligger i kundens egen pose',
      'Antall poser stemmer med det som ble hentet',
    ]);
  });
});

describe('dryingCleanerText', () => {
  it('tells a cleaner with a tumble dryer to use it', () => {
    expect(dryingCleanerText(true)).toBe(
      'Tørk tøyet i tørketrommelen på lav varme. Sjekk vaskelappen – plagg som ikke tåler trommel, henges til tørk. Hold hver pose for seg.'
    );
  });

  it('tells a cleaner without a tumble dryer to hang the laundry', () => {
    expect(dryingCleanerText(false)).toBe(
      'Heng tøyet til tørk innendørs på et rent og tørt sted, uten røyk, matos eller kjæledyr. Hold hver pose for seg. Tøyet skal være helt tørt før du pakker det.'
    );
  });
});
