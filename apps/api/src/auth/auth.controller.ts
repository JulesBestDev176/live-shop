import { Body, Controller, Get, HttpCode, Inject, Post, Req, Res, UseGuards } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { IsString, Matches, MaxLength } from 'class-validator';
import type { CookieOptions, Request, Response } from 'express';
import { DataSource } from 'typeorm';
import { ENV, type Env } from '../config/config.module.js';
import { Shop } from '../database/entities.js';
import { PHONE, ToPhone } from '../infra/phone.js';
import { RateLimit, RateLimitGuard } from '../infra/rate-limit.guard.js';
import { SESSION_COOKIE, SignedInGuard, SignedInUser } from './auth.guard.js';
import { AuthService, type CurrentUser, SESSION_DAYS } from './auth.service.js';

class SendCodeDto {
  @ToPhone()
  @Matches(PHONE, { message: 'Ce numéro de téléphone n’est pas valide.' })
  phone: string;
}

const Code = () => Matches(/^\d{6}$/, { message: 'Le code contient 6 chiffres.' });

class SignInDto extends SendCodeDto {
  @Code() code: string;
}

class ConfirmDto {
  @Code() code: string;
}

class JoinDto {
  @IsString() @MaxLength(100) token: string;
}

@Controller('auth')
@UseGuards(RateLimitGuard)
export class AuthController {
  private readonly cookie: CookieOptions;

  constructor(
    private readonly auth: AuthService,
    @InjectDataSource() private readonly db: DataSource,
    @Inject(ENV) env: Env,
  ) {
    this.cookie = { httpOnly: true, sameSite: 'lax', secure: env.production, path: '/' };
  }

  @Post('code')
  @HttpCode(204)
  @RateLimit('otp-send', 20, 3600)
  async sendCode(@Body() dto: SendCodeDto): Promise<void> {
    await this.auth.sendCode(dto.phone);
  }

  @Post('sign-in')
  @HttpCode(200)
  @RateLimit('otp-check', 60, 3600)
  async signIn(@Body() dto: SignInDto, @Res({ passthrough: true }) response: Response) {
    return this.remember(response, await this.auth.signIn(dto.phone, dto.code));
  }

  /** Before changing where the money goes: see `requireRecentCode`. */
  @Post('confirm/code')
  @HttpCode(204)
  @RateLimit('otp-send', 20, 3600)
  @UseGuards(SignedInGuard)
  async sendConfirmation(@SignedInUser() user: CurrentUser): Promise<void> {
    await this.auth.sendConfirmation(user);
  }

  @Post('confirm')
  @HttpCode(204)
  @RateLimit('otp-check', 60, 3600)
  @UseGuards(SignedInGuard)
  async confirm(@SignedInUser() user: CurrentUser, @Body() dto: ConfirmDto): Promise<void> {
    await this.auth.confirm(user, dto.code);
  }

  /** A POST behind a button: a link preview in WhatsApp must not use up the invitation. */
  @Post('join')
  @HttpCode(200)
  @RateLimit('join', 60, 3600)
  async join(@Body() dto: JoinDto, @Res({ passthrough: true }) response: Response) {
    return this.remember(response, await this.auth.join(dto.token));
  }

  @Post('sign-out')
  @HttpCode(204)
  async signOut(@Req() request: Request, @Res({ passthrough: true }) response: Response) {
    const token = request.cookies?.[SESSION_COOKIE] as unknown;
    if (typeof token === 'string') await this.auth.signOut(token);
    response.clearCookie(SESSION_COOKIE, this.cookie);
  }

  @Get('me')
  @UseGuards(SignedInGuard)
  me(@SignedInUser() user: CurrentUser) {
    return this.describe(user);
  }

  private remember(response: Response, { token, user }: { token: string; user: CurrentUser }) {
    response.cookie(SESSION_COOKIE, token, { ...this.cookie, maxAge: SESSION_DAYS * 86_400_000 });
    return this.describe(user);
  }

  private async describe(user: CurrentUser) {
    const isHelper = !!user.helper;
    const hasShop = isHelper || (await this.db.manager.existsBy(Shop, { ownerId: user.id }));
    return { phone: user.phone, role: user.role, hasShop, isHelper };
  }
}
