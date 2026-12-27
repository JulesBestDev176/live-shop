import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, IsNull } from 'typeorm';
import { Live, Order, Product, type Shop } from '../database/entities.js';
import { badRequest, conflict, notFound } from '../infra/errors.js';
import { SettingsService } from '../settings/settings.service.js';
import { ShopsService } from '../shops/shops.service.js';

@Injectable()
export class LivesService {
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly shops: ShopsService,
    private readonly settings: SettingsService,
  ) {}

  /** The live in progress, or the last one so the seller still sees its result. */
  async current(shop: Shop) {
    const live = await this.db.manager.findOne(Live, {
      where: { shopId: shop.id },
      order: { startedAt: 'DESC' },
    });
    if (!live) return null;
    const totals = await this.db.manager
      .createQueryBuilder(Order, 'o')
      .select('count(*)::int', 'orders')
      .addSelect('coalesce(sum(o.amount_due), 0)::int', 'revenue')
      .where(`o.live_id = :id AND o.payment_status = 'paid'`, { id: live.id })
      .getRawOne<{ orders: number; revenue: number }>();
    return {
      startedAt: live.startedAt,
      endedAt: live.endedAt,
      featuredProductId: live.featuredProductId,
      paidOrders: totals!.orders,
      revenue: totals!.revenue,
    };
  }

  async start(shop: Shop): Promise<void> {
    if (shop.status !== 'active') {
      throw badRequest(
        'SHOP_NOT_ACTIVE',
        'Votre boutique doit être validée avant le premier live.',
      );
    }
    const manualAllowed = (await this.settings.value('allow_manual_payment')) === 1;
    if (!this.shops.canTakePayments(shop, manualAllowed)) {
      throw badRequest('NO_PAYMENT', 'Configurez le paiement Wave avant de lancer un live.');
    }
    const first = await this.db.manager.findOne(Product, {
      where: { shopId: shop.id, archivedAt: IsNull() },
      order: { createdAt: 'ASC' },
    });
    if (!first) throw badRequest('NO_PRODUCTS', 'Ajoutez au moins un article avant le live.');
    const inserted = await this.db.manager
      .createQueryBuilder()
      .insert()
      .into(Live)
      .values({ shopId: shop.id, featuredProductId: first.id })
      .orIgnore()
      .returning('id')
      .execute();
    if (!(inserted.raw as unknown[]).length) {
      throw conflict('LIVE_RUNNING', 'Un live est déjà en cours.');
    }
    await this.shops.forgetCatalog(shop.slug);
  }

  async feature(shop: Shop, productId: string): Promise<void> {
    const exists = await this.db.manager.existsBy(Product, {
      id: productId,
      shopId: shop.id,
      archivedAt: IsNull(),
    });
    if (!exists) throw notFound('Cet article n’existe pas.');
    await this.db.manager.update(
      Live,
      { shopId: shop.id, endedAt: IsNull() },
      { featuredProductId: productId },
    );
    await this.shops.forgetCatalog(shop.slug);
  }

  async end(shop: Shop, archiveProducts: boolean): Promise<void> {
    await this.db.transaction(async (manager) => {
      const now = new Date();
      await manager.update(Live, { shopId: shop.id, endedAt: IsNull() }, { endedAt: now });
      if (archiveProducts) {
        await manager.update(
          Product,
          { shopId: shop.id, archivedAt: IsNull() },
          { archivedAt: now },
        );
      }
    });
    await this.shops.forgetCatalog(shop.slug);
  }
}
