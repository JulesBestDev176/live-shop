import {
  PAYMENT_METHOD_KINDS,
  type PaymentMethod,
  type PaymentMethodKind,
  type PaymentProvider,
  type Shop,
} from '../database/entities.js';
import type { PlatformSettings } from '../settings/settings.service.js';

export const METHOD_LABELS: Record<Exclude<PaymentMethodKind, 'other'>, string> = {
  wave: 'Wave',
  orange_money: 'Orange Money',
  yas: 'Mixx by Yas',
};
export const WAVE_LINK_HOST = 'pay.wave.com';

/** One way to pay a shop. `provider` says who will confirm the money. */
export interface OfferedMethod {
  kind: PaymentMethodKind;
  label: string;
  provider: PaymentProvider;
  link: string | null;
  number: string | null;
  holder: string | null;
}

/**
 * The seller's own links and numbers, among the services the admin accepts. When the admin allows Wave's API and the seller connected
 * a key, it takes the place of her Wave link. If the key stops working, the link is used again.
 */
export function offeredMethods(
  shop: Shop,
  saved: PaymentMethod[],
  platform: PlatformSettings,
): OfferedMethod[] {
  if (shop.status !== 'active') return [];
  return PAYMENT_METHOD_KINDS.flatMap((kind): OfferedMethod[] => {
    if (!platform[`allow_${kind}`]) return [];
    if (kind === 'wave' && platform.allow_wave_api && shop.waveStatus === 'connected') {
      const label = METHOD_LABELS.wave;
      return [{ kind, label, provider: 'wave', link: null, number: null, holder: null }];
    }
    const method = saved.find((row) => row.kind === kind && row.enabled);
    if (!method) return [];
    const { label, link, number, holder } = method;
    return [{ kind, label, provider: 'manual', link, number, holder }];
  });
}

export const presentOffered = ({ kind, label }: OfferedMethod) => ({ kind, label });

/**
 * Adds the amount to a Wave merchant link. Wave does not document this parameter: other apps
 * use it to fill the amount in. If Wave ignores it, the customer types the amount shown to her.
 */
export function linkWithAmount(link: string, amount: number): string {
  const url = new URL(link);
  if (url.hostname === WAVE_LINK_HOST) url.searchParams.set('amount', String(amount));
  return url.toString();
}
