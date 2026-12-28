import { createHmac, timingSafeEqual } from 'node:crypto';

/** Constant-time check of an HMAC-SHA256 signature over the raw request body. */
export function verifyHmacSha256(raw: Buffer, secret: string, given: unknown, encoding: 'hex' | 'base64'): boolean {
  if (!secret || typeof given !== 'string') return false;
  const expected = Buffer.from(createHmac('sha256', secret).update(raw).digest(encoding));
  const actual = Buffer.from(given);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}
