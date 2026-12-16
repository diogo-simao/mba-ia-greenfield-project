import { randomBytes } from 'crypto';

// 8 bytes in base64url are always 11 characters (SLUG_LENGTH).
const SLUG_BYTES = 8;

export function generateSlug(): string {
  return randomBytes(SLUG_BYTES).toString('base64url');
}
