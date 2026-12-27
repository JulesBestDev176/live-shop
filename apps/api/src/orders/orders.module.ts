import { Module } from '@nestjs/common';
import { PaymentsModule } from '../payments/payments.module.js';
import { CheckoutService } from './checkout.service.js';
import { CustomerOrdersController } from './customer-orders.controller.js';
import { OrdersScheduler } from './orders.scheduler.js';
import { SellerOrdersController } from './seller-orders.controller.js';
import { SellerOrdersService } from './seller-orders.service.js';

@Module({
  imports: [PaymentsModule],
  controllers: [CustomerOrdersController, SellerOrdersController],
  providers: [CheckoutService, SellerOrdersService, OrdersScheduler],
})
export class OrdersModule {}
