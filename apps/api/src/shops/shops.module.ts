import { Global, Module } from '@nestjs/common';
import { PublicShopsController, SellerShopController } from './shops.controller.js';
import { ShopsService } from './shops.service.js';

@Global()
@Module({
  controllers: [PublicShopsController, SellerShopController],
  providers: [ShopsService],
  exports: [ShopsService],
})
export class ShopsModule {}
