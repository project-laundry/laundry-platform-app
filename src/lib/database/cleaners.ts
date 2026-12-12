// Cleaner database operations

import type { PostgrestError } from '@supabase/supabase-js';
import { createAdminClient } from '@/lib/supabase/admin';
import type { Cleaner, CleanerVerificationStatus, User } from '@/types/database';
import { getLatestEquipmentChecks } from '@/lib/database/equipment-checks';
import { filterByValidEquipmentCheck } from '@/lib/config/equipment-check';

/**
 * Keeps the cleaners whose equipment check is valid (see
 * lib/config/equipment-check.ts). A cleaner without a valid check gets no new
 * orders. Fails closed: when the checks cannot be read, nobody is available —
 * the same outcome as when the cleaners query itself fails.
 */
async function withValidEquipmentCheck<T extends Cleaner>(cleaners: T[]): Promise<T[]> {
  if (cleaners.length === 0) return [];

  const latestChecks = await getLatestEquipmentChecks(cleaners.map((cleaner) => cleaner.id));
  if (latestChecks === null) return [];

  return filterByValidEquipmentCheck(cleaners, latestChecks);
}

/**
 * The cleaners in a city who can get a new order right now: approved,
 * accepting orders, with a valid equipment check. Each with the linked user
 * row (the «Ledig oppdrag» e-mail needs the address). Used by the admin's
 * cleaner dropdown, assignCleanerAction and sendCleanersNewMissionEmail.
 */
export async function getAvailableCleanersForCity(city: string): Promise<CleanerWithUser[]> {
  const supabase = createAdminClient();

  const { data: cleaners, error } = await supabase
    .from('cleaners')
    .select(`
      *,
      user:users!user_id(*)
    `)
    .eq('verification_status', 'approved')
    .eq('is_accepting_orders', true)
    .ilike('base_city', city);

  if (error || !cleaners) {
    return [];
  }

  // Only cleaners with a valid equipment check get new orders.
  return withValidEquipmentCheck(cleaners as CleanerWithUser[]);
}

/**
 * Whether this cleaner may take a new order right now: approved, accepting
 * orders and with a valid equipment check — the same three rules as
 * getAvailableCleanersForCity, for one cleaner. Fails closed.
 */
export async function canCleanerTakeNewOrders(cleaner: Cleaner): Promise<boolean> {
  if (cleaner.verification_status !== 'approved' || !cleaner.is_accepting_orders) {
    return false;
  }
  return (await withValidEquipmentCheck([cleaner])).length === 1;
}

/**
 * Get a cleaner profile by user ID
 * @param userId - The authenticated user's ID
 * @returns Cleaner record or null if not found
 */
export async function getCleanerByUserId(userId: string): Promise<Cleaner | null> {
  const supabase = createAdminClient();

  const { data: cleaner, error } = await supabase
    .from('cleaners')
    .select('*')
    .eq('user_id', userId)
    .single();

  if (error || !cleaner) {
    return null;
  }

  return cleaner;
}

/**
 * Onboarding pre-check: is this tax id (fødselsnummer / organisasjonsnummer)
 * already on a cleaners row? cleaners.tax_id is UNIQUE across the whole
 * table, soft-deleted rows included, so this does not filter on deleted_at.
 * Uses the admin client — the onboarding user's own RLS policy only lets
 * them read their own cleaner row, which does not exist yet. On a query
 * error we log and report "not taken", so onboarding still proceeds and the
 * insert's 23505 mapping in createCleanerProfileAction catches it instead.
 * @param taxId - digits only, already validated by the caller
 */
export async function isTaxIdTaken(taxId: string): Promise<boolean> {
  const supabase = createAdminClient();

  const { data, error } = await supabase
    .from('cleaners')
    .select('id')
    .eq('tax_id', taxId)
    .limit(1)
    .maybeSingle();

  if (error) {
    console.error('Error checking cleaner tax id availability:', error);
    return false;
  }

  return data !== null;
}

/**
 * Create a new cleaner profile
 * @param userId - The authenticated user's ID
 * @param cleanerData - Partial cleaner data from onboarding
 * @returns Created cleaner record or null on error
 */
export async function createCleaner(
  userId: string,
  cleanerData: Partial<Cleaner>
): Promise<{ data: Cleaner | null; error: PostgrestError | null }> {
  const supabase = createAdminClient();

  const { data, error } = await supabase
    .from('cleaners')
    .insert({
      user_id: userId,
      ...cleanerData
    })
    .select()
    .single();

  if (error) {
    return { data: null, error };
  }

  return { data, error: null };
}

/**
 * Persist geocoded coordinates onto a cleaner's base location.
 * Used as a lazy fallback for cleaners created before they had coordinates.
 */
export async function saveCleanerCoords(
  cleanerId: string,
  latitude: number,
  longitude: number
): Promise<void> {
  const supabase = createAdminClient();

  const { error } = await supabase
    .from('cleaners')
    .update({ latitude, longitude })
    .eq('id', cleanerId);

  if (error) {
    console.error('Error saving cleaner coordinates:', error);
  }
}

/**
 * Update a cleaner's editable profile fields (cleaner settings page; admin pause/resume toggle).
 * Pass only the fields being changed; returns the updated row or null on error.
 */
export async function updateCleanerProfile(
  cleanerId: string,
  updates: Partial<Cleaner>
): Promise<Cleaner | null> {
  const supabase = createAdminClient();

  const { data, error } = await supabase
    .from('cleaners')
    .update(updates)
    .eq('id', cleanerId)
    .select()
    .single();

  if (error) {
    console.error('Error updating cleaner profile:', error);
    return null;
  }

  return data;
}

/**
 * Cleaner with the linked user record, for the admin cleaner list.
 */
export interface CleanerWithUser extends Cleaner {
  user: User;
}

/**
 * All cleaners (every verification status) with user info, newest first.
 * Admin dashboard only.
 */
export async function getAllCleanersWithUser(limit = 200): Promise<CleanerWithUser[]> {
  const supabase = createAdminClient();

  const { data, error } = await supabase
    .from('cleaners')
    .select(`
      *,
      user:users!user_id(*)
    `)
    .order('created_at', { ascending: false })
    .limit(limit);

  if (error || !data) {
    console.error('Error fetching all cleaners:', error);
    return [];
  }

  return data as CleanerWithUser[];
}

/**
 * One cleaner with the linked user record, for the admin cleaner detail page.
 * Returns null when the id is unknown (or malformed — Postgres rejects a
 * non-uuid, which surfaces as an error here).
 */
export async function getCleanerWithUserById(cleanerId: string): Promise<CleanerWithUser | null> {
  const supabase = createAdminClient();

  const { data, error } = await supabase
    .from('cleaners')
    .select(`
      *,
      user:users!user_id(*)
    `)
    .eq('id', cleanerId)
    .single();

  if (error || !data) {
    return null;
  }

  return data as CleanerWithUser;
}

/**
 * Activate (approve) or deactivate (suspend) a cleaner.
 * Approve doubles as the approval step for 'pending' applications, re-activates
 * a suspended cleaner, and overrides an earlier rejection — it clears
 * suspended_at, rejected_at and rejection_reason. A suspended cleaner can take
 * no new orders (getAvailableCleanersForCity and canCleanerTakeNewOrders
 * require verification_status = 'approved'). Rejection is rejectCleaner below.
 */
export async function setCleanerVerificationStatus(
  cleanerId: string,
  status: Extract<CleanerVerificationStatus, 'approved' | 'suspended'>
): Promise<Cleaner | null> {
  const supabase = createAdminClient();

  const updates =
    status === 'approved'
      ? {
          verification_status: 'approved' as const,
          approved_at: new Date().toISOString(),
          suspended_at: null,
          rejected_at: null,
          rejection_reason: null,
        }
      : {
          verification_status: 'suspended' as const,
          suspended_at: new Date().toISOString(),
        };

  const { data, error } = await supabase
    .from('cleaners')
    .update(updates)
    .eq('id', cleanerId)
    .select()
    .single();

  if (error) {
    console.error('Error updating cleaner verification status:', error);
    return null;
  }

  return data;
}

/**
 * Reject a cleaner application with the admin's reason. The reason is shown
 * verbatim on the cleaner dashboard. Validation (non-empty, max length) is the
 * caller's job (rejectCleanerAction); the column has a matching CHECK.
 */
export async function rejectCleaner(cleanerId: string, reason: string): Promise<Cleaner | null> {
  const supabase = createAdminClient();

  const { data, error } = await supabase
    .from('cleaners')
    .update({
      verification_status: 'rejected' as const,
      rejected_at: new Date().toISOString(),
      rejection_reason: reason,
    })
    .eq('id', cleanerId)
    .select()
    .single();

  if (error) {
    console.error('Error rejecting cleaner:', error);
    return null;
  }

  return data;
}
