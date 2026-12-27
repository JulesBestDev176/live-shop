import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, type EntityManager } from 'typeorm';
import { PlatformSetting, type Shop } from '../database/entities.js';
import { badRequest } from '../infra/errors.js';
import {
  HARD_LIMITS,
  type SettingKey,
  SHOP_SETTING_KEYS,
  type ShopSettingKey,
} from './setting-keys.js';

export type PlatformSettings = Record<SettingKey, PlatformSetting>;
export type ShopSettings = Record<ShopSettingKey, number>;

export interface SettingChange {
  key: SettingKey;
  value: number;
  min?: number | null;
  max?: number | null;
  sellerEditable?: boolean;
}

const clamp = (value: number, { min, max }: PlatformSetting) =>
  Math.min(max ?? value, Math.max(min ?? value, value));

@Injectable()
export class SettingsService {
  constructor(@InjectDataSource() private readonly db: DataSource) {}

  async platform(manager: EntityManager = this.db.manager): Promise<PlatformSettings> {
    const rows = await manager.find(PlatformSetting);
    return Object.fromEntries(rows.map((row) => [row.key, row])) as PlatformSettings;
  }

  async value(key: SettingKey): Promise<number> {
    return (await this.db.manager.findOneByOrFail(PlatformSetting, { key })).value;
  }

  /** The seller's choice when allowed, always inside the admin's current limits. */
  forShop(shop: Pick<Shop, 'settingOverrides'>, platform: PlatformSettings): ShopSettings {
    const resolve = (key: ShopSettingKey) => {
      const setting = platform[key];
      const override = shop.settingOverrides[key];
      return setting.sellerEditable && override !== undefined
        ? clamp(override, setting)
        : setting.value;
    };
    return Object.fromEntries(
      SHOP_SETTING_KEYS.map((key) => [key, resolve(key)]),
    ) as unknown as ShopSettings;
  }

  /** Refuses values outside the limits instead of silently changing what the seller typed. */
  async checkOverrides(
    overrides: Partial<Record<ShopSettingKey, number>>,
  ): Promise<Partial<Record<ShopSettingKey, number>>> {
    const platform = await this.platform();
    const typed = Object.fromEntries(
      Object.entries(overrides).filter(([, value]) => value !== undefined),
    ) as Partial<Record<ShopSettingKey, number>>;
    for (const [key, value] of Object.entries(typed) as [ShopSettingKey, number][]) {
      const setting = platform[key];
      if (!setting.sellerEditable) {
        throw badRequest('SETTING_LOCKED', 'Ce réglage est fixé par la plateforme.', { key });
      }
      if (clamp(value, setting) !== value) {
        throw badRequest(
          'SETTING_OUT_OF_RANGE',
          `Choisissez une valeur entre ${setting.min} et ${setting.max}.`,
          { key },
        );
      }
    }
    return typed;
  }

  /** A product may have its own delay, within the same limits as the shop. */
  async checkPreorderDays(days: number): Promise<void> {
    const setting = (await this.platform()).preorder_days;
    if (clamp(days, setting) !== days) {
      throw badRequest(
        'SETTING_OUT_OF_RANGE',
        `Le délai doit être entre ${setting.min} et ${setting.max} jours.`,
      );
    }
  }

  async updatePlatform(changes: SettingChange[]): Promise<void> {
    await this.db.transaction(async (manager) => {
      const current = await this.platform(manager);
      for (const change of changes) {
        const setting = current[change.key];
        const isSwitch = setting.min === null;
        const min = isSwitch ? null : (change.min ?? setting.min);
        const max = isSwitch ? null : (change.max ?? setting.max);
        const hard = HARD_LIMITS[change.key];
        const valid = isSwitch
          ? change.value === 0 || change.value === 1
          : min! <= change.value &&
            change.value <= max! &&
            (!hard || (min! >= hard.min && max! <= hard.max));
        if (!valid) {
          throw badRequest(
            'SETTING_OUT_OF_RANGE',
            hard
              ? `Les limites doivent rester entre ${hard.min} et ${hard.max}, et contenir la valeur par défaut.`
              : 'La valeur par défaut doit être entre le minimum et le maximum.',
            { key: change.key },
          );
        }
        const canDelegate = (SHOP_SETTING_KEYS as readonly SettingKey[]).includes(change.key);
        await manager.update(PlatformSetting, change.key, {
          value: change.value,
          min,
          max,
          sellerEditable:
            canDelegate && change.sellerEditable !== undefined
              ? change.sellerEditable
              : setting.sellerEditable,
        });
      }
    });
  }
}
