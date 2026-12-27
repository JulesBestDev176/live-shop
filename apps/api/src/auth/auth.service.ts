import { HttpException, Inject, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { randomBytes, randomInt } from 'node:crypto';
import { DataSource } from 'typeorm';
import { ENV, type Env } from '../config/config.module.js';
import { type Role, Session, User } from '../database/entities.js';
import { CryptoService, safeEqual } from '../infra/crypto.service.js';
import { badRequest } from '../infra/errors.js';
import { RedisService } from '../infra/redis.service.js';
import { MessageSender } from '../notifications/message-sender.js';

const CODE_TTL_SECONDS = 5 * 60;
const MAX_CODE_ATTEMPTS = 5;
const MAX_CODES_PER_HOUR = 5;
export const SESSION_DAYS = 30;

export interface CurrentUser {
  id: string;
  phone: string;
  role: Role;
}

@Injectable()
export class AuthService {
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    @Inject(ENV) private readonly env: Env,
    private readonly redis: RedisService,
    private readonly crypto: CryptoService,
    private readonly messages: MessageSender,
  ) {}

  async sendCode(phone: string): Promise<void> {
    if ((await this.redis.hit(`otp:sent:${phone}`, 3600)) > MAX_CODES_PER_HOUR) {
      throw new HttpException(
        { code: 'TOO_MANY_REQUESTS', message: 'Trop de codes demandés. Réessayez dans une heure.' },
        429,
      );
    }
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    await this.redis.client
      .multi()
      .set(`otp:code:${phone}`, this.crypto.hash(`${phone}:${code}`), 'EX', CODE_TTL_SECONDS)
      .del(`otp:tries:${phone}`)
      .exec();
    await this.messages.send(
      phone,
      `Votre code de connexion est ${code}. Ne le donnez à personne.`,
    );
  }

  /** Checks the code, creates the account on first sign-in, and returns a session token. */
  async signIn(phone: string, code: string): Promise<{ token: string; user: CurrentUser }> {
    const invalid = () =>
      badRequest(
        'INVALID_CODE',
        'Ce code est faux ou expiré. Vérifiez-le ou demandez-en un autre.',
      );
    const tries = await this.redis.hit(`otp:tries:${phone}`, CODE_TTL_SECONDS);
    if (tries > MAX_CODE_ATTEMPTS) {
      await this.redis.client.del(`otp:code:${phone}`);
      throw invalid();
    }
    const expected = await this.redis.client.get(`otp:code:${phone}`);
    if (!expected || !safeEqual(expected, this.crypto.hash(`${phone}:${code}`))) throw invalid();
    // Deleting decides the winner when the same code arrives twice.
    if ((await this.redis.client.del(`otp:code:${phone}`)) === 0) throw invalid();

    const role: Role = this.env.adminPhones.includes(phone) ? 'admin' : 'seller';
    await this.db.manager.upsert(User, { phone, role }, ['phone']);
    const user = await this.db.manager.findOneByOrFail(User, { phone });

    const token = randomBytes(32).toString('base64url');
    await this.db.manager.insert(Session, {
      tokenHash: this.crypto.hash(token),
      userId: user.id,
      expiresAt: new Date(Date.now() + SESSION_DAYS * 86_400_000),
    });
    return { token, user: { id: user.id, phone: user.phone, role: user.role } };
  }

  async userFromToken(token: string): Promise<CurrentUser | null> {
    const user = await this.db.manager
      .createQueryBuilder(User, 'u')
      .innerJoin(Session, 's', 's.user_id = u.id')
      .where('s.token_hash = :hash AND s.expires_at > now()', { hash: this.crypto.hash(token) })
      .getOne();
    return user && { id: user.id, phone: user.phone, role: user.role };
  }

  async signOut(token: string): Promise<void> {
    await this.db.manager.delete(Session, { tokenHash: this.crypto.hash(token) });
  }
}
