// The private bucket with the photos of damaged laundry the cleaner takes
// before the wash. Service role only (createAdminClient) — the bucket has no
// storage policies, so nothing here may be imported by a client component.
//
// A path is always built here from the order id and the report id, after the
// caller has checked that the order belongs to the signed-in cleaner. A path
// is never accepted from the browser.

import { createAdminClient } from '@/lib/supabase/admin';
import { decodeJpegBase64 } from '@/lib/storage/equipment-photos';

export const DAMAGE_PHOTO_BUCKET = 'order-damage-photos';

const SIGNED_URL_SECONDS = 60 * 60;

export function damagePhotoPath(orderId: string, reportId: string): string {
  return `${orderId}/${reportId}.jpg`;
}

/** Stores (or replaces) one photo. False when the payload is not a JPEG or the upload failed. Never throws. */
export async function uploadDamagePhoto(path: string, base64: unknown): Promise<boolean> {
  const bytes = decodeJpegBase64(base64);
  if (!bytes) return false;

  try {
    const { error } = await createAdminClient()
      .storage.from(DAMAGE_PHOTO_BUCKET)
      .upload(path, bytes, { contentType: 'image/jpeg', upsert: true });
    if (error) {
      console.error('[Damage photos] Upload failed:', path, error);
      return false;
    }
    return true;
  } catch (error) {
    console.error('[Damage photos] Upload threw:', path, error);
    return false;
  }
}

/** Deletes one photo. Best effort: a failure is logged and nothing else. Never throws. */
export async function removeDamagePhoto(path: string): Promise<void> {
  try {
    const { error } = await createAdminClient().storage.from(DAMAGE_PHOTO_BUCKET).remove([path]);
    if (error) console.error('[Damage photos] Remove failed:', path, error);
  } catch (error) {
    console.error('[Damage photos] Remove threw:', path, error);
  }
}

/**
 * Signed URLs (valid one hour): path → URL. A path that could not be signed is
 * simply missing from the result. Never throws.
 */
export async function signDamagePhotoUrls(paths: string[]): Promise<Record<string, string>> {
  if (paths.length === 0) return {};

  try {
    const { data, error } = await createAdminClient()
      .storage.from(DAMAGE_PHOTO_BUCKET)
      .createSignedUrls(paths, SIGNED_URL_SECONDS);
    if (error || !data) {
      console.error('[Damage photos] Signing failed:', error);
      return {};
    }
    const urls: Record<string, string> = {};
    for (const item of data) {
      if (item.path && item.signedUrl) urls[item.path] = item.signedUrl;
    }
    return urls;
  } catch (error) {
    console.error('[Damage photos] Signing threw:', error);
    return {};
  }
}
