import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { HelpersAllowed, MyShop, SellerGuard } from '../auth/auth.guard.js';
import { Shop } from '../database/entities.js';
import { MAX_UPLOAD_BYTES, MediaService } from '../media/media.service.js';
import { SaveProductDto } from './products.dto.js';
import { ProductsService } from './products.service.js';

@Controller('seller/products')
@UseGuards(SellerGuard)
export class ProductsController {
  constructor(
    private readonly products: ProductsService,
    private readonly media: MediaService,
  ) {}

  @Get()
  @HelpersAllowed()
  list(@MyShop() shop: Shop, @Query('archived') archived?: string) {
    return this.products.list(shop, archived === 'true');
  }

  @Get(':id')
  read(@MyShop() shop: Shop, @Param('id', ParseUUIDPipe) id: string) {
    return this.products.read(shop, id);
  }

  @Post()
  create(@MyShop() shop: Shop, @Body() dto: SaveProductDto) {
    return this.products.create(shop, dto);
  }

  @Put(':id')
  update(
    @MyShop() shop: Shop,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SaveProductDto,
  ) {
    return this.products.update(shop, id, dto);
  }

  @Post(':id/photo')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 } }))
  async photo(
    @MyShop() shop: Shop,
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    await this.products.read(shop, id);
    return this.products.setPhoto(shop, id, await this.media.saveImage(shop.id, file?.buffer, 900));
  }

  @Post(':id/archive')
  @HttpCode(204)
  archive(@MyShop() shop: Shop, @Param('id', ParseUUIDPipe) id: string) {
    return this.products.archive(shop, id);
  }

  @Post(':id/restore')
  restore(@MyShop() shop: Shop, @Param('id', ParseUUIDPipe) id: string) {
    return this.products.restore(shop, id);
  }
}
