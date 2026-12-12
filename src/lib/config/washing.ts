// How the laundry is washed and how the customer packs it — the ONE place the
// wash temperatures and the packing texts live. The customer reads them on
// order step 1, the success page and in the pickup reminder e-mail; the
// cleaner reads the same rule on the wash step.

/** Everything is washed at this temperature unless the customer asks for
 *  something else in the wash instructions. */
export const DEFAULT_WASH_TEMPERATURE = 30;

/** Bedding sets are always washed on their own at this temperature. */
export const BEDDING_WASH_TEMPERATURE = 60;

export const WASH_INSTRUCTIONS_MAX_LENGTH = 500;

/** Max length of the cleaner's note to the customer on the wash count. The
 *  note is stored in orders.pricing_notes and goes to the customer unreviewed. */
export const WASH_NOTE_MAX_LENGTH = 500;

/** Customer: the packing box on order step 1 — kept short for phones. The
 *  headline rule is the box's subtitle, the field label carries "unless you
 *  ask for something else". */
export const PACKING_RULE = 'Hver pose vaskes for seg.';
export const PACKING_GUIDE: string[] = [
  'Bland gjerne klær og håndklær i samme pose.',
  'Legg sengetøy i en egen pose.',
  `Vi vasker på ${DEFAULT_WASH_TEMPERATURE} grader, sengetøy på ${BEDDING_WASH_TEMPERATURE}.`,
];

export const WASH_INSTRUCTIONS_LABEL = 'Ønsker du noe annet? (valgfritt)';
export const WASH_INSTRUCTIONS_PLACEHOLDER = 'F.eks. håndklær på 60 grader';

/** Customer: one sentence for after the order is placed (success page,
 *  pickup reminder e-mail, the order page). */
export const WASH_RULE_CUSTOMER_TEXT = `Vi vasker på ${DEFAULT_WASH_TEMPERATURE} grader hvis du ikke har bedt om noe annet. Sengetøy vaskes for seg på ${BEDDING_WASH_TEMPERATURE} grader.`;

/** Cleaner: the same rule while the laundry is being washed (WashingStep). */
export const WASH_RULE_CLEANER_TEXT = `Vask hver pose for seg – ikke bland poser. Vask på ${DEFAULT_WASH_TEMPERATURE} grader hvis kunden ikke har bedt om noe annet. Sengetøy vaskes på ${BEDDING_WASH_TEMPERATURE} grader.`;

/** Cleaner: how to dry the laundry (DryingStep). The text depends on whether
 *  the cleaner has a tumble dryer (cleaners.has_dryer). */
export function dryingCleanerText(hasDryer: boolean): string {
  return hasDryer
    ? 'Tørk tøyet i tørketrommelen på lav varme. Sjekk vaskelappen – plagg som ikke tåler trommel, henges til tørk. Hold hver pose for seg.'
    : 'Heng tøyet til tørk innendørs på et rent og tørt sted, uten røyk, matos eller kjæledyr. Hold hver pose for seg. Tøyet skal være helt tørt før du pakker det.';
}

/** Norwegian, customer-facing error for a wash instruction, or null. */
export function washInstructionsError(value: unknown): string | null {
  if (value == null) return null;
  if (typeof value !== 'string' || value.length > WASH_INSTRUCTIONS_MAX_LENGTH) {
    return `Vaskeinstruksjoner kan ikke være mer enn ${WASH_INSTRUCTIONS_MAX_LENGTH} tegn`;
  }
  return null;
}

/** One row of a cleaner checklist: the text to tick. */
export interface ChecklistItem {
  label: string;
}

/**
 * Cleaner: what to tick before «Start vask». Nothing is stored — the list is a
 * reminder the cleaner has to go through for every order. The first item is
 * only there when the customer wrote wash instructions. The damage item is
 * about the «Skader på tøyet» card on the same page (DamageReportsCard).
 */
export function startWashChecklist(hasWashInstructions: boolean): ChecklistItem[] {
  const items: ChecklistItem[] = [
    { label: 'Lommene er sjekket og tømt' },
    { label: 'Alt tøyet er sjekket for skader – skadede plagg er fotografert og dokumentert' },
    {
      label:
        'Hver pose vaskes for seg – ikke blandet med andre poser, andre kunders tøy eller mitt eget',
    },
    {
      label: `Riktig temperatur: ${DEFAULT_WASH_TEMPERATURE} grader, sengetøy ${BEDDING_WASH_TEMPERATURE} grader – eller det kunden har bedt om`,
    },
    { label: 'Maskinen er tom og ren før start, og ikke overfylt (maks 5 kg)' },
    { label: 'Riktig mengde vaskemiddel – følg doseringen på flasken' },
  ];
  return hasWashInstructions
    ? [{ label: 'Jeg har lest kundens vaskeinstrukser for denne ordren' }, ...items]
    : items;
}

/** Cleaner: what to tick before «Tøyet er klart til levering». Nothing is stored. */
export const READY_CHECKLIST: ChecklistItem[] = [
  { label: 'Tøyet er helt tørt' },
  { label: 'Trommelen og tørkestedet er sjekket for gjenglemte plagg' },
  { label: 'Tøyet er pent brettet og ligger i kundens egen pose' },
  { label: 'Antall poser stemmer med det som ble hentet' },
];
