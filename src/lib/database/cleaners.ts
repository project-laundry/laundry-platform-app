// Cleaner database operations and matching logic

import type { PostgrestError } from '@supabase/supabase-js';
import { createAdminClient } from '@/lib/supabase/admin';
import type { Cleaner, CleanerVerificationStatus, User, Weekday } from '@/types/database';
import { getWeekdayFromDate, isWeekdayInSchedule } from '@/lib/utils/date';
import { getLatestEquipmentChecks } from '@/lib/database/equipment-checks';
import { filterByValidEquipmentCheck } from '@/lib/config/equipment-check';
import { ACTIVE_STATUSES } from '@/lib/utils/order-status';

/** Every non-terminal status an order with a cleaner can have. */
const ASSIGNED_ACTIVE_STATUSES = ACTIVE_STATUSES.filter((status) => status !== 'pending_assignment');

/**
 * Select cleaner with least workload from a list of candidates
 * @param cleaners - Candidate cleaners to choose from
 * @returns Cleaner with fewest active orders, or random if query fails
 */
export async function selectCleanerWithLeastWorkload(cleaners: Cleaner[]): Promise<Cleaner> {
  if (cleaners.length === 1) {
    return cleaners[0];
  }

  const supabase = createAdminClient();
  const cleanerIds = cleaners.map(c => c.id);

  // Count non-terminal orders per cleaner (anything not completed/cancelled)
  const { data: orders, error: ordersError } = await supabase
    .from('orders')
    .select('cleaner_id')
    .in('cleaner_id', cleanerIds)
    .in('status', ASSIGNED_ACTIVE_STATUSES);

  if (ordersError) {
    // If we can't get order counts, fall back to random selection
    const randomIndex = Math.floor(Math.random() * cleaners.length);
    return cleaners[randomIndex];
  }

  // Count orders per cleaner
  const orderCounts = new Map<string, number>();
  cleanerIds.forEach(id => orderCounts.set(id, 0));

  orders?.forEach(order => {
    if (order.cleaner_id) {
      const current = orderCounts.get(order.cleaner_id) || 0;
      orderCounts.set(order.cleaner_id, current + 1);
    }
  });

  // Find cleaner(s) with minimum workload
  const minWorkload = Math.min(...Array.from(orderCounts.values()));
  const cleanersWithMinWorkload = cleaners.filter(
    cleaner => orderCounts.get(cleaner.id) === minWorkload
  );

  // If multiple cleaners have same workload, pick randomly
  const randomIndex = Math.floor(Math.random() * cleanersWithMinWorkload.length);
  return cleanersWithMinWorkload[randomIndex];
}

/**
 * Keeps the cleaners whose equipment check is valid (see
 * lib/config/equipment-check.ts). A cleaner without a valid check gets no new
 * orders. Fails closed: when the checks cannot be read, nobody is available —
 * the same outcome as when the cleaners query itself fails.
 */
async function withValidEquipmentCheck(cleaners: Cleaner[]): Promise<Cleaner[]> {
  if (cleaners.length === 0) return [];

  const latestChecks = await getLatestEquipmentChecks(cleaners.map((cleaner) => cleaner.id));
  if (latestChecks === null) return [];

  return filterByValidEquipmentCheck(cleaners, latestChecks);
}

/**
 * Find an available cleaner for a customer based on matching criteria
 * @param customerCity - The city from customer's address
 * @param pickupWeekday - The date of the scheduled pickup
 * @param excludeCleanerIds - Cleaners to exclude (e.g., declined)
 * @returns Matching cleaner or null if none found
 */
export async function findAvailableCleaner(
  customerCity: string,
  scheduledDate: Date,
  excludeCleanerIds: string[] = []
): Promise<Cleaner | null> {
  const supabase = createAdminClient();

  // Get all approved cleaners who are accepting orders in the customer's city
  const { data: cleaners, error } = await supabase
    .from('cleaners')
    .select('*')
    .eq('verification_status', 'approved')
    .eq('is_accepting_orders', true)
    .ilike('base_city', customerCity);

  if (error || !cleaners || cleaners.length === 0) {
    return null;
  }

  // Only cleaners with a valid equipment check get new orders.
  const eligibleCleaners = await withValidEquipmentCheck(cleaners);

  // Filter by criteria
  const matchingCleaners = eligibleCleaners.filter((cleaner) => {
    // Skip excluded cleaners
    if (excludeCleanerIds.includes(cleaner.id)) {
      return false;
    }

    const pickupWeekday = getWeekdayFromDate(scheduledDate);

    // Check if cleaner works on the pickup weekday
    if (!isWeekdayInSchedule(cleaner.weekly_schedule, pickupWeekday)) {
      return false;
    }

    return true;
  });

  if (matchingCleaners.length === 0) {
    return null;
  }

  // Load balance: select cleaner with fewest active orders
  return await selectCleanerWithLeastWorkload(matchingCleaners);
}

/**
 * Get all available cleaners for a city
 */
export async function getAvailableCleanersForCity(city: string): Promise<Cleaner[]> {
  const supabase = createAdminClient();

  const { data: cleaners, error } = await supabase
    .from('cleaners')
    .select('*')
    .eq('verification_status', 'approved')
    .eq('is_accepting_orders', true)
    .ilike('base_city', city);

  if (error || !cleaners) {
    return [];
  }

  // Only cleaners with a valid equipment check get new orders.
  return withValidEquipmentCheck(cleaners);
}

/**
 * Get all weekdays that have at least one available cleaner in a city
 */
export async function getAvailableWeekdaysForCity(city: string): Promise<Weekday[]> {
  const cleaners = await getAvailableCleanersForCity(city);

  if (cleaners.length === 0) {
    return [];
  }

  const allWeekdays: Weekday[] = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];

  // Return weekdays where at least one cleaner is available
  return allWeekdays.filter(weekday =>
    cleaners.some(cleaner => isWeekdayInSchedule(cleaner.weekly_schedule, weekday))
  );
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
 * suspended_at, rejected_at and rejection_reason. Suspend removes the cleaner
 * from all matching (findAvailableCleaner and getAvailableCleanersForCity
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
