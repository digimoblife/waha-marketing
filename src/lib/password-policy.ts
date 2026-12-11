export const PASSWORD_MIN_LENGTH = 8;
// bcrypt hanya memakai 72 byte pertama dan diam-diam memotong sisanya.
export const PASSWORD_MAX_BYTES = 72;

/** Mengembalikan pesan galat (Bahasa Indonesia) bila password baru tidak memenuhi syarat, atau null bila valid. */
export function validateNewPassword(value: unknown): string | null {
  if (typeof value !== 'string' || value.length === 0) {
    return 'Password baru wajib diisi';
  }
  if (value.length < PASSWORD_MIN_LENGTH) {
    return `Password minimal ${PASSWORD_MIN_LENGTH} karakter`;
  }
  if (Buffer.byteLength(value, 'utf8') > PASSWORD_MAX_BYTES) {
    return `Password terlalu panjang (maksimal ${PASSWORD_MAX_BYTES} byte)`;
  }
  return null;
}
