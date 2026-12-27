export const SETTING_KEYS = [
  'hold_minutes',
  'preorder_days',
  'max_quantity',
  'delivery_reminder_days',
  'delivery_fee',
  'handover_attempts',
  'manual_reminder_minutes',
  'keep_expired_days',
  'keep_unsold_photo_days',
  'keep_customer_months',
  'keep_order_years',
  'require_approval',
  'allow_manual_payment',
] as const;

export type SettingKey = (typeof SETTING_KEYS)[number];

/** Settings a shop can override, when the admin allows it. */
export const SHOP_SETTING_KEYS = [
  'hold_minutes',
  'preorder_days',
  'max_quantity',
  'delivery_reminder_days',
] as const satisfies readonly SettingKey[];

export type ShopSettingKey = (typeof SHOP_SETTING_KEYS)[number];

/** Limits no admin can exceed. A Wave payment link lives 30 minutes, so a hold cannot outlast it. */
export const HARD_LIMITS: Partial<Record<SettingKey, { min: number; max: number }>> = {
  hold_minutes: { min: 2, max: 30 },
  handover_attempts: { min: 1, max: 20 },
};
