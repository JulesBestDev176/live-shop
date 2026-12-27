import { Body, Controller, Get, HttpCode, Param, Post, UseGuards } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { Courier, Order, Payment, Shop } from '../database/entities.js';
import { CryptoService } from '../infra/crypto.service.js';
import { conflict, notFound } from '../infra/errors.js';
import { RateLimit, RateLimitGuard } from '../infra/rate-limit.guard.js';
import { PaymentsService } from '../payments/payments.service.js';
import { CheckoutService } from './checkout.service.js';
import { canCustomerCancel, presentForCustomer } from './order-presenter.js';
import { CreateOrderDto, ReferenceDto } from './orders.dto.js';

/** Customers have no account: the signed link of the order is their only key. */
@Controller('orders')
@UseGuards(RateLimitGuard)
export class CustomerOrdersController {
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly checkout: CheckoutService,
    private readonly payments: PaymentsService,
    private readonly crypto: CryptoService,
  ) {}

  @Post()
  @RateLimit('order', 120, 60)
  create(@Body() dto: CreateOrderDto) {
    return this.checkout.create(dto);
  }

  @Get(':token')
  @RateLimit('order-read', 1200, 60)
  async read(@Param('token') token: string) {
    const order = await this.find(token);
    if (order.paymentStatus !== 'pending') return this.present(order);
    await this.payments.syncOrder(order.id);
    return this.present(await this.find(token));
  }

  @Post(':token/reference')
  @HttpCode(200)
  @RateLimit('order-write', 120, 60)
  async reference(@Param('token') token: string, @Body() dto: ReferenceDto) {
    const order = await this.find(token);
    await this.payments.submitReference(order.id, dto.reference.toUpperCase());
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
    const [shop, payment, courier] = await Promise.all([
      this.db.manager.findOneByOrFail(Shop, { id: order.shopId }),
      this.db.manager.findOneBy(Payment, { orderId: order.id }),
      order.courierId ? this.db.manager.findOneBy(Courier, { id: order.courierId }) : null,
    ]);
    return presentForCustomer(order, shop, payment, courier);
  }
}
