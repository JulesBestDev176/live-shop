import type { MigrationInterface, QueryRunner } from 'typeorm';

/** The stock is the only limit on how many units a customer orders. */
export class DropMaxQuantity1798418600000 implements MigrationInterface {
  async up(runner: QueryRunner): Promise<void> {
    await runner.query(`
      DELETE FROM platform_settings WHERE key = 'max_quantity';
      UPDATE shops SET setting_overrides = setting_overrides - 'max_quantity'
        WHERE setting_overrides ? 'max_quantity';
    `);
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.query(`INSERT INTO platform_settings (key, value) VALUES ('max_quantity', 5)`);
  }
}
