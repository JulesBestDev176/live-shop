import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, In, MoreThan } from 'typeorm';
import {
  Courier,
  type FulfillmentStatus,
  Order,
  Payment,
  type Shop,
  Tour,
} from '../database/entities.js';
import { CryptoService } from '../infra/crypto.service.js';
import { badRequest, conflict, notFound } from '../infra/errors.js';
import { PaymentsService } from '../payments/payments.service.js';
import { presentForSeller } from './order-presenter.js';
import type { OrderStep } from './orders.dto.js';

const TOUR_HOURS = 48;
const DONE_SHOWN = 100;

/** From which states each step is possible. Without a courier the seller walks them alone. */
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
    private readonly crypto: CryptoService,
  ) {}

  /** Everything the seller still has to handle, then the last deliveries. */
  async list(shop: Shop) {
    const query = () =>
      this.db.manager.createQueryBuilder(Order, 'o').where('o.shop_id = :id', { id: shop.id });
    const [open, done] = await Promise.all([
      query()
        .andWhere(
          `(o.payment_status IN ('submitted', 'refund_due')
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
    const orders = [...open, ...done];
    if (!orders.length) return [];
    const courierIds = orders.flatMap((order) => (order.courierId ? [order.courierId] : []));
    const [payments, couriers] = await Promise.all([
      this.db.manager.findBy(Payment, { orderId: In(orders.map((order) => order.id)) }),
      this.db.manager.findBy(Courier, { id: In(courierIds) }),
    ]);
    const paymentOf = new Map(payments.map((payment) => [payment.orderId, payment]));
    const courierOf = new Map(couriers.map((courier) => [courier.id, courier]));
    return orders.map((order) =>
      presentForSeller(order, paymentOf.get(order.id), courierOf.get(order.courierId ?? '')),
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
        deliveryIssue: null,
        courierId: null,
        tourId: null,
      },
      deliver: {
        fulfillmentStatus: 'delivered' as const,
        preparedAt: () => 'coalesce(prepared_at, now())',
        deliveredAt: now,
        deliveryProof: 'seller' as const,
        deliveryIssue: null,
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

  /** Gives orders to a courier and returns the private link of the tour. */
  async assign(shop: Shop, courierId: string, orderIds: string[]) {
    if (!shop.couriersEnabled) {
      throw badRequest('COURIERS_OFF', 'Activez d’abord les livreurs dans les réglages.');
    }
    const courier = await this.db.manager.findOneBy(Courier, {
      id: courierId,
      shopId: shop.id,
      active: true,
    });
    if (!courier) throw notFound('Ce livreur n’existe pas.');

    return this.db.transaction(async (manager) => {
      const expiresAt = new Date(Date.now() + TOUR_HOURS * 3_600_000);
      const open = await manager.findOne(Tour, {
        where: { courierId, expiresAt: MoreThan(new Date()) },
        order: { expiresAt: 'DESC' },
      });
      let tourId = open?.id;
      if (tourId) await manager.update(Tour, tourId, { expiresAt });
      else {
        const { identifiers } = await manager.insert(Tour, {
          shopId: shop.id,
          courierId,
          expiresAt,
        });
        tourId = identifiers[0]!.id as string;
      }
      const { affected } = await manager.update(
        Order,
        {
          id: In(orderIds),
          shopId: shop.id,
          paymentStatus: 'paid',
          method: 'delivery',
          fulfillmentStatus: In(['to_prepare', 'prepared']),
        },
        {
          courierId,
          tourId,
          fulfillmentStatus: 'on_the_way',
          preparedAt: () => 'coalesce(prepared_at, now())',
          departedAt: () => 'now()',
          deliveryIssue: null,
          handoverAttempts: 0,
        },
      );
      if (!affected) throw conflict('ORDER_CHANGED', 'Ces commandes ne sont plus à livrer.');
      return {
        courier: { name: courier.name, phone: courier.phone },
        path: `/t/${this.crypto.signLink('tour', tourId)}`,
      };
    });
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
