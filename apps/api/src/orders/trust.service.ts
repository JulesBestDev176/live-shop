import { HttpException, Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, type EntityManager } from 'typeorm';
import type { Shop } from '../database/entities.js';
import { forbidden } from '../infra/errors.js';
import { SettingsService } from '../settings/settings.service.js';

/** Orders not confirmed yet that one person may have in a shop. */
const MAX_OPEN = { newcomer: 1, known: 3 };

/** Money really came: a person with such an order is known to the shop. */
const PAID = `payment_status IN ('paid', 'refund_due', 'refunded')`;
const UNFOUNDED = `payment_status = 'expired' AND submitted_at IS NOT NULL AND NOT forgiven`;

interface Buyer {
  phone: string;
  device: string;
  networkHash: string | null;
}

/**
 * Keeps people who say they paid, and did not, from wearing the seller out. People are
 * recognised by phone number, and by browser because a number can be invented.
 */
@Injectable()
export class TrustService {
  private readonly logger = new Logger(TrustService.name);

  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly settings: SettingsService,
  ) {}

  /**
   * Call inside the transaction that creates the order. `blockAfter`: false payments allowed.
   * `perNetwork`: orders that newcomers behind one internet connection may have waiting.
   */
  async checkMayOrder(
    manager: EntityManager,
    shop: Shop,
    { phone, device, networkHash }: Buyer,
    { blockAfter, perNetwork }: { blockAfter: number; perNetwork: number },
  ): Promise<void> {
    // One order at a time per person, so the counts below cannot be raced. Sorted: two
    // requests that share both keys always lock them in the same order.
    const people = [phone, device, ...(networkHash ? [networkHash] : [])];
    for (const key of people.map((person) => `${shop.id}:${person}`).sort()) {
      await manager.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [key]);
    }
    const [row] = await manager.query<{ open: number; known: boolean; unfounded: number }[]>(
      `SELECT count(*) FILTER (WHERE payment_status IN ('pending', 'submitted'))::int AS open,
              count(*) FILTER (WHERE ${PAID}) > 0 AS known,
              count(*) FILTER (WHERE ${UNFOUNDED})::int AS unfounded
       FROM orders WHERE shop_id = $1 AND (customer_phone = $2 OR device_id = $3)`,
      [shop.id, phone, device],
    );
    const { open, known, unfounded } = row!;
    if (!known && unfounded >= blockAfter) {
      throw forbidden(
        'BLOCKED',
        `Vous ne pouvez plus réserver ici pour le moment. Écrivez à ${shop.name}.`,
      );
    }
    if (open >= (known ? MAX_OPEN.known : MAX_OPEN.newcomer)) {
      throw new HttpException(
        {
          code: 'TOO_MANY_OPEN',
          message: `Vous avez déjà une commande en attente. ${shop.name} doit d’abord la confirmer.`,
        },
        429,
      );
    }
    if (!known && networkHash) await this.checkNetwork(manager, shop, networkHash, perNetwork);
  }

  /** Numbers and browsers can be invented, the connection much less. */
  private async checkNetwork(
    manager: EntityManager,
    shop: Shop,
    networkHash: string,
    limit: number,
  ): Promise<void> {
    const [row] = await manager.query<{ open: number }[]>(
      `SELECT count(*)::int AS open FROM orders
       WHERE shop_id = $1 AND network_hash = $2 AND payment_status IN ('pending', 'submitted')`,
      [shop.id, networkHash],
    );
    if (row!.open < limit) return;
    // Phones of one operator can share an address: the admin raises the limit if this is a crowd.
    this.logger.warn(`Shop ${shop.slug}: ${limit} orders are waiting behind one connection`);
    throw new HttpException(
      {
        code: 'TOO_MANY_OPEN',
        message: `Trop de commandes attendent sur votre réseau. Écrivez à ${shop.name} ou réessayez plus tard.`,
      },
      429,
    );
  }

  async knownPhones(shopId: string, phones: string[]): Promise<Set<string>> {
    const rows = await this.db.query<{ phone: string }[]>(
      `SELECT DISTINCT customer_phone AS phone FROM orders
       WHERE shop_id = $1 AND customer_phone = ANY($2) AND ${PAID}`,
      [shopId, phones],
    );
    return new Set(rows.map(({ phone }) => phone));
  }

  async blocked(shop: Shop): Promise<{ phone: string; name: string; times: number }[]> {
    const rules = this.settings.forShop(shop, await this.settings.platform());
    return this.db.query(
      `WITH unfounded AS (SELECT * FROM orders WHERE shop_id = $1 AND ${UNFOUNDED})
       SELECT customer_phone AS phone, max(customer_name) AS name, count(*)::int AS times
       FROM unfounded u
       WHERE (SELECT count(*) FROM unfounded o
              WHERE o.customer_phone = u.customer_phone OR o.device_id = u.device_id) >= $2
         AND NOT EXISTS (SELECT 1 FROM orders o
                         WHERE o.shop_id = $1 AND o.customer_phone = u.customer_phone AND ${PAID})
       GROUP BY customer_phone ORDER BY max(created_at) DESC LIMIT 200`,
      [shop.id, rules.block_after],
    );
  }

  /** The number, and the browsers it was used from. */
  async unblock(shopId: string, phone: string): Promise<void> {
    await this.db.query(
      `UPDATE orders SET forgiven = true
       WHERE shop_id = $1 AND submitted_at IS NOT NULL
         AND (customer_phone = $2 OR device_id IN
              (SELECT device_id FROM orders WHERE shop_id = $1 AND customer_phone = $2))`,
      [shopId, phone],
    );
  }
}
