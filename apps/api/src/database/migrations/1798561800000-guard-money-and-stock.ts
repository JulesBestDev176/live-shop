import type { MigrationInterface, QueryRunner } from 'typeorm';

/** When a session last proved its phone number, and which internet connection an order came from. */
export class GuardMoneyAndStock1798561800000 implements MigrationInterface {
  async up(runner: QueryRunner): Promise<void> {
    await runner.query(`
      ALTER TABLE sessions ADD verified_at timestamptz;
      UPDATE sessions SET verified_at = created_at;
      ALTER TABLE sessions ALTER verified_at SET DEFAULT now(), ALTER verified_at SET NOT NULL;

      -- A keyed hash, never the address itself.
      ALTER TABLE orders ADD network_hash text;
      CREATE INDEX orders_network_idx ON orders (shop_id, network_hash)
        WHERE payment_status IN ('pending', 'submitted');

      INSERT INTO platform_settings (key, value) VALUES ('open_orders_per_network', 50);
    `);
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.query(`
      DELETE FROM platform_settings WHERE key = 'open_orders_per_network';
      ALTER TABLE orders DROP network_hash;
      ALTER TABLE sessions DROP verified_at;
    `);
  }
}
