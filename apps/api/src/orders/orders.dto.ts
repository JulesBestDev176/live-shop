import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  Min,
  Max,
  MinLength,
} from 'class-validator';
import { PAYMENT_METHOD_KINDS, type PaymentMethodKind } from '../database/entities.js';
import { PHONE, ToPhone, Trim } from '../infra/phone.js';
import { MAX_SETTING } from '../settings/setting-keys.js';

export class CreateOrderDto {
  /** Made by the page. Sending the same order twice returns the first one. */
  @IsUUID() requestId: string;

  @IsString() @MaxLength(60) shopSlug: string;
  @IsUUID() variantId: string;
  /** Limited by the stock, or by the places left for a preorder. */
  @IsInt() @Min(1) @Max(MAX_SETTING) quantity: number;

  /** What the customer saw. The order is refused when it no longer matches. */
  @IsBoolean() preorder: boolean;
  @IsInt() expectedAmount: number;

  @IsIn(PAYMENT_METHOD_KINDS, { message: 'Choisissez comment payer.' })
  paymentMethod: PaymentMethodKind;

  @Trim()
  @IsString()
  @IsNotEmpty({ message: 'Indiquez votre nom.' })
  @MaxLength(60)
  customerName: string;

  @ToPhone()
  @Matches(PHONE, { message: 'Ce numéro de téléphone n’est pas valide.' })
  customerPhone: string;

  /** Absent for a pickup at the shop. */
  @IsOptional() @IsUUID() zoneId?: string;
}

export class LandmarkDto {
  @Trim() @IsString() @MaxLength(120) landmark: string;
}

export class SearchDto {
  @Trim() @IsString() @MinLength(2) @MaxLength(60) q: string;
}

export const ORDER_STEPS = ['stock_arrived', 'prepare', 'depart', 'deliver'] as const;
export type OrderStep = (typeof ORDER_STEPS)[number];

class OrderIdsDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @IsUUID(undefined, { each: true })
  orderIds: string[];
}

export class AnswerDto extends OrderIdsDto {
  @IsBoolean() received: boolean;
}

export class StepDto extends OrderIdsDto {
  @IsIn(ORDER_STEPS) step: OrderStep;
}
