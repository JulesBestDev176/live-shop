import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, IsNull, type EntityManager } from 'typeorm';
import { DeliveryZone, Live, Product, Shop, User, Variant } from '../database/entities.js';
import { CryptoService } from '../infra/crypto.service.js';
import { badRequest, conflict, notFound } from '../infra/errors.js';
import { RedisService } from '../infra/redis.service.js';
import { SettingsService } from '../settings/settings.service.js';
import { preorderLeft, mediaUrl, presentShopBrand, presentVariant } from './shop-presenter.js';
import type { UpdateShopDto } from './shops.dto.js';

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
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly redis: RedisService,
    private readonly crypto: CryptoService,
    private readonly settings: SettingsService,
  ) {}

  async create(ownerId: string, name: string): Promise<Shop> {
    const owner = await this.db.manager.findOneByOrFail(User, { id: ownerId });
    if (await this.db.manager.existsBy(Shop, { ownerId })) {
      throw conflict('SHOP_EXISTS', 'Vous avez déjà une boutique.');
    }
    const status = (await this.settings.value('require_approval')) ? 'pending' : 'active';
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
    const overrides = settings && (await this.settings.checkOverrides(settings));
    await this.db.manager.update(Shop, shop.id, {
      ...fields,
      ...(fields.accentColor && { accentColor: fields.accentColor.toUpperCase() }),
      ...(overrides && { settingOverrides: { ...shop.settingOverrides, ...overrides } }),
    });
    await this.forgetCatalog(shop.slug);
  }

  async setLogo(shop: Shop, logoKey: string): Promise<void> {
    await this.db.manager.update(Shop, shop.id, { logoKey });
    await this.forgetCatalog(shop.slug);
  }

  async setManualPayment(shop: Shop, number: string, holder: string): Promise<void> {
    if (!(await this.settings.value('allow_manual_payment'))) {
      throw badRequest(
        'MANUAL_PAYMENT_OFF',
        'Le paiement manuel n’est pas autorisé pour le moment.',
      );
    }
    await this.db.manager.update(Shop, shop.id, {
      paymentMode: 'manual',
      manualWaveNumber: number,
      manualWaveHolder: holder,
    });
    await this.forgetCatalog(shop.slug);
  }

  async saveWaveKey(shop: Shop, apiKey: string, webhookSecret: string | undefined): Promise<void> {
    await this.db.manager.update(Shop, shop.id, {
      paymentMode: 'wave',
      waveStatus: 'connected',
      waveRejectedAt: null,
      waveApiKeyEncrypted: this.crypto.encrypt(apiKey, shop.id),
      ...(webhookSecret && {
        waveWebhookSecretEncrypted: this.crypto.encrypt(webhookSecret, shop.id),
      }),
    });
    await this.forgetCatalog(shop.slug);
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
    return {
      ...presentShopBrand(shop),
      status: shop.status,
      paymentMode: shop.paymentMode,
      waveStatus: shop.waveStatus,
      waveWebhookPath: `/api/webhooks/wave/${shop.id}`,
      manualWaveNumber: shop.manualWaveNumber,
      manualWaveHolder: shop.manualWaveHolder,
      manualPaymentAllowed: platform.allow_manual_payment.value === 1,
      canSell: this.canTakePayments(shop, platform.allow_manual_payment.value === 1),
      cancelPolicy: shop.cancelPolicy,
      acceptLatePayment: shop.acceptLatePayment,
      feeMode: shop.feeMode,
      pickupEnabled: shop.pickupEnabled,
      couriersEnabled: shop.couriersEnabled,
      settings: Object.entries(values).map(([key, value]) => {
        const { min, max, sellerEditable } = platform[key as keyof typeof values];
        return { key, value, min, max, editable: sellerEditable };
      }),
      suggestedDeliveryFee: platform.delivery_fee.value,
    };
  }

  canTakePayments(shop: Shop, manualAllowed: boolean): boolean {
    if (shop.status !== 'active') return false;
    return shop.paymentMode === 'wave'
      ? shop.waveStatus === 'connected'
      : manualAllowed && !!shop.manualWaveNumber;
  }

  catalog(slug: string) {
    return this.redis.cached(`catalog:${slug}`, CATALOG_TTL_SECONDS, () => this.loadCatalog(slug));
  }

  async forgetCatalog(slug: string): Promise<void> {
    await this.redis.forget(`catalog:${slug}`);
  }

  private async loadCatalog(slug: string) {
    const db = this.db.manager;
    const shop = await db.findOneBy(Shop, { slug });
    if (!shop || shop.status === 'suspended') throw notFound('Cette boutique n’existe pas.');

    const [platform, live, zones, products] = await Promise.all([
      this.settings.platform(),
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
        open: this.canTakePayments(shop, platform.allow_manual_payment.value === 1),
        paymentMode: shop.paymentMode,
        feeMode: shop.feeMode,
        pickupEnabled: shop.pickupEnabled,
        maxQuantity: settings.max_quantity,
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
