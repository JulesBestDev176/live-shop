import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { StorageService } from '../infra/storage.service.js';
import { SettingsService } from '../settings/settings.service.js';

/** Deletes what is no longer needed, following the durations set by the admin. */
@Injectable()
export class RetentionService {
  private readonly logger = new Logger(RetentionService.name);

  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly settings: SettingsService,
    private readonly storage: StorageService,
  ) {}

  @Cron('0 4 * * *', { timeZone: 'Africa/Dakar' })
  async nightly(): Promise<void> {
    try {
      await this.run();
    } catch (error) {
      this.logger.error(`Retention failed: ${String(error)}`);
    }
  }

  async run(): Promise<void> {
    const platform = await this.settings.platform();

    await this.db.query('DELETE FROM sessions WHERE expires_at < now()');
    await this.db.query(`DELETE FROM notifications WHERE created_at < now() - interval '90 days'`);

    // Kept longer: a payment still open at Wave may yet turn into money, and a false "J'ai payé"
    // blocks its author until the seller forgives it or the customer data is erased.
    await this.db.query(
      `DELETE FROM orders o
       WHERE o.payment_status IN ('expired', 'cancelled')
         AND o.created_at < now() - make_interval(days => $1)
         AND (o.submitted_at IS NULL OR o.forgiven OR o.anonymized_at IS NOT NULL)
         AND NOT EXISTS (SELECT 1 FROM payments p WHERE p.order_id = o.id AND p.status = 'open')`,
      [platform.keep_expired_days],
    );

    await this.db.query(
      `UPDATE orders
       SET customer_name = 'Cliente', customer_phone = '', device_id = NULL, network_hash = NULL,
         landmark = '', anonymized_at = now()
       WHERE anonymized_at IS NULL
         AND created_at < now() - make_interval(months => $1)
         AND payment_status NOT IN ('pending', 'submitted', 'refund_due')`,
      [platform.keep_customer_months],
    );

    await this.db.query(
      `DELETE FROM orders
       WHERE created_at < now() - make_interval(years => $1)
         AND payment_status NOT IN ('pending', 'submitted', 'refund_due')`,
      [platform.keep_order_years],
    );

    const unsold = await this.db.query<{ id: string; photo_key: string }[]>(
      `SELECT p.id, p.photo_key FROM products p
       WHERE p.photo_key IS NOT NULL
         AND p.archived_at < now() - make_interval(days => $1)
         AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.product_id = p.id)`,
      [platform.keep_unsold_photo_days],
    );
    for (const product of unsold) {
      await this.storage.delete(product.photo_key);
      await this.db.query('UPDATE products SET photo_key = NULL WHERE id = $1', [product.id]);
    }
  }
}
