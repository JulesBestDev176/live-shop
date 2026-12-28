/** Starting values for every shop, set by the admin. */
const DEFAULT_KEYS = [
  'hold_minutes',
  'answer_hours',
  'preorder_days',
  'max_quantity',
  'delivery_reminder_days',
  'block_after',
  'delivery_fee',
] as const;

/** How the platform itself works. Sellers never change these. */
const PLATFORM_KEYS = [
  'keep_expired_days',
  'keep_unsold_photo_days',
  'keep_customer_months',
  'keep_order_years',
] as const;

/** 0 or 1. */
export const SWITCH_KEYS = [
  'require_approval',
  'allow_wave',
  'allow_orange_money',
  'allow_yas',
  'allow_other',
  'allow_wave_api',
] as const;

export const SETTING_KEYS = [...DEFAULT_KEYS, ...PLATFORM_KEYS, ...SWITCH_KEYS] as const;
export type SettingKey = (typeof SETTING_KEYS)[number];

/** Settings that each seller changes freely. The delivery fee is set per zone instead. */
export const SHOP_SETTING_KEYS = [
  'hold_minutes',
  'answer_hours',
  'preorder_days',
  'max_quantity',
  'delivery_reminder_days',
  'block_after',
] as const satisfies readonly SettingKey[];
export type ShopSettingKey = (typeof SHOP_SETTING_KEYS)[number];

/** No business meaning: only keeps dates and sums inside what the database can hold. */
export const MAX_SETTING = 1_000_000;
