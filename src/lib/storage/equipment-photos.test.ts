import { describe, it, expect } from 'vitest';
import { checkPhotoPath, decodeJpegBase64, registrationPhotoPath } from './equipment-photos';

// FF D8 FF E0 00 00 — the first bytes of a JPEG.
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x00]).toString('base64');

describe('decodeJpegBase64', () => {
  it('returns the bytes of a JPEG', () => {
    expect(decodeJpegBase64(JPEG)?.length).toBe(6);
  });

  it('rejects everything else', () => {
    expect(decodeJpegBase64('aGVsbG8=')).toBeNull(); // "hello" — not a JPEG
    expect(decodeJpegBase64(`data:image/jpeg;base64,${JPEG}`)).toBeNull();
    expect(decodeJpegBase64('')).toBeNull();
    expect(decodeJpegBase64('a'.repeat(900_001))).toBeNull();
    expect(decodeJpegBase64(undefined)).toBeNull();
  });
});

describe('paths', () => {
  it('always start with the user id', () => {
    expect(registrationPhotoPath('user-1')).toBe('user-1/registration.jpg');
    expect(checkPhotoPath('user-1', 'check-1', 'filter')).toBe('user-1/checks/check-1/filter.jpg');
  });
});
