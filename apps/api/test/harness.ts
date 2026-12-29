import { expect } from 'vitest';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { getDataSourceToken } from '@nestjs/typeorm';
import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import request from 'supertest';
import type { DataSource } from 'typeorm';
import { AppModule } from '../src/app.module.js';
import { FAKE_WAVE_KEY_PREFIX, FakeWave } from '../src/dev/fake-wave.js';
import { RedisService } from '../src/infra/redis.service.js';
import { StorageService } from '../src/infra/storage.service.js';
import { MessageSender } from '../src/notifications/message-sender.js';
import { OrdersScheduler } from '../src/orders/orders.scheduler.js';
import { PaymentsService } from '../src/payments/payments.service.js';
import { TEST_DATABASE_URL, TEST_REDIS_URL } from './test-env.js';

export const ADMIN_PHONE = '+221770000099';
export const WAVE_LINK = 'https://pay.wave.com/m/M_test/c/sn/';
export const WAVE_KEY = `${FAKE_WAVE_KEY_PREFIX}0123456789`;

/** The real app on a real PostgreSQL and Redis. Only Wave, S3 and SMS are replaced. */
export class Harness {
  readonly wave = new FakeWave();
  readonly files = new Map<string, Buffer>();
  readonly messages: { phone: string; text: string }[] = [];
  app: NestExpressApplication;
  db: DataSource;
  payments: PaymentsService;
  scheduler: OrdersScheduler;
  private phones = 0;

  async start(): Promise<this> {
    Object.assign(process.env, {
      WEB_URL: 'http://localhost:4200',
      DATABASE_URL: TEST_DATABASE_URL,
      REDIS_URL: TEST_REDIS_URL,
      APP_SECRET: 'test-secret-test-secret-test-secret-1234',
      ADMIN_PHONES: ADMIN_PHONE,
      TRUST_PROXY: '1',
      S3_ENDPOINT: 'http://unused',
      S3_BUCKET: 'unused',
      S3_ACCESS_KEY: 'unused',
      S3_SECRET_KEY: 'unused',
      WAVE_API_URL: `http://localhost:${await this.wave.start(0)}`,
    });
    const { setupApp } = await import('../src/setup-app.js');
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(MessageSender)
      .useValue({
        send: async (phone: string, text: string) => void this.messages.push({ phone, text }),
      })
      .overrideProvider(StorageService)
      .useValue({
        put: async (key: string, body: Buffer) => void this.files.set(key, body),
        get: async (key: string) =>
          this.files.has(key) ? Readable.from([this.files.get(key)]) : null,
        delete: async (key: string) => void this.files.delete(key),
      })
      .compile();
    this.app = module.createNestApplication<NestExpressApplication>({
      rawBody: true,
      logger: ['fatal', 'error'],
    });
    setupApp(this.app);
    await this.app.listen(0);
    this.db = this.app.get<DataSource>(getDataSourceToken());
    this.payments = this.app.get(PaymentsService);
    this.scheduler = this.app.get(OrdersScheduler);
    // Tests call the scheduler themselves, so timing never decides a result.
    const { SchedulerRegistry } = await import('@nestjs/schedule');
    const registry = this.app.get(SchedulerRegistry);
    for (const name of registry.getIntervals()) registry.deleteInterval(name);
    return this;
  }

  async reset(): Promise<void> {
    this.wave.down = false;
    await this.app.get(RedisService).client.flushdb();
    await this.db.query('TRUNCATE users, shops, orders CASCADE');
    await this.db.query(`UPDATE platform_settings SET value = 0 WHERE key = 'require_approval'`);
    await this.db.query(`UPDATE platform_settings SET value = 1 WHERE key LIKE 'allow_%'`);
  }

  async stop(): Promise<void> {
    await this.app.close();
    await this.wave.stop();
  }

  get http() {
    return request(this.app.getHttpServer());
  }

  nextPhone(): string {
    return `+2217700${String(++this.phones).padStart(5, '0')}`;
  }

  async signIn(phone = this.nextPhone()) {
    await this.http.post('/api/auth/code').send({ phone }).expect(204);
    const code = /\d{6}/.exec(this.messages.findLast((m) => m.phone === phone)!.text)![0];
    const reply = await this.http.post('/api/auth/sign-in').send({ phone, code }).expect(200);
    return this.personFrom(reply);
  }

  personFrom(reply: request.Response): Person {
    return new Person(this, reply.get('Set-Cookie')![0]!.split(';')[0]!);
  }

  /** A shop ready to sell: one zone at 1 000 F, one product at 12 500 F. */
  async openShop(options: ShopOptions = {}): Promise<TestShop> {
    const seller = await this.signIn();
    const shop = await seller.post('/seller/shop', { name: 'Awa Couture' }, 201);
    if (options.payment === 'manual') {
      await seller.put('/seller/shop/payment-methods/wave', {
        enabled: true,
        link: WAVE_LINK,
      });
      await seller.put('/seller/shop/payment-methods/orange_money', {
        enabled: true,
        number: '770000010',
        holder: 'Awa Ndiaye',
      });
    } else {
      await seller.put('/seller/shop/wave', { apiKey: WAVE_KEY });
    }
    if (options.shop) await seller.patch('/seller/shop', options.shop);
    await seller.put('/seller/shop/zones', { name: 'Médina', fee: 1000 }, 204);
    const product = await seller.post(
      '/seller/products',
      {
        name: 'Robe longue fluide',
        price: 12500,
        preorderEnabled: false,
        preorderMax: 0,
        variants: [
          { colorName: 'Rouge', colorHex: '#C4262E', size: 'M', stock: options.stock ?? 1 },
        ],
        ...options.product,
      },
      201,
    );
    const zones = await seller.get('/seller/shop/zones');
    // She was told about her new payment methods: each test starts from an empty list.
    await this.db.query('DELETE FROM notifications');
    return new TestShop(this, seller, shop.slug, product, zones[0].id);
  }

  /** As if every session had been opened long ago. */
  async ageSessions(): Promise<void> {
    await this.db.query(`UPDATE sessions SET verified_at = now() - interval '1 hour'`);
  }

  stockOf(variantId: string): Promise<number> {
    return this.db
      .query<{ stock: number }[]>('SELECT stock FROM variants WHERE id = $1', [variantId])
      .then((rows) => rows[0]!.stock);
  }

  /** Makes every unpaid reservation overdue, then runs the expiry job. */
  async expireAll(): Promise<void> {
    await this.db.query(
      `UPDATE orders SET hold_expires_at = now() - interval '1 second' WHERE payment_status = 'pending'`,
    );
    await this.scheduler.expireReservations();
  }

  onlySession() {
    return [...this.wave.sessions.values()].at(-1)!;
  }
}

export interface ShopOptions {
  payment?: 'wave' | 'manual';
  stock?: number;
  product?: object;
  shop?: object;
}

export class Person {
  constructor(
    private readonly harness: Harness,
    readonly cookie: string,
  ) {}

  get(path: string, status = 200) {
    return this.send('get', path, undefined, status);
  }
  post(path: string, body: object = {}, status = 200) {
    return this.send('post', path, body, status);
  }
  put(path: string, body: object, status = 200) {
    return this.send('put', path, body, status);
  }
  delete(path: string, status = 204) {
    return this.send('delete', path, undefined, status);
  }
  patch(path: string, body: object, status = 200) {
    return this.send('patch', path, body, status);
  }

  private async send(
    method: 'get' | 'post' | 'put' | 'patch' | 'delete',
    path: string,
    body: object | undefined,
    status: number,
  ) {
    const reply = await this.harness.http[method](`/api${path}`)
      .set('Cookie', this.cookie)
      .send(body);
    if (reply.status !== status) {
      throw new Error(`${method} ${path}: ${reply.status} ${reply.text}, expected ${status}`);
    }
    return reply.body;
  }
}

export class TestShop {
  constructor(
    private readonly harness: Harness,
    readonly seller: Person,
    readonly slug: string,
    readonly product: { id: string; variants: { id: string }[] },
    readonly zoneId: string,
  ) {}

  get variantId(): string {
    return this.product.variants[0]!.id;
  }

  order(changes: object = {}) {
    return this.harness.http.post('/api/orders').send({
      requestId: randomUUID(),
      shopSlug: this.slug,
      variantId: this.variantId,
      quantity: 1,
      preorder: false,
      expectedAmount: 13500,
      paymentMethod: 'wave',
      customerName: 'Mariama Sow',
      customerPhone: this.harness.nextPhone(),
      zoneId: this.zoneId,
      ...changes,
    });
  }

  /** Places an order and returns its token. */
  async placed(changes: object = {}): Promise<string> {
    return (await this.order(changes).expect(201)).body.token;
  }

  async read(token: string) {
    return (await this.harness.http.get(`/api/orders/${token}`).expect(200)).body;
  }

  /** Places an order, pays it at Wave and lets the page confirm it. */
  async paid(changes: object = {}): Promise<string> {
    const token = await this.placed(changes);
    this.harness.wave.pay(this.harness.onlySession().id);
    expect((await this.read(token)).paymentStatus).toBe('paid');
    return token;
  }
}
