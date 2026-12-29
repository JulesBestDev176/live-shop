import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Put,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { isUUID } from 'class-validator';
import type { Request, Response } from 'express';
import { randomUUID } from 'node:crypto';
import { DataSource, In, Not } from 'typeorm';
import { ENV, type Env } from '../config/config.module.js';
import { Order, Payment, Shop } from '../database/entities.js';
import { CryptoService } from '../infra/crypto.service.js';
import { conflict, notFound } from '../infra/errors.js';
import { networkOf } from '../infra/network.js';
import { RateLimit, RateLimitGuard } from '../infra/rate-limit.guard.js';
import { PaymentsService } from '../payments/payments.service.js';
import { CheckoutService } from './checkout.service.js';
import { canCustomerCancel, presentForCustomer } from './order-presenter.js';
import { CreateOrderDto, LandmarkDto } from './orders.dto.js';

/** Recognises a browser that comes back with another phone number. */
const DEVICE_COOKIE = 'device';

/** Customers have no account: the signed link of the order is their only key. */
@Controller('orders')
@UseGuards(RateLimitGuard)
export class CustomerOrdersController {
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly checkout: CheckoutService,
    private readonly payments: PaymentsService,
    private readonly crypto: CryptoService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  @Post()
  @RateLimit('order', 120, 60)
  create(
    @Body() dto: CreateOrderDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const saved = request.cookies?.[DEVICE_COOKIE] as unknown;
    const device = isUUID(saved) ? (saved as string) : randomUUID();
    response.cookie(DEVICE_COOKIE, device, {
      httpOnly: true,
      sameSite: 'lax',
      secure: this.env.production,
      path: '/api/orders',
      maxAge: 365 * 86_400_000,
    });
    return this.checkout.create(dto, device, networkOf(request.ip));
  }

  @Get(':token')
  @RateLimit('order-read', 1200, 60)
  async read(@Param('token') token: string) {
    const order = await this.find(token);
    if (order.paymentStatus !== 'pending') return this.present(order);
    await this.payments.syncOrder(order.id);
    return this.present(await this.find(token));
  }

  /** "J'ai payé": one tap, nothing to type. */
  @Post(':token/paid')
  @HttpCode(200)
  @RateLimit('order-write', 120, 60)
  async declarePaid(@Param('token') token: string) {
    const order = await this.find(token);
    await this.payments.declarePaid(order.id);
    return this.present(await this.find(token));
  }

  /** Asked after the payment, so it never slows the payment down. */
  @Put(':token/landmark')
  @RateLimit('order-write', 120, 60)
  async landmark(@Param('token') token: string, @Body() dto: LandmarkDto) {
    const order = await this.find(token);
    await this.db.manager.update(
      Order,
      { id: order.id, fulfillmentStatus: Not(In(['on_the_way', 'delivered', 'cancelled'])) },
      { landmark: dto.landmark },
    );
    return this.present(await this.find(token));
  }

  @Post(':token/cancel')
  @HttpCode(200)
  @RateLimit('order-write', 120, 60)
  async cancel(@Param('token') token: string) {
    const order = await this.find(token);
    if (order.paymentStatus === 'pending') await this.payments.endUnpaid(order.id, 'cancelled');
    else if (canCustomerCancel(order)) await this.payments.cancelPaid(order.id, canCustomerCancel);
    else throw conflict('CANNOT_CANCEL', 'Cette commande ne peut plus être annulée.');
    return this.present(await this.find(token));
  }

  private async find(token: string): Promise<Order> {
    const id = this.crypto.readLink('order', token);
    const order = id && (await this.db.manager.findOneBy(Order, { id }));
    if (!order) throw notFound('Cette commande n’existe pas.');
    return order;
  }

  private async present(order: Order) {
    const [shop, payment] = await Promise.all([
      this.db.manager.findOneByOrFail(Shop, { id: order.shopId }),
      this.db.manager.findOneBy(Payment, { orderId: order.id }),
    ]);
    return presentForCustomer(order, shop, payment);
  }
}
