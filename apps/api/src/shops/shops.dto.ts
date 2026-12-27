import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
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

export class ShopSettingsDto {
  @IsOptional() @IsInt() hold_minutes?: number;
  @IsOptional() @IsInt() preorder_days?: number;
  @IsOptional() @IsInt() max_quantity?: number;
  @IsOptional() @IsInt() delivery_reminder_days?: number;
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
  @IsOptional() @IsBoolean() couriersEnabled?: boolean;

  @IsOptional()
  @ValidateNested()
  @Type(() => ShopSettingsDto)
  settings?: ShopSettingsDto;
}

export class ManualPaymentDto {
  @ToPhone()
  @Matches(PHONE, { message: 'Ce numéro Wave n’est pas valide.' })
  number: string;

  @Trim()
  @IsString()
  @IsNotEmpty({ message: 'Indiquez le nom affiché dans Wave.' })
  @MaxLength(60)
  holder: string;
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
