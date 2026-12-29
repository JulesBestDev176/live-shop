// Shapes returned by the API.

export interface ShopBrand {
  slug: string;
  name: string;
  accentColor: string;
  logoUrl: string | null;
  contactPhone: string;
}

export interface Variant {
  id: string;
  colorName: string;
  colorHex: string;
  size: string;
  stock: number;
}

export interface CatalogProduct {
  id: string;
  code: string;
  name: string;
  price: number;
  photoUrl: string | null;
  preorderDays: number;
  preorderLeft: number;
  variants: Variant[];
}

export interface Zone {
  id: string;
  name: string;
  fee: number;
}

export type FeeMode = 'with_order' | 'on_delivery';
/** Who confirms the money: Wave's API, or the seller. */
export type PaymentProvider = 'wave' | 'manual';
export type PaymentMethodKind = 'wave' | 'orange_money' | 'yas' | 'other';

export interface PaymentMethod {
  kind: PaymentMethodKind;
  label: string;
  link: string | null;
  number: string | null;
  holder: string | null;
  enabled: boolean;
}

export interface Helper {
  id: string;
  name: string;
  joinedAt: string | null;
}

export interface Catalog {
  shop: ShopBrand & {
    live: boolean;
    open: boolean;
    paymentMethods: Pick<PaymentMethod, 'kind' | 'label'>[];
    feeMode: FeeMode;
    pickupEnabled: boolean;
    holdMinutes: number;
  };
  featuredProductId: string | null;
  zones: Zone[];
  products: CatalogProduct[];
}

export interface OrderItem {
  code: string;
  name: string;
  colorName: string;
  colorHex: string;
  size: string;
  photoUrl: string | null;
  quantity: number;
  unitPrice: number;
  preorder: boolean;
}

export type PaymentStatus =
  'pending' | 'submitted' | 'paid' | 'expired' | 'cancelled' | 'refund_due' | 'refunded';
export type FulfillmentStatus =
  'none' | 'awaiting_stock' | 'to_prepare' | 'prepared' | 'on_the_way' | 'delivered' | 'cancelled';

export interface CustomerOrder {
  number: number;
  shop: ShopBrand;
  item: OrderItem;
  paymentStatus: PaymentStatus;
  fulfillmentStatus: FulfillmentStatus;
  customerName: string;
  method: 'delivery' | 'pickup';
  zoneName: string;
  landmark: string;
  deliveryFee: number;
  feeMode: FeeMode;
  amountDue: number;
  payment: {
    provider: PaymentProvider;
    methodLabel: string;
    launchUrl: string | null;
    number: string | null;
    holder: string | null;
    notFound: boolean;
    canDeclareLate: boolean;
    /** The customer said it was paid. */
    declared: boolean;
  } | null;
  holdSecondsLeft: number;
  preorderDays: number | null;
  promisedAt: string | null;
  paidAt: string | null;
  preparedAt: string | null;
  departedAt: string | null;
  deliveredAt: string | null;
  canCancel: boolean;
}

export interface Account {
  phone: string | null;
  role: 'seller' | 'admin';
  hasShop: boolean;
  /** Helps in someone else's shop: no settings, no products. */
  isHelper: boolean;
}

export type CancelPolicy = 'never' | 'before_preparation' | 'before_departure';

/** Chosen freely by the seller. The admin only gives the starting values. */
export type ShopRule =
  'hold_minutes' | 'answer_hours' | 'preorder_days' | 'delivery_reminder_days' | 'block_after';

export interface SellerShop extends ShopBrand {
  status: 'pending' | 'active' | 'suspended';
  paymentMethods: PaymentMethod[];
  /** What the admin lets shops use. */
  allowedMethods: PaymentMethodKind[];
  waveApiAllowed: boolean;
  waveStatus: 'none' | 'connected' | 'rejected';
  waveWebhookPath: string;
  canSell: boolean;
  cancelPolicy: CancelPolicy;
  acceptLatePayment: boolean;
  feeMode: FeeMode;
  pickupEnabled: boolean;
  settings: Record<ShopRule, number>;
  suggestedDeliveryFee: number;
}

export interface SellerProduct {
  id: string;
  code: string;
  name: string;
  price: number;
  photoUrl: string | null;
  preorderEnabled: boolean;
  preorderDays: number | null;
  preorderMax: number;
  preorderLeft: number;
  archived: boolean;
  variants: Variant[];
}

export interface LiveSummary {
  startedAt: string;
  endedAt: string | null;
  featuredProductId: string | null;
  paidOrders: number;
  revenue: number;
}

export interface SellerOrder {
  id: string;
  number: number;
  item: OrderItem;
  paymentStatus: PaymentStatus;
  fulfillmentStatus: FulfillmentStatus;
  customerName: string;
  customerPhone: string;
  /** Already paid something in this shop. */
  known: boolean;
  method: 'delivery' | 'pickup';
  zoneName: string;
  landmark: string;
  amountDue: number;
  feeToCollect: number;
  provider: PaymentProvider | null;
  methodLabel: string;
  /** Someone new holds as many units as what is left for everyone else. */
  large: boolean;
  /** Declared after the reservation ended. */
  late: boolean;
  /** Sold to someone else meanwhile: if the money came, it has to be sent back. */
  outOfStock: boolean;
  /** Before the units go back on sale by themselves. */
  waitSecondsLeft: number;
  answeredBy: string | null;
  promisedAt: string | null;
  createdAt: string;
  submittedAt: string | null;
  paidAt: string | null;
  deliveredAt: string | null;
}

export interface SellerNotification {
  id: string;
  kind: string;
  text: string;
  read: boolean;
  createdAt: string;
}
