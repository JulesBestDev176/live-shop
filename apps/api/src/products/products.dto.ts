import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { MAX_SETTING } from '../settings/setting-keys.js';
import { Trim } from '../infra/phone.js';

export class VariantDto {
  @Trim()
  @IsString()
  @IsNotEmpty({ message: 'Donnez un nom à chaque couleur.' })
  @MaxLength(24)
  colorName: string;

  @Matches(/^#[0-9a-fA-F]{6}$/, { message: 'Cette couleur n’est pas valide.' })
  colorHex: string;

  /** Empty for a single size. */
  @Trim()
  @IsString()
  @MaxLength(12)
  size: string;

  @IsInt({ message: 'Les quantités sont des nombres entiers.' })
  @Min(0)
  @Max(100_000)
  stock: number;

  /**
   * The quantity shown when the form was opened. The difference is applied, so units sold
   * while the seller was typing are not put back on sale.
   */
  @IsOptional()
  @IsInt()
  @Min(0)
  previousStock?: number;
}

export class SaveProductDto {
  @Trim()
  @IsString()
  @IsNotEmpty({ message: 'Donnez un nom à l’article.' })
  @MaxLength(60)
  name: string;

  @IsInt({ message: 'Le prix est un nombre entier.' })
  @Min(1, { message: 'Indiquez un prix.' })
  @Max(50_000_000)
  price: number;

  @IsBoolean()
  preorderEnabled: boolean;

  @IsOptional()
  @IsInt()
  @Min(1, { message: 'Le délai est au moins d’un jour.' })
  @Max(MAX_SETTING)
  preorderDays?: number | null;

  @IsInt()
  @Min(0)
  @Max(100_000)
  preorderMax: number;

  @IsArray()
  @ArrayMinSize(1, { message: 'Ajoutez au moins une couleur.' })
  @ArrayMaxSize(120)
  @ValidateNested({ each: true })
  @Type(() => VariantDto)
  variants: VariantDto[];
}
