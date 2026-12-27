import { Transform } from 'class-transformer';

/** Returns +221771234567 style numbers. Nine digits starting with 7 or 3 are read as Senegalese. */
export function normalizePhone(input: string): string | null {
  const compact = input.replace(/[\s.\-()]/g, '').replace(/^00/, '+');
  if (/^[73]\d{8}$/.test(compact)) return `+221${compact}`;
  if (/^221[73]\d{8}$/.test(compact)) return `+${compact}`;
  if (compact.startsWith('+221')) return /^\+221[73]\d{8}$/.test(compact) ? compact : null;
  return /^\+[1-9]\d{7,14}$/.test(compact) ? compact : null;
}

/** 77 *** ** 41 */
export function maskPhone(phone: string): string {
  const local = phone.replace(/^\+221/, '');
  return local.length < 4 ? '' : `${local.slice(0, 2)} *** ** ${local.slice(-2)}`;
}

/** Normalizes before validation; an unreadable number becomes '' and fails @Matches(PHONE). */
export const ToPhone = () =>
  Transform(({ value }) => (typeof value === 'string' ? (normalizePhone(value) ?? '') : value));
export const PHONE = /^\+[1-9]\d{7,14}$/;

/** Trims, and collapses inner spaces. */
export const Trim = () =>
  Transform(({ value }) => (typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : value));
