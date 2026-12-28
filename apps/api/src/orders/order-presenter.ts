import type { Order, Payment, Shop } from '../database/entities.js';
import { mediaUrl, presentShopBrand } from '../shops/shop-presenter.js';

const presentItem = (order: Order) => ({
  code: order.productCode,
  name: order.productName,
  colorName: order.colorName,
  colorHex: order.colorHex,
  size: order.size,
  photoUrl: mediaUrl(order.photoKey),
  quantity: order.quantity,
  unitPrice: order.unitPrice,
  preorder: order.isPreorder,
});

export function canCustomerCancel(order: Order): boolean {
  if (order.paymentStatus !== 'paid') return false;
  const before = {
    never: [],
    before_preparation: ['awaiting_stock', 'to_prepare'],
    before_departure: ['awaiting_stock', 'to_prepare', 'prepared'],
  }[order.cancelPolicy] as string[];
  return before.includes(order.fulfillmentStatus);
}

/** She paid but forgot to say so before the end of the reservation. One late try only. */
export const canDeclareLate = (order: Order, payment: Payment): boolean =>
  order.paymentStatus === 'expired' && payment.provider === 'manual' && order.submittedAt === null;

/** What the customer sees with her private link. */
export function presentForCustomer(order: Order, shop: Shop, payment: Payment | null) {
  const paying = order.paymentStatus === 'pending';
  return {
    number: order.number,
    shop: presentShopBrand(shop),
    item: presentItem(order),
    paymentStatus: order.paymentStatus,
    fulfillmentStatus: order.fulfillmentStatus,
    customerName: order.customerName,
    method: order.method,
    zoneName: order.zoneName,
    landmark: order.landmark,
    deliveryFee: order.deliveryFee,
    feeMode: order.feeMode,
    amountDue: order.amountDue,
    payment: payment && {
      provider: payment.provider,
      methodLabel: payment.methodLabel,
      launchUrl: paying ? payment.launchUrl : null,
      number: paying ? payment.payNumber : null,
      holder: paying ? payment.payHolder : null,
      notFound: payment.status === 'not_found',
      canDeclareLate: canDeclareLate(order, payment),
      declared: order.submittedAt !== null,
    },
    // Seconds rather than a date: the clock of a phone is often wrong.
    holdSecondsLeft: paying
      ? Math.max(0, Math.round((order.holdExpiresAt.getTime() - Date.now()) / 1000))
      : 0,
    preorderDays: order.preorderDays,
    promisedAt: order.promisedAt,
    paidAt: order.paidAt,
    preparedAt: order.preparedAt,
    departedAt: order.departedAt,
    deliveredAt: order.deliveredAt,
    canCancel: canCustomerCancel(order),
  };
}

export function presentForSeller(order: Order, payment: Payment | undefined, known = false) {
  return {
    id: order.id,
    number: order.number,
    item: presentItem(order),
    paymentStatus: order.paymentStatus,
    fulfillmentStatus: order.fulfillmentStatus,
    customerName: order.customerName,
    customerPhone: order.customerPhone,
    known,
    method: order.method,
    zoneName: order.zoneName,
    landmark: order.landmark,
    amountDue: order.amountDue,
    feeToCollect: order.feeMode === 'on_delivery' ? order.deliveryFee : 0,
    provider: payment?.provider ?? null,
    methodLabel: payment?.methodLabel ?? '',
    late: payment?.late ?? false,
    answeredBy: payment?.answeredBy ?? null,
    /** Before the units go back on sale by themselves. */
    waitSecondsLeft: Math.max(0, Math.round((order.holdExpiresAt.getTime() - Date.now()) / 1000)),
    outOfStock: order.paymentStatus === 'submitted' && !order.holdsStock,
    promisedAt: order.promisedAt,
    createdAt: order.createdAt,
    submittedAt: order.submittedAt,
    paidAt: order.paidAt,
    deliveredAt: order.deliveredAt,
  };
}
