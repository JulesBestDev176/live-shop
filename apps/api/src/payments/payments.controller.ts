import {
  Controller,
  Body,
  Headers,
  HttpCode,
  Logger,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  type RawBodyRequest,
  Req,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { Request } from 'express';
import { DataSource } from 'typeorm';
import { MyShop, SellerGuard, SignedInUser } from '../auth/auth.guard.js';
import { AuthService, type CurrentUser } from '../auth/auth.service.js';
import { Shop } from '../database/entities.js';
import { WaveKeyDto } from '../shops/shops.dto.js';
import { ShopsService } from '../shops/shops.service.js';
import { PaymentsService } from './payments.service.js';
import { isWaveSignatureValid } from './wave-signature.js';

@Controller()
export class PaymentsController {
  private readonly logger = new Logger(PaymentsController.name);

  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly payments: PaymentsService,
    private readonly shops: ShopsService,
    private readonly auth: AuthService,
  ) {}

  @Put('seller/shop/wave')
  @UseGuards(SellerGuard)
  async connect(@MyShop() shop: Shop, @SignedInUser() user: CurrentUser, @Body() dto: WaveKeyDto) {
    this.auth.requireRecentCode(user);
    await this.payments.connectWave(shop, dto.apiKey, dto.webhookSecret);
    return this.shops.describe(await this.db.manager.findOneByOrFail(Shop, { id: shop.id }));
  }

  /**
   * The signed message only says "look at this session". Its content is never trusted: the
   * session is read again from Wave. Answers at once, Wave gives up after 5 seconds.
   */
  @Post('webhooks/wave/:shopId')
  @HttpCode(200)
  async webhook(
    @Param('shopId', ParseUUIDPipe) shopId: string,
    @Headers('wave-signature') signature: string | undefined,
    @Req() request: RawBodyRequest<Request>,
  ): Promise<{ received: true }> {
    const { webhook } = await this.shops.waveSecrets(shopId);
    const valid =
      !!webhook && !!request.rawBody && isWaveSignatureValid(signature, request.rawBody, webhook);
    if (!valid)
      throw new UnauthorizedException({ code: 'BAD_SIGNATURE', message: 'Bad signature' });

    const sessionId = (request.body as { data?: { id?: unknown } } | undefined)?.data?.id;
    if (typeof sessionId === 'string') {
      this.payments
        .syncSession(sessionId, shopId)
        .catch((error: unknown) => this.logger.error(`Webhook ${sessionId}: ${String(error)}`));
    }
    return { received: true };
  }
}
