import { createHmac } from 'node:crypto';
import { safeEqual } from '../infra/crypto.service.js';

const MAX_AGE_SECONDS = 5 * 60;
const MAX_AHEAD_SECONDS = 30;

/** Checks `Wave-Signature: t=<seconds>,v1=<hmac>`. See https://docs.wave.com/webhook */
export function isWaveSignatureValid(
  header: string | undefined,
  rawBody: Buffer,
  secret: string,
  nowSeconds = Date.now() / 1000,
): boolean {
  const parts = (header ?? '').split(',').map((part) => part.trim().split('=', 2));
  const timestamp = parts.find(([name]) => name === 't')?.[1];
  if (!timestamp || !/^\d+$/.test(timestamp)) return false;
  const age = nowSeconds - Number(timestamp);
  if (age > MAX_AGE_SECONDS || age < -MAX_AHEAD_SECONDS) return false;
  const expected = createHmac('sha256', secret).update(timestamp).update(rawBody).digest('hex');
  // Several v1 values can be present while the secret is being changed.
  return parts.some(([name, value]) => name === 'v1' && !!value && safeEqual(value, expected));
}
