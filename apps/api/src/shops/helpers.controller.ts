import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { randomBytes } from 'node:crypto';
import { DataSource } from 'typeorm';
import { MyShop, SellerGuard } from '../auth/auth.guard.js';
import { Helper, Shop } from '../database/entities.js';
import { CryptoService } from '../infra/crypto.service.js';
import { conflict, notFound } from '../infra/errors.js';
import { Trim } from '../infra/phone.js';

const INVITE_MINUTES = 30;
const MAX_HELPERS = 10;

class HelperDto {
  @Trim()
  @IsString()
  @IsNotEmpty({ message: 'Donnez un nom à votre aide.' })
  @MaxLength(40)
  name: string;
}

/** People who hold the second phone during a live. They join with a link, without an account. */
@Controller('seller/helpers')
@UseGuards(SellerGuard)
export class HelpersController {
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly crypto: CryptoService,
  ) {}

  @Get()
  async list(@MyShop() shop: Shop) {
    const helpers = await this.db.manager.find(Helper, {
      where: { shopId: shop.id },
      order: { createdAt: 'ASC' },
    });
    return helpers.map(({ id, name, joinedAt }) => ({ id, name, joinedAt }));
  }

  @Post()
  async add(@MyShop() shop: Shop, @Body() dto: HelperDto) {
    if ((await this.db.manager.countBy(Helper, { shopId: shop.id })) >= MAX_HELPERS) {
      throw conflict('TOO_MANY_HELPERS', `Vous pouvez avoir ${MAX_HELPERS} aides au plus.`);
    }
    const { identifiers } = await this.db.manager.insert(Helper, { shopId: shop.id, ...dto });
    return this.invite(shop, identifiers[0]!.id as string);
  }

  /** A new link, for an invitation that expired or a helper who changed phone. */
  @Post(':id/invite')
  @HttpCode(200)
  async invite(@MyShop() shop: Shop, @Param('id', ParseUUIDPipe) id: string) {
    const token = randomBytes(24).toString('base64url');
    const { affected } = await this.db.manager.update(
      Helper,
      { id, shopId: shop.id },
      {
        inviteHash: this.crypto.hash(token),
        inviteExpiresAt: new Date(Date.now() + INVITE_MINUTES * 60_000),
      },
    );
    if (!affected) throw notFound('Cette aide n’existe plus.');
    return { path: `/aide/${token}`, minutes: INVITE_MINUTES };
  }

  /** Works at once: the sessions of the helper are deleted with them. */
  @Delete(':id')
  @HttpCode(204)
  async remove(@MyShop() shop: Shop, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.db.manager.delete(Helper, { id, shopId: shop.id });
  }
}
