// order_damage_reports — what the cleaner documented about damaged laundry
// before the wash. Service role only (the table has RLS with no policies).
// Who may add or remove a report, and when, is decided by the callers
// (app/dashboard/cleaner/actions.ts); this file only reads and writes rows.

import { createAdminClient } from '@/lib/supabase/admin';
import { signDamagePhotoUrls } from '@/lib/storage/damage-photos';
import type { DamageReportView } from '@/lib/config/damage-reports';
import type { OrderDamageReport } from '@/types/database';

/**
 * The reports of one order, oldest first. Null when the read failed (logged)
 * — never an empty list. Never throws.
 */
export async function getDamageReports(orderId: string): Promise<OrderDamageReport[] | null> {
  try {
    const { data, error } = await createAdminClient()
      .from('order_damage_reports')
      .select('*')
      .eq('order_id', orderId)
      .order('created_at', { ascending: true });

    if (error || !data) {
      console.error(`[getDamageReports] Reports of order ${orderId} could not be read:`, error);
      return null;
    }
    return data as OrderDamageReport[];
  } catch (error) {
    console.error(`[getDamageReports] Reports of order ${orderId} threw:`, error);
    return null;
  }
}

/**
 * The reports of one order as the pages show them: each with a signed URL of
 * its photo (null when it could not be signed). Null when the read failed.
 */
export async function getDamageReportViews(orderId: string): Promise<DamageReportView[] | null> {
  const reports = await getDamageReports(orderId);
  if (reports === null) return null;

  const urls = await signDamagePhotoUrls(reports.map((report) => report.photo_path));
  return reports.map((report) => ({
    id: report.id,
    note: report.note,
    createdAt: report.created_at,
    photoUrl: urls[report.photo_path] ?? null,
  }));
}

/**
 * Stores one report. 'duplicate' when a report with this id already exists
 * (Postgres 23505) — a double tap, not an error.
 */
export async function createDamageReport(report: {
  id: string;
  order_id: string;
  photo_path: string;
  note: string | null;
}): Promise<'created' | 'duplicate' | 'error'> {
  const { error } = await createAdminClient().from('order_damage_reports').insert(report);

  if (!error) return 'created';
  if (error.code === '23505') return 'duplicate';
  console.error('[createDamageReport] Error inserting report:', error);
  return 'error';
}

/** Deletes one report of one order. False when the delete failed (logged). */
export async function deleteDamageReport(reportId: string, orderId: string): Promise<boolean> {
  const { error } = await createAdminClient()
    .from('order_damage_reports')
    .delete()
    .eq('id', reportId)
    .eq('order_id', orderId);

  if (error) {
    console.error('[deleteDamageReport] Error deleting report:', error);
    return false;
  }
  return true;
}
