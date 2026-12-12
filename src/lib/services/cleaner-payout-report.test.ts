import { describe, it, expect } from 'vitest';
import { buildCleanerPayoutReport } from './cleaner-payout-report';
import type { PayoutOrderRow } from '@/lib/database/cleaner-payouts';

const anna: PayoutOrderRow['cleaner'] = {
  id: 'cl-anna',
  display_name: 'Anna',
  bank_account: '12345678903',
  business_type: 'individual',
  business_name: null,
  user: { full_name: 'Anna Hansen' },
};

const bjorn: PayoutOrderRow['cleaner'] = {
  id: 'cl-bjorn',
  display_name: 'Bjørn',
  bank_account: '98765432109',
  business_type: 'business',
  business_name: 'Bjørns Vask AS',
  user: { full_name: 'Bjørn Olsen' },
};

function row(overrides: Partial<PayoutOrderRow> & Pick<PayoutOrderRow, 'id'>): PayoutOrderRow {
  return {
    order_number: overrides.id.toUpperCase(),
    status: 'completed',
    completed_at: '2026-10-10T10:00:00Z',
    total_cost_ore: 50000,
    cleaner_payout_ore: 35000,
    promo: null,
    returned_unwashed: false,
    customer: { user: { full_name: 'Kari Kunde' } },
    cleaner: anna,
    ...overrides,
  };
}

// 3 loads = 80930 øre, payout 56651; with a 50 % promo the charge is 40465.
const rows: PayoutOrderRow[] = [
  row({ id: 'a1', completed_at: '2026-10-03T10:00:00Z', total_cost_ore: 80930, cleaner_payout_ore: 56651 }),
  row({
    id: 'a2',
    completed_at: '2026-10-20T15:00:00Z',
    total_cost_ore: 40465,
    cleaner_payout_ore: 56651,
    promo: {
      promo_code_id: 'pc-1',
      code: 'HALV',
      discount_type: 'percentage',
      discount_value: 50,
      max_discount_ore: null,
      discount_ore: 40465,
    },
  }),
  // 23:30 UTC on 30 Sep is 01:30 on 1 Oct in Oslo (CEST) — counts for October
  row({ id: 'b1', cleaner: bjorn, completed_at: '2026-09-30T23:30:00Z' }),
  // 23:30 UTC on 31 Oct is 00:30 on 1 Nov in Oslo (CET) — not October
  row({ id: 'b2', cleaner: bjorn, completed_at: '2026-10-31T23:30:00Z' }),
  // Priced before the column existed: listed, not summed
  row({ id: 'b3', cleaner: bjorn, cleaner_payout_ore: null }),
  row({ id: 'b4', cleaner: bjorn, total_cost_ore: 0, cleaner_payout_ore: 0, returned_unwashed: true }),
  // Data problem: completed without a cleaner
  row({ id: 'x1', cleaner: null }),
  // Not completed (defensive — the query already filters)
  row({ id: 'x2', status: 'cancelled' }),
];

describe('buildCleanerPayoutReport', () => {
  const report = buildCleanerPayoutReport(rows, '2026-10');

  it('groups per cleaner, sorted by display name, applying the Oslo month', () => {
    expect(report.monthKey).toBe('2026-10');
    expect(report.lines.map((line) => line.cleaner.display_name)).toEqual(['Anna', 'Bjørn']);
    expect(report.lines[0].orders.map((o) => o.id)).toEqual(['a1', 'a2']);
    expect(report.lines[1].orders.map((o) => o.id)).toEqual(['b1', 'b3', 'b4']);
    expect(report.lines[1].orders[2]).toMatchObject({
      id: 'b4',
      returned_unwashed: true,
      cleaner_payout_ore: 0,
    });
  });

  it('sums the stamped payout and breaks out the platform-absorbed discount', () => {
    const [annaLine, bjornLine] = report.lines;

    expect(annaLine).toMatchObject({
      order_count: 2,
      charged_ore: 121395,
      discount_ore: 40465,
      payout_ore: 113302,
      unpriced_count: 0,
    });
    expect(annaLine.orders[1]).toMatchObject({ discount_ore: 40465, cleaner_payout_ore: 56651 });

    expect(bjornLine).toMatchObject({
      order_count: 3,
      charged_ore: 100000,
      discount_ore: 0,
      payout_ore: 35000,
      unpriced_count: 1,
    });
    expect(bjornLine.cleaner).toEqual({
      id: 'cl-bjorn',
      display_name: 'Bjørn',
      full_name: 'Bjørn Olsen',
      bank_account: '98765432109',
      business_type: 'business',
      business_name: 'Bjørns Vask AS',
    });
  });

  it('totals the lines and counts orders without a cleaner', () => {
    expect(report.totals).toEqual({
      cleaner_count: 2,
      order_count: 5,
      charged_ore: 221395,
      discount_ore: 40465,
      payout_ore: 148302,
      unpriced_count: 1,
    });
    expect(report.orders_without_cleaner).toBe(1);
  });

  it('is empty for a month with no completed orders', () => {
    expect(buildCleanerPayoutReport(rows, '2026-08')).toEqual({
      monthKey: '2026-08',
      lines: [],
      totals: {
        cleaner_count: 0,
        order_count: 0,
        charged_ore: 0,
        discount_ore: 0,
        payout_ore: 0,
        unpriced_count: 0,
      },
      orders_without_cleaner: 0,
    });
  });
});
