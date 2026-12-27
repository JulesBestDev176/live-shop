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
} from 'class-validator';
import { PHONE, ToPhone, Trim } from '../infra/phone.js';

export class CreateOrderDto {
  /** Made by the page. Sending the same order twice returns the first one. */
  @IsUUID() requestId: string;

  @IsString() @MaxLength(60) shopSlug: string;
  @IsUUID() variantId: string;
  @IsInt() @Min(1) quantity: number;

  /** What the customer saw. The order is refused when it no longer matches. */
  @IsBoolean() preorder: boolean;
  @IsInt() expectedAmount: number;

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

  @Trim() @IsString() @MaxLength(120) landmark: string;
}

export class ReferenceDto {
  @Trim()
  @IsString()
  @IsNotEmpty({ message: 'Ajoutez la référence pour que la boutique retrouve votre paiement.' })
  @MaxLength(40)
  reference: string;
}

export class AnswerDto {
  @IsBoolean() received: boolean;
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

export class StepDto extends OrderIdsDto {
  @IsIn(ORDER_STEPS) step: OrderStep;
}

export class AssignDto extends OrderIdsDto {
  @IsUUID() courierId: string;
}
