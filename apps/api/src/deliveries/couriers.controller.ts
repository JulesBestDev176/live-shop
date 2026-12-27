import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { IsNotEmpty, IsString, Matches, MaxLength } from 'class-validator';
import { DataSource } from 'typeorm';
import { MyShop, SellerGuard } from '../auth/auth.guard.js';
import { Courier, Shop } from '../database/entities.js';
import { notFound } from '../infra/errors.js';
import { PHONE, ToPhone, Trim } from '../infra/phone.js';

class CourierDto {
  @Trim()
  @IsString()
  @IsNotEmpty({ message: 'Donnez un nom au livreur.' })
  @MaxLength(40)
  name: string;

  @ToPhone()
  @Matches(PHONE, { message: 'Ce numéro de téléphone n’est pas valide.' })
  phone: string;

  @Trim() @IsString() @MaxLength(120) areas: string;
}

@Controller('seller/couriers')
@UseGuards(SellerGuard)
export class CouriersController {
  constructor(@InjectDataSource() private readonly db: DataSource) {}

  @Get()
  async list(@MyShop() shop: Shop) {
    const couriers = await this.db.manager.find(Courier, {
      where: { shopId: shop.id, active: true },
      order: { name: 'ASC' },
    });
    return couriers.map(({ id, name, phone, areas }) => ({ id, name, phone, areas }));
  }

  @Post()
  @HttpCode(204)
  async create(@MyShop() shop: Shop, @Body() dto: CourierDto): Promise<void> {
    await this.db.manager.insert(Courier, { shopId: shop.id, ...dto });
  }

  @Put(':id')
  @HttpCode(204)
  async update(
    @MyShop() shop: Shop,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CourierDto,
  ): Promise<void> {
    const { affected } = await this.db.manager.update(Courier, { id, shopId: shop.id }, { ...dto });
    if (!affected) throw notFound('Ce livreur n’existe pas.');
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@MyShop() shop: Shop, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.db.manager.update(Courier, { id, shopId: shop.id }, { active: false });
  }
}
