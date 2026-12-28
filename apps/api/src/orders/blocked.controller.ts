import { Body, Controller, Get, HttpCode, Post, UseGuards } from '@nestjs/common';
import { Matches } from 'class-validator';
import { MyShop, SellerGuard } from '../auth/auth.guard.js';
import { Shop } from '../database/entities.js';
import { PHONE, ToPhone } from '../infra/phone.js';
import { TrustService } from './trust.service.js';

class UnblockDto {
  @ToPhone() @Matches(PHONE) phone: string;
}

@Controller('seller/blocked')
@UseGuards(SellerGuard)
export class BlockedController {
  constructor(private readonly trust: TrustService) {}

  @Get()
  list(@MyShop() shop: Shop) {
    return this.trust.blocked(shop);
  }

  @Post('unblock')
  @HttpCode(204)
  unblock(@MyShop() shop: Shop, @Body() dto: UnblockDto) {
    return this.trust.unblock(shop.id, dto.phone);
  }
}
