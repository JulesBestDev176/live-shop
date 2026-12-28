import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { Order, Shop, type ShopStatus } from '../database/entities.js';
import { conflict, notFound } from '../infra/errors.js';
import { maskPhone } from '../infra/phone.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { ShopsService } from '../shops/shops.service.js';

@Injectable()
export class AdminService {
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly shops: ShopsService,
    private readonly notifications: NotificationsService,
  ) {}

  async overview() {
    const [lives, refunds, rejected, pending] = await Promise.all([
      this.db.query<object[]>(`
        SELECT s.name AS "shopName", l.started_at AS "startedAt",
          p.code AS "productCode", p.name AS "productName",
          count(o.id) FILTER (WHERE o.payment_status IN ('pending', 'submitted'))::int AS holds,
          count(o.id) FILTER (WHERE o.payment_status = 'paid')::int AS orders,
          coalesce(sum(o.amount_due) FILTER (WHERE o.payment_status = 'paid'), 0)::int AS revenue
        FROM lives l
        JOIN shops s ON s.id = l.shop_id
        LEFT JOIN products p ON p.id = l.featured_product_id
        LEFT JOIN orders o ON o.live_id = l.id
        WHERE l.ended_at IS NULL
        GROUP BY l.id, s.id, p.id
        ORDER BY l.started_at
      `),
      this.refundsDue(),
      this.db.query<object[]>(`
        SELECT id, name, wave_rejected_at AS "rejectedAt" FROM shops
        WHERE wave_status = 'rejected' AND status = 'active'
          AND (SELECT value FROM platform_settings WHERE key = 'allow_wave_api') = 1
        ORDER BY wave_rejected_at
      `),
      this.db.query<{ count: number; oldest: Date | null }[]>(`
        SELECT count(*)::int AS count, min(created_at) AS oldest FROM shops WHERE status = 'pending'
      `),
    ]);
    return { lives, refunds, rejectedKeys: rejected, pendingShops: pending[0] };
  }

  listShops() {
    return this.db.query<object[]>(`
      SELECT s.id, s.name, s.slug, s.accent_color AS "accentColor", s.status,
        s.wave_status AS "waveStatus",
        ARRAY(SELECT label FROM payment_methods m WHERE m.shop_id = s.id AND m.enabled
              ORDER BY label) AS "paymentMethods",
        l.started_at AS "lastLiveAt",
        l.id IS NOT NULL AND l.ended_at IS NULL AS live,
        (SELECT count(*)::int FROM orders o WHERE o.shop_id = s.id AND o.payment_status = 'paid'
           AND o.created_at > now() - interval '30 days') AS "orders30d"
      FROM shops s
      LEFT JOIN LATERAL (
        SELECT * FROM lives WHERE shop_id = s.id ORDER BY started_at DESC LIMIT 1
      ) l ON true
      ORDER BY s.status = 'pending' DESC, s.created_at DESC
      LIMIT 1000
    `);
  }

  async setShopStatus(id: string, status: Exclude<ShopStatus, 'pending'>): Promise<void> {
    const shop = await this.db.manager.findOneBy(Shop, { id });
    if (!shop) throw notFound('Cette boutique n’existe pas.');
    await this.db.manager.update(Shop, id, { status });
    await this.shops.forgetCatalog(shop.slug);
  }

  async listPayments() {
    const rows = await this.db.query<{ customerPhone: string }[]>(`
      SELECT o.id AS "orderId", o.number, o.created_at AS "createdAt", s.name AS "shopName",
        o.customer_phone AS "customerPhone", o.amount_due AS amount,
        o.payment_status AS status, p.method_label AS method
      FROM orders o
      JOIN shops s ON s.id = o.shop_id
      LEFT JOIN payments p ON p.order_id = o.id
      ORDER BY o.created_at DESC
      LIMIT 200
    `);
    return {
      refunds: await this.refundsDue(),
      payments: rows.map((row) => ({ ...row, customerPhone: maskPhone(row.customerPhone) })),
    };
  }

  async remindRefund(orderId: string): Promise<void> {
    const order = await this.db.manager.findOneBy(Order, { id: orderId });
    if (order?.paymentStatus !== 'refund_due') {
      throw conflict('ORDER_CHANGED', 'Cette commande n’est plus à rembourser.');
    }
    await this.notifications.notify(
      order.shopId,
      'refund_due',
      `Rappel : remboursez ${order.amountDue} F à ${order.customerName}, commande nº ${order.number}`,
      orderId,
    );
  }

  private refundsDue() {
    return this.db.query<object[]>(`
      SELECT o.id AS "orderId", o.number, s.name AS "shopName", o.amount_due AS amount,
        p.late, o.paid_at AS "paidAt", o.hold_expires_at AS "holdExpiresAt"
      FROM orders o
      JOIN shops s ON s.id = o.shop_id
      JOIN payments p ON p.order_id = o.id
      WHERE o.payment_status = 'refund_due'
      ORDER BY o.paid_at
      LIMIT 100
    `);
  }
}
