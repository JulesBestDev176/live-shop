import { Controller, Get, HttpCode, Post, UseGuards } from '@nestjs/common';
import { HelpersAllowed, MyShop, SellerGuard } from '../auth/auth.guard.js';
import { Shop } from '../database/entities.js';
import { NotificationsService } from './notifications.service.js';

@Controller('seller/notifications')
@UseGuards(SellerGuard)
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  @HelpersAllowed()
  async latest(@MyShop() shop: Shop) {
    const items = await this.notifications.latest(shop.id);
    return items.map(({ id, kind, text, readAt, createdAt }) => ({
      id,
      kind,
      text,
      read: !!readAt,
      createdAt,
    }));
  }

  @Post('read')
  @HttpCode(204)
  @HelpersAllowed()
  read(@MyShop() shop: Shop) {
    return this.notifications.markAllRead(shop.id);
  }
}
