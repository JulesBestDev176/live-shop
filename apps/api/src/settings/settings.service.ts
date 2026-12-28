import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { PlatformSetting, type Shop } from '../database/entities.js';
import { badRequest } from '../infra/errors.js';
import {
  type SettingKey,
  SHOP_SETTING_KEYS,
  type ShopSettingKey,
  SWITCH_KEYS,
} from './setting-keys.js';

export type PlatformSettings = Record<SettingKey, number>;
export type ShopSettings = Record<ShopSettingKey, number>;

export interface SettingChange {
  key: SettingKey;
  value: number;
}

@Injectable()
export class SettingsService {
  constructor(@InjectDataSource() private readonly db: DataSource) {}

  async platform(): Promise<PlatformSettings> {
    const rows = await this.db.manager.find(PlatformSetting);
    return Object.fromEntries(rows.map(({ key, value }) => [key, value])) as PlatformSettings;
  }

  /** The seller's choice, or the admin's default where she made none. */
  forShop(shop: Pick<Shop, 'settingOverrides'>, platform: PlatformSettings): ShopSettings {
    return Object.fromEntries(
      SHOP_SETTING_KEYS.map((key) => [key, shop.settingOverrides[key] ?? platform[key]]),
    ) as ShopSettings;
  }

  async updatePlatform(changes: SettingChange[]): Promise<void> {
    for (const { key, value } of changes) {
      const isSwitch = (SWITCH_KEYS as readonly SettingKey[]).includes(key);
      const valid = isSwitch ? value <= 1 : value >= 1 || key === 'delivery_fee';
      if (!valid) {
        throw badRequest('SETTING_IMPOSSIBLE', 'Indiquez un nombre supérieur à zéro.', { key });
      }
    }
    await this.db.manager.upsert(PlatformSetting, changes, ['key']);
  }
}
