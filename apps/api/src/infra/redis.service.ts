import { Inject, Injectable, Logger, type OnApplicationShutdown } from '@nestjs/common';
import { Redis } from 'ioredis';
import { ENV, type Env } from '../config/config.module.js';

/**
 * Cache and counters only. Stock, orders and payments live in PostgreSQL, so selling
 * goes on without Redis: helpers marked "best effort" swallow its failures.
 */
@Injectable()
export class RedisService implements OnApplicationShutdown {
  readonly client: Redis;
  private readonly logger = new Logger(RedisService.name);
  private readonly inFlight = new Map<string, Promise<unknown>>();

  constructor(@Inject(ENV) env: Env) {
    this.client = new Redis(env.redisUrl, {
      maxRetriesPerRequest: 1,
      enableOfflineQueue: false,
      connectTimeout: 2000,
      commandTimeout: 500,
    });
    this.client.on('error', (error: Error) => this.logger.warn(`Redis: ${error.message}`));
  }

  /** Best effort. Concurrent misses share one load, so a rush makes one database read. */
  async cached<T>(key: string, ttlSeconds: number, load: () => Promise<T>): Promise<T> {
    const hit = await this.client.get(key).catch(() => null);
    if (hit) return JSON.parse(hit) as T;
    const running = this.inFlight.get(key) as Promise<T> | undefined;
    if (running) return running;
    const loading = load()
      .then(async (value) => {
        if (value !== null) {
          await this.store(key, ttlSeconds, value);
        }
        return value;
      })
      .finally(() => this.inFlight.delete(key));
    this.inFlight.set(key, loading);
    return loading;
  }

  /** Best effort. */
  async store(key: string, ttlSeconds: number, value: unknown): Promise<void> {
    await this.client.set(key, JSON.stringify(value), 'EX', ttlSeconds).catch(() => null);
  }

  /** Best effort. */
  async forget(...keys: string[]): Promise<void> {
    await this.client.del(...keys).catch(() => null);
  }

  /** Counts a hit in a fixed window. Throws when Redis is down: callers decide what that means. */
  async hit(key: string, windowSeconds: number): Promise<number> {
    const results = await this.client.multi().incr(key).expire(key, windowSeconds, 'NX').exec();
    const [error, count] = results?.[0] ?? [new Error('Redis transaction aborted'), null];
    if (error) throw error;
    return count as number;
  }

  /** True for the first caller within `ttlSeconds`. Best effort: true when Redis is down. */
  async claim(key: string, ttlSeconds: number): Promise<boolean> {
    return this.client
      .set(key, '1', 'EX', ttlSeconds, 'NX')
      .then((reply) => reply === 'OK')
      .catch(() => true);
  }

  async onApplicationShutdown(): Promise<void> {
    this.client.disconnect();
  }
}
