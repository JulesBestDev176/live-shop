import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import { AdminGuard } from '../auth/auth.guard.js';
import { SETTING_KEYS, type SettingKey } from '../settings/setting-keys.js';
import { SettingsService } from '../settings/settings.service.js';
import { AdminService } from './admin.service.js';

class ShopStatusDto {
  @IsIn(['active', 'suspended']) status: 'active' | 'suspended';
}

class SettingChangeDto {
  @IsIn(SETTING_KEYS) key: SettingKey;
  @IsInt() @Min(0) @Max(1_000_000) value: number;
  @IsOptional() @IsInt() @Min(0) @Max(1_000_000) min?: number | null;
  @IsOptional() @IsInt() @Min(0) @Max(1_000_000) max?: number | null;
  @IsOptional() @IsBoolean() sellerEditable?: boolean;
}

class UpdateSettingsDto {
  @IsArray()
  @ArrayMaxSize(SETTING_KEYS.length)
  @ValidateNested({ each: true })
  @Type(() => SettingChangeDto)
  settings: SettingChangeDto[];
}

@Controller('admin')
@UseGuards(AdminGuard)
export class AdminController {
  constructor(
    private readonly admin: AdminService,
    private readonly settings: SettingsService,
  ) {}

  @Get('overview')
  overview() {
    return this.admin.overview();
  }

  @Get('shops')
  shops() {
    return this.admin.listShops();
  }

  @Put('shops/:id/status')
  @HttpCode(204)
  setShopStatus(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ShopStatusDto) {
    return this.admin.setShopStatus(id, dto.status);
  }

  @Get('payments')
  payments() {
    return this.admin.listPayments();
  }

  @Post('refunds/:orderId/remind')
  @HttpCode(204)
  remind(@Param('orderId', ParseUUIDPipe) orderId: string) {
    return this.admin.remindRefund(orderId);
  }

  @Get('settings')
  async readSettings() {
    return Object.values(await this.settings.platform());
  }

  @Put('settings')
  async updateSettings(@Body() dto: UpdateSettingsDto) {
    await this.settings.updatePlatform(dto.settings);
    return this.readSettings();
  }
}
