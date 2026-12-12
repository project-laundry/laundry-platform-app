// cleaner_equipment_checks — the submitted equipment checks. Service role
// only (RLS with no policies). The rule for whether a check is valid lives in
// lib/config/equipment-check.ts; this file only reads and writes rows.
//
// This file must not import lib/database/cleaners.ts (that file imports this
// one for the gate for taking new orders).

import { createAdminClient } from '@/lib/supabase/admin';
import { equipmentCheckStatus, equipmentCheckStatusText } from '@/lib/config/equipment-check';
import type { CleanerEquipmentCheck } from '@/types/database';

/**
 * The newest check of each given cleaner: cleaner id → check. A cleaner
 * without a check is simply not in the map. Null when the read failed
 * (logged). An empty list answers an empty map without a query.
 */
export async function getLatestEquipmentChecks(
  cleanerIds: string[]
): Promise<Map<string, CleanerEquipmentCheck> | null> {
  if (cleanerIds.length === 0) return new Map();

  const { data, error } = await createAdminClient()
    .from('cleaner_latest_equipment_checks')
    .select('*')
    .in('cleaner_id', cleanerIds);

  if (error || !data) {
    console.error('[getLatestEquipmentChecks] Error fetching checks:', error);
    return null;
  }
  return new Map((data as CleanerEquipmentCheck[]).map((check) => [check.cleaner_id, check]));
}

/** A cleaner's checks, newest first, for the admin cleaner page. Null when the read failed (logged). */
export async function getEquipmentChecksByCleanerId(
  cleanerId: string,
  limit = 10
): Promise<CleanerEquipmentCheck[] | null> {
  const { data, error } = await createAdminClient()
    .from('cleaner_equipment_checks')
    .select('*')
    .eq('cleaner_id', cleanerId)
    .order('submitted_at', { ascending: false })
    .limit(limit);

  if (error || !data) {
    console.error('[getEquipmentChecksByCleanerId] Error fetching checks:', error);
    return null;
  }
  return data as CleanerEquipmentCheck[];
}

/** One check, or null when it does not exist or the read failed (logged). */
export async function getEquipmentCheckById(checkId: string): Promise<CleanerEquipmentCheck | null> {
  const { data, error } = await createAdminClient()
    .from('cleaner_equipment_checks')
    .select('*')
    .eq('id', checkId)
    .maybeSingle();

  if (error) {
    console.error('[getEquipmentCheckById] Error fetching check:', error);
    return null;
  }
  return data as CleanerEquipmentCheck | null;
}

/**
 * Stores one check. 'duplicate' when a check with this id already exists
 * (Postgres 23505) — a double submit, not an error.
 */
export async function createEquipmentCheck(check: {
  id: string;
  cleaner_id: string;
  had_dryer: boolean;
  confirmed_tasks: string[];
  photos: Record<string, string>;
}): Promise<'created' | 'duplicate' | 'error'> {
  const { error } = await createAdminClient().from('cleaner_equipment_checks').insert(check);

  if (!error) return 'created';
  if (error.code === '23505') return 'duplicate';
  console.error('[createEquipmentCheck] Error inserting check:', error);
  return 'error';
}

/**
 * Marks a check rejected with the admin's reason. Guarded: only a check of
 * that cleaner that is not rejected yet. Null when nothing was updated.
 */
export async function rejectEquipmentCheck(
  checkId: string,
  cleanerId: string,
  reason: string
): Promise<CleanerEquipmentCheck | null> {
  const { data, error } = await createAdminClient()
    .from('cleaner_equipment_checks')
    .update({ rejected_at: new Date().toISOString(), rejection_reason: reason })
    .eq('id', checkId)
    .eq('cleaner_id', cleanerId)
    .is('rejected_at', null)
    .select()
    .maybeSingle();

  if (error) {
    console.error('[rejectEquipmentCheck] Error rejecting check:', error);
    return null;
  }
  return data as CleanerEquipmentCheck | null;
}

/** What the reminder cron needs about one cleaner. */
export interface EquipmentReminderCleaner {
  id: string;
  has_dryer: boolean;
  approved_at: string | null;
  machine_photo_path: string | null;
  user: { email: string; full_name: string };
}

/**
 * The cleaners who can get a reminder: approved, accepting orders, not
 * deleted. Null when the read failed (logged).
 */
export async function getCleanersForEquipmentReminder(): Promise<EquipmentReminderCleaner[] | null> {
  const { data, error } = await createAdminClient()
    .from('cleaners')
    .select('id, has_dryer, approved_at, machine_photo_path, user:users!user_id(email, full_name)')
    .eq('verification_status', 'approved')
    .eq('is_accepting_orders', true)
    .is('deleted_at', null);

  if (error || !data) {
    console.error('[getCleanersForEquipmentReminder] Error fetching cleaners:', error);
    return null;
  }
  return data as unknown as EquipmentReminderCleaner[];
}

/** An approved cleaner without a valid check — a row on the admin overview and in the digest. */
export interface AttentionEquipmentCleaner {
  id: string;
  display_name: string;
  base_city: string;
  /** Orders the cleaner holds that are not completed or cancelled. */
  active_orders: number;
  /** equipmentCheckStatusText: why the check is not valid. */
  issue: string;
}

/**
 * Approved cleaners whose equipment check is not valid and who either accept
 * new orders or still hold active orders (a paused cleaner without orders is
 * nobody's problem). Null when a read failed (logged).
 */
export async function getCleanersWithoutValidEquipmentCheck(
  now: Date = new Date()
): Promise<AttentionEquipmentCleaner[] | null> {
  const supabase = createAdminClient();

  const { data: cleanerRows, error } = await supabase
    .from('cleaners')
    .select('id, display_name, base_city, is_accepting_orders, approved_at, machine_photo_path')
    .eq('verification_status', 'approved')
    .is('deleted_at', null);

  if (error || !cleanerRows) {
    console.error('[getCleanersWithoutValidEquipmentCheck] Error fetching cleaners:', error);
    return null;
  }

  const cleaners = cleanerRows as {
    id: string;
    display_name: string;
    base_city: string;
    is_accepting_orders: boolean;
    approved_at: string | null;
    machine_photo_path: string | null;
  }[];
  if (cleaners.length === 0) return [];

  const cleanerIds = cleaners.map((cleaner) => cleaner.id);
  const [latestChecks, orders] = await Promise.all([
    getLatestEquipmentChecks(cleanerIds),
    supabase
      .from('orders')
      .select('cleaner_id')
      .in('cleaner_id', cleanerIds)
      .not('status', 'in', '(completed,cancelled)'),
  ]);

  if (latestChecks === null || orders.error || !orders.data) {
    if (orders.error) {
      console.error('[getCleanersWithoutValidEquipmentCheck] Error fetching orders:', orders.error);
    }
    return null;
  }

  const activeOrders = new Map<string, number>();
  for (const order of orders.data as { cleaner_id: string | null }[]) {
    if (order.cleaner_id) {
      activeOrders.set(order.cleaner_id, (activeOrders.get(order.cleaner_id) ?? 0) + 1);
    }
  }

  const result: AttentionEquipmentCleaner[] = [];
  for (const cleaner of cleaners) {
    const status = equipmentCheckStatus(cleaner, latestChecks.get(cleaner.id) ?? null, now);
    const active = activeOrders.get(cleaner.id) ?? 0;
    if (status.state === 'valid') continue;
    if (!cleaner.is_accepting_orders && active === 0) continue;
    result.push({
      id: cleaner.id,
      display_name: cleaner.display_name,
      base_city: cleaner.base_city,
      active_orders: active,
      issue: equipmentCheckStatusText(status),
    });
  }
  return result;
}
