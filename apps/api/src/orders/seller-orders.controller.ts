import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { HelperName, HelpersAllowed, MyShop, SellerGuard } from '../auth/auth.guard.js';
import { Shop } from '../database/entities.js';
import { PaymentsService } from '../payments/payments.service.js';
import { AnswerDto, SearchDto, StepDto } from './orders.dto.js';
import { SellerOrdersService } from './seller-orders.service.js';

@Controller('seller/orders')
@UseGuards(SellerGuard)
export class SellerOrdersController {
  constructor(
    private readonly orders: SellerOrdersService,
    private readonly payments: PaymentsService,
  ) {}

  @Get()
  @HelpersAllowed()
  list(@MyShop() shop: Shop) {
    return this.orders.list(shop);
  }

  /** From the money she sees to the order it pays for. */
  @Get('search')
  @HelpersAllowed()
  search(@MyShop() shop: Shop, @Query() { q }: SearchDto) {
    return this.orders.search(shop, q);
  }

  @Post('step')
  @HttpCode(204)
  @HelpersAllowed()
  step(@MyShop() shop: Shop, @Body() dto: StepDto) {
    return this.orders.step(shop, dto.orderIds, dto.step);
  }

  @Post('payments')
  @HttpCode(204)
  @HelpersAllowed()
  answer(@MyShop() shop: Shop, @HelperName() helper: string | null, @Body() dto: AnswerDto) {
    return this.payments.answerManual(shop, dto.orderIds, dto.received, helper);
  }

  @Post(':id/cancel')
  @HttpCode(204)
  cancel(@MyShop() shop: Shop, @Param('id', ParseUUIDPipe) id: string) {
    return this.orders.cancel(shop, id);
  }

  @Post(':id/refund')
  @HttpCode(204)
  retryRefund(@MyShop() shop: Shop, @Param('id', ParseUUIDPipe) id: string) {
    return this.orders.retryRefund(shop, id);
  }

  @Post(':id/refunded')
  @HttpCode(204)
  refunded(@MyShop() shop: Shop, @Param('id', ParseUUIDPipe) id: string) {
    return this.orders.refunded(shop, id);
  }
}
