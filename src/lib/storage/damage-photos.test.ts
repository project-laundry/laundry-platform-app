import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { Mock } from 'vitest';

vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: vi.fn() }));

import { createAdminClient } from '@/lib/supabase/admin';
import { damagePhotoPath, uploadDamagePhoto } from './damage-photos';

const m = (fn: unknown) => fn as Mock;

vi.spyOn(console, 'error').mockImplementation(() => {});

// FF D8 FF E0 00 00 — the first bytes of a JPEG.
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x00]).toString('base64');

// storage.from('order-damage-photos').upload(path, bytes, options)
const upload = vi.fn();
const from = vi.fn(() => ({ upload }));

beforeEach(() => {
  vi.clearAllMocks();
  m(createAdminClient).mockReturnValue({ storage: { from } });
  upload.mockResolvedValue({ data: { path: 'x' }, error: null });
});

describe('damagePhotoPath', () => {
  it('is <order id>/<report id>.jpg', () => {
    expect(damagePhotoPath('ord-1', 'rep-1')).toBe('ord-1/rep-1.jpg');
  });
});

describe('uploadDamagePhoto', () => {
  it('uploads a JPEG to the damage bucket', async () => {
    await expect(uploadDamagePhoto('ord-1/rep-1.jpg', JPEG)).resolves.toBe(true);

    expect(from).toHaveBeenCalledWith('order-damage-photos');
    expect(upload).toHaveBeenCalledWith('ord-1/rep-1.jpg', expect.any(Buffer), {
      contentType: 'image/jpeg',
      upsert: true,
    });
  });

  it('rejects anything that is not a JPEG without touching storage', async () => {
    await expect(uploadDamagePhoto('ord-1/rep-1.jpg', 'aGVsbG8=')).resolves.toBe(false);

    expect(createAdminClient).not.toHaveBeenCalled();
  });

  it('answers false when the upload fails or throws', async () => {
    upload.mockResolvedValue({ data: null, error: { message: 'boom' } });
    await expect(uploadDamagePhoto('ord-1/rep-1.jpg', JPEG)).resolves.toBe(false);

    upload.mockRejectedValue(new Error('network'));
    await expect(uploadDamagePhoto('ord-1/rep-1.jpg', JPEG)).resolves.toBe(false);
  });
});
