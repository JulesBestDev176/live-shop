import {
  type CanActivate,
  createParamDecorator,
  type ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { Request } from 'express';
import { DataSource } from 'typeorm';
import { Shop } from '../database/entities.js';
import { forbidden } from '../infra/errors.js';
import { AuthService, type CurrentUser } from './auth.service.js';

export const SESSION_COOKIE = 'session';

export interface AuthedRequest extends Request {
  user: CurrentUser;
  shop: Shop;
}

async function authenticate(auth: AuthService, request: AuthedRequest): Promise<CurrentUser> {
  const token = request.cookies?.[SESSION_COOKIE] as unknown;
  const user = typeof token === 'string' ? await auth.userFromToken(token) : null;
  if (!user) {
    throw new UnauthorizedException({
      code: 'SIGNED_OUT',
      message: 'Connectez-vous pour continuer.',
    });
  }
  request.user = user;
  return user;
}

@Injectable()
export class SignedInGuard implements CanActivate {
  constructor(private readonly auth: AuthService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    await authenticate(this.auth, context.switchToHttp().getRequest<AuthedRequest>());
    return true;
  }
}

/**
 * Loads the shop of the signed-in seller. Seller routes never take a shop id from the
 * request, which is what keeps one seller out of another's data.
 */
@Injectable()
export class SellerGuard implements CanActivate {
  constructor(
    private readonly auth: AuthService,
    @InjectDataSource() private readonly db: DataSource,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthedRequest>();
    const user = await authenticate(this.auth, request);
    const shop = await this.db.manager.findOneBy(Shop, { ownerId: user.id });
    if (!shop) throw forbidden('NO_SHOP', 'Créez d’abord votre boutique.');
    request.shop = shop;
    return true;
  }
}

@Injectable()
export class AdminGuard implements CanActivate {
  constructor(private readonly auth: AuthService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const user = await authenticate(this.auth, context.switchToHttp().getRequest<AuthedRequest>());
    if (user.role !== 'admin') throw forbidden('ADMIN_ONLY', 'Cette page est réservée à l’admin.');
    return true;
  }
}

export const SignedInUser = createParamDecorator(
  (_: unknown, context: ExecutionContext) =>
    context.switchToHttp().getRequest<AuthedRequest>().user,
);

export const MyShop = createParamDecorator(
  (_: unknown, context: ExecutionContext) =>
    context.switchToHttp().getRequest<AuthedRequest>().shop,
);
