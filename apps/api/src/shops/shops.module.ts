import { Global, Module } from '@nestjs/common';
import { HelpersController } from './helpers.controller.js';
import { PublicShopsController, SellerShopController } from './shops.controller.js';
import { ShopsService } from './shops.service.js';

@Global()
@Module({
  controllers: [PublicShopsController, SellerShopController, HelpersController],
  providers: [ShopsService],
  exports: [ShopsService],
})
export class ShopsModule {}
