// order_events — the order feed. Service role only (the table has RLS with no
// policies). status_changed rows are written by the database trigger; this
// module writes the application events and reads the feed.

import { createAdminClient } from '@/lib/supabase/admin';
import type { NewOrderEvent, OrderEvent } from '@/lib/config/order-events';

/**
 * Stores one application event. NEVER throws: a lost event must never fail a
 * server action. Returns the stored row, or null when the write failed (logged).
 */
export async function addOrderEvent(event: NewOrderEvent): Promise<OrderEvent | null> {
  try {
    const { data, error } = await createAdminClient()
      .from('order_events')
      .insert({
        order_id: event.order_id,
        type: event.type,
        actor_role: event.actor_role,
        actor_user_id: event.actor_user_id,
        data: event.data,
      })
      .select()
      .single();

    if (error || !data) {
      console.error(`[addOrderEvent] ${event.type} for order ${event.order_id} was not stored:`, error);
      return null;
    }
    return data as OrderEvent;
  } catch (error) {
    console.error(`[addOrderEvent] ${event.type} for order ${event.order_id} threw:`, error);
    return null;
  }
}

/**
 * The feed of one order, oldest first. Null when the read failed (logged) —
 * the page then shows an error line, never an empty feed.
 */
export async function getOrderEvents(orderId: string): Promise<OrderEvent[] | null> {
  try {
    const { data, error } = await createAdminClient()
      .from('order_events')
      .select('*')
      .eq('order_id', orderId)
      .order('created_at', { ascending: true });

    if (error || !data) {
      console.error(`[getOrderEvents] Events of order ${orderId} could not be read:`, error);
      return null;
    }
    return data as OrderEvent[];
  } catch (error) {
    console.error(`[getOrderEvents] Events of order ${orderId} threw:`, error);
    return null;
  }
}
