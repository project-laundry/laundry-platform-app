'use server';

import { revalidatePath } from 'next/cache';
import { assertRole } from '@/lib/auth/require-role';
import { getCleanerByUserId } from '@/lib/database/cleaners';
import { createEquipmentCheck } from '@/lib/database/equipment-checks';
import {
  EQUIPMENT_CHECK_PATH,
  equipmentCheckPhotos,
  equipmentCheckSubmissionError,
  equipmentCheckTasks,
  isEquipmentPhotoKind,
} from '@/lib/config/equipment-check';
import {
  checkPhotoPath,
  equipmentPhotoExists,
  uploadEquipmentPhoto,
} from '@/lib/storage/equipment-photos';
import { isRateLimited } from '@/lib/utils/rate-limit';

export interface EquipmentCheckActionResult {
  success: boolean;
  error?: string;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Stores one photo of an equipment check in progress. `checkId` is a UUID the
 * form makes up when it opens; the photo lands at
 * <user id>/checks/<checkId>/<kind>.jpg, so the browser can never write
 * outside the signed-in cleaner's own folder. Taking a photo again replaces it.
 * Real session only (assertRole) — never the «Se som» viewer.
 */
export async function uploadEquipmentCheckPhotoAction(input: {
  checkId: string;
  kind: string;
  imageBase64: string;
}): Promise<EquipmentCheckActionResult> {
  const { auth, error } = await assertRole(['cleaner']);
  if (error || !auth) {
    return { success: false, error: error ?? 'Ikke autentisert' };
  }

  if (!UUID_PATTERN.test(input.checkId ?? '') || !isEquipmentPhotoKind(input.kind)) {
    return { success: false, error: 'Ugyldig bilde' };
  }

  if (await isRateLimited('equipment-photo', auth.authUserId, { limit: 40, windowSeconds: 600 })) {
    return { success: false, error: 'For mange opplastinger. Vent noen minutter og prøv igjen.' };
  }

  const saved = await uploadEquipmentPhoto(
    checkPhotoPath(auth.authUserId, input.checkId, input.kind),
    input.imageBase64
  );
  if (!saved) {
    return { success: false, error: 'Kunne ikke lagre bildet. Prøv igjen.' };
  }
  return { success: true };
}

/**
 * Submits the check: every task this cleaner must do is ticked and every
 * photo they must take is in the bucket under this checkId. The check is
 * valid from now — the cleaner can get orders again right away.
 */
export async function submitEquipmentCheckAction(input: {
  checkId: string;
  confirmedTaskIds: string[];
}): Promise<EquipmentCheckActionResult> {
  const { auth, error } = await assertRole(['cleaner']);
  if (error || !auth) {
    return { success: false, error: error ?? 'Ikke autentisert' };
  }

  const cleaner = await getCleanerByUserId(auth.authUserId);
  if (!cleaner) {
    return { success: false, error: 'Renserprofil ikke funnet' };
  }
  if (cleaner.verification_status !== 'approved') {
    return { success: false, error: 'Kontoen din er ikke godkjent' };
  }

  if (!UUID_PATTERN.test(input.checkId ?? '')) {
    return { success: false, error: 'Noe gikk galt. Last siden på nytt og prøv igjen.' };
  }

  const taskError = equipmentCheckSubmissionError(input.confirmedTaskIds, cleaner.has_dryer);
  if (taskError) {
    return { success: false, error: taskError };
  }

  const photos: Record<string, string> = {};
  for (const photo of equipmentCheckPhotos(cleaner.has_dryer)) {
    const path = checkPhotoPath(auth.authUserId, input.checkId, photo.kind);
    if ((await equipmentPhotoExists(path)) !== true) {
      return { success: false, error: `Bildet «${photo.title}» mangler. Ta det på nytt.` };
    }
    photos[photo.kind] = path;
  }

  const created = await createEquipmentCheck({
    id: input.checkId,
    cleaner_id: cleaner.id,
    had_dryer: cleaner.has_dryer,
    confirmed_tasks: equipmentCheckTasks(cleaner.has_dryer).map((task) => task.id),
    photos,
  });
  if (created === 'error') {
    return { success: false, error: 'Kunne ikke lagre kontrollen. Prøv igjen.' };
  }
  // 'duplicate' = this check is already stored (double tap) — a success.

  revalidatePath('/dashboard/cleaner');
  revalidatePath(EQUIPMENT_CHECK_PATH);
  revalidatePath(`/admin/cleaners/${cleaner.id}`);
  revalidatePath('/admin');
  return { success: true };
}
