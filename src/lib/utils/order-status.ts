import type { OrderStatus } from '@/types/database';

type BadgeVariant =
  | 'default'
  | 'secondary'
  | 'outline'
  | 'destructive'
  | 'success'
  | 'info'
  | 'warning'
  | 'neutral';

/**
 * Norwegian labels for order statuses
 */
export const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  pending_assignment: 'Venter på tildeling',
  pickup_scheduled: 'Planlagt henting',
  picked_up: 'Hentet',
  awaiting_price_approval: 'Venter på prisgodkjenning',
  price_declined: 'Pris avslått',
  ready_to_wash: 'Klar til vask',
  in_cleaning: 'Vaskes',
  in_drying: 'Tørkes',
  in_ironing: 'Strykes',
  ready_for_delivery: 'Klar for levering',
  out_for_delivery: 'Leveres',
  completed: 'Fullført',
  cancelled: 'Kansellert',
};

/**
 * Badge variants for order statuses
 */
export const ORDER_STATUS_VARIANT: Record<OrderStatus, BadgeVariant> = {
  pending_assignment: 'warning',
  pickup_scheduled: 'info',
  picked_up: 'info',
  awaiting_price_approval: 'warning',
  price_declined: 'warning',
  ready_to_wash: 'info',
  in_cleaning: 'info',
  in_drying: 'info',
  in_ironing: 'info',
  ready_for_delivery: 'info',
  out_for_delivery: 'info',
  completed: 'success',
  cancelled: 'destructive',
};

/**
 * Get display label for order status
 */
export function getOrderStatusLabel(status: OrderStatus): string {
  return ORDER_STATUS_LABELS[status];
}

/**
 * Get badge variant for order status
 */
export function getOrderStatusVariant(status: OrderStatus): BadgeVariant {
  return ORDER_STATUS_VARIANT[status];
}

/**
 * The order lifecycle in sequence (cancelled excluded — it is a terminal
 * side-exit, not a step).
 */
export const ORDER_STATUS_SEQUENCE: OrderStatus[] = [
  'pending_assignment',
  'pickup_scheduled',
  'picked_up',
  'awaiting_price_approval',
  'price_declined',
  'ready_to_wash',
  'in_cleaning',
  'in_drying',
  'in_ironing',
  'ready_for_delivery',
  'out_for_delivery',
  'completed',
];

/**
 * Get the 0-based step index of a status in the lifecycle (-1 for cancelled)
 */
export function getOrderStatusStep(status: OrderStatus): number {
  return ORDER_STATUS_SEQUENCE.indexOf(status);
}

// ─── Status groups ──────────────────────────────────────────────────────────
// The ONE place a list of statuses is written. Every "is the order in one of
// these statuses" check and every `.in('status', …)` query uses a group from
// here — never a list typed out where it is used.

/** Not picked up yet: the customer can still edit, move and cancel. */
export const PRE_PICKUP_STATUSES: readonly OrderStatus[] = ['pending_assignment', 'pickup_scheduled'];

/** At the cleaner, the wash is not started. */
export const PRE_WASH_STATUSES: readonly OrderStatus[] = [
  'picked_up',
  'awaiting_price_approval',
  'price_declined',
  'ready_to_wash',
];

/** Being washed, dried or ironed. */
export const WASHING_STATUSES: readonly OrderStatus[] = ['in_cleaning', 'in_drying', 'in_ironing'];

/** Everything between pickup and "ready for delivery". */
export const AT_CLEANER_STATUSES: readonly OrderStatus[] = [...PRE_WASH_STATUSES, ...WASHING_STATUSES];

/** Finished at the cleaner, not delivered yet. */
export const DELIVERY_STATUSES: readonly OrderStatus[] = ['ready_for_delivery', 'out_for_delivery'];

/** The customer has been — or should have been — charged: the charge is created at "ready". */
export const CHARGED_STATUSES: readonly OrderStatus[] = [
  'ready_for_delivery',
  'out_for_delivery',
  'completed',
];

export const TERMINAL_STATUSES: readonly OrderStatus[] = ['completed', 'cancelled'];

/** Every status that is not terminal, in lifecycle order. */
export const ACTIVE_STATUSES: readonly OrderStatus[] = ORDER_STATUS_SEQUENCE.filter(
  (status) => !TERMINAL_STATUSES.includes(status)
);

/** Statuses in which an admin may override the price (while nothing is charged). */
export const ADMIN_PRICEABLE_STATUSES: readonly OrderStatus[] = [
  'ready_to_wash',
  'in_cleaning',
  'in_drying',
  'in_ironing',
  'ready_for_delivery',
];

/** From pickup until delivery: the cleaner may set a new estimated delivery date. */
export const DELIVERY_DATE_EDITABLE_STATUSES: readonly OrderStatus[] = [
  ...AT_CLEANER_STATUSES,
  'ready_for_delivery',
];

/**
 * Statuses in which the cleaner may send the wash count: right after pickup,
 * and again after the customer declined the price with a message. NOT while
 * the price waits for the customer.
 */
export const CLEANER_COUNT_STATUSES: readonly OrderStatus[] = ['picked_up', 'price_declined'];

/** Statuses in which an admin may send the wash count on the cleaner's behalf. */
export const ADMIN_COUNT_STATUSES: readonly OrderStatus[] = [
  'picked_up',
  'awaiting_price_approval',
  'price_declined',
];

/** The six segments of the customer progress bar. */
export const CUSTOMER_PROGRESS_STEPS: readonly OrderStatus[] = [
  'pending_assignment',
  'pickup_scheduled',
  'picked_up',
  'in_cleaning',
  'ready_for_delivery',
  'completed',
];

/**
 * The progress-bar segment a status belongs to, or null for a cancelled
 * order (it has no bar). The label under the bar stays the real status label.
 */
export function customerProgressStatus(status: OrderStatus): OrderStatus | null {
  switch (status) {
    case 'awaiting_price_approval':
    case 'price_declined':
    case 'ready_to_wash':
      return 'picked_up';
    case 'in_drying':
    case 'in_ironing':
      return 'in_cleaning';
    case 'out_for_delivery':
      return 'ready_for_delivery';
    case 'cancelled':
      return null;
    default:
      return status;
  }
}

/**
 * Check if order is completed (completed or cancelled)
 */
export function isOrderCompleted(status: OrderStatus): boolean {
  return status === 'completed' || status === 'cancelled';
}

/**
 * Check if order is active (not completed or cancelled)
 */
export function isOrderActive(status: OrderStatus): boolean {
  return !isOrderCompleted(status);
}
