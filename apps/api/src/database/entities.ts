import { Column, Entity, PrimaryColumn, PrimaryGeneratedColumn } from 'typeorm';
import type { SettingKey } from '../settings/setting-keys.js';

// Tables are created by the SQL migrations. These classes only describe them,
// with plain id columns instead of relations so every join is visible in the code.

export type Role = 'seller' | 'admin';
export type ShopStatus = 'pending' | 'active' | 'suspended';
/** Who confirms the money: Wave's API, or the seller after looking at her account. */
export type PaymentProvider = 'wave' | 'manual';
export const PAYMENT_METHOD_KINDS = ['wave', 'orange_money', 'yas', 'other'] as const;
export type PaymentMethodKind = (typeof PAYMENT_METHOD_KINDS)[number];
export type WaveStatus = 'none' | 'connected' | 'rejected';
export type CancelPolicy = 'never' | 'before_preparation' | 'before_departure';
export type FeeMode = 'with_order' | 'on_delivery';
export type DeliveryMethod = 'delivery' | 'pickup';
export type OrderPaymentStatus =
  'pending' | 'submitted' | 'paid' | 'expired' | 'cancelled' | 'refund_due' | 'refunded';
export type FulfillmentStatus =
  'none' | 'awaiting_stock' | 'to_prepare' | 'prepared' | 'on_the_way' | 'delivered' | 'cancelled';
export type PaymentRecordStatus =
  'open' | 'submitted' | 'not_found' | 'succeeded' | 'closed' | 'refund_due' | 'refunded';

@Entity('users')
export class User {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column('text') phone: string;
  @Column('text') role: Role;
  @Column('timestamptz') createdAt: Date;
}

@Entity('sessions')
export class Session {
  @PrimaryColumn('text') tokenHash: string;
  /** One of the two is set. */
  @Column('uuid', { nullable: true }) userId: string | null;
  @Column('uuid', { nullable: true }) helperId: string | null;
  @Column('timestamptz') expiresAt: Date;
  /** Last time a code sent to the phone was typed in this session. */
  @Column('timestamptz') verifiedAt: Date;
}

@Entity('platform_settings')
export class PlatformSetting {
  @PrimaryColumn('text') key: SettingKey;
  @Column('integer') value: number;
}

@Entity('shops')
export class Shop {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column('uuid') ownerId: string;
  @Column('text') slug: string;
  @Column('text') name: string;
  @Column('text') contactPhone: string;
  @Column('text') accentColor: string;
  @Column('text', { nullable: true }) logoKey: string | null;
  @Column('text') status: ShopStatus;
  @Column('text') waveStatus: WaveStatus;
  /** Never selected by default, so it cannot leak through an API response. */
  @Column('text', { nullable: true, select: false }) waveApiKeyEncrypted: string | null;
  @Column('text', { nullable: true, select: false }) waveWebhookSecretEncrypted: string | null;
  @Column('timestamptz', { nullable: true }) waveRejectedAt: Date | null;
  @Column('jsonb') settingOverrides: Partial<Record<SettingKey, number>>;
  @Column('text') cancelPolicy: CancelPolicy;
  @Column('boolean') acceptLatePayment: boolean;
  @Column('text') feeMode: FeeMode;
  @Column('boolean') pickupEnabled: boolean;
  @Column('integer') lastOrderNumber: number;
  @Column('timestamptz') createdAt: Date;
}

@Entity('helpers')
export class Helper {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column('uuid') shopId: string;
  @Column('text') name: string;
  @Column('text', { nullable: true }) inviteHash: string | null;
  @Column('timestamptz', { nullable: true }) inviteExpiresAt: Date | null;
  @Column('timestamptz', { nullable: true }) joinedAt: Date | null;
  @Column('timestamptz') createdAt: Date;
}

@Entity('payment_methods')
export class PaymentMethod {
  @PrimaryColumn('uuid') shopId: string;
  @PrimaryColumn('text') kind: PaymentMethodKind;
  @Column('text') label: string;
  @Column('text', { nullable: true }) link: string | null;
  @Column('text', { nullable: true }) number: string | null;
  @Column('text', { nullable: true }) holder: string | null;
  @Column('boolean') enabled: boolean;
}

@Entity('delivery_zones')
export class DeliveryZone {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column('uuid') shopId: string;
  @Column('text') name: string;
  @Column('integer') fee: number;
  @Column('timestamptz') createdAt: Date;
}

@Entity('products')
export class Product {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column('uuid') shopId: string;
  @Column('text') code: string;
  @Column('text') name: string;
  @Column('integer') price: number;
  @Column('text', { nullable: true }) photoKey: string | null;
  @Column('boolean') preorderEnabled: boolean;
  /** Null means "use the shop's delay". */
  @Column('integer', { nullable: true }) preorderDays: number | null;
  @Column('integer') preorderMax: number;
  @Column('integer') preorderCount: number;
  @Column('timestamptz', { nullable: true }) archivedAt: Date | null;
  @Column('timestamptz') createdAt: Date;
}

@Entity('variants')
export class Variant {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column('uuid') productId: string;
  @Column('text') colorName: string;
  @Column('text') colorHex: string;
  /** Empty when the product has a single size. */
  @Column('text') size: string;
  /** Units that can still be reserved. Units held by an unpaid order are already out. */
  @Column('integer') stock: number;
  @Column('integer') position: number;
  @Column('boolean') active: boolean;
}

@Entity('lives')
export class Live {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column('uuid') shopId: string;
  @Column('uuid', { nullable: true }) featuredProductId: string | null;
  @Column('timestamptz') startedAt: Date;
  @Column('timestamptz', { nullable: true }) endedAt: Date | null;
}

@Entity('orders')
export class Order {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column('uuid') requestId: string;
  @Column('uuid') shopId: string;
  @Column('uuid', { nullable: true }) liveId: string | null;
  @Column('integer') number: number;
  @Column('text') paymentStatus: OrderPaymentStatus;
  @Column('text') fulfillmentStatus: FulfillmentStatus;
  @Column('boolean') holdsStock: boolean;

  @Column('uuid') productId: string;
  @Column('uuid') variantId: string;
  @Column('text') productCode: string;
  @Column('text') productName: string;
  @Column('text') colorName: string;
  @Column('text') colorHex: string;
  @Column('text') size: string;
  @Column('text', { nullable: true }) photoKey: string | null;
  @Column('integer') unitPrice: number;
  @Column('integer') quantity: number;
  @Column('boolean') isPreorder: boolean;
  @Column('integer', { nullable: true }) preorderDays: number | null;

  @Column('text') customerName: string;
  @Column('text') customerPhone: string;
  @Column('uuid', { nullable: true }) deviceId: string | null;
  /** Keyed hash of the internet connection. Null when it is unknown. */
  @Column('text', { nullable: true }) networkHash: string | null;
  /** The seller unblocked this person: a payment never found no longer counts. */
  @Column('boolean') forgiven: boolean;
  @Column('text') method: DeliveryMethod;
  @Column('text') zoneName: string;
  @Column('text') landmark: string;
  @Column('integer') deliveryFee: number;
  @Column('text') feeMode: FeeMode;
  /** What the customer pays now. Excludes the delivery fee when it is paid on delivery. */
  @Column('integer') amountDue: number;

  @Column('text') cancelPolicy: CancelPolicy;
  @Column('boolean') acceptLatePayment: boolean;
  @Column('timestamptz') holdExpiresAt: Date;
  @Column('timestamptz', { nullable: true }) promisedAt: Date | null;

  @Column('timestamptz', { nullable: true }) remindedAt: Date | null;

  @Column('timestamptz') createdAt: Date;
  @Column('timestamptz', { nullable: true }) submittedAt: Date | null;
  @Column('timestamptz', { nullable: true }) paidAt: Date | null;
  @Column('timestamptz', { nullable: true }) preparedAt: Date | null;
  @Column('timestamptz', { nullable: true }) departedAt: Date | null;
  @Column('timestamptz', { nullable: true }) deliveredAt: Date | null;
  @Column('timestamptz', { nullable: true }) cancelledAt: Date | null;
}

@Entity('payments')
export class Payment {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column('uuid') orderId: string;
  @Column('uuid') shopId: string;
  @Column('text') provider: PaymentProvider;
  @Column('text') method: PaymentMethodKind;
  @Column('text') methodLabel: string;
  @Column('text') status: PaymentRecordStatus;
  @Column('integer') amount: number;
  @Column('text', { nullable: true }) launchUrl: string | null;
  @Column('text', { nullable: true }) payNumber: string | null;
  @Column('text', { nullable: true }) payHolder: string | null;
  @Column('text', { nullable: true }) waveSessionId: string | null;
  @Column('text', { nullable: true }) transactionId: string | null;
  @Column('text', { nullable: true }) answeredBy: string | null;
  /** Paid after the reservation ended. */
  @Column('boolean') late: boolean;
  @Column('timestamptz', { nullable: true }) closedAt: Date | null;
  @Column('timestamptz', { nullable: true }) completedAt: Date | null;
  @Column('timestamptz', { nullable: true }) refundedAt: Date | null;
  @Column('timestamptz') createdAt: Date;
}

@Entity('notifications')
export class Notification {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column('uuid') shopId: string;
  @Column('uuid', { nullable: true }) orderId: string | null;
  @Column('text') kind: string;
  @Column('text') text: string;
  @Column('timestamptz', { nullable: true }) readAt: Date | null;
  @Column('timestamptz') createdAt: Date;
}

export const ENTITIES = [
  User,
  Session,
  PlatformSetting,
  Shop,
  DeliveryZone,
  Product,
  Variant,
  Live,
  Order,
  Payment,
  PaymentMethod,
  Helper,
  Notification,
];
