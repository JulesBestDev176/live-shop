import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { MyShop, SellerGuard } from '../auth/auth.guard.js';
import { Shop } from '../database/entities.js';
import { PaymentsService } from '../payments/payments.service.js';
import { AnswerDto, AssignDto, StepDto } from './orders.dto.js';
import { SellerOrdersService } from './seller-orders.service.js';

@Controller('seller/orders')
@UseGuards(SellerGuard)
export class SellerOrdersController {
  constructor(
    private readonly orders: SellerOrdersService,
    private readonly payments: PaymentsService,
  ) {}

  @Get()
  list(@MyShop() shop: Shop) {
    return this.orders.list(shop);
  }

  @Post('step')
  @HttpCode(204)
  step(@MyShop() shop: Shop, @Body() dto: StepDto) {
    return this.orders.step(shop, dto.orderIds, dto.step);
  }

  @Post('assign')
  @HttpCode(200)
  assign(@MyShop() shop: Shop, @Body() dto: AssignDto) {
    return this.orders.assign(shop, dto.courierId, dto.orderIds);
  }

  @Post(':id/manual-payment')
  @HttpCode(204)
  answer(@MyShop() shop: Shop, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AnswerDto) {
    return this.payments.answerManual(shop, id, dto.received);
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
