// Completed orders of one payout month, for the admin payout report
// (app/admin/payouts/page.tsx). One query; the grouping per cleaner is the
// pure lib/services/cleaner-payout-report.ts.
//
// A failed query is reported as `null`, never as an empty list — an empty
// list means "nobody completed anything", null means "we don't know".

import { createAdminClient } from '@/lib/supabase/admin';
import type { CleanerBusinessType, OrderPromo, OrderStatus } from '@/types/database';

const DAY_MS = 86_400_000;

const PAYOUT_ORDER_SELECT = `
  id, order_number, status, completed_at, total_cost_ore, cleaner_payout_ore, promo, returned_unwashed,
  customer:customers!customer_id(user:users!user_id(full_name)),
  cleaner:cleaners!orders_cleaner_id_fkey(
    id, display_name, bank_account, business_type, business_name,
    user:users!user_id(full_name)
  )
`;

export interface PayoutOrderRow {
  id: string;
  order_number: string;
  status: OrderStatus;
  completed_at: string | null;
  total_cost_ore: number | null;
  cleaner_payout_ore: number | null;
  promo: OrderPromo | null;
  returned_unwashed: boolean;
  customer: { user: { full_name: string } };
  cleaner: {
    id: string;
    display_name: string;
    bank_account: string;
    business_type: CleanerBusinessType;
    business_name: string | null;
    user: { full_name: string };
  } | null;
}

/**
 * UTC bounds that contain every instant whose Europe/Oslo date falls in the
 * month: one day of padding on each side (Oslo is UTC+1/+2). The caller
 * applies the exact Oslo rule per row (monthKeyInOslo), so the padding only
 * has to be generous, not precise.
 */
export function payoutMonthQueryRange(monthKey: string): { start: string; end: string } {
  const [year, month] = monthKey.split('-').map(Number);
  return {
    start: new Date(Date.UTC(year, month - 1, 1) - DAY_MS).toISOString(),
    end: new Date(Date.UTC(year, month, 1) + DAY_MS).toISOString(),
  };
}

/** Completed orders around the given 'YYYY-MM', oldest first. `null` when the query failed. */
export async function getCompletedOrdersForPayoutMonth(
  monthKey: string
): Promise<PayoutOrderRow[] | null> {
  const supabase = createAdminClient();
  const { start, end } = payoutMonthQueryRange(monthKey);

  const { data, error } = await supabase
    .from('orders')
    .select(PAYOUT_ORDER_SELECT)
    .eq('status', 'completed')
    .gte('completed_at', start)
    .lt('completed_at', end)
    .order('completed_at', { ascending: true });

  if (error) {
    console.error('[Cleaner payouts] completed orders query failed:', error);
    return null;
  }

  return (data ?? []) as unknown as PayoutOrderRow[];
}
