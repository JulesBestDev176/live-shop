import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, type EntityManager } from 'typeorm';
import { Notification } from '../database/entities.js';

export type NotificationKind =
  | 'order_paid'
  | 'payment_to_check'
  | 'refund_due'
  | 'order_cancelled'
  | 'wave_rejected'
  | 'payment_changed'
  | 'delivered'
  | 'reminder';

@Injectable()
export class NotificationsService {
  constructor(@InjectDataSource() private readonly db: DataSource) {}

  /** Pass the current transaction, so the seller is told only about what was really saved. */
  async notify(
    shopId: string,
    kind: NotificationKind,
    text: string,
    orderId: string | null = null,
    manager: EntityManager = this.db.manager,
  ): Promise<void> {
    await manager.insert(Notification, { shopId, kind, text, orderId });
  }

  latest(shopId: string): Promise<Notification[]> {
    return this.db.manager.find(Notification, {
      where: { shopId },
      order: { createdAt: 'DESC' },
      take: 30,
    });
  }

  async markAllRead(shopId: string): Promise<void> {
    await this.db.manager
      .createQueryBuilder()
      .update(Notification)
      .set({ readAt: () => 'now()' })
      .where('shop_id = :shopId AND read_at IS NULL', { shopId })
      .execute();
  }
}
