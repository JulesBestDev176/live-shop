import { Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, LessThan } from 'typeorm';
import { Order, Shop } from '../database/entities.js';
import { RedisService } from '../infra/redis.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { PaymentsService } from '../payments/payments.service.js';
import { SettingsService } from '../settings/settings.service.js';

/**
 * Reads the work to do from PostgreSQL, so nothing is lost on a restart. Safe with several
 * API instances: every change is checked again under a lock.
 */
@Injectable()
export class OrdersScheduler {
  private readonly logger = new Logger(OrdersScheduler.name);
  private readonly running = new Set<string>();

  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly payments: PaymentsService,
    private readonly redis: RedisService,
    private readonly settings: SettingsService,
    private readonly notifications: NotificationsService,
  ) {}

  @Interval(5_000)
  expireTick() {
    return this.exclusive('expire', () => this.expireReservations());
  }

  @Interval(10_000)
  paymentsTick() {
    return this.exclusive('payments', () => this.payments.syncOpenPayments());
  }

  @Interval(60_000)
  remindersTick() {
    return this.exclusive('reminders', () => this.sendReminders());
  }

  async expireReservations(): Promise<void> {
    const due = await this.db.manager.find(Order, {
      where: { paymentStatus: 'pending', holdExpiresAt: LessThan(new Date()) },
      select: { id: true },
      order: { holdExpiresAt: 'ASC' },
      take: 200,
    });
    // In small groups: a slow answer from Wave must not hold back everyone else's stock.
    for (let start = 0; start < due.length; start += 10) {
      await Promise.all(
        due.slice(start, start + 10).map(async ({ id }) => {
          if (!(await this.redis.claim(`expire:${id}`, 20))) return;
          await this.payments
            .endUnpaid(id, 'expired')
            .catch((error: unknown) => this.logger.error(`Expiry of ${id}: ${String(error)}`));
        }),
      );
    }
  }

  async sendReminders(): Promise<void> {
    const platform = await this.settings.platform();
    const candidates = await this.db.manager
      .createQueryBuilder(Order, 'o')
      .where('o.reminded_at IS NULL')
      .andWhere(
        `((o.payment_status = 'submitted'
             AND o.submitted_at < now() - make_interval(mins => :manualMinutes))
          OR (o.payment_status = 'paid'
             AND o.fulfillment_status IN ('to_prepare', 'prepared', 'on_the_way')
             AND o.paid_at < now() - interval '1 day'))`,
        { manualMinutes: platform.manual_reminder_minutes.value },
      )
      .take(500)
      .getMany();

    for (const order of candidates) {
      const waitingCheck = order.paymentStatus === 'submitted';
      if (!waitingCheck) {
        const shop = await this.db.manager.findOneByOrFail(Shop, { id: order.shopId });
        const days = this.settings.forShop(shop, platform).delivery_reminder_days;
        const since = order.isPreorder ? (order.promisedAt ?? order.paidAt!) : order.paidAt!;
        if (Date.now() - since.getTime() < days * 86_400_000) continue;
      }
      const { affected } = await this.db.manager
        .createQueryBuilder()
        .update(Order)
        .set({ remindedAt: () => 'now()' })
        .where('id = :id AND reminded_at IS NULL', { id: order.id })
        .execute();
      if (!affected) continue;
      await this.notifications.notify(
        order.shopId,
        'reminder',
        waitingCheck
          ? `Le paiement de ${order.customerName} attend votre réponse`
          : `La commande nº ${order.number} de ${order.customerName} n’est pas encore livrée`,
        order.id,
      );
    }
  }

  private async exclusive(name: string, work: () => Promise<void>): Promise<void> {
    if (this.running.has(name)) return;
    this.running.add(name);
    try {
      await work();
    } catch (error) {
      this.logger.error(`${name}: ${String(error)}`);
    } finally {
      this.running.delete(name);
    }
  }
}
