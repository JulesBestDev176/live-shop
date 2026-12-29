import { HttpException, Inject, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { randomBytes, randomInt } from 'node:crypto';
import { DataSource, MoreThan } from 'typeorm';
import { ENV, type Env } from '../config/config.module.js';
import { Helper, type Role, Session, User } from '../database/entities.js';
import { CryptoService, safeEqual } from '../infra/crypto.service.js';
import { badRequest, forbidden } from '../infra/errors.js';
import { RedisService } from '../infra/redis.service.js';
import { MessageSender } from '../notifications/message-sender.js';

const CODE_TTL_SECONDS = 5 * 60;
const MAX_CODE_ATTEMPTS = 5;
const MAX_CODES_PER_HOUR = 5;
export const SESSION_DAYS = 30;
/** After typing a code, how long the session may change where the money goes. */
const VERIFIED_MINUTES = 10;

/** Each use has its own counters: strangers can ask for sign-in codes, not for the others. */
const CODE_USES = {
  signIn: { key: 'otp', text: 'Votre code de connexion est' },
  payment: { key: 'otp-payment', text: 'Votre code pour changer où vos clientes paient est' },
} as const;
type CodeUse = keyof typeof CODE_USES;

export interface CurrentUser {
  id: string;
  phone: string | null;
  role: Role;
  /** Set when this is a seller's helper, who has no account of their own. */
  helper: Helper | null;
  session: { tokenHash: string; verifiedAt: Date };
}

type SessionInfo = CurrentUser['session'];

const asCurrentUser = ({ id, phone, role }: User, session: SessionInfo): CurrentUser => ({
  id,
  phone,
  role,
  helper: null,
  session,
});
const asHelper = (helper: Helper, session: SessionInfo): CurrentUser => ({
  id: helper.id,
  phone: null,
  role: 'seller',
  helper,
  session,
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

  async sendCode(phone: string, use: CodeUse = 'signIn'): Promise<void> {
    const { key, text } = CODE_USES[use];
    if ((await this.redis.hit(`${key}:sent:${phone}`, 3600)) > MAX_CODES_PER_HOUR) {
      throw new HttpException(
        { code: 'TOO_MANY_REQUESTS', message: 'Trop de codes demandés. Réessayez dans une heure.' },
        429,
      );
    }
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    await this.redis.client
      .multi()
      .set(`${key}:code:${phone}`, this.crypto.hash(`${phone}:${code}`), 'EX', CODE_TTL_SECONDS)
      .del(`${key}:tries:${phone}`)
      .exec();
    await this.messages.send(phone, `${text} ${code}. Ne le donnez à personne.`);
  }

  /** Uses up the code, or refuses it. */
  private async checkCode(phone: string, code: string, use: CodeUse): Promise<void> {
    const { key } = CODE_USES[use];
    const invalid = () =>
      badRequest(
        'INVALID_CODE',
        'Ce code est faux ou expiré. Vérifiez-le ou demandez-en un autre.',
      );
    const tries = await this.redis.hit(`${key}:tries:${phone}`, CODE_TTL_SECONDS);
    if (tries > MAX_CODE_ATTEMPTS) {
      await this.redis.client.del(`${key}:code:${phone}`);
      throw invalid();
    }
    const expected = await this.redis.client.get(`${key}:code:${phone}`);
    if (!expected || !safeEqual(expected, this.crypto.hash(`${phone}:${code}`))) throw invalid();
    // Deleting decides the winner when the same code arrives twice.
    if ((await this.redis.client.del(`${key}:code:${phone}`)) === 0) throw invalid();
  }

  /**
   * Refuses a session that did not type a code recently. An old session left open somewhere is
   * then not enough to send the money of the shop to someone else.
   */
  requireRecentCode({ session }: CurrentUser): void {
    if (Date.now() - session.verifiedAt.getTime() < VERIFIED_MINUTES * 60_000) return;
    throw forbidden('CODE_REQUIRED', 'Entrez le code reçu sur WhatsApp pour continuer.');
  }

  /** Sends the code that `confirm` expects, always to the number of the account. */
  async sendConfirmation(user: CurrentUser): Promise<void> {
    await this.sendCode(this.ownPhone(user), 'payment');
  }

  async confirm(user: CurrentUser, code: string): Promise<void> {
    await this.checkCode(this.ownPhone(user), code, 'payment');
    const { tokenHash } = user.session;
    await this.db.manager.update(Session, { tokenHash }, { verifiedAt: () => 'now()' });
  }

  private ownPhone({ phone }: CurrentUser): string {
    if (!phone) throw forbidden('OWNER_ONLY', 'Seule la vendeuse peut faire cela.');
    return phone;
  }

  /** Checks the code, creates the account on first sign-in, and returns a session token. */
  async signIn(phone: string, code: string): Promise<{ token: string; user: CurrentUser }> {
    await this.checkCode(phone, code, 'signIn');

    const role: Role = this.env.adminPhones.includes(phone) ? 'admin' : 'seller';
    await this.db.manager.upsert(User, { phone, role }, ['phone']);
    const user = await this.db.manager.findOneByOrFail(User, { phone });

    const { token, session } = await this.openSession({ userId: user.id });
    return { token, user: asCurrentUser(user, session) };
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
    const { token, session } = await this.openSession({ helperId: id });
    return { token, user: asHelper(helper, session) };
  }

  async userFromToken(token: string): Promise<CurrentUser | null> {
    const session = await this.db.manager.findOneBy(Session, {
      tokenHash: this.crypto.hash(token),
      expiresAt: MoreThan(new Date()),
    });
    if (!session) return null;
    if (session.helperId) {
      const helper = await this.db.manager.findOneBy(Helper, { id: session.helperId });
      return helper && asHelper(helper, session);
    }
    const user = session.userId && (await this.db.manager.findOneBy(User, { id: session.userId }));
    return user ? asCurrentUser(user, session) : null;
  }

  private async openSession(
    owner: { userId: string } | { helperId: string },
  ): Promise<{ token: string; session: SessionInfo }> {
    const token = randomBytes(32).toString('base64url');
    const session = { tokenHash: this.crypto.hash(token), verifiedAt: new Date() };
    await this.db.manager.insert(Session, {
      ...owner,
      ...session,
      expiresAt: new Date(Date.now() + SESSION_DAYS * 86_400_000),
    });
    return { token, session };
  }

  async signOut(token: string): Promise<void> {
    await this.db.manager.delete(Session, { tokenHash: this.crypto.hash(token) });
  }
}
