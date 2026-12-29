import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, In } from 'typeorm';
import {
  type FulfillmentStatus,
  Order,
  Payment,
  type Shop,
  Variant,
} from '../database/entities.js';
import { notFound } from '../infra/errors.js';
import { PaymentsService } from '../payments/payments.service.js';
import { presentForSeller } from './order-presenter.js';
import type { OrderStep } from './orders.dto.js';
import { TrustService } from './trust.service.js';

const DONE_SHOWN = 100;
const SEARCH_SHOWN = 20;
/** From this many units, an order from someone new can be worth a call. */
const MANY_UNITS = 3;

/** From which states each step is possible. */
const STEPS: Record<OrderStep, { from: FulfillmentStatus[]; pickupFrom?: FulfillmentStatus[] }> = {
  stock_arrived: { from: ['awaiting_stock'] },
  prepare: { from: ['to_prepare'] },
  depart: { from: ['to_prepare', 'prepared'], pickupFrom: [] },
  deliver: { from: ['on_the_way'], pickupFrom: ['to_prepare', 'prepared'] },
};

const beforeDeparture = (order: Order) =>
  ['awaiting_stock', 'to_prepare', 'prepared'].includes(order.fulfillmentStatus);

@Injectable()
export class SellerOrdersService {
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly payments: PaymentsService,
    private readonly trust: TrustService,
  ) {}

  /**
   * Everything the seller still has to handle, then the last deliveries. Reservations are part
   * of it: she may see the money before the customer taps "J'ai payé".
   */
  async list(shop: Shop) {
    const query = () =>
      this.db.manager.createQueryBuilder(Order, 'o').where('o.shop_id = :id', { id: shop.id });
    const [open, done] = await Promise.all([
      query()
        .andWhere(
          `(o.payment_status IN ('pending', 'submitted', 'refund_due')
            OR (o.payment_status = 'paid' AND o.fulfillment_status <> 'delivered'))`,
        )
        .orderBy('o.created_at', 'DESC')
        .take(1000)
        .getMany(),
      query()
        .andWhere(`o.fulfillment_status = 'delivered'`)
        .orderBy('o.delivered_at', 'DESC')
        .take(DONE_SHOWN)
        .getMany(),
    ]);
    return this.present(shop, [...open, ...done]);
  }

  /**
   * Finds the order behind some money: by the start of the amount, by the end of the phone number, or by name.
   * Expired orders are included, because money can be found after the wait.
   */
  async search(shop: Shop, text: string) {
    const digits = text.replace(/\D/g, '');
    const query = this.db.manager
      .createQueryBuilder(Order, 'o')
      .where('o.shop_id = :id', { id: shop.id })
      .andWhere(`o.payment_status IN ('submitted', 'pending', 'expired')`);
    if (digits && !/\p{L}/u.test(text)) {
      query.andWhere('(o.amount_due::text LIKE :start OR o.customer_phone LIKE :end)', {
        start: `${digits}%`,
        end: `%${digits}`,
      });
    } else {
      query.andWhere('strpos(lower(o.customer_name), lower(:text)) > 0', { text });
    }
    const orders = await query
      .orderBy(`array_position(ARRAY['submitted', 'pending', 'expired'], o.payment_status)`)
      .addOrderBy('o.created_at', 'DESC')
      .limit(SEARCH_SHOWN)
      .getMany();
    return this.present(shop, orders);
  }

  private async present(shop: Shop, orders: Order[]) {
    if (!orders.length) return [];
    const unpaid = orders.filter((order) => !order.paidAt);
    const waiting = unpaid.filter((order) => order.holdsStock && !order.isPreorder);
    const [payments, known, variants] = await Promise.all([
      this.db.manager.findBy(Payment, { orderId: In(orders.map((order) => order.id)) }),
      this.trust.knownPhones(
        shop.id,
        unpaid.map((order) => order.customerPhone),
      ),
      this.db.manager.find(Variant, {
        where: { id: In(waiting.map((order) => order.variantId)) },
        select: { id: true, stock: true },
      }),
    ]);
    const paymentOf = new Map(payments.map((payment) => [payment.orderId, payment]));
    const stockOf = new Map(variants.map(({ id, stock }) => [id, stock]));
    // At least as many units as what is left for everyone else.
    const large = new Set(
      waiting.filter(
        ({ customerPhone, quantity, variantId }) =>
          !known.has(customerPhone) &&
          quantity >= MANY_UNITS &&
          quantity >= (stockOf.get(variantId) ?? 0),
      ),
    );
    return orders
      .map((order) => ({
        ...presentForSeller(order, paymentOf.get(order.id), known.has(order.customerPhone)),
        large: large.has(order),
      }))
      .filter(
        (order) =>
          order.provider === 'manual' || !['pending', 'expired'].includes(order.paymentStatus),
      );
  }

  /** Orders that already moved on are left alone: two taps on a slow network are harmless. */
  async step(shop: Shop, orderIds: string[], step: OrderStep): Promise<void> {
    const { from, pickupFrom } = STEPS[step];
    const now = () => 'now()';
    const changes = {
      stock_arrived: { fulfillmentStatus: 'to_prepare' as const },
      prepare: { fulfillmentStatus: 'prepared' as const, preparedAt: now },
      depart: {
        fulfillmentStatus: 'on_the_way' as const,
        preparedAt: () => 'coalesce(prepared_at, now())',
        departedAt: now,
      },
      deliver: {
        fulfillmentStatus: 'delivered' as const,
        preparedAt: () => 'coalesce(prepared_at, now())',
        deliveredAt: now,
      },
    }[step];

    for (const [method, states] of [
      ['delivery', from],
      ['pickup', pickupFrom ?? from],
    ] as const) {
      if (!states.length) continue;
      await this.db.manager.update(
        Order,
        {
          id: In(orderIds),
          shopId: shop.id,
          paymentStatus: 'paid',
          method,
          fulfillmentStatus: In(states),
        },
        changes,
      );
    }
  }

  async cancel(shop: Shop, orderId: string): Promise<void> {
    await this.mine(shop, orderId);
    await this.payments.cancelPaid(orderId, beforeDeparture);
  }

  /** The seller sent the money back by hand. */
  async refunded(shop: Shop, orderId: string): Promise<void> {
    await this.mine(shop, orderId);
    await this.payments.markRefunded(orderId);
  }

  async retryRefund(shop: Shop, orderId: string): Promise<void> {
    await this.mine(shop, orderId);
    await this.payments.refund(orderId);
  }

  private async mine(shop: Shop, orderId: string): Promise<void> {
    if (!(await this.db.manager.existsBy(Order, { id: orderId, shopId: shop.id }))) {
      throw notFound('Cette commande n’existe pas.');
    }
  }
}
