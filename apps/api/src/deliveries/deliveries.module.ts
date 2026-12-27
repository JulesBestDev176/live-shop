import { Module } from '@nestjs/common';
import { CouriersController } from './couriers.controller.js';
import { ToursController } from './tours.controller.js';
import { ToursService } from './tours.service.js';

@Module({ controllers: [CouriersController, ToursController], providers: [ToursService] })
export class DeliveriesModule {}
