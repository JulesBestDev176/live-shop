import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { IsIn, Matches } from 'class-validator';
import { RateLimit, RateLimitGuard } from '../infra/rate-limit.guard.js';
import { DELIVERY_ISSUES, type DeliveryIssue, ToursService } from './tours.service.js';

class HandoverDto {
  @Matches(/^\d{4}$/, { message: 'Le code contient 4 chiffres.' }) code: string;
}

class IssueDto {
  @IsIn(Object.keys(DELIVERY_ISSUES)) issue: DeliveryIssue;
}

/** Couriers have no account: the signed link of the tour is their only key. */
@Controller('tours/:token')
@UseGuards(RateLimitGuard)
export class ToursController {
  constructor(private readonly tours: ToursService) {}

  @Get()
  @RateLimit('tour', 300, 60)
  read(@Param('token') token: string) {
    return this.tours.read(token);
  }

  @Post('orders/:id/deliver')
  @HttpCode(200)
  @RateLimit('handover', 60, 60)
  async deliver(
    @Param('token') token: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: HandoverDto,
  ) {
    await this.tours.deliver(token, id, dto.code);
    return this.tours.read(token);
  }

  @Post('orders/:id/issue')
  @HttpCode(200)
  @RateLimit('handover', 60, 60)
  async issue(
    @Param('token') token: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: IssueDto,
  ) {
    await this.tours.reportIssue(token, id, dto.issue);
    return this.tours.read(token);
  }
}
