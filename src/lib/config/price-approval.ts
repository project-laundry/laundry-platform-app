// The customer's answer to a price above the estimate: the two ways to
// decline, the ONE validation rule for the answer, and reading the latest
// decline text back from the order feed. Pure — used by the customer's
// approval card, the server action behind it, and the cleaner's and the
// admin's order pages.

import type { OrderEvent } from '@/lib/config/order-events';

/** Longest text the customer can write with «Annet». */
export const PRICE_DECLINE_MESSAGE_MAX_LENGTH = 500;

/** `return` = deliver the laundry back unwashed, free. `other` = a text the cleaner follows up. */
export type PriceDeclineChoice = 'return' | 'other';

export interface PriceDeclineInput {
  choice: PriceDeclineChoice;
  /** Required for `other`, ignored for `return`. */
  message: string;
}

export const PRICE_DECLINE_OPTIONS: { value: PriceDeclineChoice; title: string; subtitle: string }[] = [
  { value: 'return', title: 'Lever tøyet tilbake uvasket', subtitle: 'Du betaler ingenting.' },
  { value: 'other', title: 'Annet', subtitle: 'Skriv hva du ønsker, så følger renseren opp.' },
];

export const PRICE_DECLINE_MESSAGE_LABEL = 'Hva ønsker du?';
export const PRICE_DECLINE_MESSAGE_PLACEHOLDER = 'F.eks. vask bare det som får plass i to maskiner';

/**
 * The ONE validation rule for a decline — the approval card and
 * declinePrice (lib/services/price-approval.ts) both use it. Returns a
 * Norwegian, customer-facing error, or null when the input is fine.
 */
export function priceDeclineInputError(input: unknown): string | null {
  if (typeof input !== 'object' || input === null) return 'Velg hva du vil gjøre';
  const { choice, message } = input as { choice?: unknown; message?: unknown };
  if (choice === 'return') return null;
  if (choice !== 'other') return 'Velg hva du vil gjøre';
  const text = typeof message === 'string' ? message.trim() : '';
  if (text === '') return 'Skriv hva du ønsker';
  if (text.length > PRICE_DECLINE_MESSAGE_MAX_LENGTH) {
    return `Teksten kan ha maks ${PRICE_DECLINE_MESSAGE_MAX_LENGTH} tegn`;
  }
  return null;
}

/** The text to store with a decline: trimmed for `other`, null for `return`. */
export function priceDeclineMessage(input: PriceDeclineInput): string | null {
  return input.choice === 'other' ? input.message.trim() : null;
}

/**
 * The customer's text from the newest price_declined event of an order feed
 * (oldest first, as getOrderEvents returns it). Null when the feed could not
 * be read, when there is no such event, or when it carries no text.
 */
export function latestPriceDeclineMessage(events: OrderEvent[] | null): string | null {
  if (!events) return null;
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index];
    if (event.type !== 'price_declined') continue;
    const message = event.data?.message;
    return typeof message === 'string' && message.trim() !== '' ? message.trim() : null;
  }
  return null;
}
