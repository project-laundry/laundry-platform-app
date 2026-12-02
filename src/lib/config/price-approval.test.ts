import { describe, it, expect } from 'vitest';
import type { OrderEvent } from '@/lib/config/order-events';
import {
  PRICE_DECLINE_MESSAGE_MAX_LENGTH,
  latestPriceDeclineMessage,
  priceDeclineInputError,
  priceDeclineMessage,
} from './price-approval';

function event(type: OrderEvent['type'], data: Record<string, unknown>, id = 'ev-1'): OrderEvent {
  return {
    id,
    order_id: 'ord-1',
    type,
    actor_role: 'customer',
    actor_user_id: 'user-1',
    data,
    created_at: '2026-12-02T10:00:00.000Z',
  };
}

describe('priceDeclineInputError', () => {
  it('accepts «return» with any message and «other» with a text', () => {
    expect(priceDeclineInputError({ choice: 'return', message: '' })).toBeNull();
    expect(priceDeclineInputError({ choice: 'other', message: ' Vask bare to maskiner ' })).toBeNull();
    expect(
      priceDeclineInputError({ choice: 'other', message: 'a'.repeat(PRICE_DECLINE_MESSAGE_MAX_LENGTH) })
    ).toBeNull();
  });

  it('requires a text for «other»', () => {
    expect(priceDeclineInputError({ choice: 'other', message: '   ' })).toBe('Skriv hva du ønsker');
    expect(priceDeclineInputError({ choice: 'other' })).toBe('Skriv hva du ønsker');
  });

  it('refuses a text over the limit', () => {
    expect(
      priceDeclineInputError({ choice: 'other', message: 'a'.repeat(PRICE_DECLINE_MESSAGE_MAX_LENGTH + 1) })
    ).toBe(`Teksten kan ha maks ${PRICE_DECLINE_MESSAGE_MAX_LENGTH} tegn`);
  });

  it('refuses an unknown choice and a non-object', () => {
    expect(priceDeclineInputError({ choice: 'approve', message: 'x' })).toBe('Velg hva du vil gjøre');
    expect(priceDeclineInputError(null)).toBe('Velg hva du vil gjøre');
    expect(priceDeclineInputError('return')).toBe('Velg hva du vil gjøre');
  });
});

describe('priceDeclineMessage', () => {
  it('stores the trimmed text for «other» and nothing for «return»', () => {
    expect(priceDeclineMessage({ choice: 'other', message: '  Vask to maskiner  ' })).toBe('Vask to maskiner');
    expect(priceDeclineMessage({ choice: 'return', message: 'ignored' })).toBeNull();
  });
});

describe('latestPriceDeclineMessage', () => {
  it('reads the text of the newest decline', () => {
    const events = [
      event('price_declined', { choice: 'other', message: 'Første' }, 'ev-1'),
      event('wash_counted', { wash_loads: 2 }, 'ev-2'),
      event('price_declined', { choice: 'other', message: ' Andre ' }, 'ev-3'),
    ];

    expect(latestPriceDeclineMessage(events)).toBe('Andre');
  });

  it('answers null without a feed, without a decline and for a decline without a text', () => {
    expect(latestPriceDeclineMessage(null)).toBeNull();
    expect(latestPriceDeclineMessage([])).toBeNull();
    expect(latestPriceDeclineMessage([event('wash_counted', { wash_loads: 2 })])).toBeNull();
    expect(
      latestPriceDeclineMessage([event('price_declined', { choice: 'return', message: null })])
    ).toBeNull();
  });
});
