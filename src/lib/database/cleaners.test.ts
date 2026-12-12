import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { Mock } from 'vitest';

vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: vi.fn() }));
vi.mock('@/lib/database/equipment-checks', () => ({ getLatestEquipmentChecks: vi.fn() }));

import { createAdminClient } from '@/lib/supabase/admin';
import { getLatestEquipmentChecks } from '@/lib/database/equipment-checks';
import {
  canCleanerTakeNewOrders,
  getAvailableCleanersForCity,
  rejectCleaner,
  setCleanerVerificationStatus,
} from './cleaners';
import type { Cleaner } from '@/types/database';

const m = (fn: unknown) => fn as Mock;

describe('setCleanerVerificationStatus / rejectCleaner', () => {
  const single = vi.fn();
  const select = vi.fn(() => ({ single }));
  const eq = vi.fn(() => ({ select }));
  const update = vi.fn(() => ({ eq }));

  beforeEach(() => {
    vi.clearAllMocks();
    single.mockResolvedValue({ data: { id: 'cl-1' }, error: null });
    m(createAdminClient).mockReturnValue({ from: vi.fn(() => ({ update })) });
  });

  it('approving clears suspension and rejection together', async () => {
    const result = await setCleanerVerificationStatus('cl-1', 'approved');

    expect(update).toHaveBeenCalledWith({
      verification_status: 'approved',
      approved_at: expect.any(String),
      suspended_at: null,
      rejected_at: null,
      rejection_reason: null,
    });
    expect(eq).toHaveBeenCalledWith('id', 'cl-1');
    expect(result).toEqual({ id: 'cl-1' });
  });

  it('suspending only stamps suspended_at', async () => {
    await setCleanerVerificationStatus('cl-1', 'suspended');

    expect(update).toHaveBeenCalledWith({
      verification_status: 'suspended',
      suspended_at: expect.any(String),
    });
  });

  it('rejecting stores the reason and rejected_at', async () => {
    const result = await rejectCleaner('cl-1', 'Dekker ikke området');

    expect(update).toHaveBeenCalledWith({
      verification_status: 'rejected',
      rejected_at: expect.any(String),
      rejection_reason: 'Dekker ikke området',
    });
    expect(eq).toHaveBeenCalledWith('id', 'cl-1');
    expect(result).toEqual({ id: 'cl-1' });
  });

  it('returns null when the update errors', async () => {
    single.mockResolvedValue({ data: null, error: { message: 'boom' } });

    expect(await rejectCleaner('cl-1', 'x')).toBeNull();
    expect(await setCleanerVerificationStatus('cl-1', 'approved')).toBeNull();
  });
});

describe('getAvailableCleanersForCity — equipment check gate', () => {
  const ilike = vi.fn();
  const chain: Record<string, unknown> = { ilike };
  chain.select = vi.fn(() => chain);
  chain.eq = vi.fn(() => chain);

  const fresh = () => ({
    submitted_at: new Date().toISOString(),
    rejected_at: null,
    rejection_reason: null,
  });
  const row = (id: string) => ({ id, approved_at: null, machine_photo_path: null });

  beforeEach(() => {
    vi.clearAllMocks();
    m(createAdminClient).mockReturnValue({ from: vi.fn(() => chain) });
    ilike.mockResolvedValue({ data: [row('a'), row('b')], error: null });
  });

  it('returns only the cleaners with a valid equipment check', async () => {
    m(getLatestEquipmentChecks).mockResolvedValue(new Map([['a', fresh()]]));

    const result = await getAvailableCleanersForCity('Bergen');

    expect(getLatestEquipmentChecks).toHaveBeenCalledWith(['a', 'b']);
    expect(result.map((c) => c.id)).toEqual(['a']);
  });

  it('returns nobody when the checks cannot be read', async () => {
    m(getLatestEquipmentChecks).mockResolvedValue(null);

    expect(await getAvailableCleanersForCity('Bergen')).toEqual([]);
  });
});

describe('canCleanerTakeNewOrders', () => {
  const fresh = () => ({
    submitted_at: new Date().toISOString(),
    rejected_at: null,
    rejection_reason: null,
  });
  const cleanerRow = (overrides: Partial<Cleaner> = {}) =>
    ({
      id: 'a',
      verification_status: 'approved',
      is_accepting_orders: true,
      approved_at: null,
      machine_photo_path: null,
      ...overrides,
    }) as unknown as Cleaner;

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('is true for an approved cleaner who accepts orders and has a valid check', async () => {
    m(getLatestEquipmentChecks).mockResolvedValue(new Map([['a', fresh()]]));

    expect(await canCleanerTakeNewOrders(cleanerRow())).toBe(true);
  });

  it('is false without a valid equipment check, and when the checks cannot be read', async () => {
    m(getLatestEquipmentChecks).mockResolvedValue(new Map());
    expect(await canCleanerTakeNewOrders(cleanerRow())).toBe(false);

    m(getLatestEquipmentChecks).mockResolvedValue(null);
    expect(await canCleanerTakeNewOrders(cleanerRow())).toBe(false);
  });

  it('is false for a paused or unapproved cleaner without reading the checks', async () => {
    expect(await canCleanerTakeNewOrders(cleanerRow({ is_accepting_orders: false }))).toBe(false);
    expect(await canCleanerTakeNewOrders(cleanerRow({ verification_status: 'suspended' }))).toBe(false);
    expect(getLatestEquipmentChecks).not.toHaveBeenCalled();
  });
});
