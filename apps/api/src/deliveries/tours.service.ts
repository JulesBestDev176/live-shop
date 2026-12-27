import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, In } from 'typeorm';
import { Courier, Order, Shop, Tour } from '../database/entities.js';
import { CryptoService, safeEqual } from '../infra/crypto.service.js';
import { badRequest, conflict, notFound } from '../infra/errors.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { SettingsService } from '../settings/settings.service.js';
import { presentShopBrand } from '../shops/shop-presenter.js';

export const DELIVERY_ISSUES = {
  absent: 'La cliente est absente',
  no_answer: 'Elle ne répond pas au téléphone',
  address: 'L’adresse est introuvable',
  refused: 'Elle refuse l’article',
} as const;
export type DeliveryIssue = keyof typeof DELIVERY_ISSUES;

@Injectable()
export class ToursService {
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly crypto: CryptoService,
    private readonly settings: SettingsService,
    private readonly notifications: NotificationsService,
  ) {}

  async read(token: string) {
    const tour = await this.open(token);
    const [shop, courier, orders] = await Promise.all([
      this.db.manager.findOneByOrFail(Shop, { id: tour.shopId }),
      this.db.manager.findOneByOrFail(Courier, { id: tour.courierId }),
      this.db.manager.find(Order, {
        where: { tourId: tour.id, fulfillmentStatus: In(['on_the_way', 'delivered']) },
        order: { zoneName: 'ASC', paidAt: 'ASC' },
      }),
    ]);
    return {
      shop: presentShopBrand(shop),
      courierName: courier.name,
      stops: orders.map((order) => {
        const delivered = order.fulfillmentStatus === 'delivered';
        return {
          id: order.id,
          delivered,
          customerName: order.customerName,
          // Not needed any more once the parcel is handed over.
          customerPhone: delivered ? null : order.customerPhone,
          zoneName: order.zoneName,
          landmark: delivered ? '' : order.landmark,
          productName: order.productName,
          colorName: order.colorName,
          size: order.size,
          quantity: order.quantity,
          toCollect: order.feeMode === 'on_delivery' ? order.deliveryFee : 0,
        };
      }),
    };
  }

  /** The code proves the customer has the parcel. Few tries, since 4 digits can be guessed. */
  async deliver(token: string, orderId: string, code: string): Promise<void> {
    const tour = await this.open(token);
    const limit = await this.settings.value('handover_attempts');
    // Outside any transaction: a failed try must stay counted.
    const attempt = await this.db.manager
      .createQueryBuilder()
      .update(Order)
      .set({ handoverAttempts: () => 'handover_attempts + 1' })
      .where(
        `id = :orderId AND tour_id = :tourId AND fulfillment_status = 'on_the_way'
         AND handover_attempts < :limit`,
        { orderId, tourId: tour.id, limit },
      )
      .execute();
    const order = await this.db.manager.findOneBy(Order, { id: orderId, tourId: tour.id });
    if (!order) throw notFound('Cette livraison ne fait plus partie de votre tournée.');
    if (order.fulfillmentStatus === 'delivered') return;
    if (!attempt.affected) {
      throw conflict('CODE_LOCKED', 'Trop d’essais. Appelez la boutique pour confirmer la remise.');
    }
    if (!safeEqual(order.handoverCode, code)) {
      throw badRequest('WRONG_CODE', 'Ce code ne correspond pas.');
    }
    await this.db.transaction(async (manager) => {
      const { affected } = await manager.update(
        Order,
        { id: orderId, tourId: tour.id, fulfillmentStatus: 'on_the_way' },
        { fulfillmentStatus: 'delivered', deliveredAt: new Date(), deliveryProof: 'code' },
      );
      if (!affected) return;
      await this.notifications.notify(
        order.shopId,
        'delivered',
        `Commande nº ${order.number} livrée à ${order.customerName}`,
        orderId,
        manager,
      );
    });
  }

  /** Sends the order back to the seller's list, with the reason. */
  async reportIssue(token: string, orderId: string, issue: DeliveryIssue): Promise<void> {
    const tour = await this.open(token);
    await this.db.transaction(async (manager) => {
      const { affected } = await manager.update(
        Order,
        { id: orderId, tourId: tour.id, fulfillmentStatus: 'on_the_way' },
        {
          fulfillmentStatus: 'prepared',
          deliveryIssue: DELIVERY_ISSUES[issue],
          courierId: null,
          tourId: null,
          departedAt: null,
        },
      );
      if (!affected) throw notFound('Cette livraison ne fait plus partie de votre tournée.');
      const order = await manager.findOneByOrFail(Order, { id: orderId });
      await this.notifications.notify(
        order.shopId,
        'delivery_issue',
        `Commande nº ${order.number} pas livrée. ${DELIVERY_ISSUES[issue]}`,
        orderId,
        manager,
      );
    });
  }

  private async open(token: string): Promise<Tour> {
    const id = this.crypto.readLink('tour', token);
    const tour = id && (await this.db.manager.findOneBy(Tour, { id }));
    if (!tour || tour.expiresAt < new Date()) {
      throw notFound('Ce lien de tournée n’est plus valable. Demandez-en un à la boutique.');
    }
    return tour;
  }
}
