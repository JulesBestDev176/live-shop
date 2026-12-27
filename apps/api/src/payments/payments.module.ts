import { Module } from '@nestjs/common';
import { StockService } from '../orders/stock.service.js';
import { PaymentsController } from './payments.controller.js';
import { PaymentsService } from './payments.service.js';
import { WaveClient } from './wave.client.js';

@Module({
  controllers: [PaymentsController],
  providers: [PaymentsService, WaveClient, StockService],
  exports: [PaymentsService, StockService],
})
export class PaymentsModule {}
