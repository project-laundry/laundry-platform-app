// Everything an admin must look at: due today, overdue, waiting, and payments
// or activations that went wrong. The one data source for the admin overview
// (app/admin/page.tsx) and the daily digest e-mail
// (app/api/cron/admin-digest/route.ts).
//
// A failed query is reported as `null`, never as an empty list: an empty list
// means "nothing to do", null means "we don't know", and they must look
// different to the admin.

import { createAdminClient } from '@/lib/supabase/admin';
import { todayInOslo } from '@/lib/utils/date';
import {
  ACTIVE_STATUSES,
  AT_CLEANER_STATUSES,
  CHARGED_STATUSES,
  DELIVERY_STATUSES,
  PRE_PICKUP_STATUSES,
  PRE_WASH_STATUSES,
} from '@/lib/utils/order-status';
import {
  STALE_PENDING_DAYS,
  hasLivePayment,
  orphanPendingCutoffIso,
  stalePendingCutoffIso,
} from '@/lib/utils/payment-status';
import type { OrderStatus, Payment, PaymentStatus, SubscriptionFrequency } from '@/types/database';
import {
  getCleanersWithoutValidEquipmentCheck,
  type AttentionEquipmentCleaner,
} from '@/lib/database/equipment-checks';

export type { AttentionEquipmentCleaner };

/** A `ready_for_delivery` order older than this is flagged as sitting too long. */
export const READY_TOO_LONG_DAYS = 2;

/**
 * An activated agreement or subscription may be seconds away from getting its
 * first order (the activation webhook creates it). Only flag "no order" after
 * this grace period.
 */
export const ACTIVATION_GRACE_MINUTES = 15;

/**
 * An order that was picked up this long ago and is still not being washed
 * (not counted, waiting for the customer, declined, or counted but not
 * started) is listed under «Hentet, ikke startet vask».
 */
export const PRE_WASH_STUCK_HOURS = 24;

/** Cap per list. The overview is a work queue, not a report. */
const LIST_LIMIT = 100;

/** Picked up and not delivered yet. */
const PICKED_UP_NOT_DELIVERED: OrderStatus[] = [...AT_CLEANER_STATUSES, ...DELIVERY_STATUSES];

const CUSTOMER_NAME_SELECT = 'customer:customers!customer_id(user:users!user_id(full_name))';

const ORDER_SELECT = `
  id, order_number, status, scheduled_date, delivery_date, city, created_at, picked_up_at, ready_for_delivery_at,
  ${CUSTOMER_NAME_SELECT},
  cleaner:cleaners!orders_cleaner_id_fkey(id, display_name)
`;

const PAYMENT_SELECT = `
  id, status, amount_ore, provider_reference, failure_reason, created_at,
  ${CUSTOMER_NAME_SELECT},
  order:orders!order_id(id, order_number)
`;

// A cancelled payment row plus every payment of its order: the row is only a
// problem while nothing else has paid (or is paying) for that order.
const CANCELLED_PAYMENT_SELECT = `
  id, status, amount_ore, provider_reference, failure_reason, created_at,
  ${CUSTOMER_NAME_SELECT},
  order:orders!order_id(id, order_number, total_cost_ore, payments(status, provider_reference, created_at))
`;

// `payments(id)` is only there for the `.is('payments', null)` filter (orders
// with no payment row at all).
const UNCHARGED_ORDER_SELECT = `
  id, order_number, status, total_cost_ore, ready_for_delivery_at, created_at,
  ${CUSTOMER_NAME_SELECT},
  payments(id)
`;

export interface AttentionOrder {
  id: string;
  order_number: string;
  status: OrderStatus;
  scheduled_date: string;
  delivery_date: string;
  city: string;
  created_at: string;
  picked_up_at: string | null;
  ready_for_delivery_at: string | null;
  customer: { user: { full_name: string } };
  cleaner: { id: string; display_name: string } | null;
}

export interface AttentionPayment {
  id: string;
  status: PaymentStatus;
  amount_ore: number;
  provider_reference: string | null;
  failure_reason: string | null;
  created_at: string;
  customer: { user: { full_name: string } };
  order: { id: string; order_number: string } | null;
}

/** What the cancelled-payments query returns; reduced to AttentionPayment before it leaves this file. */
interface CancelledPaymentRow extends Omit<AttentionPayment, 'order'> {
  order: {
    id: string;
    order_number: string;
    total_cost_ore: number | null;
    payments: Pick<Payment, 'status' | 'provider_reference' | 'created_at'>[];
  } | null;
}

/**
 * A priced order (ready for delivery or later) that has no payment row at
 * all: the charge could not be started.
 */
export interface AttentionUnchargedOrder {
  id: string;
  order_number: string;
  status: OrderStatus;
  total_cost_ore: number;
  ready_for_delivery_at: string | null;
  created_at: string;
  customer: { user: { full_name: string } };
}

/** What the uncharged-orders query returns; reduced to AttentionUnchargedOrder before it leaves this file. */
interface UnchargedOrderRow extends AttentionUnchargedOrder {
  /** Payment rows of the order (filtered to "none" in the query). */
  payments: { id: string }[];
}

export interface AttentionSubscription {
  id: string;
  customer_id: string;
  frequency: SubscriptionFrequency;
  started_at: string | null;
  customer: { user: { full_name: string } };
  /** Non-terminal orders of the subscription (filtered in the query); empty = the problem. */
  orders: { id: string }[];
}

export interface AttentionAgreement {
  id: string;
  customer_id: string;
  provider_agreement_id: string;
  activated_at: string | null;
  customer: { user: { full_name: string } };
  /** Orders carrying this payment_agreement_id; empty = the problem. */
  orders: { id: string }[];
}

/** Every list is `null` when its query failed. */
export interface AdminAttention {
  /** YYYY-MM-DD in Europe/Oslo that "today" means below. */
  today: string;
  pickupsToday: AttentionOrder[] | null;
  deliveriesToday: AttentionOrder[] | null;
  overduePickups: AttentionOrder[] | null;
  readyTooLong: AttentionOrder[] | null;
  /** Picked up more than PRE_WASH_STUCK_HOURS ago and the wash is not started. */
  preWashStuck: AttentionOrder[] | null;
  pendingAssignment: AttentionOrder[] | null;
  /** Failed, orphan pending and stale pending rows, plus cancelled charges that left their order unpaid. */
  paymentsToFollowUp: AttentionPayment[] | null;
  /** Priced orders nobody has charged yet — an admin must press «Belast på nytt». */
  ordersNotCharged: AttentionUnchargedOrder[] | null;
  subscriptionsWithoutOrder: AttentionSubscription[] | null;
  agreementsWithoutOrder: AttentionAgreement[] | null;
  /** Approved cleaners without a valid equipment check who accept orders or hold active ones. */
  cleanersWithoutEquipmentCheck: AttentionEquipmentCleaner[] | null;
}

function rows<T>(result: { data: unknown; error: unknown }, label: string): T[] | null {
  if (result.error) {
    console.error(`[Admin Attention] ${label} query failed:`, result.error);
    return null;
  }
  return (result.data ?? []) as T[];
}

/**
 * Why a payment is in the follow-up list, in Norwegian. Shared by the
 * overview row and the digest line.
 */
export function paymentIssueLabel(
  payment: Pick<AttentionPayment, 'status' | 'provider_reference' | 'failure_reason'>
): string {
  if (payment.status === 'failed') {
    return payment.failure_reason ? `Feilet: ${payment.failure_reason}` : 'Feilet';
  }
  if (payment.status === 'cancelled') {
    return 'Kansellert hos Vipps – ordren er ikke betalt';
  }
  if (payment.provider_reference === null) {
    return 'Belastningen ble aldri opprettet hos Vipps';
  }
  return `Venter på Vipps i over ${STALE_PENDING_DAYS} dager`;
}

/**
 * Why an order is in the "not charged" list, in Norwegian. Shared by the
 * overview row and the digest line.
 */
export const UNCHARGED_ORDER_LABEL = 'Ikke belastet – trykk «Belast på nytt»';

/**
 * Cancelled charges that left their order unpaid: the order has a price above
 * 0, no live payment (hasLivePayment: nothing captured, refunded, reserved or
 * in flight) and the cancelled row is the order's newest payment. When a newer
 * failed or orphan row exists, that row is already in the follow-up list, so
 * the cancelled one is left out instead of listing the order twice.
 */
function unpaidAfterCancelledCharge(cancelled: CancelledPaymentRow[], now: Date): AttentionPayment[] {
  return cancelled
    .filter((payment) => {
      const order = payment.order;
      if (!order || order.total_cost_ore === null || order.total_cost_ore <= 0) return false;
      if (hasLivePayment(order.payments, now)) return false;
      const createdAt = new Date(payment.created_at).getTime();
      return order.payments.every((other) => new Date(other.created_at).getTime() <= createdAt);
    })
    .map((payment) => ({
      id: payment.id,
      status: payment.status,
      amount_ore: payment.amount_ore,
      provider_reference: payment.provider_reference,
      failure_reason: payment.failure_reason,
      created_at: payment.created_at,
      customer: payment.customer,
      order: payment.order ? { id: payment.order.id, order_number: payment.order.order_number } : null,
    }));
}

/**
 * Runs the eleven queries (and the equipment check list) in parallel. The order of the array below is fixed
 * and the unit test depends on it (it feeds results back in this order).
 */
export async function getAdminAttention(now: Date = new Date()): Promise<AdminAttention> {
  const supabase = createAdminClient();
  const today = todayInOslo(now);
  const readyCutoff = new Date(now.getTime() - READY_TOO_LONG_DAYS * 86_400_000).toISOString();
  const activationCutoff = new Date(
    now.getTime() - ACTIVATION_GRACE_MINUTES * 60_000
  ).toISOString();
  const preWashCutoff = new Date(now.getTime() - PRE_WASH_STUCK_HOURS * 3_600_000).toISOString();

  const [
    pickupsToday,
    deliveriesToday,
    overduePickups,
    readyTooLong,
    pendingAssignment,
    payments,
    subscriptions,
    agreements,
    cancelledPayments,
    unchargedOrders,
    preWashStuck,
    cleanersWithoutEquipmentCheck,
  ] = await Promise.all([
    // 1. Pickups due today, not yet picked up.
    supabase
      .from('orders')
      .select(ORDER_SELECT)
      .in('status', PRE_PICKUP_STATUSES)
      .eq('scheduled_date', today)
      .order('order_number', { ascending: true })
      .limit(LIST_LIMIT),
    // 2. Estimated deliveries today (informational — delivery_date is an estimate).
    supabase
      .from('orders')
      .select(ORDER_SELECT)
      .in('status', PICKED_UP_NOT_DELIVERED)
      .eq('delivery_date', today)
      .order('order_number', { ascending: true })
      .limit(LIST_LIMIT),
    // 3. Pickup date passed, still not picked up.
    supabase
      .from('orders')
      .select(ORDER_SELECT)
      .in('status', PRE_PICKUP_STATUSES)
      .lt('scheduled_date', today)
      .order('scheduled_date', { ascending: true })
      .limit(LIST_LIMIT),
    // 4. Ready for delivery for more than READY_TOO_LONG_DAYS (updated_at when
    //    the status timestamp is missing).
    supabase
      .from('orders')
      .select(ORDER_SELECT)
      .eq('status', 'ready_for_delivery')
      .or(
        `ready_for_delivery_at.lt.${readyCutoff},and(ready_for_delivery_at.is.null,updated_at.lt.${readyCutoff})`
      )
      .order('ready_for_delivery_at', { ascending: true, nullsFirst: true })
      .limit(LIST_LIMIT),
    // 5. Waiting for a cleaner, soonest pickup first.
    supabase
      .from('orders')
      .select(ORDER_SELECT)
      .eq('status', 'pending_assignment')
      .order('scheduled_date', { ascending: true })
      .limit(LIST_LIMIT),
    // 6. Failed, orphan pending (same rule as lib/database/payments.ts) and
    //    stale pending (charge id but no webhook for STALE_PENDING_DAYS).
    supabase
      .from('payments')
      .select(PAYMENT_SELECT)
      .or(
        `status.eq.failed,and(status.eq.pending,provider_reference.is.null,created_at.lt.${orphanPendingCutoffIso(now)}),and(status.eq.pending,provider_reference.not.is.null,created_at.lt.${stalePendingCutoffIso(now)})`
      )
      .order('created_at', { ascending: false })
      .limit(LIST_LIMIT),
    // 7. Active recurring subscriptions; the embedded orders are reduced to
    //    non-terminal ones, so an empty array means the rolling window failed.
    supabase
      .from('subscriptions')
      .select(`id, customer_id, frequency, started_at, ${CUSTOMER_NAME_SELECT}, orders!subscription_id(id)`)
      .eq('status', 'active')
      .neq('frequency', 'on_demand')
      .lt('started_at', activationCutoff)
      .in('orders.status', ACTIVE_STATUSES)
      .limit(LIST_LIMIT),
    // 8. Active agreements whose first order was never created.
    supabase
      .from('payment_agreements')
      .select(`id, customer_id, provider_agreement_id, activated_at, ${CUSTOMER_NAME_SELECT}, orders!payment_agreement_id(id)`)
      .eq('status', 'active')
      .lt('activated_at', activationCutoff)
      .limit(LIST_LIMIT),
    // 9. Cancelled charges (the customer stopped the agreement in Vipps before
    //    the money was drawn). Reduced below to the ones whose order is unpaid.
    supabase
      .from('payments')
      .select(CANCELLED_PAYMENT_SELECT)
      .eq('status', 'cancelled')
      .order('created_at', { ascending: false })
      .limit(LIST_LIMIT),
    // 10. Priced orders with no payment row at all: the charge was never
    //     created, so nothing in query 6 or 9 can show them.
    supabase
      .from('orders')
      .select(UNCHARGED_ORDER_SELECT)
      .in('status', CHARGED_STATUSES)
      .gt('total_cost_ore', 0)
      .is('payments', null)
      .order('ready_for_delivery_at', { ascending: true, nullsFirst: true })
      .limit(LIST_LIMIT),
    // 11. Picked up more than PRE_WASH_STUCK_HOURS ago, wash not started.
    supabase
      .from('orders')
      .select(ORDER_SELECT)
      .in('status', PRE_WASH_STATUSES)
      .lt('picked_up_at', preWashCutoff)
      .order('picked_up_at', { ascending: true })
      .limit(LIST_LIMIT),
    // 12. Not a query of this file: lib/database/equipment-checks.ts reads the
    //     cleaners, their newest checks and their active orders.
    getCleanersWithoutValidEquipmentCheck(now),
  ]);

  const subscriptionRows = rows<AttentionSubscription>(subscriptions, 'subscriptions');
  const agreementRows = rows<AttentionAgreement>(agreements, 'payment agreements');
  const paymentRows = rows<AttentionPayment>(payments, 'payments');
  const cancelledRows = rows<CancelledPaymentRow>(cancelledPayments, 'cancelled payments');
  const unchargedRows = rows<UnchargedOrderRow>(unchargedOrders, 'uncharged orders');

  return {
    today,
    pickupsToday: rows<AttentionOrder>(pickupsToday, 'pickups today'),
    deliveriesToday: rows<AttentionOrder>(deliveriesToday, 'deliveries today'),
    overduePickups: rows<AttentionOrder>(overduePickups, 'overdue pickups'),
    readyTooLong: rows<AttentionOrder>(readyTooLong, 'ready too long'),
    preWashStuck: rows<AttentionOrder>(preWashStuck, 'pre-wash stuck'),
    pendingAssignment: rows<AttentionOrder>(pendingAssignment, 'pending assignment'),
    paymentsToFollowUp:
      paymentRows === null || cancelledRows === null
        ? null
        : [...paymentRows, ...unpaidAfterCancelledCharge(cancelledRows, now)].sort(
            (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
          ),
    // The query already asks for orders without payments; the filter keeps the
    // list right even if that embedded filter is ever ignored.
    ordersNotCharged:
      unchargedRows === null
        ? null
        : unchargedRows
            .filter((order) => order.payments.length === 0)
            .map((order) => ({
              id: order.id,
              order_number: order.order_number,
              status: order.status,
              total_cost_ore: order.total_cost_ore,
              ready_for_delivery_at: order.ready_for_delivery_at,
              created_at: order.created_at,
              customer: order.customer,
            })),
    subscriptionsWithoutOrder:
      subscriptionRows === null ? null : subscriptionRows.filter((s) => s.orders.length === 0),
    agreementsWithoutOrder:
      agreementRows === null ? null : agreementRows.filter((a) => a.orders.length === 0),
    cleanersWithoutEquipmentCheck,
  };
}
