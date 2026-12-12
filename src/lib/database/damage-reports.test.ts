import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { Mock } from 'vitest';

vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: vi.fn() }));
vi.mock('@/lib/storage/damage-photos', () => ({ signDamagePhotoUrls: vi.fn() }));

import { createAdminClient } from '@/lib/supabase/admin';
import { signDamagePhotoUrls } from '@/lib/storage/damage-photos';
import { createDamageReport, getDamageReports, getDamageReportViews } from './damage-reports';

const m = (fn: unknown) => fn as Mock;

vi.spyOn(console, 'error').mockImplementation(() => {});

const ROWS = [
  {
    id: 'rep-1',
    order_id: 'ord-1',
    photo_path: 'ord-1/rep-1.jpg',
    note: 'Hull i ermet',
    created_at: '2026-12-12T10:00:00.000Z',
  },
  {
    id: 'rep-2',
    order_id: 'ord-1',
    photo_path: 'ord-1/rep-2.jpg',
    note: null,
    created_at: '2026-12-12T10:05:00.000Z',
  },
];

describe('getDamageReports / getDamageReportViews', () => {
  // from('order_damage_reports').select('*').eq('order_id', id).order('created_at', { ascending: true })
  const order = vi.fn();
  const eq = vi.fn(() => ({ order }));
  const select = vi.fn(() => ({ eq }));
  const from = vi.fn(() => ({ select }));

  beforeEach(() => {
    vi.clearAllMocks();
    m(createAdminClient).mockReturnValue({ from });
    order.mockResolvedValue({ data: ROWS, error: null });
    m(signDamagePhotoUrls).mockResolvedValue({ 'ord-1/rep-1.jpg': 'https://signed/rep-1' });
  });

  it('reads the reports of one order, oldest first', async () => {
    await expect(getDamageReports('ord-1')).resolves.toEqual(ROWS);

    expect(from).toHaveBeenCalledWith('order_damage_reports');
    expect(eq).toHaveBeenCalledWith('order_id', 'ord-1');
    expect(order).toHaveBeenCalledWith('created_at', { ascending: true });
  });

  it('returns null — not an empty list — when the read fails or throws', async () => {
    order.mockResolvedValue({ data: null, error: { message: 'boom' } });
    await expect(getDamageReports('ord-1')).resolves.toBeNull();

    order.mockRejectedValue(new Error('network'));
    await expect(getDamageReports('ord-1')).resolves.toBeNull();
  });

  it('gives every report its signed photo URL, or null when it could not be signed', async () => {
    await expect(getDamageReportViews('ord-1')).resolves.toEqual([
      {
        id: 'rep-1',
        note: 'Hull i ermet',
        createdAt: '2026-12-12T10:00:00.000Z',
        photoUrl: 'https://signed/rep-1',
      },
      { id: 'rep-2', note: null, createdAt: '2026-12-12T10:05:00.000Z', photoUrl: null },
    ]);
    expect(signDamagePhotoUrls).toHaveBeenCalledWith(['ord-1/rep-1.jpg', 'ord-1/rep-2.jpg']);
  });

  it('answers null for the views when the read failed', async () => {
    order.mockResolvedValue({ data: null, error: { message: 'boom' } });

    await expect(getDamageReportViews('ord-1')).resolves.toBeNull();
    expect(signDamagePhotoUrls).not.toHaveBeenCalled();
  });
});

describe('createDamageReport', () => {
  // from('order_damage_reports').insert(report)
  const insert = vi.fn();
  const from = vi.fn(() => ({ insert }));
  const REPORT = { id: 'rep-1', order_id: 'ord-1', photo_path: 'ord-1/rep-1.jpg', note: null };

  beforeEach(() => {
    vi.clearAllMocks();
    m(createAdminClient).mockReturnValue({ from });
  });

  it('stores the report', async () => {
    insert.mockResolvedValue({ error: null });

    await expect(createDamageReport(REPORT)).resolves.toBe('created');
    expect(from).toHaveBeenCalledWith('order_damage_reports');
    expect(insert).toHaveBeenCalledWith(REPORT);
  });

  it('tells a double insert from a real error', async () => {
    insert.mockResolvedValue({ error: { code: '23505' } });
    await expect(createDamageReport(REPORT)).resolves.toBe('duplicate');

    insert.mockResolvedValue({ error: { code: '42501' } });
    await expect(createDamageReport(REPORT)).resolves.toBe('error');
  });
});
