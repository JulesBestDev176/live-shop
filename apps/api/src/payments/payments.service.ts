import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, type EntityManager, In } from 'typeorm';
import { ENV, type Env } from '../config/config.module.js';
import { Order, Payment, Shop } from '../database/entities.js';
import { CryptoService } from '../infra/crypto.service.js';
import { badRequest, conflict } from '../infra/errors.js';
import { RedisService } from '../infra/redis.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { canDeclareLate } from '../orders/order-presenter.js';
import { StockService } from '../orders/stock.service.js';
import { SettingsService } from '../settings/settings.service.js';
import { linkWithAmount, METHOD_LABELS, type OfferedMethod } from '../shops/payment-methods.js';
import { ShopsService } from '../shops/shops.service.js';
import { WaveClient, WaveKeyRejectedError, type WaveSession } from './wave.client.js';

/** Wave links live 30 minutes. After this, an unanswered one can no longer be paid. */
const WAVE_LINK_MAX_MINUTES = 40;

const describe = (order: Order) =>
  `${order.productCode} ${order.colorName.toLowerCase()}${order.size ? `, taille ${order.size}` : ''} × ${order.quantity}`;

/**
 * Moves money states. Two rules hold everywhere:
 * - an order becomes paid only after Wave's own API (or the seller, in manual mode) says so;
 * - each change locks the order first, so repeating a confirmation has no effect.
 */
@Injectable()
export class PaymentsService {
  private readonly logger = new Logger(PaymentsService.name);

  constructor(
    @InjectDataSource() private readonly db: DataSource,
    @Inject(ENV) private readonly env: Env,
    private readonly wave: WaveClient,
    private readonly stock: StockService,
    private readonly shops: ShopsService,
    private readonly settings: SettingsService,
    private readonly crypto: CryptoService,
    private readonly redis: RedisService,
    private readonly notifications: NotificationsService,
  ) {}

  /** Checks a key with Wave before saving it, so a typo shows up now and not during a live. */
  async connectWave(shop: Shop, apiKey: string, webhookSecret?: string): Promise<void> {
    try {
      await this.wave.checkKey(apiKey);
    } catch (error) {
      if (error instanceof WaveKeyRejectedError) {
        throw badRequest('WAVE_KEY_REJECTED', 'Wave a refusé cette clé. Vérifiez-la et réessayez.');
      }
      this.logger.warn(String(error));
      throw conflict('WAVE_UNAVAILABLE', 'Wave ne répond pas. Réessayez dans un instant.');
    }
    await this.shops.saveWaveKey(shop, apiKey, webhookSecret);
  }

  /** Asks Wave for a payment link. When that fails the units go straight back on sale. */
  async openWave(order: Order): Promise<void> {
    const customerUrl = `${this.env.webUrl}/c/${this.crypto.signLink('order', order.id)}`;
    try {
      const session = await this.wave.createSession(await this.apiKey(order.shopId), {
        amount: order.amountDue,
        reference: order.id,
        successUrl: customerUrl,
        errorUrl: customerUrl,
      });
      await this.db.manager.insert(Payment, {
        orderId: order.id,
        shopId: order.shopId,
        provider: 'wave',
        method: 'wave',
        methodLabel: METHOD_LABELS.wave,
        amount: order.amountDue,
        waveSessionId: session.id,
        launchUrl: session.wave_launch_url,
      });
    } catch (error) {
      await this.dropUnpaid(order.id, 'cancelled');
      await this.reportKeyProblem(order.shopId, error);
      this.logger.error(`Order ${order.id}: ${String(error)}`);
      throw conflict(
        'PAYMENT_UNAVAILABLE',
        'Le paiement Wave ne répond pas. Rien n’a été débité, réessayez dans un instant.',
      );
    }
  }

  async openManual(manager: EntityManager, order: Order, method: OfferedMethod): Promise<void> {
    await manager.insert(Payment, {
      orderId: order.id,
      shopId: order.shopId,
      provider: 'manual',
      method: method.kind,
      methodLabel: method.label,
      launchUrl: method.link && linkWithAmount(method.link, order.amountDue),
      payNumber: method.number,
      payHolder: method.holder,
      amount: order.amountDue,
    });
  }

  /** Reads the session at Wave and applies what it says. */
  async syncWave(payment: Payment): Promise<void> {
    if (payment.provider !== 'wave' || payment.status !== 'open' || !payment.waveSessionId) return;
    let session: WaveSession;
    try {
      session = await this.wave.getSession(
        await this.apiKey(payment.shopId),
        payment.waveSessionId,
      );
    } catch (error) {
      await this.reportKeyProblem(payment.shopId, error);
      this.logger.warn(`Payment ${payment.id}: ${String(error)}`);
      return;
    }
    if (session.payment_status === 'succeeded') {
      const matches =
        session.client_reference === payment.orderId &&
        session.currency === 'XOF' &&
        Number(session.amount) === payment.amount;
      if (!matches) {
        this.logger.error(`Payment ${payment.id}: Wave session ${session.id} does not match`);
        return;
      }
      await this.settle(payment.orderId, session.transaction_id);
    } else if (session.checkout_status === 'expired') {
      await this.closePayment(payment.id);
    }
  }

  /** Called while the customer waits on the payment page. */
  async syncOrder(orderId: string): Promise<void> {
    const payment = await this.db.manager.findOneBy(Payment, { orderId });
    if (payment && (await this.redis.claim(`wave:sync:${payment.id}`, 3))) {
      await this.syncWave(payment);
    }
  }

  async syncSession(waveSessionId: string, shopId: string): Promise<void> {
    const payment = await this.db.manager.findOneBy(Payment, { waveSessionId, shopId });
    if (payment) await this.syncWave(payment);
  }

  /**
   * Safety net behind webhooks and customer polling. Also catches money that arrives after
   * the reservation ended while Wave was unreachable.
   */
  async syncOpenPayments(): Promise<void> {
    const open = await this.db.manager.find(Payment, {
      where: { provider: 'wave', status: 'open' },
      order: { createdAt: 'ASC' },
      take: 500,
    });
    for (const payment of open) {
      if (!(await this.redis.claim(`wave:watch:${payment.id}`, 30))) continue;
      await this.syncWave(payment);
      const ageMinutes = (Date.now() - payment.createdAt.getTime()) / 60_000;
      const unanswered = await this.db.manager.existsBy(Payment, {
        id: payment.id,
        status: 'open',
      });
      if (unanswered && ageMinutes > 24 * 60) {
        this.logger.error(`Payment ${payment.id}: no answer from Wave for a day, closing it`);
        await this.closePayment(payment.id);
      } else if (unanswered && ageMinutes > WAVE_LINK_MAX_MINUTES) {
        this.logger.warn(`Payment ${payment.id}: still open after ${Math.round(ageMinutes)} min`);
      }
    }
  }

  /** The seller found the money, or Wave confirmed it. */
  async settle(
    orderId: string,
    transactionId: string | null,
    helper: string | null = null,
  ): Promise<void> {
    const outcome = await this.db.transaction(async (manager) => {
      const order = await this.lockOrder(manager, orderId);
      const waiting = order.paymentStatus === 'pending' || order.paymentStatus === 'submitted';
      const tooLate = order.paymentStatus === 'expired' || order.paymentStatus === 'cancelled';
      if (!waiting && !tooLate) return 'already_settled';

      const now = new Date();
      // The customer changed their mind on a cancelled order: refund, never revive it.
      const accepted =
        order.paymentStatus !== 'cancelled' &&
        (order.holdsStock || (await this.takeAgain(manager, order)));
      await manager.update(
        Payment,
        { orderId },
        {
          status: accepted ? 'succeeded' : 'refund_due',
          transactionId,
          answeredBy: helper,
          ...(tooLate && { late: true }),
          completedAt: now,
        },
      );
      if (!accepted) {
        await manager.update(Order, orderId, {
          paymentStatus: 'refund_due',
          fulfillmentStatus: 'cancelled',
          paidAt: now,
        });
        return 'refund';
      }
      await manager.update(Order, orderId, {
        paymentStatus: 'paid',
        paidAt: now,
        holdsStock: true,
        fulfillmentStatus: order.isPreorder ? 'awaiting_stock' : 'to_prepare',
        promisedAt: order.isPreorder
          ? new Date(now.getTime() + (order.preorderDays ?? 0) * 86_400_000)
          : null,
      });
      await this.notifications.notify(
        order.shopId,
        'order_paid',
        `${order.customerName} a payé ${describe(order)}`,
        orderId,
        manager,
      );
      return 'paid';
    });
    if (outcome === 'refund') await this.refund(orderId);
  }

  /**
   * The customer says the money was sent. The units then wait for the seller, for as long as she
   * chose. No notification: people also say it without paying, and she starts from her money.
   */
  async declarePaid(orderId: string): Promise<void> {
    const platform = await this.settings.platform();
    await this.db.transaction(async (manager) => {
      const order = await this.lockOrder(manager, orderId);
      if (order.paymentStatus === 'submitted') return; // A second tap.
      const payment = await manager.findOneByOrFail(Payment, { orderId });
      const shop = await manager.findOneByOrFail(Shop, { id: order.shopId });
      const { answer_hours: answerHours } = this.settings.forShop(shop, platform);
      if (payment.provider !== 'manual') throw badRequest('NOT_MANUAL', 'Payez avec le lien Wave.');
      const late = canDeclareLate(order, payment);
      if (order.paymentStatus !== 'pending' && !late) {
        throw conflict('ORDER_CHANGED', 'Cette commande a changé. Rechargez la page.');
      }
      // Late and sold out: the seller still has to look, because the money may need a refund.
      const holdsStock = order.holdsStock || (await this.takeAgain(manager, order));
      await manager.update(Payment, payment.id, { status: 'submitted', late });
      await manager.update(Order, orderId, {
        paymentStatus: 'submitted',
        holdsStock,
        submittedAt: new Date(),
        holdExpiresAt: new Date(Date.now() + answerHours * 3_600_000),
      });
    });
  }

  /** The seller's answer for one or many orders. Those already answered are left as they are. */
  async answerManual(
    shop: Shop,
    orderIds: string[],
    received: boolean,
    helper: string | null,
  ): Promise<void> {
    const orders = await this.db.manager
      .createQueryBuilder(Order, 'o')
      .innerJoin(Payment, 'p', `p.order_id = o.id AND p.provider = 'manual'`)
      .where('o.id IN (:...orderIds) AND o.shop_id = :shopId', { orderIds, shopId: shop.id })
      .andWhere('o.payment_status IN (:...statuses)', {
        // The money can be seen before the customer says so, or found after the wait.
        statuses: received ? ['submitted', 'pending', 'expired'] : ['submitted'],
      })
      .getMany();
    for (const { id } of orders) {
      if (received) await this.settle(id, null, helper);
      else await this.giveUp(id, helper);
    }
  }

  /**
   * The seller does not wait for the end of the delay. The units go back on sale at once, and
   * the order can still be confirmed if the money turns up.
   */
  private async giveUp(orderId: string, helper: string | null): Promise<void> {
    await this.db.transaction(async (manager) => {
      const order = await this.lockOrder(manager, orderId);
      if (order.paymentStatus !== 'submitted') return;
      await this.stock.release(manager, order);
      await manager.update(Order, orderId, {
        paymentStatus: 'expired',
        holdsStock: false,
        forgiven: true, // Her choice, not proof of a false payment.
      });
      await manager.update(Payment, { orderId }, { status: 'not_found', answeredBy: helper });
    });
  }

  /** Tries to reserve the units again for an order whose reservation ended. */
  private async takeAgain(manager: EntityManager, order: Order): Promise<boolean> {
    if (!order.acceptLatePayment) return false;
    return order.isPreorder
      ? this.stock.takePreorder(manager, order.productId, order.quantity)
      : this.stock.takeStock(manager, order.variantId, order.quantity);
  }

  /**
   * Ends an unpaid reservation. The Wave link is closed first: when Wave says it was paid in
   * the meantime, the order is settled instead.
   */
  async endUnpaid(orderId: string, reason: 'expired' | 'cancelled'): Promise<void> {
    const payment = await this.db.manager.findOneBy(Payment, { orderId });
    if (payment?.provider === 'wave' && payment.status === 'open' && payment.waveSessionId) {
      try {
        const key = await this.apiKey(payment.shopId);
        if ((await this.wave.expireSession(key, payment.waveSessionId)) === 'expired') {
          await this.closePayment(payment.id);
        } else {
          await this.syncWave(payment);
        }
      } catch (error) {
        // The payment stays open and `syncOpenPayments` keeps watching it.
        await this.reportKeyProblem(payment.shopId, error);
        this.logger.warn(`Payment ${payment.id}: could not close the link. ${String(error)}`);
      }
    }
    await this.dropUnpaid(orderId, reason);
  }

  /** Cancels a paid order and refunds it. `allowed` is checked again once the order is locked. */
  async cancelPaid(orderId: string, allowed: (order: Order) => boolean): Promise<void> {
    await this.db.transaction(async (manager) => {
      const order = await this.lockOrder(manager, orderId);
      if (order.paymentStatus !== 'paid' || !allowed(order)) {
        throw conflict('CANNOT_CANCEL', 'Cette commande ne peut plus être annulée.');
      }
      await this.stock.release(manager, order);
      await manager.update(Order, orderId, {
        paymentStatus: 'refund_due',
        fulfillmentStatus: 'cancelled',
        holdsStock: false,
        cancelledAt: new Date(),
      });
      await manager.update(Payment, { orderId }, { status: 'refund_due' });
    });
    await this.refund(orderId);
  }

  /** Refunds through Wave when possible. Otherwise the seller is asked to do it. */
  async refund(orderId: string): Promise<void> {
    const payment = await this.db.manager.findOneByOrFail(Payment, { orderId });
    if (payment.status !== 'refund_due') return;
    const order = await this.db.manager.findOneByOrFail(Order, { id: orderId });
    if (payment.provider === 'wave' && payment.waveSessionId) {
      try {
        await this.wave.refund(await this.apiKey(payment.shopId), payment.waveSessionId);
        await this.markRefunded(orderId);
        await this.notifications.notify(
          order.shopId,
          'order_cancelled',
          `Commande nº ${order.number} annulée, ${order.customerName} est remboursée`,
          orderId,
        );
        return;
      } catch (error) {
        await this.reportKeyProblem(payment.shopId, error);
        this.logger.error(`Refund of order ${orderId} failed: ${String(error)}`);
      }
    }
    await this.notifications.notify(
      order.shopId,
      'refund_due',
      `Remboursez ${order.amountDue} F à ${order.customerName}, commande nº ${order.number}`,
      orderId,
    );
  }

  /** Used after a Wave refund, or when the seller refunded by hand. */
  async markRefunded(orderId: string): Promise<void> {
    await this.db.transaction(async (manager) => {
      const order = await this.lockOrder(manager, orderId);
      if (order.paymentStatus !== 'refund_due') return;
      await manager.update(Order, orderId, { paymentStatus: 'refunded' });
      await manager.update(Payment, { orderId }, { status: 'refunded', refundedAt: new Date() });
    });
  }

  private async dropUnpaid(orderId: string, status: 'expired' | 'cancelled'): Promise<void> {
    await this.db.transaction(async (manager) => {
      const order = await this.lockOrder(manager, orderId);
      const { paymentStatus, holdExpiresAt } = order;
      if (paymentStatus !== 'pending' && paymentStatus !== 'submitted') return;
      // "J'ai payé" gave it more time while this was starting.
      if (status === 'expired' && holdExpiresAt > new Date()) return;
      await this.stock.release(manager, order);
      await manager.update(Order, orderId, {
        paymentStatus: status,
        holdsStock: false,
        ...(status === 'cancelled' && { cancelledAt: new Date() }),
      });
      await manager.update(
        Payment,
        { orderId, provider: 'manual', status: In(['open', 'submitted']) },
        { status: 'closed', closedAt: new Date() },
      );
    });
  }

  private async closePayment(id: string): Promise<void> {
    await this.db.manager.update(
      Payment,
      { id, status: 'open' },
      { status: 'closed', closedAt: new Date() },
    );
  }

  private lockOrder(manager: EntityManager, id: string): Promise<Order> {
    return manager.findOneOrFail(Order, { where: { id }, lock: { mode: 'pessimistic_write' } });
  }

  private async apiKey(shopId: string): Promise<string> {
    const { apiKey } = await this.shops.waveSecrets(shopId);
    if (!apiKey) throw new WaveKeyRejectedError('This shop has no Wave key');
    return apiKey;
  }

  private async reportKeyProblem(shopId: string, error: unknown): Promise<void> {
    if (!(error instanceof WaveKeyRejectedError)) return;
    const { affected } = await this.db.manager.update(
      Shop,
      { id: shopId, waveStatus: 'connected' },
      { waveStatus: 'rejected', waveRejectedAt: new Date() },
    );
    if (affected) {
      await this.notifications.notify(
        shopId,
        'wave_rejected',
        'Wave refuse votre clé. Reliez votre compte à nouveau pour la confirmation automatique.',
      );
    }
  }
}
