import {
  Controller,
  Get,
  Header,
  Param,
  ParseIntPipe,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { buffer } from 'node:stream/consumers';
import { DataSource } from 'typeorm';
import { Shop } from '../database/entities.js';
import { notFound } from '../infra/errors.js';
import { RateLimit, RateLimitGuard } from '../infra/rate-limit.guard.js';
import { StorageService } from '../infra/storage.service.js';
import { appIcon, ICON_SIZES } from './app-icon.js';

/**
 * Lets the seller install her space on her phone, under the name and logo of her shop.
 * Public, because browsers read these files without the session: they only hold what customers see.
 */
@Controller('shops/:slug')
@UseGuards(RateLimitGuard)
@RateLimit('shop-app', 120, 60)
export class ShopAppController {
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly storage: StorageService,
  ) {}

  @Get('app.webmanifest')
  @Header('Content-Type', 'application/manifest+json')
  @Header('Cache-Control', 'no-cache')
  async manifest(@Param('slug') slug: string) {
    const shop = await this.find(slug);
    // Phones update an installed icon only when its address changes.
    const version = `${shop.accentColor.slice(1)}-${shop.logoKey?.split('/')[1]?.slice(0, 8) ?? 0}`;
    const icon = (size: number, purpose: string) => ({
      src: `/api/shops/${shop.slug}/icon/${size}?v=${version}`,
      sizes: `${size}x${size}`,
      type: 'image/png',
      purpose,
    });
    return {
      id: '/vendeuse',
      name: shop.name,
      short_name: shop.name,
      description: 'Gérer ma boutique et mes lives',
      lang: 'fr',
      start_url: '/vendeuse/live',
      scope: '/vendeuse',
      display: 'standalone',
      theme_color: shop.accentColor,
      background_color: '#FFFFFF',
      icons: [icon(192, 'any'), icon(512, 'any'), icon(512, 'maskable')],
    };
  }

  @Get('icon/:size')
  @Header('Cache-Control', 'public, max-age=86400')
  async icon(
    @Param('slug') slug: string,
    @Param('size', ParseIntPipe) size: number,
  ): Promise<StreamableFile> {
    if (!ICON_SIZES.includes(size)) throw notFound('Image introuvable.');
    const shop = await this.find(slug);
    const logo = shop.logoKey ? await this.storage.get(shop.logoKey) : null;
    const image = await appIcon(shop.accentColor, logo && (await buffer(logo)), size);
    return new StreamableFile(image, { type: 'image/png' });
  }

  private async find(slug: string): Promise<Shop> {
    const shop = await this.db.manager.findOneBy(Shop, { slug });
    if (!shop) throw notFound('Boutique introuvable.');
    return shop;
  }
}
