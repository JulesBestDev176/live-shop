import { Inject, Injectable, Logger } from '@nestjs/common';
import pg from 'pg';
import { ENV, type Env } from '../config/config.module.js';

const RETRY_MS = 2000;

/**
 * Hears every committed change from PostgreSQL (see announce_change in the migration). Whatever
 * code made the change, on whichever server, each server hears it, and never before the commit.
 */
@Injectable()
export class DatabaseChanges {
  private readonly logger = new Logger(DatabaseChanges.name);
  private client: pg.Client | null = null;
  private retry?: NodeJS.Timeout;
  private stopped = false;

  constructor(@Inject(ENV) private readonly env: Env) {}

  /** `onGap` runs when changes may have been missed. Resolves once listening, or once failed. */
  async listen(onChange: (topic: string) => void, onGap: () => void, first = true): Promise<void> {
    const client = new pg.Client({ connectionString: this.env.databaseUrl, keepAlive: true });
    this.client = client;
    let lost = false;
    const lose = (error?: Error) => {
      if (lost || this.stopped) return;
      lost = true;
      this.logger.warn(`Not listening to changes: ${error?.message ?? 'connection closed'}`);
      void client.end().catch(() => null);
      this.retry = setTimeout(() => void this.listen(onChange, onGap, false), RETRY_MS);
    };
    client.on('error', lose);
    client.on('end', () => lose());
    client.on('notification', ({ payload }) => payload && onChange(payload));
    try {
      await client.connect();
      await client.query('LISTEN changes');
      if (!first) onGap();
    } catch (error) {
      lose(error as Error);
    }
  }

  async stop(): Promise<void> {
    this.stopped = true;
    clearTimeout(this.retry);
    await this.client?.end().catch(() => null);
  }
}
