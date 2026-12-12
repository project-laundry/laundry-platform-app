// Order database operations

import { createAdminClient } from '@/lib/supabase/admin';
import type { Order, OrderStatus, OrderWithRelations, Customer, User, Subscription, OrderIroningDetails, OrderPromo, CustomerEstimate, Cleaner, DeliveryIfAbsent } from '@/types/database';
import { ACTIVE_STATUSES, DELIVERY_DATE_EDITABLE_STATUSES, PRE_PICKUP_STATUSES } from '@/lib/utils/order-status';
import { todayInOslo } from '@/lib/utils/date';

/**
 * Order with customer and subscription details for cleaner dashboard
 */
export interface OrderWithCustomer extends Order {
  customer: Customer & { user: User };
  subscription: Pick<Subscription, 'frequency'> | null;
}
import { generateOrderNumber } from '@/lib/utils/order-number';

export interface CreateOrderData {
  customer_id: string;
  subscription_id?: string | null;
  payment_agreement_id?: string | null;
  cleaner_id?: string | null;
  // Address (single address - pickup = delivery)
  street: string;
  postal_code: string;
  city: string;
  country: string;
  special_instructions_address?: string | null;
  // Geocoded pickup coordinates (null/undefined if geocoding unavailable)
  latitude?: number | null;
  longitude?: number | null;
  // Scheduling
  scheduled_date: string; // ISO date string
  delivery_date: string; // ISO date string
  // Pickup details
  special_instructions?: string | null;
  // Delivery when nobody is home + optional delivery note (null for
  // order_defaults stored before the choice existed)
  delivery_if_absent?: DeliveryIfAbsent | null;
  delivery_instructions?: string | null;
  // Service preferences
  needs_ironing?: boolean;
  // Customer's checkout selection + estimate (null for pre-estimate orders)
  customer_estimate?: CustomerEstimate | null;
  // Pricing (nullable - set by cleaner after pickup)
  total_cost_ore?: number | null;
  // Promo code locked snapshot (first order only); null if none
  promo?: OrderPromo | null;
  // Other
  status?: OrderStatus; // Optional: override auto-determined status
}

/**
 * Create a new order with a unique order number.
 *
 * When creating an order from a subscription's `order_defaults`, build the
 * payload with `buildOrderData` (lib/services/order-generation) rather than
 * assembling fields inline — that keeps the address/coordinate/service-pref
 * mapping identical across every order-creation path.
 */
export async function createOrder(data: CreateOrderData): Promise<Order | null> {
  const supabase = await createAdminClient();

  // Generate unique order number with collision checking
  let orderNumber = generateOrderNumber();
  let attempts = 0;
  const maxAttempts = 10;

  while (attempts < maxAttempts) {
    const { data: existing } = await supabase
      .from('orders')
      .select('id')
      .eq('order_number', orderNumber)
      .single();

    if (!existing) {
      break;
    }

    orderNumber = generateOrderNumber();
    attempts++;
  }

  if (attempts >= maxAttempts) {
    console.error('Failed to generate unique order number');
    return null;
  }

  const { data: order, error } = await supabase
    .from('orders')
    .insert({
      order_number: orderNumber,
      customer_id: data.customer_id,
      subscription_id: data.subscription_id || null,
      payment_agreement_id: data.payment_agreement_id || null,
      cleaner_id: data.cleaner_id || null,
      status: data.status,
      // Address (single address - pickup = delivery)
      street: data.street,
      postal_code: data.postal_code,
      city: data.city,
      country: data.country,
      special_instructions_address: data.special_instructions_address || null,
      // Geocoded pickup coordinates
      latitude: data.latitude ?? null,
      longitude: data.longitude ?? null,
      // Scheduling
      scheduled_date: data.scheduled_date,
      delivery_date: data.delivery_date,
      // Pickup details
      special_instructions: data.special_instructions || null,
      // Delivery when nobody is home + optional delivery note
      delivery_if_absent: data.delivery_if_absent ?? null,
      delivery_instructions: data.delivery_instructions || null,
      // Service preferences
      needs_ironing: data.needs_ironing || false,
      // Customer's checkout selection + estimate
      customer_estimate: data.customer_estimate ?? null,
      // Pricing (nullable - set by cleaner after pickup)
      total_cost_ore: data.total_cost_ore || null,
      // Promo code locked snapshot (first order only)
      promo: data.promo ?? null,
      // Other
      assigned_at: data.cleaner_id ? new Date().toISOString() : null,
    })
    .select()
    .single();

  if (error) {
    console.error('Error creating order:', error);
    return null;
  }

  return order;
}

/**
 * Persist geocoded coordinates onto an order.
 * Used as a lazy fallback for orders created before they had coordinates.
 */
export async function saveOrderCoords(
  orderId: string,
  latitude: number,
  longitude: number
): Promise<void> {
  const supabase = await createAdminClient();

  const { error } = await supabase
    .from('orders')
    .update({ latitude, longitude })
    .eq('id', orderId);

  if (error) {
    console.error('Error saving order coordinates:', error);
  }
}

/**
 * Get an order by ID
 */
export async function getOrderById(orderId: string): Promise<Order | null> {
  const supabase = await createAdminClient();

  const { data, error } = await supabase
    .from('orders')
    .select('*')
    .eq('id', orderId)
    .single();

  if (error) {
    return null;
  }

  return data;
}

/**
 * Assign a cleaner to an order
 */
export async function assignCleanerToOrder(
  orderId: string,
  cleanerId: string
): Promise<Order | null> {
  const supabase = await createAdminClient();

  const { data, error } = await supabase
    .from('orders')
    .update({
      cleaner_id: cleanerId,
      status: 'pickup_scheduled' as OrderStatus,
      assigned_at: new Date().toISOString(),
    })
    .eq('id', orderId)
    .select()
    .single();

  if (error) {
    console.error('Error assigning cleaner to order:', error);
    return null;
  }

  return data;
}

/**
 * A cleaner takes an order from «Ledige oppdrag» (acceptOrderAction): give
 * the order to `cleanerId` only while it is still waiting
 * (pending_assignment, no cleaner). Returns null when it no longer is —
 * another cleaner was first, an admin assigned it or it was cancelled — so
 * the caller never overwrites that.
 */
export async function assignCleanerToPendingOrder(
  orderId: string,
  cleanerId: string
): Promise<Order | null> {
  const supabase = createAdminClient();

  const { data, error } = await supabase
    .from('orders')
    .update({
      cleaner_id: cleanerId,
      status: 'pickup_scheduled' as OrderStatus,
      assigned_at: new Date().toISOString(),
    })
    .eq('id', orderId)
    .eq('status', 'pending_assignment')
    .is('cleaner_id', null)
    .select()
    .maybeSingle();

  if (error) {
    console.error('Error assigning cleaner to pending order:', error);
    return null;
  }

  return data;
}


/**
 * Update order status
 */
export async function updateOrderStatus(
  orderId: string,
  status: OrderStatus
): Promise<Order | null> {
  const supabase = await createAdminClient();

  // Map status to timestamp field
  const timestampField: Record<OrderStatus, string | null> = {
    pending_assignment: null,
    pickup_scheduled: null,
    picked_up: 'picked_up_at',
    awaiting_price_approval: 'awaiting_price_approval_at',
    price_declined: 'price_declined_at',
    ready_to_wash: 'ready_to_wash_at',
    in_cleaning: 'in_cleaning_at',
    in_drying: 'in_drying_at',
    in_ironing: 'in_ironing_at',
    ready_for_delivery: 'ready_for_delivery_at',
    out_for_delivery: 'out_for_delivery_at',
    completed: 'completed_at',
    cancelled: 'cancelled_at',
  };

  const updateData: Record<string, unknown> = { status };
  const field = timestampField[status];
  if (field) {
    updateData[field] = new Date().toISOString();
  }

  const { data, error } = await supabase
    .from('orders')
    .update(updateData)
    .eq('id', orderId)
    .select()
    .single();

  if (error) {
    console.error('Error updating order status:', error);
    return null;
  }

  return data;
}

/**
 * Update order status only if the order is currently in `fromStatus`.
 * Returns null when the order was in a different status (e.g. a concurrent
 * update already moved it) — callers treat that as "skipped", which makes
 * double-taps and two-driver races safe (a completion can never run twice).
 * `extraFields` is merged into the same write: delivery completion stamps the
 * actual delivery_date with it, and the wash count (lib/services/wash-flow.ts)
 * writes the count and the price with it — a count is never a price write
 * followed by a separate status write.
 */
export async function updateOrderStatusGuarded(
  orderId: string,
  fromStatus: OrderStatus,
  toStatus: OrderStatus,
  extraFields: Record<string, unknown> = {}
): Promise<Order | null> {
  const supabase = createAdminClient();

  const timestampField: Partial<Record<OrderStatus, string>> = {
    picked_up: 'picked_up_at',
    awaiting_price_approval: 'awaiting_price_approval_at',
    price_declined: 'price_declined_at',
    ready_to_wash: 'ready_to_wash_at',
    in_cleaning: 'in_cleaning_at',
    in_drying: 'in_drying_at',
    in_ironing: 'in_ironing_at',
    ready_for_delivery: 'ready_for_delivery_at',
    out_for_delivery: 'out_for_delivery_at',
    completed: 'completed_at',
    cancelled: 'cancelled_at',
  };

  const updateData: Record<string, unknown> = { ...extraFields, status: toStatus };
  const field = timestampField[toStatus];
  if (field) {
    updateData[field] = new Date().toISOString();
  }

  const { data, error } = await supabase
    .from('orders')
    .update(updateData)
    .eq('id', orderId)
    .eq('status', fromStatus)
    .select()
    .maybeSingle();

  if (error) {
    console.error('Error updating order status (guarded):', error);
    return null;
  }

  return data;
}

/**
 * The cleaner's new ESTIMATED delivery date. One guarded write: it only
 * succeeds while the order still belongs to `cleanerId`, is still between
 * pickup and delivery (DELIVERY_DATE_EDITABLE_STATUSES) and still carries the
 * estimate the caller read (`fromDate`). Returns null when no row matched — a
 * double tap, a delivery or a re-assignment in the meantime — and on a query
 * error (logged). The caller validates the date itself
 * (deliveryEstimateError in lib/config/order-timing.ts).
 */
export async function updateOrderDeliveryDateGuarded(
  orderId: string,
  cleanerId: string,
  fromDate: string,
  toDate: string
): Promise<Order | null> {
  const supabase = createAdminClient();

  const { data, error } = await supabase
    .from('orders')
    .update({ delivery_date: toDate })
    .eq('id', orderId)
    .eq('cleaner_id', cleanerId)
    .eq('delivery_date', fromDate)
    .in('status', DELIVERY_DATE_EDITABLE_STATUSES)
    .select()
    .maybeSingle();

  if (error) {
    console.error('Error updating delivery date (guarded):', error);
    return null;
  }

  return data;
}

/**
 * Get upcoming orders for a customer
 * Returns orders that are not yet completed or cancelled
 */
export async function getUpcomingOrdersByCustomerId(
  customerId: string
): Promise<OrderWithRelations[]> {
  const supabase = await createAdminClient();

  const { data, error } = await supabase
    .from('orders')
    .select(`
      *,
      cleaner:cleaners!orders_cleaner_id_fkey(
        *,
        user:users(*)
      ),
      subscription:subscriptions(*)
    `)
    .eq('customer_id', customerId)
    .in('status', ACTIVE_STATUSES)
    .order('scheduled_date', { ascending: true });

  if (error) {
    console.error('Error fetching upcoming orders:', error);
    return [];
  }

  return data as OrderWithRelations[];
}

/**
 * Get completed orders for a customer
 * Returns orders that are completed or cancelled
 */
export async function getCompletedOrdersByCustomerId(
  customerId: string
): Promise<OrderWithRelations[]> {
  const supabase = await createAdminClient();

  const { data, error } = await supabase
    .from('orders')
    .select(`
      *,
      cleaner:cleaners!orders_cleaner_id_fkey(
        *,
        user:users(*)
      ),
      subscription:subscriptions(*)
    `)
    .eq('customer_id', customerId)
    .in('status', ['completed', 'cancelled'])
    .order('completed_at', { ascending: false, nullsFirst: false });

  if (error) {
    console.error('Error fetching completed orders:', error);
    return [];
  }

  return data as OrderWithRelations[];
}

/**
 * Get a single order with full details for a customer
 * Returns null if order doesn't exist or doesn't belong to customer
 */
export async function getOrderWithDetailsByIdAndCustomerId(
  orderId: string,
  customerId: string
): Promise<OrderWithRelations | null> {
  const supabase = await createAdminClient();

  const { data, error } = await supabase
    .from('orders')
    .select(`
      *,
      cleaner:cleaners!orders_cleaner_id_fkey(
        *,
        user:users(*)
      ),
      subscription:subscriptions(*)
    `)
    .eq('id', orderId)
    .eq('customer_id', customerId)
    .single();

  if (error) {
    console.error('Error fetching order details:', error);
    return null;
  }

  return data as OrderWithRelations;
}

/**
 * Update order pricing after cleaner calculates price
 * Called by cleaner after weighing laundry
 */
export async function updateOrderPricing(
  orderId: string,
  cleanerId: string,
  actualWeightKg: number,
  totalCostOre: number,
  pricingNotes?: string
): Promise<{ data: Order | null; error: string | null }> {
  const supabase = await createAdminClient();

  const { data, error } = await supabase
    .from('orders')
    .update({
      actual_weight_kg: actualWeightKg,
      total_cost_ore: totalCostOre,
      pricing_notes: pricingNotes || null,
      price_calculated_at: new Date().toISOString(),
    })
    .eq('id', orderId)
    .select()
    .single();

  if (error) {
    console.error('Error updating order pricing:', error);
    return { data: null, error: error.message };
  }

  return { data, error: null };
}

/**
 * Get orders assigned to a cleaner
 * Returns active orders (not completed/cancelled) with customer details
 */
export async function getOrdersByCleanerId(
  cleanerId: string
): Promise<OrderWithCustomer[]> {
  const supabase = await createAdminClient();

  const { data, error } = await supabase
    .from('orders')
    .select(`
      *,
      customer:customers!customer_id(
        *,
        user:users!user_id(*)
      ),
      subscription:subscriptions(frequency)
    `)
    .eq('cleaner_id', cleanerId)
    .not('status', 'in', '(completed,cancelled)')
    .order('scheduled_date', { ascending: true });

  if (error) {
    console.error('Error fetching cleaner orders:', error);
    return [];
  }

  return data as OrderWithCustomer[];
}

/**
 * What a cleaner may see of an order BEFORE taking it: where, when and what
 * the customer says they send. Never the customer's name, phone or
 * instructions — those appear on the order page once the order is theirs.
 */
export type AvailableOrder = Pick<
  Order,
  | 'id'
  | 'order_number'
  | 'scheduled_date'
  | 'delivery_date'
  | 'street'
  | 'postal_code'
  | 'city'
  | 'customer_estimate'
  | 'declined_by_cleaner_ids'
>;

const AVAILABLE_ORDER_SELECT =
  'id, order_number, scheduled_date, delivery_date, street, postal_code, city, customer_estimate, declined_by_cleaner_ids';

/**
 * «Ledige oppdrag» for one cleaner: every order in `city` that waits for a
 * cleaner, has its pickup today (Norwegian calendar) or later and was not
 * given back by this cleaner, soonest pickup first. Null when the read failed
 * (logged) — the dashboard then shows an error line, never an empty list.
 */
export async function getAvailableOrdersForCleaner(
  cleanerId: string,
  city: string
): Promise<AvailableOrder[] | null> {
  const supabase = createAdminClient();

  const { data, error } = await supabase
    .from('orders')
    .select(AVAILABLE_ORDER_SELECT)
    .eq('status', 'pending_assignment')
    .is('cleaner_id', null)
    .ilike('city', city)
    .gte('scheduled_date', todayInOslo())
    .order('scheduled_date', { ascending: true });

  if (error) {
    console.error('[getAvailableOrdersForCleaner] Error fetching orders:', error);
    return null;
  }

  // In JavaScript on purpose: declined_by_cleaner_ids is NULL on most rows,
  // and a `not.cs` filter in the query would drop those rows.
  return (data as AvailableOrder[]).filter(
    (order) => !(order.declined_by_cleaner_ids ?? []).includes(cleanerId)
  );
}

/** What the daily «Oppdrag uten renser» e-mail needs of an order. */
export type WaitingOrder = Pick<Order, 'id' | 'order_number' | 'city' | 'scheduled_date' | 'created_at'>;

/**
 * Every order that waits for a cleaner, soonest pickup first. Null when the
 * read failed (logged), so the cron route can answer 500 instead of "nothing
 * to report".
 */
export async function getOrdersWaitingForCleaner(): Promise<WaitingOrder[] | null> {
  const supabase = createAdminClient();

  const { data, error } = await supabase
    .from('orders')
    .select('id, order_number, city, scheduled_date, created_at')
    .eq('status', 'pending_assignment')
    .order('scheduled_date', { ascending: true });

  if (error) {
    console.error('[getOrdersWaitingForCleaner] Error fetching orders:', error);
    return null;
  }

  return data as WaitingOrder[];
}

/**
 * The cleaner gives the order back: it returns to pending_assignment and is
 * listed under «Ledige oppdrag» again. The cleaner is added to
 * declined_by_cleaner_ids, so the same cleaner is not offered it again.
 * Returns null when the cleaner does not hold the order or it is no longer
 * pickup_scheduled.
 */
export async function declineOrder(
  orderId: string,
  cleanerId: string
): Promise<Order | null> {
  const supabase = await createAdminClient();

  // Get current declined IDs
  const { data: order, error: fetchError } = await supabase
    .from('orders')
    .select('declined_by_cleaner_ids, cleaner_id')
    .eq('id', orderId)
    .single();

  if (fetchError || !order) {
    console.error('Error fetching order for decline:', fetchError);
    return null;
  }

  // Verify this cleaner is assigned to the order
  if (order.cleaner_id !== cleanerId) {
    console.error('Cleaner not assigned to this order');
    return null;
  }

  const currentDeclined = order.declined_by_cleaner_ids || [];
  const updatedDeclined = [...currentDeclined, cleanerId];

  // Guarded: only while this cleaner still holds the order and it is not
  // picked up. A decline racing a pickup, a cancellation or an admin
  // re-assignment then matches no row and returns null instead of
  // overwriting the other write.
  const { data, error } = await supabase
    .from('orders')
    .update({
      cleaner_id: null,
      status: 'pending_assignment',
      assigned_at: null,
      declined_by_cleaner_ids: updatedDeclined,
    })
    .eq('id', orderId)
    .eq('cleaner_id', cleanerId)
    .eq('status', 'pickup_scheduled')
    .select()
    .maybeSingle();

  if (error) {
    console.error('Error declining order:', error);
    return null;
  }

  return data;
}

/**
 * Count and price fields written by the admin price override (updateOrderPricingByAdmin)
 */
export interface UpdateLaundryDetailsData {
  wash_loads: number;
  ironing_details: OrderIroningDetails | null;
  total_cost_ore: number;
  // Cleaner's share of the FULL price (before promo) — stamped with the price
  cleaner_payout_ore: number;
  pricing_notes?: string;
  // Updated promo snapshot with discount_ore filled in (if a promo was applied)
  promo?: OrderPromo | null;
}

/**
 * Get completed/cancelled orders for a cleaner (history)
 * Returns orders ordered by completion date, most recent first
 */
export async function getCompletedOrdersByCleanerId(
  cleanerId: string
): Promise<OrderWithCustomer[]> {
  const supabase = await createAdminClient();

  const { data, error } = await supabase
    .from('orders')
    .select(`
      *,
      customer:customers!customer_id(
        *,
        user:users!user_id(*)
      ),
      subscription:subscriptions(frequency)
    `)
    .eq('cleaner_id', cleanerId)
    .in('status', ['completed', 'cancelled'])
    .order('completed_at', { ascending: false, nullsFirst: false });

  if (error) {
    console.error('Error fetching cleaner order history:', error);
    return [];
  }

  return data as OrderWithCustomer[];
}

/**
 * Get a single order with full details for a cleaner
 * Returns null if order doesn't exist or doesn't belong to cleaner
 */
export async function getOrderByIdAndCleanerId(
  orderId: string,
  cleanerId: string
): Promise<OrderWithCustomer | null> {
  const supabase = await createAdminClient();

  const { data, error } = await supabase
    .from('orders')
    .select(`
      *,
      customer:customers!customer_id(
        *,
        user:users!user_id(*)
      ),
      subscription:subscriptions(frequency)
    `)
    .eq('id', orderId)
    .eq('cleaner_id', cleanerId)
    .single();

  if (error) {
    console.error('Error fetching order for cleaner:', error);
    return null;
  }

  return data as OrderWithCustomer;
}

/**
 * All non-terminal orders for a subscription (anything not completed/cancelled),
 * ordered by pickup date. Used by the subscription-cancellation flow to decide
 * which orders will be cancelled and whether one is already in-flight.
 */
export async function getActiveOrdersBySubscriptionId(
  subscriptionId: string
): Promise<Order[]> {
  const supabase = await createAdminClient();

  const { data, error } = await supabase
    .from('orders')
    .select('*')
    .eq('subscription_id', subscriptionId)
    .in('status', ACTIVE_STATUSES)
    .order('scheduled_date', { ascending: true });

  if (error) {
    console.error('[getActiveOrdersBySubscriptionId] Error fetching orders:', error);
    return [];
  }
  return (data as Order[]) || [];
}

/**
 * The order generated for a payment agreement on activation, or null if the
 * activation webhook hasn't created it (yet). Only the first order of an
 * agreement carries payment_agreement_id — rolling-window orders resolve the
 * agreement through the subscription (see buildOrderData's callers) — so a hit
 * means the activation webhook already generated the first order. Used as the
 * idempotency check in that webhook and by the checkout success page.
 *
 * Unlike the other helpers in this file this THROWS on a query error: neither
 * caller may act (insert a duplicate / report success) when it cannot tell.
 */
export async function getOrderByPaymentAgreementId(
  paymentAgreementId: string
): Promise<Order | null> {
  const supabase = await createAdminClient();

  const { data, error } = await supabase
    .from('orders')
    .select('*')
    .eq('payment_agreement_id', paymentAgreementId)
    .order('created_at', { ascending: true })
    .limit(1)
    .maybeSingle();

  if (error) {
    console.error('[getOrderByPaymentAgreementId] Error fetching order:', error);
    throw new Error(`Failed to look up orders for payment agreement ${paymentAgreementId}`);
  }

  return data;
}

/**
 * One order with what the customer e-mails need next to it: the customer's
 * e-mail address and name (users row) and the subscription's frequency and
 * status (null for a one-time order), and the assigned cleaner's display name
 * (null while no cleaner is assigned). Admin client — the callers are the
 * Vipps webhook and server actions. Null when the order does not exist or
 * the query fails (logged): the e-mail is then skipped, never thrown.
 */
export interface OrderForCustomerEmail extends Order {
  customer: { email_preferences: Customer['email_preferences']; user: Pick<User, 'email' | 'full_name'> };
  subscription: Pick<Subscription, 'frequency' | 'status'> | null;
  cleaner: Pick<Cleaner, 'display_name'> | null;
}

export async function getOrderForCustomerEmail(
  orderId: string
): Promise<OrderForCustomerEmail | null> {
  const supabase = createAdminClient();

  const { data, error } = await supabase
    .from('orders')
    .select(`
      *,
      customer:customers!customer_id(
        email_preferences,
        user:users!user_id(email, full_name)
      ),
      subscription:subscriptions(frequency, status),
      cleaner:cleaners!orders_cleaner_id_fkey(display_name)
    `)
    .eq('id', orderId)
    .maybeSingle();

  if (error) {
    console.error('[getOrderForCustomerEmail] Error fetching order:', error);
    return null;
  }

  return data as OrderForCustomerEmail | null;
}

/**
 * An order with the assigned cleaner's display name and contact, for the
 * staff e-mails (lib/services/staff-emails.ts): «Nytt oppdrag» to the
 * cleaner and the admin alerts. Admin client — only called from the Vipps
 * webhook and role-guarded server actions.
 */
export interface OrderForStaffEmail extends Order {
  cleaner: (Pick<Cleaner, 'display_name'> & { user: Pick<User, 'email' | 'full_name'> }) | null;
}

export async function getOrderForStaffEmail(
  orderId: string
): Promise<OrderForStaffEmail | null> {
  const supabase = createAdminClient();

  const { data, error } = await supabase
    .from('orders')
    .select(`
      *,
      cleaner:cleaners!orders_cleaner_id_fkey(
        display_name,
        user:users!user_id(email, full_name)
      )
    `)
    .eq('id', orderId)
    .maybeSingle();

  if (error) {
    console.error('[getOrderForStaffEmail] Error fetching order:', error);
    return null;
  }

  return data as OrderForStaffEmail | null;
}

/**
 * The orders that get a pickup reminder (#24): status pickup_scheduled and
 * scheduled_date equal to the given YYYY-MM-DD date, each with what the
 * e-mail needs (same shape as getOrderForCustomerEmail). Admin client — the
 * only caller is the pickup-reminders cron route. Returns null when the
 * query fails (logged), so the route can answer 500 instead of reporting
 * "0 to send".
 */
export async function getOrdersForPickupReminder(
  scheduledDate: string
): Promise<OrderForCustomerEmail[] | null> {
  const supabase = createAdminClient();

  const { data, error } = await supabase
    .from('orders')
    .select(`
      *,
      customer:customers!customer_id(
        email_preferences,
        user:users!user_id(email, full_name)
      ),
      subscription:subscriptions(frequency, status),
      cleaner:cleaners!orders_cleaner_id_fkey(display_name)
    `)
    .eq('status', 'pickup_scheduled')
    .eq('scheduled_date', scheduledDate)
    .order('created_at', { ascending: true });

  if (error) {
    console.error('[getOrdersForPickupReminder] Error fetching orders:', error);
    return null;
  }

  return data as OrderForCustomerEmail[];
}

/**
 * The orders that get a price-approval reminder today: status
 * awaiting_price_approval, and the price started waiting BEFORE today in the
 * Norwegian calendar (`today` = YYYY-MM-DD from todayInOslo()). An order that
 * started waiting today got its request e-mail today and is left alone until
 * tomorrow. Same shape as getOrderForCustomerEmail. Admin client — the only
 * caller is the price-approval-reminders cron route. Returns null when the
 * query fails (logged), so the route can answer 500 instead of "0 to send".
 *
 * The day comparison runs here, not in SQL: only a handful of orders wait at
 * any time, and todayInOslo() is the one place the Norwegian day is decided.
 */
export async function getOrdersForPriceApprovalReminder(
  today: string
): Promise<OrderForCustomerEmail[] | null> {
  const supabase = createAdminClient();

  const { data, error } = await supabase
    .from('orders')
    .select(`
      *,
      customer:customers!customer_id(
        email_preferences,
        user:users!user_id(email, full_name)
      ),
      subscription:subscriptions(frequency, status),
      cleaner:cleaners!orders_cleaner_id_fkey(display_name)
    `)
    .eq('status', 'awaiting_price_approval')
    .order('created_at', { ascending: true });

  if (error) {
    console.error('[getOrdersForPriceApprovalReminder] Error fetching orders:', error);
    return null;
  }

  return (data as OrderForCustomerEmail[]).filter(
    (order) =>
      order.awaiting_price_approval_at !== null &&
      todayInOslo(new Date(order.awaiting_price_approval_at)) < today
  );
}

/**
 * The completed orders delivered on the given YYYY-MM-DD date (delivery_date
 * is stamped with the real delivery day on completion), each with what a
 * customer e-mail needs (same shape as getOrderForCustomerEmail). Admin client
 * — the only caller is the evaluation-requests cron route. Returns null when
 * the query fails (logged), so the route can answer 500 instead of "0 to send".
 * Orders delivered back unwashed are left out: they are never evaluated.
 */
export async function getOrdersDeliveredOn(
  deliveryDate: string
): Promise<OrderForCustomerEmail[] | null> {
  const supabase = createAdminClient();

  const { data, error } = await supabase
    .from('orders')
    .select(`
      *,
      customer:customers!customer_id(
        email_preferences,
        user:users!user_id(email, full_name)
      ),
      subscription:subscriptions(frequency, status),
      cleaner:cleaners!orders_cleaner_id_fkey(display_name)
    `)
    .eq('status', 'completed')
    .eq('returned_unwashed', false)
    .eq('delivery_date', deliveryDate)
    .order('created_at', { ascending: true });

  if (error) {
    console.error('[getOrdersDeliveredOn] Error fetching orders:', error);
    return null;
  }

  return data as OrderForCustomerEmail[];
}

export interface RecentOrderAddress {
  street: string;
  postal_code: string;
  special_instructions_address: string | null;
}

/**
 * Get the address of a customer's most recently created order.
 * Used to prefill the checkout pickup step for returning customers.
 * Returns null if the customer has no orders.
 */
export async function getMostRecentOrderAddressByCustomerId(
  customerId: string
): Promise<RecentOrderAddress | null> {
  const supabase = await createAdminClient();

  const { data, error } = await supabase
    .from('orders')
    .select('street, postal_code, special_instructions_address')
    .eq('customer_id', customerId)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) {
    console.error('Error fetching most recent order address:', error);
    return null;
  }

  return data;
}

/**
 * Cancel all not-yet-picked-up orders for a subscription
 *
 * Called when a subscription is cancelled or expired to prevent future orders.
 * Only cancels orders that haven't been picked up yet — an order the cleaner
 * physically holds (picked_up onward) always completes and is charged normally.
 *
 * @param subscriptionId - The subscription ID
 * @returns Number of orders cancelled
 */
export async function cancelOrdersBySubscriptionId(
  subscriptionId: string
): Promise<number> {
  const supabase = await createAdminClient();

  console.log(`[cancelOrdersBySubscriptionId] Cancelling orders for subscription ${subscriptionId}`);

  // Cancel only orders that haven't been picked up yet
  const { data, error } = await supabase
    .from('orders')
    .update({
      status: 'cancelled' as OrderStatus,
      cancelled_at: new Date().toISOString(),
    })
    .eq('subscription_id', subscriptionId)
    .in('status', PRE_PICKUP_STATUSES)
    .select('id');

  if (error) {
    console.error('[cancelOrdersBySubscriptionId] Error cancelling orders:', error);
    return 0;
  }

  const count = data?.length || 0;
  console.log(`[cancelOrdersBySubscriptionId] Cancelled ${count} orders`);
  return count;
}

export interface UpcomingOrderAddressUpdate {
  street: string;
  postal_code: string;
  city: string;
  special_instructions_address: string | null;
  latitude: number | null;
  longitude: number | null;
}

/**
 * Copy a changed subscription address onto the subscription's not-yet-picked-up
 * orders (pending_assignment, pickup_scheduled). Orders the cleaner already
 * holds keep the address they were picked up from. Returns false on a DB error.
 */
export async function updateUpcomingOrdersAddressBySubscriptionId(
  subscriptionId: string,
  address: UpcomingOrderAddressUpdate
): Promise<boolean> {
  const supabase = await createAdminClient();

  const { error } = await supabase
    .from('orders')
    .update(address)
    .eq('subscription_id', subscriptionId)
    .in('status', PRE_PICKUP_STATUSES);

  if (error) {
    console.error('[updateUpcomingOrdersAddressBySubscriptionId] Error updating orders:', error);
    return false;
  }

  return true;
}

/**
 * Order with customer and cleaner details for the driver route.
 */
export interface DriverRouteOrder extends Order {
  customer: Customer & { user: User };
  cleaner: (Cleaner & { user: User }) | null;
}

/**
 * All orders a driver can act on "today", across every city:
 *  - pickups due:        pickup_scheduled with scheduled_date <= today (overdue included)
 *  - bags in the van:    picked_up (no date filter — they must reach a cleaner)
 *  - ready at a cleaner: ready_for_delivery — included the moment the cleaner
 *    marks it ready. delivery_date is an ESTIMATE, never a gate; collecting
 *    and delivering before the estimated date is desirable.
 *  - out for delivery:   out_for_delivery (no date filter)
 * The driver dashboard groups by city client-side.
 */
export async function getDriverRouteOrders(todayISO: string): Promise<DriverRouteOrder[]> {
  const supabase = createAdminClient();

  const { data, error } = await supabase
    .from('orders')
    .select(`
      *,
      customer:customers!customer_id(
        *,
        user:users!user_id(*)
      ),
      cleaner:cleaners!orders_cleaner_id_fkey(
        *,
        user:users(*)
      )
    `)
    .or(
      `and(status.eq.pickup_scheduled,scheduled_date.lte.${todayISO}),status.eq.picked_up,status.eq.ready_for_delivery,status.eq.out_for_delivery`
    )
    .order('scheduled_date', { ascending: true });

  if (error) {
    console.error('Error fetching driver route orders:', error);
    return [];
  }

  return data as DriverRouteOrder[];
}

/**
 * Order with customer and cleaner summary for the admin order list.
 */
export interface AdminOrderListItem extends Order {
  customer: Customer & { user: User };
  cleaner: Pick<Cleaner, 'id' | 'display_name'> | null;
}

/**
 * All orders for the admin dashboard, optionally filtered by status.
 * sort 'upcoming' = soonest pickup first (work queues);
 * sort 'newest'   = most recently created first (history views).
 */
export async function getAllOrdersWithDetails(options: {
  statuses?: OrderStatus[];
  sort: 'upcoming' | 'newest';
  limit?: number;
}): Promise<AdminOrderListItem[]> {
  const supabase = createAdminClient();

  let query = supabase
    .from('orders')
    .select(`
      *,
      customer:customers!customer_id(
        *,
        user:users!user_id(*)
      ),
      cleaner:cleaners!orders_cleaner_id_fkey(id, display_name)
    `);

  if (options.statuses && options.statuses.length > 0) {
    query = query.in('status', options.statuses);
  }

  query =
    options.sort === 'upcoming'
      ? query.order('scheduled_date', { ascending: true })
      : query.order('created_at', { ascending: false });

  const { data, error } = await query.limit(options.limit ?? 200);

  if (error || !data) {
    console.error('Error fetching admin orders:', error);
    return [];
  }

  return data as AdminOrderListItem[];
}

/**
 * Get one order with customer and cleaner summary for the admin order
 * detail page. Returns null when no order has this id.
 */
export async function getAdminOrderById(orderId: string): Promise<AdminOrderListItem | null> {
  const supabase = createAdminClient();

  const { data, error } = await supabase
    .from('orders')
    .select(`
      *,
      customer:customers!customer_id(
        *,
        user:users!user_id(*)
      ),
      cleaner:cleaners!orders_cleaner_id_fkey(id, display_name)
    `)
    .eq('id', orderId)
    .maybeSingle();

  if (error) {
    console.error('Error fetching admin order:', error);
    return null;
  }

  return data as AdminOrderListItem | null;
}

/**
 * Fields an admin may change on an order. Coordinates are only present
 * when the address changed (the action sets them after re-geocoding).
 */
export interface AdminOrderUpdate {
  scheduled_date: string;
  delivery_date: string;
  street: string;
  postal_code: string;
  latitude?: number | null;
  longitude?: number | null;
}

/**
 * Apply an admin edit to an order. The admin server action owns all
 * validation and status gating — this is a plain write.
 */
export async function updateOrderAdminFields(
  orderId: string,
  updates: AdminOrderUpdate
): Promise<Order | null> {
  const supabase = createAdminClient();

  const { data, error } = await supabase
    .from('orders')
    .update(updates)
    .eq('id', orderId)
    .select()
    .single();

  if (error) {
    console.error('Error updating order (admin):', error);
    return null;
  }

  return data;
}

/**
 * Admin price override. Writes the count and price fields of an already counted order.
 * The admin server action owns all status and
 * payment gating — this is a plain write.
 */
export async function updateOrderPricingByAdmin(
  orderId: string,
  data: UpdateLaundryDetailsData
): Promise<Order | null> {
  const supabase = createAdminClient();

  const updateData: Record<string, unknown> = {
    wash_loads: data.wash_loads,
    ironing_details: data.ironing_details,
    total_cost_ore: data.total_cost_ore,
    cleaner_payout_ore: data.cleaner_payout_ore,
    pricing_notes: data.pricing_notes || null,
    price_calculated_at: new Date().toISOString(),
  };
  if (data.promo !== undefined) {
    updateData.promo = data.promo;
  }

  const { data: updatedOrder, error } = await supabase
    .from('orders')
    .update(updateData)
    .eq('id', orderId)
    .select()
    .single();

  if (error) {
    console.error('Error updating order pricing (admin):', error);
    return null;
  }

  return updatedOrder;
}

/**
 * Write the admin's internal notes. `null` clears them. Plain write — the
 * admin server action validates the length.
 */
export async function updateOrderAdminNotes(
  orderId: string,
  notes: string | null
): Promise<Order | null> {
  const supabase = createAdminClient();

  const { data, error } = await supabase
    .from('orders')
    .update({ admin_notes: notes })
    .eq('id', orderId)
    .select()
    .single();

  if (error) {
    console.error('Error updating order admin notes:', error);
    return null;
  }

  return data;
}
