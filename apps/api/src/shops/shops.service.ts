import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, IsNull, type EntityManager } from 'typeorm';
import {
  DeliveryZone,
  Live,
  PAYMENT_METHOD_KINDS,
  PaymentMethod,
  type PaymentMethodKind,
  Product,
  Shop,
  User,
  Variant,
} from '../database/entities.js';
import { CryptoService } from '../infra/crypto.service.js';
import { badRequest, conflict, notFound } from '../infra/errors.js';
import { RedisService } from '../infra/redis.service.js';
import { MessageSender } from '../notifications/message-sender.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { SettingsService } from '../settings/settings.service.js';
import { preorderLeft, mediaUrl, presentShopBrand, presentVariant } from './shop-presenter.js';
import {
  METHOD_LABELS,
  type OfferedMethod,
  offeredMethods,
  presentOffered,
  WAVE_LINK_HOST,
} from './payment-methods.js';
import type { PaymentMethodDto, UpdateShopDto } from './shops.dto.js';

/** Short enough to feel live, long enough to absorb a rush. Stock is re-checked when ordering. */
const CATALOG_TTL_SECONDS = 3;
const RESERVED_SLUGS = new Set(['admin', 'api', 'boutique', 'connexion', 'vendeuse']);

const slugify = (name: string) =>
  name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40);

@Injectable()
export class ShopsService {
  private readonly logger = new Logger(ShopsService.name);

  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly redis: RedisService,
    private readonly crypto: CryptoService,
    private readonly settings: SettingsService,
    private readonly notifications: NotificationsService,
    private readonly messages: MessageSender,
  ) {}

  async create(ownerId: string, name: string): Promise<Shop> {
    const owner = await this.db.manager.findOneByOrFail(User, { id: ownerId });
    if (await this.db.manager.existsBy(Shop, { ownerId })) {
      throw conflict('SHOP_EXISTS', 'Vous avez déjà une boutique.');
    }
    const status = (await this.settings.platform()).require_approval ? 'pending' : 'active';
    const slug = await this.freeSlug(name);
    const { identifiers } = await this.db.manager.insert(Shop, {
      ownerId,
      name,
      slug,
      status,
      contactPhone: owner.phone,
    });
    return this.db.manager.findOneByOrFail(Shop, { id: identifiers[0]!.id as string });
  }

  async update(shop: Shop, dto: UpdateShopDto): Promise<void> {
    const { settings, ...fields } = dto;
    await this.db.manager.update(Shop, shop.id, {
      ...fields,
      ...(fields.accentColor && { accentColor: fields.accentColor.toUpperCase() }),
      ...(settings && { settingOverrides: { ...shop.settingOverrides, ...settings } }),
    });
    await this.forgetCatalog(shop.slug);
  }

  async setLogo(shop: Shop, logoKey: string): Promise<void> {
    await this.db.manager.update(Shop, shop.id, { logoKey });
    await this.forgetCatalog(shop.slug);
  }

  /** `beforeRedirect` runs when the money would go somewhere else, and throws to refuse. */
  async savePaymentMethod(
    shop: Shop,
    kind: PaymentMethodKind,
    dto: PaymentMethodDto,
    beforeRedirect: () => void,
  ): Promise<void> {
    const { enabled, link = null, number = null, holder = null } = dto;
    if (!link && !number) {
      throw badRequest('NO_DESTINATION', 'Ajoutez votre lien de paiement ou votre numéro.');
    }
    if (kind === 'wave' && link && new URL(link).hostname !== WAVE_LINK_HOST) {
      throw badRequest('BAD_WAVE_LINK', `Un lien Wave commence par https://${WAVE_LINK_HOST}/`);
    }
    if (kind === 'other' && !dto.label) {
      throw badRequest('LABEL_REQUIRED', 'Donnez un nom à ce moyen de paiement.');
    }
    const label = kind === 'other' ? dto.label! : METHOD_LABELS[kind];
    const saved = await this.db.manager.findOneBy(PaymentMethod, { shopId: shop.id, kind });
    const redirects = saved?.link !== link || saved.number !== number;
    if (redirects) beforeRedirect();
    await this.db.manager.upsert(
      PaymentMethod,
      { shopId: shop.id, kind, label, link, number, holder: holder || null, enabled },
      ['shopId', 'kind'],
    );
    await this.forgetCatalog(shop.slug);
    if (redirects) {
      const target = [link?.replace('https://', ''), number].filter(Boolean).join(' ou ');
      await this.tellMoneyMoved(shop, `Vos clientes paient maintenant avec ${label} : ${target}.`);
    }
  }

  /** In the shop, and by message to her number in case someone else uses her session. */
  private async tellMoneyMoved(shop: Shop, change: string): Promise<void> {
    const text = `${change} Si ce n’est pas vous, corrigez-le tout de suite dans Paiement.`;
    await this.notifications.notify(shop.id, 'payment_changed', text);
    const owner = await this.db.manager.findOneByOrFail(User, { id: shop.ownerId });
    // Already saved: a message that fails must not look like a failed change.
    void this.messages
      .send(owner.phone, `${shop.name} : ${text}`)
      .catch((error: unknown) => this.logger.warn(`Payment change not sent: ${String(error)}`));
  }

  async deletePaymentMethod(shop: Shop, kind: PaymentMethodKind): Promise<void> {
    await this.db.manager.delete(PaymentMethod, { shopId: shop.id, kind });
    await this.forgetCatalog(shop.slug);
  }

  async saveWaveKey(shop: Shop, apiKey: string, webhookSecret: string | undefined): Promise<void> {
    await this.db.manager.update(Shop, shop.id, {
      waveStatus: 'connected',
      waveRejectedAt: null,
      waveApiKeyEncrypted: this.crypto.encrypt(apiKey, shop.id),
      ...(webhookSecret && {
        waveWebhookSecretEncrypted: this.crypto.encrypt(webhookSecret, shop.id),
      }),
    });
    await this.forgetCatalog(shop.slug);
    await this.tellMoneyMoved(shop, 'Un compte Wave Business est maintenant relié à la boutique.');
  }

  async waveSecrets(shopId: string): Promise<{ apiKey: string | null; webhook: string | null }> {
    const row = await this.db.manager.findOne(Shop, {
      where: { id: shopId },
      select: { id: true, waveApiKeyEncrypted: true, waveWebhookSecretEncrypted: true },
    });
    const open = (value: string | null | undefined) =>
      value ? this.crypto.decrypt(value, shopId) : null;
    return {
      apiKey: open(row?.waveApiKeyEncrypted),
      webhook: open(row?.waveWebhookSecretEncrypted),
    };
  }

  /** Everything the seller's screens need about the shop. Secrets are never part of it. */
  async describe(shop: Shop) {
    const platform = await this.settings.platform();
    const values = this.settings.forShop(shop, platform);
    const methods = await this.savedMethods(shop.id);
    return {
      ...presentShopBrand(shop),
      status: shop.status,
      paymentMethods: methods.map(({ shopId: _, ...method }) => method),
      canSell: offeredMethods(shop, methods, platform).length > 0,
      allowedMethods: PAYMENT_METHOD_KINDS.filter((kind) => platform[`allow_${kind}`] === 1),
      waveApiAllowed: platform.allow_wave_api === 1,
      waveStatus: shop.waveStatus,
      waveWebhookPath: `/api/webhooks/wave/${shop.id}`,
      cancelPolicy: shop.cancelPolicy,
      acceptLatePayment: shop.acceptLatePayment,
      feeMode: shop.feeMode,
      pickupEnabled: shop.pickupEnabled,
      settings: values,
      suggestedDeliveryFee: platform.delivery_fee,
    };
  }

  /** The ways to pay this shop right now. Empty means that it cannot sell. */
  async offered(shop: Shop): Promise<OfferedMethod[]> {
    const platform = await this.settings.platform();
    return offeredMethods(shop, await this.savedMethods(shop.id), platform);
  }

  catalog(slug: string) {
    return this.redis.cached(`catalog:${slug}`, CATALOG_TTL_SECONDS, () => this.loadCatalog(slug));
  }

  /** Read again from the database, then shared with the pages opened from now on. */
  async freshCatalog(slug: string) {
    const catalog = await this.loadCatalog(slug);
    await this.redis.store(`catalog:${slug}`, CATALOG_TTL_SECONDS, catalog);
    return catalog;
  }

  async idOf(slug: string): Promise<string | null> {
    const shop = await this.db.manager.findOne(Shop, { where: { slug }, select: { id: true } });
    return shop?.id ?? null;
  }

  async idOwnedBy(ownerId: string): Promise<string | null> {
    const shop = await this.db.manager.findOne(Shop, { where: { ownerId }, select: { id: true } });
    return shop?.id ?? null;
  }

  async forgetCatalog(slug: string): Promise<void> {
    await this.redis.forget(`catalog:${slug}`);
  }

  private async loadCatalog(slug: string) {
    const db = this.db.manager;
    const shop = await db.findOneBy(Shop, { slug });
    if (!shop || shop.status === 'suspended') throw notFound('Cette boutique n’existe pas.');

    const [platform, methods, live, zones, products] = await Promise.all([
      this.settings.platform(),
      this.offered(shop),
      db.findOneBy(Live, { shopId: shop.id, endedAt: IsNull() }),
      db.find(DeliveryZone, { where: { shopId: shop.id }, order: { name: 'ASC' } }),
      db.find(Product, {
        where: { shopId: shop.id, archivedAt: IsNull() },
        order: { createdAt: 'ASC' },
      }),
    ]);
    const variants = await this.variantsOf(products.map((product) => product.id));
    const settings = this.settings.forShop(shop, platform);

    return {
      shop: {
        ...presentShopBrand(shop),
        live: !!live,
        open: methods.length > 0,
        paymentMethods: methods.map(presentOffered),
        feeMode: shop.feeMode,
        pickupEnabled: shop.pickupEnabled,
        holdMinutes: settings.hold_minutes,
      },
      featuredProductId: live?.featuredProductId ?? null,
      zones: zones.map(({ id, name, fee }) => ({ id, name, fee })),
      products: products.map((product) => ({
        id: product.id,
        code: product.code,
        name: product.name,
        price: product.price,
        photoUrl: mediaUrl(product.photoKey),
        preorderDays: product.preorderDays ?? settings.preorder_days,
        preorderLeft: preorderLeft(product),
        variants: variants.filter((v) => v.productId === product.id).map(presentVariant),
      })),
    };
  }

  private savedMethods(shopId: string): Promise<PaymentMethod[]> {
    return this.db.manager.findBy(PaymentMethod, { shopId });
  }

  private async variantsOf(productIds: string[], manager: EntityManager = this.db.manager) {
    if (!productIds.length) return [];
    return manager
      .createQueryBuilder(Variant, 'v')
      .where('v.product_id IN (:...productIds) AND v.active', { productIds })
      .orderBy('v.position')
      .getMany();
  }

  private async freeSlug(name: string): Promise<string> {
    const base = slugify(name) || 'ma-boutique';
    for (let n = 1; ; n++) {
      const slug = n === 1 ? base : `${base}-${n}`;
      if (!RESERVED_SLUGS.has(slug) && !(await this.db.manager.existsBy(Shop, { slug }))) {
        return slug;
      }
    }
  }
}
