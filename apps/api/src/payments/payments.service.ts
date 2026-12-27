import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, type EntityManager, Not } from 'typeorm';
import { ENV, type Env } from '../config/config.module.js';
import { Order, Payment, Shop } from '../database/entities.js';
import { CryptoService } from '../infra/crypto.service.js';
import { badRequest, conflict } from '../infra/errors.js';
import { RedisService } from '../infra/redis.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { StockService } from '../orders/stock.service.js';
import { SettingsService } from '../settings/settings.service.js';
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

  async openManual(manager: EntityManager, order: Order): Promise<void> {
    await manager.insert(Payment, {
      orderId: order.id,
      shopId: order.shopId,
      provider: 'manual',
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
  async settle(orderId: string, transactionId: string | null): Promise<void> {
    const outcome = await this.db.transaction(async (manager) => {
      const order = await this.lockOrder(manager, orderId);
      const waiting = order.paymentStatus === 'pending' || order.paymentStatus === 'submitted';
      const tooLate = order.paymentStatus === 'expired' || order.paymentStatus === 'cancelled';
      if (!waiting && !tooLate) return 'already_settled';

      const now = new Date();
      let accepted = waiting;
      // The customer changed their mind on a cancelled order: refund, never revive it.
      if (order.paymentStatus === 'expired' && order.acceptLatePayment) {
        accepted = order.isPreorder
          ? await this.stock.takePreorder(manager, order.productId, order.quantity)
          : await this.stock.takeStock(manager, order.variantId, order.quantity);
      }
      await manager.update(
        Payment,
        { orderId },
        {
          status: accepted ? 'succeeded' : 'refund_due',
          transactionId,
          late: tooLate,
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
        remindedAt: null, // The one about checking the payment does not count for delivery.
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

  /** Manual mode: the customer says the money was sent. The hold then waits for the seller. */
  async submitReference(orderId: string, reference: string): Promise<void> {
    await this.db.transaction(async (manager) => {
      const order = await this.lockOrder(manager, orderId);
      if (order.paymentStatus !== 'pending') {
        throw conflict('ORDER_CHANGED', 'Cette commande a changé. Rechargez la page.');
      }
      const payment = await manager.findOneByOrFail(Payment, { orderId });
      if (payment.provider !== 'manual') throw badRequest('NOT_MANUAL', 'Payez avec le lien Wave.');
      const reused = await manager.existsBy(Payment, {
        shopId: order.shopId,
        manualReference: reference,
        id: Not(payment.id),
      });
      if (reused) {
        throw conflict('REFERENCE_USED', 'Cette référence a déjà servi pour une autre commande.');
      }
      const now = new Date();
      await manager.update(Payment, payment.id, {
        status: 'submitted',
        manualReference: reference,
      });
      await manager.update(Order, orderId, {
        paymentStatus: 'submitted',
        submittedAt: now,
        remindedAt: null,
      });
      await this.notifications.notify(
        order.shopId,
        'payment_to_check',
        `${order.customerName} dit avoir payé ${order.amountDue} F, référence ${reference}`,
        orderId,
        manager,
      );
    });
  }

  async answerManual(shop: Shop, orderId: string, received: boolean): Promise<void> {
    const order = await this.db.manager.findOneBy(Order, { id: orderId, shopId: shop.id });
    if (order?.paymentStatus !== 'submitted') {
      throw conflict('ORDER_CHANGED', 'Ce paiement a déjà reçu une réponse.');
    }
    if (received) return this.settle(orderId, null);

    const holdMinutes = this.settings.forShop(shop, await this.settings.platform()).hold_minutes;
    await this.db.transaction(async (manager) => {
      const locked = await this.lockOrder(manager, orderId);
      if (locked.paymentStatus !== 'submitted') return;
      // Back to a normal reservation: the customer has that long to send the right reference.
      await manager.update(Order, orderId, {
        paymentStatus: 'pending',
        holdExpiresAt: new Date(Date.now() + holdMinutes * 60_000),
      });
      await manager.update(Payment, { orderId }, { status: 'not_found', manualReference: null });
    });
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
      if (order.paymentStatus !== 'pending') return;
      await this.stock.release(manager, order);
      await manager.update(Order, orderId, {
        paymentStatus: status,
        holdsStock: false,
        ...(status === 'cancelled' && { cancelledAt: new Date() }),
      });
      await manager.update(Payment, { orderId, provider: 'manual' }, { status: 'closed' });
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
        'Wave refuse votre clé. Vos clientes ne peuvent plus payer : reliez votre compte à nouveau.',
      );
    }
  }
}
