import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, type EntityManager, IsNull } from 'typeorm';
import { DeliveryZone, Live, Order, Product, Shop, Variant } from '../database/entities.js';
import { CryptoService } from '../infra/crypto.service.js';
import { badRequest, conflict, notFound } from '../infra/errors.js';
import { PaymentsService } from '../payments/payments.service.js';
import { SettingsService } from '../settings/settings.service.js';
import { preorderLeft } from '../shops/shop-presenter.js';
import { ShopsService } from '../shops/shops.service.js';
import type { CreateOrderDto } from './orders.dto.js';
import { StockService } from './stock.service.js';
import { TrustService } from './trust.service.js';

const WAVE_SESSION_MINUTES = 30;

@Injectable()
export class CheckoutService {
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly stock: StockService,
    private readonly shops: ShopsService,
    private readonly settings: SettingsService,
    private readonly payments: PaymentsService,
    private readonly crypto: CryptoService,
    private readonly trust: TrustService,
  ) {}

  /** Reserves the units, then opens the payment. Returns the token of the order page. */
  async create(
    dto: CreateOrderDto,
    device: string,
    network: string | null,
  ): Promise<{ token: string }> {
    const known = await this.db.manager.findOneBy(Order, { requestId: dto.requestId });
    if (known) return this.answer(known);

    const shop = await this.db.manager.findOneBy(Shop, { slug: dto.shopSlug });
    if (!shop) throw notFound('Cette boutique n’existe pas.');
    const methods = await this.shops.offered(shop);
    if (!methods.length) {
      throw conflict('SHOP_CLOSED', 'Cette boutique ne prend pas de commande pour le moment.');
    }
    const method = methods.find(({ kind }) => kind === dto.paymentMethod);
    if (!method) {
      throw conflict(
        'METHOD_GONE',
        'Ce moyen de paiement n’est plus proposé. Choisissez-en un autre.',
      );
    }
    const platform = await this.settings.platform();
    const rules = this.settings.forShop(shop, platform);
    const networkHash = network && this.crypto.hash(network);
    // A payment link made by the Wave API closes by itself after 30 minutes.
    const holdMinutes =
      method.provider === 'wave'
        ? Math.min(rules.hold_minutes, WAVE_SESSION_MINUTES)
        : rules.hold_minutes;
    const place = await this.destination(shop, dto);

    let order: Order;
    try {
      order = await this.db.transaction(async (manager) => {
        await this.trust.checkMayOrder(
          manager,
          shop,
          { phone: dto.customerPhone, device, networkHash },
          { blockAfter: rules.block_after, perNetwork: platform.open_orders_per_network },
        );

        const { product, variant } = await this.findOnSale(manager, shop.id, dto.variantId);
        const isPreorder = await this.reserve(manager, product, variant, dto);
        const amountDue =
          product.price * dto.quantity + (shop.feeMode === 'with_order' ? place.fee : 0);
        if (amountDue !== dto.expectedAmount) {
          throw conflict('PRICE_CHANGED', 'Le prix a changé. Vérifiez le nouveau total.', {
            amount: amountDue,
          });
        }
        const live = await manager.findOneBy(Live, { shopId: shop.id, endedAt: IsNull() });
        const { identifiers } = await manager.insert(Order, {
          requestId: dto.requestId,
          shopId: shop.id,
          liveId: live?.id ?? null,
          number: await this.nextNumber(manager, shop.id),
          productId: product.id,
          variantId: variant.id,
          productCode: product.code,
          productName: product.name,
          colorName: variant.colorName,
          colorHex: variant.colorHex,
          size: variant.size,
          photoKey: product.photoKey,
          unitPrice: product.price,
          quantity: dto.quantity,
          isPreorder,
          preorderDays: isPreorder ? (product.preorderDays ?? rules.preorder_days) : null,
          customerName: dto.customerName,
          customerPhone: dto.customerPhone,
          deviceId: device,
          networkHash,
          method: place.method,
          zoneName: place.name,
          deliveryFee: place.fee,
          feeMode: shop.feeMode,
          amountDue,
          cancelPolicy: shop.cancelPolicy,
          acceptLatePayment: shop.acceptLatePayment,
          holdExpiresAt: new Date(Date.now() + holdMinutes * 60_000),
        });
        const saved = await manager.findOneByOrFail(Order, { id: identifiers[0]!.id as string });
        if (method.provider === 'manual') await this.payments.openManual(manager, saved, method);
        return saved;
      });
    } catch (error) {
      // The same request won the race on another connection.
      const twin = await this.db.manager.findOneBy(Order, { requestId: dto.requestId });
      if (twin) return this.answer(twin);
      throw error;
    }

    if (method.provider === 'wave') await this.payments.openWave(order);
    return this.answer(order);
  }

  private answer(order: Order) {
    return { token: this.crypto.signLink('order', order.id) };
  }

  private async destination(shop: Shop, dto: CreateOrderDto) {
    if (!dto.zoneId) {
      if (!shop.pickupEnabled) throw badRequest('ZONE_REQUIRED', 'Choisissez votre quartier.');
      return { method: 'pickup' as const, name: 'Retrait à la boutique', fee: 0 };
    }
    const zone = await this.db.manager.findOneBy(DeliveryZone, { id: dto.zoneId, shopId: shop.id });
    if (!zone) throw conflict('ZONE_GONE', 'Ce quartier n’est plus livré. Choisissez-en un autre.');
    return { method: 'delivery' as const, name: zone.name, fee: zone.fee };
  }

  private async findOnSale(manager: EntityManager, shopId: string, variantId: string) {
    const variant = await manager.findOneBy(Variant, { id: variantId, active: true });
    const product =
      variant &&
      (await manager.findOneBy(Product, {
        id: variant.productId,
        shopId,
        archivedAt: IsNull(),
      }));
    if (!variant || !product) throw conflict('PRODUCT_GONE', 'Cet article n’est plus en vente.');
    return { product, variant };
  }

  /** Returns true for a preorder. Never turns a normal order into one without asking. */
  private async reserve(
    manager: EntityManager,
    product: Product,
    variant: Variant,
    dto: CreateOrderDto,
  ): Promise<boolean> {
    if (await this.stock.takeStock(manager, variant.id, dto.quantity)) return false;
    const left = (await manager.findOneByOrFail(Variant, { id: variant.id })).stock;
    if (dto.preorder && left === 0) {
      if (await this.stock.takePreorder(manager, product.id, dto.quantity)) return true;
      throw conflict('SOLD_OUT', 'Il n’y a plus de place en précommande pour cet article.', {
        stock: 0,
        preorderLeft: preorderLeft(await manager.findOneByOrFail(Product, { id: product.id })),
      });
    }
    const quota = preorderLeft(product);
    const message =
      left > 0
        ? `Il n’en reste que ${left} dans ce choix.`
        : quota > 0
          ? 'La dernière pièce vient de partir. Vous pouvez encore la commander sur délai.'
          : 'La dernière pièce vient de partir.';
    throw conflict('SOLD_OUT', message, { stock: left, preorderLeft: quota });
  }

  private async nextNumber(manager: EntityManager, shopId: string): Promise<number> {
    const result = await manager
      .createQueryBuilder()
      .update(Shop)
      .set({ lastOrderNumber: () => 'last_order_number + 1' })
      .where('id = :shopId', { shopId })
      .returning('last_order_number')
      .execute();
    return (result.raw as { last_order_number: number }[])[0]!.last_order_number;
  }
}
