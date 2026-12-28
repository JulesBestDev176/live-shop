import { applyDecorators } from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUrl,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import type { CancelPolicy, FeeMode } from '../database/entities.js';
import { PHONE, ToPhone, Trim } from '../infra/phone.js';

export class CreateShopDto {
  @Trim()
  @IsString()
  @MinLength(2, { message: 'Le nom doit contenir au moins 2 caractères.' })
  @MaxLength(28, { message: 'Le nom doit contenir 28 caractères au plus.' })
  name: string;
}

import { MAX_SETTING } from '../settings/setting-keys.js';

/** The seller chooses freely. Only values that mean nothing are refused. */
const AtLeastOne = () =>
  applyDecorators(
    IsOptional(),
    IsInt({ message: 'Indiquez un nombre entier.' }),
    Min(1, { message: 'Indiquez un nombre supérieur à zéro.' }),
    Max(MAX_SETTING, { message: 'Ce nombre est trop grand.' }),
  );

export class ShopSettingsDto {
  @AtLeastOne() hold_minutes?: number;
  @AtLeastOne() answer_hours?: number;
  @AtLeastOne() block_after?: number;
  @AtLeastOne() preorder_days?: number;
  @AtLeastOne() max_quantity?: number;
  @AtLeastOne() delivery_reminder_days?: number;
}

export class UpdateShopDto {
  @IsOptional()
  @Trim()
  @IsString()
  @MinLength(2, { message: 'Le nom doit contenir au moins 2 caractères.' })
  @MaxLength(28, { message: 'Le nom doit contenir 28 caractères au plus.' })
  name?: string;

  @IsOptional()
  @Matches(/^#[0-9a-fA-F]{6}$/, { message: 'Cette couleur n’est pas valide.' })
  accentColor?: string;

  @IsOptional()
  @ToPhone()
  @Matches(PHONE, { message: 'Ce numéro de téléphone n’est pas valide.' })
  contactPhone?: string;

  @IsOptional()
  @IsIn(['never', 'before_preparation', 'before_departure'])
  cancelPolicy?: CancelPolicy;
  @IsOptional() @IsBoolean() acceptLatePayment?: boolean;
  @IsOptional() @IsIn(['with_order', 'on_delivery']) feeMode?: FeeMode;
  @IsOptional() @IsBoolean() pickupEnabled?: boolean;

  @IsOptional()
  @ValidateNested()
  @Type(() => ShopSettingsDto)
  settings?: ShopSettingsDto;
}

/** A link, a number, or both. The service checks that at least one is there. */
export class PaymentMethodDto {
  @IsBoolean() enabled: boolean;

  @IsOptional()
  @Trim()
  @IsString()
  @MaxLength(30, { message: 'Le nom du moyen de paiement doit contenir 30 caractères au plus.' })
  label?: string;

  @IsOptional()
  @Trim()
  @IsUrl(
    { protocols: ['https'], require_protocol: true },
    { message: 'Ce lien n’est pas valide. Il commence par https://' },
  )
  @MaxLength(500)
  link?: string;

  @IsOptional()
  @ToPhone()
  @Matches(PHONE, { message: 'Ce numéro n’est pas valide.' })
  number?: string;

  @IsOptional()
  @Trim()
  @IsString()
  @MaxLength(60)
  holder?: string;
}

export class WaveKeyDto {
  @Trim()
  @IsString()
  @Matches(/^[\x21-\x7e]{10,300}$/, { message: 'Cette clé n’a pas le bon format.' })
  apiKey: string;

  @IsOptional()
  @Trim()
  @IsString()
  @Matches(/^[\x21-\x7e]{10,300}$/, { message: 'Ce secret n’a pas le bon format.' })
  webhookSecret?: string;
}

export class ZoneDto {
  @Trim()
  @IsString()
  @IsNotEmpty({ message: 'Donnez un nom à la zone.' })
  @MaxLength(40)
  name: string;

  @IsInt({ message: 'Le tarif est un nombre entier.' })
  @Min(0)
  @Max(1_000_000)
  fee: number;
}
