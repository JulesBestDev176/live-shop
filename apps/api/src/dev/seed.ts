import { NestFactory } from '@nestjs/core';
import { getDataSourceToken } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { AppModule } from '../app.module.js';
import { ENV, type Env } from '../config/config.module.js';
import { DeliveryZone, Shop, User } from '../database/entities.js';
import { MediaService } from '../media/media.service.js';
import { ProductsService } from '../products/products.service.js';
import { ShopsService } from '../shops/shops.service.js';
import { drawing, type DrawingName } from './drawings.js';

const SELLER_PHONE = '+221770000010';

const COLORS = {
  Rouge: '#C4262E',
  Nuit: '#23366F',
  Vert: '#1F7A54',
  Blanc: '#F7F5F0',
  Or: '#D79A1E',
  Noir: '#26272B',
  Camel: '#B07A45',
  Rose: '#E58BA4',
} as const;

interface DemoProduct {
  drawing: DrawingName;
  name: string;
  price: number;
  sizes: string[];
  stock: Partial<Record<keyof typeof COLORS, number[]>>;
  preorderDays: number | null;
}

const PRODUCTS: DemoProduct[] = [
  {
    drawing: 'dress',
    name: 'Robe longue fluide',
    price: 12500,
    sizes: ['S', 'M', 'L'],
    stock: { Rouge: [2, 3, 0], Nuit: [1, 4, 2], Vert: [0, 2, 1] },
    preorderDays: 10,
  },
  {
    drawing: 'tunic',
    name: 'Tunique brodée',
    price: 25000,
    sizes: [''],
    stock: { Vert: [2], Blanc: [3], Nuit: [1] },
    preorderDays: 14,
  },
  {
    drawing: 'bag',
    name: 'Sac à main',
    price: 15000,
    sizes: [''],
    stock: { Noir: [0], Camel: [0] },
    preorderDays: 10,
  },
  {
    drawing: 'scarf',
    name: 'Foulard satiné',
    price: 4000,
    sizes: [''],
    stock: { Or: [6], Rose: [5], Nuit: [4] },
    preorderDays: null,
  },
  {
    drawing: 'sandals',
    name: 'Sandales plates',
    price: 8000,
    sizes: ['38', '39', '40'],
    stock: { Camel: [0, 0, 0], Noir: [0, 0, 0] },
    preorderDays: null,
  },
];

const ZONES = { Médina: 1000, Plateau: 1000, Ouakam: 1500, Parcelles: 2000, Rufisque: 3000 };

/** A shop to try the app with. Uses the real services, so it follows the same rules. */
async function seed(): Promise<void> {
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn'] });
  try {
    if (app.get<Env>(ENV).production) throw new Error('The demo data is for development only');
    const db = app.get<DataSource>(getDataSourceToken()).manager;
    const [shops, products, media] = [
      app.get(ShopsService),
      app.get(ProductsService),
      app.get(MediaService),
    ];
    if (await db.existsBy(Shop, { slug: 'awa-couture' })) {
      console.log('The demo shop is already there: /b/awa-couture');
      return;
    }

    await db.upsert(User, { phone: SELLER_PHONE, role: 'seller' }, ['phone']);
    const owner = await db.findOneByOrFail(User, { phone: SELLER_PHONE });
    const shop = await shops.create(owner.id, 'Awa Couture');
    await db.update(Shop, shop.id, { status: 'active', pickupEnabled: true });
    const trusted = () => undefined;
    // Not a real merchant: Wave shows an error page. Replace it with your own link to try a payment.
    await shops.savePaymentMethod(
      shop,
      'wave',
      {
        enabled: true,
        link: 'https://pay.wave.com/m/M_demo/c/sn/',
      },
      trusted,
    );
    await shops.savePaymentMethod(
      shop,
      'orange_money',
      {
        enabled: true,
        number: SELLER_PHONE,
        holder: 'Awa Ndiaye',
      },
      trusted,
    );
    for (const [name, fee] of Object.entries(ZONES)) {
      await db.insert(DeliveryZone, { shopId: shop.id, name, fee });
    }
    for (const demo of PRODUCTS) {
      const colors = Object.entries(demo.stock) as [keyof typeof COLORS, number[]][];
      const product = await products.create(shop, {
        name: demo.name,
        price: demo.price,
        preorderEnabled: demo.preorderDays !== null,
        preorderDays: demo.preorderDays,
        preorderMax: demo.preorderDays === null ? 0 : 20,
        variants: colors.flatMap(([color, stock]) =>
          stock.map((quantity, index) => ({
            colorName: color,
            colorHex: COLORS[color],
            size: demo.sizes[index]!,
            stock: quantity,
          })),
        ),
      });
      const picture = drawing(demo.drawing, COLORS[colors[0]![0]]);
      await products.setPhoto(shop, product.id, await media.saveImage(shop.id, picture, 900));
    }
    console.log(`Demo shop ready: /b/awa-couture. Seller: ${SELLER_PHONE}`);
  } finally {
    await app.close();
  }
}

await seed();
