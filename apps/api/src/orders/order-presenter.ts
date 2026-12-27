import type { Courier, Order, Payment, Shop } from '../database/entities.js';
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

/** What the customer sees with her private link. */
export function presentForCustomer(
  order: Order,
  shop: Shop,
  payment: Payment | null,
  courier: Courier | null,
) {
  const paying = order.paymentStatus === 'pending';
  const withCourier = order.fulfillmentStatus === 'on_the_way' && !!courier;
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
      mode: payment.provider,
      launchUrl: paying ? payment.launchUrl : null,
      reference: payment.manualReference,
      referenceNotFound: payment.status === 'not_found',
      sendTo:
        paying && payment.provider === 'manual'
          ? { number: shop.manualWaveNumber, holder: shop.manualWaveHolder }
          : null,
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
    // Shown once a courier is on the way, so it cannot be given away before the visit.
    courier: withCourier
      ? { name: courier.name, phone: courier.phone, handoverCode: order.handoverCode }
      : null,
  };
}

export function presentForSeller(
  order: Order,
  payment: Payment | undefined,
  courier: Courier | undefined,
) {
  return {
    id: order.id,
    number: order.number,
    item: presentItem(order),
    paymentStatus: order.paymentStatus,
    fulfillmentStatus: order.fulfillmentStatus,
    customerName: order.customerName,
    customerPhone: order.customerPhone,
    method: order.method,
    zoneName: order.zoneName,
    landmark: order.landmark,
    amountDue: order.amountDue,
    feeToCollect: order.feeMode === 'on_delivery' ? order.deliveryFee : 0,
    paymentMode: payment?.provider ?? null,
    reference: payment?.manualReference ?? null,
    courierName: courier?.name ?? null,
    deliveryIssue: order.deliveryIssue,
    promisedAt: order.promisedAt,
    createdAt: order.createdAt,
    submittedAt: order.submittedAt,
    paidAt: order.paidAt,
    deliveredAt: order.deliveredAt,
  };
}
