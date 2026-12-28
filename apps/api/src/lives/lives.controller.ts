import { Body, Controller, Get, HttpCode, Post, Put, UseGuards } from '@nestjs/common';
import { IsBoolean, IsUUID } from 'class-validator';
import { HelpersAllowed, MyShop, SellerGuard } from '../auth/auth.guard.js';
import { Shop } from '../database/entities.js';
import { LivesService } from './lives.service.js';

class FeatureDto {
  @IsUUID() productId: string;
}

class EndLiveDto {
  @IsBoolean() archiveProducts: boolean;
}

@Controller('seller/live')
@UseGuards(SellerGuard)
export class LivesController {
  constructor(private readonly lives: LivesService) {}

  @Get()
  @HelpersAllowed()
  current(@MyShop() shop: Shop) {
    return this.lives.current(shop);
  }

  @Post()
  @HttpCode(200)
  async start(@MyShop() shop: Shop) {
    await this.lives.start(shop);
    return this.lives.current(shop);
  }

  @Put('featured')
  @HttpCode(204)
  @HelpersAllowed()
  feature(@MyShop() shop: Shop, @Body() dto: FeatureDto) {
    return this.lives.feature(shop, dto.productId);
  }

  @Post('end')
  @HttpCode(200)
  async end(@MyShop() shop: Shop, @Body() dto: EndLiveDto) {
    await this.lives.end(shop, dto.archiveProducts);
    return this.lives.current(shop);
  }
}
