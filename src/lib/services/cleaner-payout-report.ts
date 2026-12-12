// Groups one month's completed orders per cleaner for the admin payout report.
// Pure: no I/O, so it is unit tested and the page only renders it.
//
// The payout is the stamped orders.cleaner_payout_ore (issue #105) — never a
// recomputation from PRICING. Promo discounts are platform-absorbed: they are
// reported as their own figure and never reduce the payout.

import { monthKeyInOslo } from '@/lib/utils/payout';
import type { PayoutOrderRow } from '@/lib/database/cleaner-payouts';
import type { CleanerBusinessType } from '@/types/database';

export interface PayoutReportOrder {
  id: string;
  order_number: string;
  completed_at: string;
  customer_name: string;
  /** What the customer was charged (post-discount). */
  total_cost_ore: number | null;
  /** Promo discount NooraCare absorbed on this order (0 when none). */
  discount_ore: number;
  /** Stamped share; null for orders priced before the column existed. */
  cleaner_payout_ore: number | null;
  /** Delivered back unwashed: 0 kr, no payout. */
  returned_unwashed: boolean;
}

export interface CleanerPayoutLine {
  cleaner: {
    id: string;
    display_name: string;
    full_name: string;
    bank_account: string;
    business_type: CleanerBusinessType;
    business_name: string | null;
  };
  orders: PayoutReportOrder[];
  order_count: number;
  /** Sum of total_cost_ore over the orders (null treated as 0). */
  charged_ore: number;
  /** Sum of promo discounts absorbed by the platform. */
  discount_ore: number;
  /** Sum of the stamped payout — the amount to transfer. */
  payout_ore: number;
  /** Orders whose cleaner_payout_ore is null — listed, not summed. */
  unpriced_count: number;
}

export interface CleanerPayoutReport {
  monthKey: string;
  /** One line per cleaner, sorted by display name (Norwegian collation). */
  lines: CleanerPayoutLine[];
  totals: {
    cleaner_count: number;
    order_count: number;
    charged_ore: number;
    discount_ore: number;
    payout_ore: number;
    unpriced_count: number;
  };
  /** Completed orders in the month with no cleaner on the row — a data problem to surface. */
  orders_without_cleaner: number;
}

export function buildCleanerPayoutReport(
  rows: PayoutOrderRow[],
  monthKey: string
): CleanerPayoutReport {
  const byCleaner = new Map<string, CleanerPayoutLine>();
  let ordersWithoutCleaner = 0;

  for (const row of rows) {
    if (row.status !== 'completed' || !row.completed_at) continue;
    if (monthKeyInOslo(new Date(row.completed_at)) !== monthKey) continue;

    if (!row.cleaner) {
      ordersWithoutCleaner += 1;
      continue;
    }

    let line = byCleaner.get(row.cleaner.id);
    if (!line) {
      line = {
        cleaner: {
          id: row.cleaner.id,
          display_name: row.cleaner.display_name,
          full_name: row.cleaner.user.full_name,
          bank_account: row.cleaner.bank_account,
          business_type: row.cleaner.business_type,
          business_name: row.cleaner.business_name,
        },
        orders: [],
        order_count: 0,
        charged_ore: 0,
        discount_ore: 0,
        payout_ore: 0,
        unpriced_count: 0,
      };
      byCleaner.set(row.cleaner.id, line);
    }

    const discountOre = row.promo?.discount_ore ?? 0;
    line.orders.push({
      id: row.id,
      order_number: row.order_number,
      completed_at: row.completed_at,
      customer_name: row.customer.user.full_name,
      total_cost_ore: row.total_cost_ore,
      discount_ore: discountOre,
      cleaner_payout_ore: row.cleaner_payout_ore,
      returned_unwashed: row.returned_unwashed,
    });
    line.order_count += 1;
    line.charged_ore += row.total_cost_ore ?? 0;
    line.discount_ore += discountOre;
    if (row.cleaner_payout_ore === null) {
      line.unpriced_count += 1;
    } else {
      line.payout_ore += row.cleaner_payout_ore;
    }
  }

  const lines = [...byCleaner.values()].sort((a, b) =>
    a.cleaner.display_name.localeCompare(b.cleaner.display_name, 'nb')
  );

  const totals = lines.reduce(
    (sum, line) => ({
      cleaner_count: sum.cleaner_count + 1,
      order_count: sum.order_count + line.order_count,
      charged_ore: sum.charged_ore + line.charged_ore,
      discount_ore: sum.discount_ore + line.discount_ore,
      payout_ore: sum.payout_ore + line.payout_ore,
      unpriced_count: sum.unpriced_count + line.unpriced_count,
    }),
    { cleaner_count: 0, order_count: 0, charged_ore: 0, discount_ore: 0, payout_ore: 0, unpriced_count: 0 }
  );

  return { monthKey, lines, totals, orders_without_cleaner: ordersWithoutCleaner };
}
