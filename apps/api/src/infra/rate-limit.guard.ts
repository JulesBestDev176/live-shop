import {
  type CanActivate,
  type ExecutionContext,
  HttpException,
  Injectable,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { RedisService } from './redis.service.js';

interface RateLimitRule {
  name: string;
  limit: number;
  windowSeconds: number;
}

const RULE = 'rate-limit';

/**
 * Limit per IP address. Keep limits generous on customer pages: phones on the same mobile
 * network often share one address.
 */
export const RateLimit = (name: string, limit: number, windowSeconds: number) =>
  SetMetadata(RULE, { name, limit, windowSeconds } satisfies RateLimitRule);

@Injectable()
export class RateLimitGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly redis: RedisService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const rule = this.reflector.get<RateLimitRule | undefined>(RULE, context.getHandler());
    if (!rule) return true;
    const ip = context.switchToHttp().getRequest<Request>().ip;
    const count = await this.redis
      .hit(`rate:${rule.name}:${ip}`, rule.windowSeconds)
      .catch(() => 0);
    if (count > rule.limit) {
      throw new HttpException(
        { code: 'TOO_MANY_REQUESTS', message: 'Trop de tentatives. Patientez un instant.' },
        429,
      );
    }
    return true;
  }
}
