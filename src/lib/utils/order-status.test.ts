import { describe, it, expect } from 'vitest';
import type { OrderStatus } from '@/types/database';
import {
  ACTIVE_STATUSES,
  ADMIN_COUNT_STATUSES,
  DELIVERY_DATE_EDITABLE_STATUSES,
  ADMIN_PRICEABLE_STATUSES,
  AT_CLEANER_STATUSES,
  CHARGED_STATUSES,
  CLEANER_COUNT_STATUSES,
  CUSTOMER_PROGRESS_STEPS,
  DELIVERY_STATUSES,
  ORDER_STATUS_LABELS,
  ORDER_STATUS_SEQUENCE,
  ORDER_STATUS_VARIANT,
  PRE_PICKUP_STATUSES,
  PRE_WASH_STATUSES,
  TERMINAL_STATUSES,
  WASHING_STATUSES,
  customerProgressStatus,
  getOrderStatusLabel,
  getOrderStatusStep,
  getOrderStatusVariant,
  isOrderCompleted,
  isOrderActive,
} from './order-status';

const ALL_STATUSES: OrderStatus[] = [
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
  'cancelled',
];

describe('order status labels & variants', () => {
  it('has a non-empty label for every status', () => {
    for (const status of ALL_STATUSES) {
      expect(getOrderStatusLabel(status)).toBe(ORDER_STATUS_LABELS[status]);
      expect(getOrderStatusLabel(status).length).toBeGreaterThan(0);
    }
  });

  it('has a variant for every status', () => {
    for (const status of ALL_STATUSES) {
      expect(getOrderStatusVariant(status)).toBe(ORDER_STATUS_VARIANT[status]);
    }
  });
});

describe('isOrderCompleted / isOrderActive', () => {
  it('treats completed and cancelled as completed', () => {
    expect(isOrderCompleted('completed')).toBe(true);
    expect(isOrderCompleted('cancelled')).toBe(true);
    expect(isOrderCompleted('in_cleaning')).toBe(false);
  });

  it('treats every non-terminal status as active', () => {
    expect(isOrderActive('pending_assignment')).toBe(true);
    expect(isOrderActive('completed')).toBe(false);
    expect(isOrderActive('cancelled')).toBe(false);
  });
});

describe('wash flow labels', () => {
  it('names the four new statuses', () => {
    expect(getOrderStatusLabel('awaiting_price_approval')).toBe('Venter på prisgodkjenning');
    expect(getOrderStatusLabel('price_declined')).toBe('Pris avslått');
    expect(getOrderStatusLabel('ready_to_wash')).toBe('Klar til vask');
    expect(getOrderStatusLabel('in_ironing')).toBe('Strykes');
    expect(getOrderStatusVariant('awaiting_price_approval')).toBe('warning');
    expect(getOrderStatusVariant('price_declined')).toBe('warning');
    expect(getOrderStatusVariant('ready_to_wash')).toBe('info');
    expect(getOrderStatusVariant('in_ironing')).toBe('info');
    expect(getOrderStatusLabel('in_drying')).toBe('Tørkes');
    expect(getOrderStatusVariant('in_drying')).toBe('info');
  });
});

describe('ORDER_STATUS_SEQUENCE', () => {
  it('holds every status except cancelled, once', () => {
    expect([...ORDER_STATUS_SEQUENCE].sort()).toEqual(
      ALL_STATUSES.filter((status) => status !== 'cancelled').sort()
    );
    expect(getOrderStatusStep('cancelled')).toBe(-1);
  });

  it('keeps every new status after picked_up and before ready_for_delivery', () => {
    for (const status of ['awaiting_price_approval', 'price_declined', 'ready_to_wash', 'in_drying', 'in_ironing'] as const) {
      expect(getOrderStatusStep(status)).toBeGreaterThan(getOrderStatusStep('picked_up'));
      expect(getOrderStatusStep(status)).toBeLessThan(getOrderStatusStep('ready_for_delivery'));
    }
    expect(getOrderStatusStep('ready_to_wash')).toBeLessThan(getOrderStatusStep('in_cleaning'));
    expect(getOrderStatusStep('in_cleaning')).toBeLessThan(getOrderStatusStep('in_drying'));
    expect(getOrderStatusStep('in_drying')).toBeLessThan(getOrderStatusStep('in_ironing'));
  });
});

describe('status groups', () => {
  it('lists the statuses of each group', () => {
    expect(PRE_PICKUP_STATUSES).toEqual(['pending_assignment', 'pickup_scheduled']);
    expect(PRE_WASH_STATUSES).toEqual([
      'picked_up',
      'awaiting_price_approval',
      'price_declined',
      'ready_to_wash',
    ]);
    expect(WASHING_STATUSES).toEqual(['in_cleaning', 'in_drying', 'in_ironing']);
    expect(AT_CLEANER_STATUSES).toEqual([...PRE_WASH_STATUSES, ...WASHING_STATUSES]);
    expect(DELIVERY_STATUSES).toEqual(['ready_for_delivery', 'out_for_delivery']);
    expect(CHARGED_STATUSES).toEqual(['ready_for_delivery', 'out_for_delivery', 'completed']);
    expect(TERMINAL_STATUSES).toEqual(['completed', 'cancelled']);
    expect(ADMIN_PRICEABLE_STATUSES).toEqual([
      'ready_to_wash',
      'in_cleaning',
      'in_drying',
      'in_ironing',
      'ready_for_delivery',
    ]);
  });

  it('puts every status in exactly one of: before pickup, at the cleaner, delivery, terminal', () => {
    const all = [
      ...PRE_PICKUP_STATUSES,
      ...AT_CLEANER_STATUSES,
      ...DELIVERY_STATUSES,
      ...TERMINAL_STATUSES,
    ];
    expect([...all].sort()).toEqual([...ALL_STATUSES].sort());
  });

  it('counts every non-terminal status as active, in lifecycle order', () => {
    expect(ACTIVE_STATUSES).toEqual(ORDER_STATUS_SEQUENCE.filter((status) => status !== 'completed'));
    for (const status of ACTIVE_STATUSES) {
      expect(isOrderActive(status)).toBe(true);
    }
  });
});

describe('customer progress bar', () => {
  it('has six segments', () => {
    expect(CUSTOMER_PROGRESS_STEPS).toEqual([
      'pending_assignment',
      'pickup_scheduled',
      'picked_up',
      'in_cleaning',
      'ready_for_delivery',
      'completed',
    ]);
  });

  it('maps every status onto a segment, and cancelled onto none', () => {
    expect(customerProgressStatus('picked_up')).toBe('picked_up');
    expect(customerProgressStatus('awaiting_price_approval')).toBe('picked_up');
    expect(customerProgressStatus('price_declined')).toBe('picked_up');
    expect(customerProgressStatus('ready_to_wash')).toBe('picked_up');
    expect(customerProgressStatus('in_cleaning')).toBe('in_cleaning');
    expect(customerProgressStatus('in_drying')).toBe('in_cleaning');
    expect(customerProgressStatus('in_ironing')).toBe('in_cleaning');
    expect(customerProgressStatus('out_for_delivery')).toBe('ready_for_delivery');
    expect(customerProgressStatus('cancelled')).toBeNull();
    for (const status of ALL_STATUSES) {
      const segment = customerProgressStatus(status);
      if (status !== 'cancelled') {
        expect(CUSTOMER_PROGRESS_STEPS).toContain(segment);
      }
    }
  });
});

describe('wash count statuses', () => {
  it('lets the cleaner count after pickup and after a decline, never while the price waits', () => {
    expect(CLEANER_COUNT_STATUSES).toEqual(['picked_up', 'price_declined']);
    expect(CLEANER_COUNT_STATUSES).not.toContain('awaiting_price_approval');
  });

  it('lets an admin count in all three statuses before the wash', () => {
    expect(ADMIN_COUNT_STATUSES).toEqual(['picked_up', 'awaiting_price_approval', 'price_declined']);
  });
});

describe('DELIVERY_DATE_EDITABLE_STATUSES', () => {
  it('is every status at the cleaner plus ready_for_delivery', () => {
    expect(DELIVERY_DATE_EDITABLE_STATUSES).toEqual([...AT_CLEANER_STATUSES, 'ready_for_delivery']);
  });

  it('excludes the statuses before pickup, the driver leg and the terminal ones', () => {
    for (const status of ['pending_assignment', 'pickup_scheduled', 'out_for_delivery', 'completed', 'cancelled'] as const) {
      expect(DELIVERY_DATE_EDITABLE_STATUSES).not.toContain(status);
    }
  });
});
