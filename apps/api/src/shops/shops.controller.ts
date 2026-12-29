import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseEnumPipe,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import {
  HelpersAllowed,
  MyShop,
  SellerGuard,
  SignedInGuard,
  SignedInUser,
} from '../auth/auth.guard.js';
import { AuthService, type CurrentUser } from '../auth/auth.service.js';
import {
  DeliveryZone,
  PAYMENT_METHOD_KINDS,
  type PaymentMethodKind,
  Shop,
} from '../database/entities.js';
import { forbidden } from '../infra/errors.js';
import { RateLimit, RateLimitGuard } from '../infra/rate-limit.guard.js';
import { MAX_UPLOAD_BYTES, MediaService } from '../media/media.service.js';
import { CreateShopDto, PaymentMethodDto, UpdateShopDto, ZoneDto } from './shops.dto.js';
import { ShopsService } from './shops.service.js';

@Controller('shops')
export class PublicShopsController {
  constructor(private readonly shops: ShopsService) {}

  @Get(':slug')
  @UseGuards(RateLimitGuard)
  @RateLimit('catalog', 1200, 60)
  catalog(@Param('slug') slug: string) {
    return this.shops.catalog(slug);
  }
}

@Controller('seller/shop')
export class SellerShopController {
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly shops: ShopsService,
    private readonly media: MediaService,
    private readonly auth: AuthService,
  ) {}

  @Post()
  @UseGuards(SignedInGuard)
  async create(@SignedInUser() user: CurrentUser, @Body() dto: CreateShopDto) {
    if (user.helper) throw forbidden('OWNER_ONLY', 'Connectez-vous avec votre numéro d’abord.');
    return this.shops.describe(await this.shops.create(user.id, dto.name));
  }

  @Get()
  @UseGuards(SellerGuard)
  @HelpersAllowed()
  read(@MyShop() shop: Shop) {
    return this.shops.describe(shop);
  }

  @Patch()
  @UseGuards(SellerGuard)
  async update(@MyShop() shop: Shop, @Body() dto: UpdateShopDto) {
    await this.shops.update(shop, dto);
    return this.reload(shop.id);
  }

  @Post('logo')
  @UseGuards(SellerGuard)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 } }))
  async logo(@MyShop() shop: Shop, @UploadedFile() file?: Express.Multer.File) {
    await this.shops.setLogo(shop, await this.media.saveImage(shop.id, file?.buffer, 240));
    return this.reload(shop.id);
  }

  @Put('payment-methods/:kind')
  @UseGuards(SellerGuard)
  async savePaymentMethod(
    @MyShop() shop: Shop,
    @Param('kind', new ParseEnumPipe(PAYMENT_METHOD_KINDS)) kind: PaymentMethodKind,
    @SignedInUser() user: CurrentUser,
    @Body() dto: PaymentMethodDto,
  ) {
    await this.shops.savePaymentMethod(shop, kind, dto, () => this.auth.requireRecentCode(user));
    return this.reload(shop.id);
  }

  @Delete('payment-methods/:kind')
  @UseGuards(SellerGuard)
  async deletePaymentMethod(
    @MyShop() shop: Shop,
    @Param('kind', new ParseEnumPipe(PAYMENT_METHOD_KINDS)) kind: PaymentMethodKind,
  ) {
    await this.shops.deletePaymentMethod(shop, kind);
    return this.reload(shop.id);
  }

  @Get('zones')
  @UseGuards(SellerGuard)
  async zones(@MyShop() shop: Shop) {
    const zones = await this.db.manager.find(DeliveryZone, {
      where: { shopId: shop.id },
      order: { name: 'ASC' },
    });
    return zones.map(({ id, name, fee }) => ({ id, name, fee }));
  }

  /** Creates the zone, or changes its fee when the name exists. */
  @Put('zones')
  @HttpCode(204)
  @UseGuards(SellerGuard)
  async saveZone(@MyShop() shop: Shop, @Body() dto: ZoneDto): Promise<void> {
    await this.db.manager.upsert(DeliveryZone, { shopId: shop.id, ...dto }, ['shopId', 'name']);
    await this.shops.forgetCatalog(shop.slug);
  }

  @Delete('zones/:id')
  @HttpCode(204)
  @UseGuards(SellerGuard)
  async deleteZone(@MyShop() shop: Shop, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.db.manager.delete(DeliveryZone, { id, shopId: shop.id });
    await this.shops.forgetCatalog(shop.slug);
  }

  private async reload(id: string) {
    return this.shops.describe(await this.db.manager.findOneByOrFail(Shop, { id }));
  }
}
