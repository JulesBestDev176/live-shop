import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, type EntityManager, IsNull, Not } from 'typeorm';
import { Live, Order, Product, type Shop, Variant } from '../database/entities.js';
import { badRequest, notFound } from '../infra/errors.js';
import { StorageService } from '../infra/storage.service.js';
import { SettingsService } from '../settings/settings.service.js';
import { mediaUrl, preorderLeft, presentVariant } from '../shops/shop-presenter.js';
import { ShopsService } from '../shops/shops.service.js';
import type { SaveProductDto } from './products.dto.js';

/** A1 to A99, then B1... Short enough to say out loud during a live. */
export function nextCode(used: Set<string>): string {
  for (const letter of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') {
    for (let n = 1; n <= 99; n++) {
      if (!used.has(`${letter}${n}`)) return `${letter}${n}`;
    }
  }
  throw badRequest('TOO_MANY_PRODUCTS', 'Archivez des articles avant d’en ajouter.');
}

@Injectable()
export class ProductsService {
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly shops: ShopsService,
    private readonly settings: SettingsService,
    private readonly storage: StorageService,
  ) {}

  async list(shop: Shop, archived: boolean) {
    const products = await this.db.manager.find(Product, {
      where: { shopId: shop.id, archivedAt: archived ? Not(IsNull()) : IsNull() },
      order: archived ? { archivedAt: 'DESC' } : { createdAt: 'ASC' },
      take: 500,
    });
    return this.present(products);
  }

  async read(shop: Shop, id: string) {
    return (await this.present([await this.find(shop, id)]))[0]!;
  }

  async create(shop: Shop, dto: SaveProductDto) {
    await this.check(dto);
    const id = await this.db.transaction(async (manager) => {
      await this.lockCodes(manager, shop.id);
      const code = nextCode(await this.usedCodes(manager, shop.id));
      const { identifiers } = await manager.insert(Product, {
        shopId: shop.id,
        code,
        ...this.fields(dto),
      });
      const productId = identifiers[0]!.id as string;
      await this.saveVariants(manager, productId, dto);
      return productId;
    });
    await this.shops.forgetCatalog(shop.slug);
    return this.read(shop, id);
  }

  async update(shop: Shop, id: string, dto: SaveProductDto) {
    await this.find(shop, id);
    await this.check(dto);
    await this.db.transaction(async (manager) => {
      await manager.update(Product, id, this.fields(dto));
      await this.saveVariants(manager, id, dto);
    });
    await this.shops.forgetCatalog(shop.slug);
    return this.read(shop, id);
  }

  async setPhoto(shop: Shop, id: string, photoKey: string) {
    const product = await this.find(shop, id);
    await this.db.manager.update(Product, id, { photoKey });
    await this.shops.forgetCatalog(shop.slug);
    // Orders keep showing the photo they were sold with.
    const { photoKey: previous } = product;
    if (previous && !(await this.db.manager.existsBy(Order, { photoKey: previous }))) {
      await this.storage.delete(previous).catch(() => undefined);
    }
    return this.read(shop, id);
  }

  async archive(shop: Shop, id: string): Promise<void> {
    await this.find(shop, id);
    await this.db.transaction(async (manager) => {
      await manager.update(Product, id, { archivedAt: new Date() });
      await manager.update(
        Live,
        { shopId: shop.id, featuredProductId: id, endedAt: IsNull() },
        { featuredProductId: null },
      );
    });
    await this.shops.forgetCatalog(shop.slug);
  }

  /** Puts an archived product back on sale. It gets a new code when its old one is taken. */
  async restore(shop: Shop, id: string) {
    const product = await this.find(shop, id);
    if (product.archivedAt) {
      await this.db.transaction(async (manager) => {
        await this.lockCodes(manager, shop.id);
        const used = await this.usedCodes(manager, shop.id);
        const code = used.has(product.code) ? nextCode(used) : product.code;
        await manager.update(Product, id, { archivedAt: null, code });
      });
      await this.shops.forgetCatalog(shop.slug);
    }
    return this.read(shop, id);
  }

  private async find(shop: Shop, id: string): Promise<Product> {
    const product = await this.db.manager.findOneBy(Product, { id, shopId: shop.id });
    if (!product) throw notFound('Cet article n’existe pas.');
    return product;
  }

  private fields(dto: SaveProductDto) {
    return {
      name: dto.name,
      price: dto.price,
      preorderEnabled: dto.preorderEnabled,
      preorderDays: dto.preorderDays ?? null,
      preorderMax: dto.preorderMax,
    };
  }

  private async check(dto: SaveProductDto): Promise<void> {
    const names = dto.variants.map((v) => `${v.colorName.toLowerCase()}\n${v.size.toLowerCase()}`);
    if (new Set(names).size !== names.length) {
      throw badRequest('DUPLICATE_VARIANT', 'La même couleur et la même taille sont là deux fois.');
    }
    if (dto.preorderDays) await this.settings.checkPreorderDays(dto.preorderDays);
  }

  private async saveVariants(manager: EntityManager, productId: string, dto: SaveProductDto) {
    // Same order for everyone, so two saves cannot block each other.
    const existing = await manager
      .createQueryBuilder(Variant, 'v')
      .where('v.product_id = :productId', { productId })
      .orderBy('v.id')
      .setLock('pessimistic_write')
      .getMany();
    const kept = new Set<string>();

    for (const [position, input] of dto.variants.entries()) {
      const match = existing.find((v) => v.colorName === input.colorName && v.size === input.size);
      if (match) {
        kept.add(match.id);
        // A variant that was removed comes back with exactly the typed quantity.
        const change = input.stock - (input.previousStock ?? match.stock);
        await manager.update(Variant, match.id, {
          colorHex: input.colorHex,
          position,
          active: true,
          stock: match.active ? Math.max(0, match.stock + change) : input.stock,
        });
      } else {
        await manager.insert(Variant, {
          productId,
          colorName: input.colorName,
          colorHex: input.colorHex,
          size: input.size,
          stock: input.stock,
          position,
        });
      }
    }
    for (const variant of existing) {
      // Hidden rather than deleted: past orders point to it.
      if (!kept.has(variant.id)) await manager.update(Variant, variant.id, { active: false });
    }
  }

  private async lockCodes(manager: EntityManager, shopId: string): Promise<void> {
    await manager.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [shopId]);
  }

  private async usedCodes(manager: EntityManager, shopId: string): Promise<Set<string>> {
    const products = await manager.find(Product, {
      where: { shopId, archivedAt: IsNull() },
      select: { id: true, code: true },
    });
    return new Set(products.map((product) => product.code));
  }

  private async present(products: Product[]) {
    if (!products.length) return [];
    const variants = await this.db.manager
      .createQueryBuilder(Variant, 'v')
      .where('v.product_id IN (:...ids) AND v.active', { ids: products.map((p) => p.id) })
      .orderBy('v.position')
      .getMany();
    return products.map((product) => ({
      id: product.id,
      code: product.code,
      name: product.name,
      price: product.price,
      photoUrl: mediaUrl(product.photoKey),
      preorderEnabled: product.preorderEnabled,
      preorderDays: product.preorderDays,
      preorderMax: product.preorderMax,
      preorderLeft: preorderLeft(product),
      archived: !!product.archivedAt,
      variants: variants.filter((v) => v.productId === product.id).map(presentVariant),
    }));
  }
}
