import { createHmac } from 'node:crypto';
import { Harness, WAVE_KEY } from './harness.js';

const h = new Harness();
beforeAll(() => h.start());
beforeEach(() => h.reset());
afterAll(() => h.stop());

const orderId = async () =>
  (await h.db.query<{ id: string }[]>('SELECT id FROM orders ORDER BY created_at DESC LIMIT 1'))[0]!
    .id;

describe('Wave payments', () => {
  it('stays unpaid until Wave confirms, then notifies the seller', async () => {
    const shop = await h.openShop();
    const token = await shop.placed();
    expect((await shop.read(token)).paymentStatus).toBe('pending');
    expect(h.onlySession()).toMatchObject({ amount: '13500', currency: 'XOF' });

    h.wave.pay(h.onlySession().id);
    await h.db.query('SELECT 1');
    await h.payments.settle(await orderId(), 'T_1');
    expect(await shop.read(token)).toMatchObject({
      paymentStatus: 'paid',
      fulfillmentStatus: 'to_prepare',
    });
    const [note] = await shop.seller.get('/seller/notifications');
    expect(note).toMatchObject({ kind: 'order_paid', read: false });
  });

  it('counts a confirmation received many times once', async () => {
    const shop = await h.openShop({ stock: 5 });
    await shop.placed();
    const id = await orderId();
    await Promise.all(Array.from({ length: 10 }, () => h.payments.settle(id, 'T_1')));
    expect(await h.stockOf(shop.variantId)).toBe(4);
    expect(await shop.seller.get('/seller/notifications')).toHaveLength(1);
  });

  it('settles instead of expiring when the payment lands at the last second', async () => {
    const shop = await h.openShop();
    const token = await shop.placed();
    h.wave.pay(h.onlySession().id);
    await h.expireAll();
    expect((await shop.read(token)).paymentStatus).toBe('paid');
    expect(await h.stockOf(shop.variantId)).toBe(0);
  });

  describe('money arriving after the reservation', () => {
    /** Wave is unreachable when the hold ends, so its link stays payable. */
    async function paidLate(shop: Awaited<ReturnType<Harness['openShop']>>) {
      const token = await shop.placed();
      const session = h.onlySession();
      h.wave.down = true;
      await h.expireAll();
      h.wave.down = false;
      expect(await h.stockOf(shop.variantId)).toBe(1);
      return { token, session };
    }

    it('is accepted when there is stock left', async () => {
      const shop = await h.openShop();
      const { token, session } = await paidLate(shop);
      h.wave.pay(session.id);
      await h.payments.syncOpenPayments();
      expect((await shop.read(token)).paymentStatus).toBe('paid');
      expect(await h.stockOf(shop.variantId)).toBe(0);
    });

    it('is refunded when the unit went to someone else', async () => {
      const shop = await h.openShop();
      const { token, session } = await paidLate(shop);
      await shop.paid();
      h.wave.pay(session.id);
      await h.payments.syncOpenPayments();
      expect((await shop.read(token)).paymentStatus).toBe('refunded');
      expect(session.refunded).toBe(true);
      expect(await h.stockOf(shop.variantId)).toBe(0);
    });

    it('is refunded when the shop refuses late payments', async () => {
      const shop = await h.openShop({ shop: { acceptLatePayment: false } });
      const { token, session } = await paidLate(shop);
      h.wave.pay(session.id);
      await h.payments.syncOpenPayments();
      expect((await shop.read(token)).paymentStatus).toBe('refunded');
      expect(await h.stockOf(shop.variantId)).toBe(1);
    });
  });

  it('frees the stock and says so when Wave does not answer', async () => {
    const shop = await h.openShop();
    h.wave.down = true;
    const reply = await shop.order().expect(409);
    expect(reply.body.code).toBe('PAYMENT_UNAVAILABLE');
    expect(await h.stockOf(shop.variantId)).toBe(1);
  });

  it('refuses a wrong key, and never returns a saved one', async () => {
    const shop = await h.openShop();
    const bad = { apiKey: 'wrong-key-000000' };
    expect((await shop.seller.put('/seller/shop/wave', bad, 400)).code).toBe('WAVE_KEY_REJECTED');
    expect(JSON.stringify(await shop.seller.get('/seller/shop'))).not.toContain(WAVE_KEY);
    const [row] = await h.db.query<{ wave_api_key_encrypted: string }[]>(
      'SELECT wave_api_key_encrypted FROM shops',
    );
    expect(row!.wave_api_key_encrypted).not.toContain(WAVE_KEY);
  });

  it('accepts only signed webhooks, and still asks Wave before believing them', async () => {
    const secret = 'webhook-secret-123';
    const shop = await h.openShop();
    await shop.seller.put('/seller/shop/wave', { apiKey: WAVE_KEY, webhookSecret: secret });
    const { waveWebhookPath: path } = await shop.seller.get('/seller/shop');
    const token = await shop.placed();
    const body = JSON.stringify({
      id: 'EV_1',
      type: 'checkout.session.completed',
      data: { id: h.onlySession().id, payment_status: 'succeeded' },
    });
    const time = Math.floor(Date.now() / 1000);
    const sign = (key: string) =>
      `t=${time},v1=${createHmac('sha256', key).update(`${time}${body}`).digest('hex')}`;
    const send = (signature: string) =>
      h.http
        .post(path)
        .set('Content-Type', 'application/json')
        .set('Wave-Signature', signature)
        .send(body);

    await send(sign('another-secret')).expect(401);
    await send(sign(secret)).expect(200);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect((await shop.read(token)).paymentStatus).toBe('pending');

    h.wave.pay(h.onlySession().id);
    await send(sign(secret)).expect(200);
    await vi.waitFor(async () => {
      const [order] = await h.db.query<{ payment_status: string }[]>(
        'SELECT payment_status FROM orders',
      );
      expect(order!.payment_status).toBe('paid');
    });
  });
});

describe('Manual payments', () => {
  it('keeps the unit reserved until the seller answers', async () => {
    const shop = await h.openShop({ payment: 'manual' });
    const token = await shop.placed();
    expect((await shop.read(token)).payment.sendTo).toEqual({
      number: '+221770000010',
      holder: 'Awa Ndiaye',
    });
    await h.http
      .post(`/api/orders/${token}/reference`)
      .send({ reference: 't7k2 m94q' })
      .expect(200);
    await h.db.query(`UPDATE orders SET hold_expires_at = now() - interval '1 hour'`);
    await h.scheduler.expireReservations();
    expect((await shop.read(token)).paymentStatus).toBe('submitted');

    const [order] = await shop.seller.get('/seller/orders');
    expect(order.reference).toBe('T7K2 M94Q');
    await shop.seller.post(`/seller/orders/${order.id}/manual-payment`, { received: true }, 204);
    expect((await shop.read(token)).paymentStatus).toBe('paid');
  });

  it('lets the customer send another reference when the money was not found', async () => {
    const shop = await h.openShop({ payment: 'manual' });
    const token = await shop.placed();
    const send = (reference: string) =>
      h.http.post(`/api/orders/${token}/reference`).send({ reference });
    await send('AAAA').expect(200);
    const [order] = await shop.seller.get('/seller/orders');
    await shop.seller.post(`/seller/orders/${order.id}/manual-payment`, { received: false }, 204);
    const view = await shop.read(token);
    expect(view.paymentStatus).toBe('pending');
    expect(view.payment.referenceNotFound).toBe(true);
    expect(view.holdSecondsLeft).toBeGreaterThan(500);
    await send('BBBB').expect(200);
  });

  it('refuses the same reference for two orders', async () => {
    const shop = await h.openShop({ payment: 'manual', stock: 2 });
    const [first, second] = [await shop.placed(), await shop.placed()];
    await h.http.post(`/api/orders/${first}/reference`).send({ reference: 'AAAA' }).expect(200);
    const reply = await h.http.post(`/api/orders/${second}/reference`).send({ reference: 'aaaa' });
    expect(reply.body.code).toBe('REFERENCE_USED');
  });
});
