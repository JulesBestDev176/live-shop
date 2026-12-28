import { HttpException, Inject, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { randomBytes, randomInt } from 'node:crypto';
import { DataSource, MoreThan } from 'typeorm';
import { ENV, type Env } from '../config/config.module.js';
import { Helper, type Role, Session, User } from '../database/entities.js';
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
  phone: string | null;
  role: Role;
  /** Set when this is a seller's helper, who has no account of their own. */
  helper: Helper | null;
}

const asCurrentUser = ({ id, phone, role }: User): CurrentUser => ({
  id,
  phone,
  role,
  helper: null,
});
const asHelper = (helper: Helper): CurrentUser => ({
  id: helper.id,
  phone: null,
  role: 'seller',
  helper,
});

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

    const token = await this.openSession({ userId: user.id });
    return { token, user: asCurrentUser(user) };
  }

  /** Uses up a helper's invitation. The UPDATE decides the winner when two phones open it. */
  async join(invite: string): Promise<{ token: string; user: CurrentUser }> {
    const result = await this.db.manager
      .createQueryBuilder()
      .update(Helper)
      .set({ inviteHash: null, inviteExpiresAt: null, joinedAt: () => 'now()' })
      .where('invite_hash = :hash AND invite_expires_at > now()', {
        hash: this.crypto.hash(invite),
      })
      .returning('id')
      .execute();
    const id = (result.raw as { id: string }[])[0]?.id;
    if (!id) {
      throw badRequest(
        'INVITE_EXPIRED',
        'Ce lien a déjà servi ou n’est plus valable. Demandez-en un autre à la vendeuse.',
      );
    }
    const helper = await this.db.manager.findOneByOrFail(Helper, { id });
    return { token: await this.openSession({ helperId: id }), user: asHelper(helper) };
  }

  async userFromToken(token: string): Promise<CurrentUser | null> {
    const session = await this.db.manager.findOneBy(Session, {
      tokenHash: this.crypto.hash(token),
      expiresAt: MoreThan(new Date()),
    });
    if (session?.helperId) {
      const helper = await this.db.manager.findOneBy(Helper, { id: session.helperId });
      return helper && asHelper(helper);
    }
    const user = session?.userId && (await this.db.manager.findOneBy(User, { id: session.userId }));
    return user ? asCurrentUser(user) : null;
  }

  private async openSession(owner: { userId: string } | { helperId: string }): Promise<string> {
    const token = randomBytes(32).toString('base64url');
    await this.db.manager.insert(Session, {
      ...owner,
      tokenHash: this.crypto.hash(token),
      expiresAt: new Date(Date.now() + SESSION_DAYS * 86_400_000),
    });
    return token;
  }

  async signOut(token: string): Promise<void> {
    await this.db.manager.delete(Session, { tokenHash: this.crypto.hash(token) });
  }
}
