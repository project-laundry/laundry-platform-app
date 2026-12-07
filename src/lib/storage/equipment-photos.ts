// The private bucket with the cleaners' equipment photos: the registration
// photo of the washing machine and the photos of every equipment check.
// Service role only (createAdminClient) — the bucket has no storage policies,
// so nothing here may be imported by a client component.
//
// Paths always start with the cleaner's USER id, taken from the session by
// the caller. A path is never accepted from the browser.

import { createAdminClient } from '@/lib/supabase/admin';
import type { EquipmentPhotoKind } from '@/lib/config/equipment-check';

export const EQUIPMENT_PHOTO_BUCKET = 'cleaner-equipment';

/** Same limit as fileToJpegBase64 (lib/utils/resize-image.ts) produces. */
export const MAX_PHOTO_BASE64_LENGTH = 900_000;

const BASE64_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/;
const SIGNED_URL_SECONDS = 60 * 60;

/** The washing machine photo from onboarding. One per cleaner; a new photo replaces it. */
export function registrationPhotoPath(userId: string): string {
  return `${userId}/registration.jpg`;
}

export function checkPhotoPath(userId: string, checkId: string, kind: EquipmentPhotoKind): string {
  return `${userId}/checks/${checkId}/${kind}.jpg`;
}

/** The bytes of a raw-base64 JPEG, or null when it is not one (wrong type, too long, not a JPEG). */
export function decodeJpegBase64(base64: unknown): Buffer | null {
  if (
    typeof base64 !== 'string' ||
    base64.length === 0 ||
    base64.length > MAX_PHOTO_BASE64_LENGTH ||
    !BASE64_PATTERN.test(base64)
  ) {
    return null;
  }
  const bytes = Buffer.from(base64, 'base64');
  // Every JPEG starts with FF D8 FF.
  if (bytes.length < 3 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) {
    return null;
  }
  return bytes;
}

/** Stores (or replaces) one photo. False when the payload is not a JPEG or the upload failed. Never throws. */
export async function uploadEquipmentPhoto(path: string, base64: unknown): Promise<boolean> {
  const bytes = decodeJpegBase64(base64);
  if (!bytes) return false;

  try {
    const { error } = await createAdminClient()
      .storage.from(EQUIPMENT_PHOTO_BUCKET)
      .upload(path, bytes, { contentType: 'image/jpeg', upsert: true });
    if (error) {
      console.error('[Equipment photos] Upload failed:', path, error);
      return false;
    }
    return true;
  } catch (error) {
    console.error('[Equipment photos] Upload threw:', path, error);
    return false;
  }
}

/**
 * Whether the photo is in the bucket. Null when storage could not be asked.
 * storage-js answers a missing file with `data: false` AND an error object,
 * and throws on every other failure — so only `data` is read here.
 */
export async function equipmentPhotoExists(path: string): Promise<boolean | null> {
  try {
    const { data } = await createAdminClient().storage.from(EQUIPMENT_PHOTO_BUCKET).exists(path);
    return data;
  } catch (error) {
    console.error('[Equipment photos] Exists check threw:', path, error);
    return null;
  }
}

/**
 * Signed URLs (valid one hour) for the admin cleaner page: path → URL. A path
 * that could not be signed is simply missing from the result. Never throws.
 */
export async function signEquipmentPhotoUrls(paths: string[]): Promise<Record<string, string>> {
  if (paths.length === 0) return {};

  try {
    const { data, error } = await createAdminClient()
      .storage.from(EQUIPMENT_PHOTO_BUCKET)
      .createSignedUrls(paths, SIGNED_URL_SECONDS);
    if (error || !data) {
      console.error('[Equipment photos] Signing failed:', error);
      return {};
    }
    const urls: Record<string, string> = {};
    for (const item of data) {
      if (item.path && item.signedUrl) urls[item.path] = item.signedUrl;
    }
    return urls;
  } catch (error) {
    console.error('[Equipment photos] Signing threw:', error);
    return {};
  }
}
