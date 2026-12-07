import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { Mock } from 'vitest';

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/lib/auth/require-role', () => ({ assertRole: vi.fn() }));
vi.mock('@/lib/database/cleaners', () => ({ getCleanerByUserId: vi.fn() }));
vi.mock('@/lib/database/equipment-checks', () => ({ createEquipmentCheck: vi.fn() }));
vi.mock('@/lib/storage/equipment-photos', () => ({
  checkPhotoPath: (userId: string, checkId: string, kind: string) =>
    `${userId}/checks/${checkId}/${kind}.jpg`,
  equipmentPhotoExists: vi.fn(),
  uploadEquipmentPhoto: vi.fn(),
}));
vi.mock('@/lib/utils/rate-limit', () => ({ isRateLimited: vi.fn() }));

import { assertRole } from '@/lib/auth/require-role';
import { getCleanerByUserId } from '@/lib/database/cleaners';
import { createEquipmentCheck } from '@/lib/database/equipment-checks';
import { equipmentPhotoExists, uploadEquipmentPhoto } from '@/lib/storage/equipment-photos';
import { isRateLimited } from '@/lib/utils/rate-limit';
import { equipmentCheckTasks } from '@/lib/config/equipment-check';
import { submitEquipmentCheckAction, uploadEquipmentCheckPhotoAction } from './actions';

const m = (fn: unknown) => fn as Mock;

const CHECK_ID = '0b7c1d2e-3f40-4a5b-8c6d-7e8f9a0b1c2d';
const ALL_TASKS = equipmentCheckTasks(false).map((task) => task.id);

beforeEach(() => {
  vi.clearAllMocks();
  m(assertRole).mockResolvedValue({ auth: { authUserId: 'user-1' }, error: null });
  m(getCleanerByUserId).mockResolvedValue({
    id: 'cl-1',
    verification_status: 'approved',
    has_dryer: false,
  });
  m(isRateLimited).mockResolvedValue(false);
  m(uploadEquipmentPhoto).mockResolvedValue(true);
  m(equipmentPhotoExists).mockResolvedValue(true);
  m(createEquipmentCheck).mockResolvedValue('created');
});

describe('uploadEquipmentCheckPhotoAction', () => {
  const INPUT = { checkId: CHECK_ID, kind: 'filter', imageBase64: '/9j/4AAA' };

  it("stores the photo under the signed-in user's own folder", async () => {
    const result = await uploadEquipmentCheckPhotoAction(INPUT);

    expect(result).toEqual({ success: true });
    expect(uploadEquipmentPhoto).toHaveBeenCalledWith(
      `user-1/checks/${CHECK_ID}/filter.jpg`,
      '/9j/4AAA'
    );
  });

  it('rejects when the caller is not a cleaner', async () => {
    m(assertRole).mockResolvedValue({ auth: null, error: 'Ingen tilgang' });

    expect((await uploadEquipmentCheckPhotoAction(INPUT)).success).toBe(false);
    expect(uploadEquipmentPhoto).not.toHaveBeenCalled();
  });

  it('rejects a check id that is not a UUID and an unknown photo kind', async () => {
    expect(
      (await uploadEquipmentCheckPhotoAction({ ...INPUT, checkId: '../../other-user' })).success
    ).toBe(false);
    expect((await uploadEquipmentCheckPhotoAction({ ...INPUT, kind: 'selfie' })).success).toBe(false);
    expect(uploadEquipmentPhoto).not.toHaveBeenCalled();
  });

  it('rejects a rate-limited caller', async () => {
    m(isRateLimited).mockResolvedValue(true);

    expect((await uploadEquipmentCheckPhotoAction(INPUT)).success).toBe(false);
    expect(uploadEquipmentPhoto).not.toHaveBeenCalled();
  });

  it('reports a failed upload', async () => {
    m(uploadEquipmentPhoto).mockResolvedValue(false);

    expect((await uploadEquipmentCheckPhotoAction(INPUT)).success).toBe(false);
  });
});

describe('submitEquipmentCheckAction', () => {
  const INPUT = { checkId: CHECK_ID, confirmedTaskIds: ALL_TASKS };

  it('stores the check with the server\'s task list and the photo paths', async () => {
    const result = await submitEquipmentCheckAction({
      ...INPUT,
      confirmedTaskIds: [...ALL_TASKS, 'made_up'],
    });

    expect(result).toEqual({ success: true });
    expect(createEquipmentCheck).toHaveBeenCalledWith({
      id: CHECK_ID,
      cleaner_id: 'cl-1',
      had_dryer: false,
      confirmed_tasks: ALL_TASKS,
      photos: {
        drum: `user-1/checks/${CHECK_ID}/drum.jpg`,
        filter: `user-1/checks/${CHECK_ID}/filter.jpg`,
        drawer: `user-1/checks/${CHECK_ID}/drawer.jpg`,
      },
    });
  });

  it('requires the dryer task and photo from a cleaner with a dryer', async () => {
    m(getCleanerByUserId).mockResolvedValue({
      id: 'cl-1',
      verification_status: 'approved',
      has_dryer: true,
    });

    expect((await submitEquipmentCheckAction(INPUT)).success).toBe(false);

    const result = await submitEquipmentCheckAction({
      ...INPUT,
      confirmedTaskIds: [...ALL_TASKS, 'dryer_lint_filter'],
    });
    expect(result.success).toBe(true);
    expect(equipmentPhotoExists).toHaveBeenCalledWith(`user-1/checks/${CHECK_ID}/dryer_filter.jpg`);
  });

  it('rejects when a task is not ticked', async () => {
    const result = await submitEquipmentCheckAction({
      ...INPUT,
      confirmedTaskIds: ALL_TASKS.slice(1),
    });

    expect(result.success).toBe(false);
    expect(createEquipmentCheck).not.toHaveBeenCalled();
  });

  it('rejects when a photo is missing or storage cannot be asked', async () => {
    m(equipmentPhotoExists).mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    expect((await submitEquipmentCheckAction(INPUT)).success).toBe(false);

    m(equipmentPhotoExists).mockResolvedValue(null);
    expect((await submitEquipmentCheckAction(INPUT)).success).toBe(false);

    expect(createEquipmentCheck).not.toHaveBeenCalled();
  });

  it('rejects a cleaner who is not approved, and a caller without a profile', async () => {
    m(getCleanerByUserId).mockResolvedValue({ id: 'cl-1', verification_status: 'pending', has_dryer: false });
    expect((await submitEquipmentCheckAction(INPUT)).success).toBe(false);

    m(getCleanerByUserId).mockResolvedValue(null);
    expect((await submitEquipmentCheckAction(INPUT)).success).toBe(false);

    expect(createEquipmentCheck).not.toHaveBeenCalled();
  });

  it('treats a double submit as a success and a failed insert as an error', async () => {
    m(createEquipmentCheck).mockResolvedValue('duplicate');
    expect((await submitEquipmentCheckAction(INPUT)).success).toBe(true);

    m(createEquipmentCheck).mockResolvedValue('error');
    expect((await submitEquipmentCheckAction(INPUT)).success).toBe(false);
  });
});
