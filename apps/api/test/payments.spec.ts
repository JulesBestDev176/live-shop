import { createHmac } from 'node:crypto';
import { Harness, type Person, type TestShop, WAVE_KEY, WAVE_LINK } from './harness.js';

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

describe('Payments confirmed by the seller', () => {
  const declare = (token: string) => h.http.post(`/api/orders/${token}/paid`);
  const answer = async (
    shop: Awaited<ReturnType<Harness['openShop']>>,
    received: boolean,
    count = 1,
  ) => {
    const orders: { id: string; paymentStatus: string }[] = await shop.seller.get('/seller/orders');
    const orderIds = orders.filter((o) => o.paymentStatus === 'submitted').map((o) => o.id);
    expect(orderIds).toHaveLength(count);
    await shop.seller.post('/seller/orders/payments', { orderIds, received }, 204);
  };

  it('shows the link with the amount, or the number, of the chosen method', async () => {
    const shop = await h.openShop({ payment: 'manual', stock: 2 });
    const { body } = await h.http.get(`/api/shops/${shop.slug}`).expect(200);
    expect(body.shop.paymentMethods).toEqual([
      { kind: 'wave', label: 'Wave' },
      { kind: 'orange_money', label: 'Orange Money' },
    ]);
    const wave = await shop.read(await shop.placed());
    expect(wave.payment).toMatchObject({ launchUrl: `${WAVE_LINK}?amount=13500`, number: null });
    const orange = await shop.read(await shop.placed({ paymentMethod: 'orange_money' }));
    expect(orange.payment).toMatchObject({
      methodLabel: 'Orange Money',
      launchUrl: null,
      number: '+221770000010',
      holder: 'Awa Ndiaye',
    });
    expect((await shop.order({ paymentMethod: 'yas' }).expect(409)).body.code).toBe('METHOD_GONE');
  });

  it('keeps the unit until the seller answers, without disturbing her', async () => {
    const shop = await h.openShop({ payment: 'manual' });
    const token = await shop.placed();
    await declare(token).expect(200);
    await declare(token).expect(200);
    await h.expireAll();
    expect((await shop.read(token)).paymentStatus).toBe('submitted');
    expect(await shop.seller.get('/seller/notifications')).toHaveLength(0);
    await answer(shop, true);
    expect((await shop.read(token)).paymentStatus).toBe('paid');
    expect(await h.stockOf(shop.variantId)).toBe(0);
  });

  /** Says "J'ai payé", then lets the seller's delay go by without an answer. */
  const bluff = async (shop: Awaited<ReturnType<Harness['openShop']>>, changes: object = {}) => {
    const token = await shop.placed(changes);
    await declare(token).expect(200);
    await h.db.query(
      `UPDATE orders SET hold_expires_at = now() - interval '1 second'
       WHERE payment_status = 'submitted'`,
    );
    await h.scheduler.expireReservations();
    expect(await shop.read(token)).toMatchObject({
      paymentStatus: 'expired',
      payment: { declared: true, canDeclareLate: false },
    });
    return token;
  };

  it('puts the unit back on sale after the seller’s delay, and still accepts the money', async () => {
    const shop = await h.openShop({ payment: 'manual' });
    await shop.seller.patch('/seller/shop', { settings: { answer_hours: 1 } });
    const token = await bluff(shop);
    expect(await h.stockOf(shop.variantId)).toBe(1);
    await declare(token).expect(409);

    const [found] = await shop.seller.get('/seller/orders/search?q=13500');
    const body = { orderIds: [found.id], received: true };
    await shop.seller.post('/seller/orders/payments', body, 204);
    expect((await shop.read(token)).paymentStatus).toBe('paid');
    expect(await h.stockOf(shop.variantId)).toBe(0);
  });

  it('finds the order from the money: amount, end of the number, or name', async () => {
    const shop = await h.openShop({ payment: 'manual', stock: 3 });
    const other = await h.openShop({ payment: 'manual' });
    await shop.placed({ customerPhone: '771234541', customerName: 'Fatou Ba' });
    await shop.placed({ customerPhone: '771239999', quantity: 2, expectedAmount: 26000 });
    await other.placed({ customerPhone: '761114541' });
    const names = async (q: string) =>
      (await shop.seller.get(`/seller/orders/search?q=${encodeURIComponent(q)}`)).map(
        (order: { customerName: string }) => order.customerName,
      );
    expect(await names('4541')).toEqual(['Fatou Ba']);
    expect(await names('26 000')).toEqual(['Mariama Sow']);
    expect(await names('fatou')).toEqual(['Fatou Ba']);
    expect(await names('%%')).toEqual([]);
  });

  it('blocks a number after two false payments, until the seller forgives it', async () => {
    const shop = await h.openShop({ payment: 'manual' });
    const customerPhone = h.nextPhone();
    await bluff(shop, { customerPhone });
    expect(await shop.seller.get('/seller/blocked')).toEqual([]);
    await bluff(shop, { customerPhone });
    expect((await shop.order({ customerPhone }).expect(403)).body.code).toBe('BLOCKED');
    expect(await shop.seller.get('/seller/blocked')).toMatchObject([
      { phone: customerPhone, times: 2 },
    ]);
    await shop.placed(); // Someone else still can.
    await shop.seller.patch('/seller/shop', { settings: { block_after: 3 } });
    expect(await shop.seller.get('/seller/blocked')).toEqual([]);
    await shop.seller.patch('/seller/shop', { settings: { block_after: 2 } });
    await h.expireAll();
    await shop.seller.post('/seller/blocked/unblock', { phone: customerPhone }, 204);
    await shop.order({ customerPhone }).expect(201);
  });

  it('recognises a browser that changes its number', async () => {
    const shop = await h.openShop({ payment: 'manual', stock: 3 });
    const first = await shop.order().expect(201);
    const cookie = first.get('Set-Cookie')![0]!.split(';')[0]!;
    const again = await shop.order().set('Cookie', cookie).expect(429);
    expect(again.body.code).toBe('TOO_MANY_OPEN');
  });

  it('trusts customers who already paid', async () => {
    const shop = await h.openShop({ payment: 'manual', stock: 9 });
    const customerPhone = h.nextPhone();
    await declare(await shop.placed({ customerPhone })).expect(200);
    await shop.order({ customerPhone }).expect(429);
    await answer(shop, true);
    for (let n = 0; n < 3; n++) await shop.order({ customerPhone }).expect(201);
    await shop.order({ customerPhone }).expect(429);
    const orders = await shop.seller.get('/seller/orders');
    expect(orders.filter((order: { known: boolean }) => order.known)).toHaveLength(4);
  });

  it('confirms several payments at once, but never those of another shop', async () => {
    const shop = await h.openShop({ payment: 'manual', stock: 3 });
    const other = await h.openShop({ payment: 'manual' });
    const tokens = [await shop.placed(), await shop.placed()];
    const foreign = await other.placed();
    for (const token of [...tokens, foreign]) await declare(token).expect(200);
    const rows = await h.db.query<{ id: string }[]>('SELECT id FROM orders');
    const orderIds = rows.map((row) => row.id);
    await shop.seller.post('/seller/orders/payments', { orderIds, received: true }, 204);
    for (const token of tokens) expect((await shop.read(token)).paymentStatus).toBe('paid');
    expect((await other.read(foreign)).paymentStatus).toBe('submitted');
  });

  it('puts the unit back at once when the seller gives up, without blaming the customer', async () => {
    const shop = await h.openShop({ payment: 'manual' });
    const customerPhone = h.nextPhone();
    for (let n = 0; n < 2; n++) {
      const token = await shop.placed({ customerPhone });
      await declare(token).expect(200);
      await answer(shop, false);
      expect(await shop.read(token)).toMatchObject({
        paymentStatus: 'expired',
        payment: { notFound: true, canDeclareLate: false },
      });
      expect(await h.stockOf(shop.variantId)).toBe(1);
    }
    await shop.order({ customerPhone }).expect(201);
  });

  it('lets the seller confirm money she sees before the customer says so', async () => {
    const shop = await h.openShop({ payment: 'manual' });
    const token = await shop.placed();
    const [order] = await shop.seller.get('/seller/orders');
    expect(order.paymentStatus).toBe('pending');
    const body = { orderIds: [order.id], received: true };
    await shop.seller.post('/seller/orders/payments', body, 204);
    expect((await shop.read(token)).paymentStatus).toBe('paid');
  });

  it('adds the landmark after the payment, until the delivery starts', async () => {
    const shop = await h.openShop({ payment: 'manual' });
    const token = await shop.placed();
    await declare(token).expect(200);
    const send = (landmark: string) =>
      h.http.put(`/api/orders/${token}/landmark`).send({ landmark }).expect(200);
    expect((await send('Rue 22')).body.landmark).toBe('Rue 22');
    await answer(shop, true);
    const [{ id }] = await shop.seller.get('/seller/orders');
    await shop.seller.post('/seller/orders/step', { orderIds: [id], step: 'depart' }, 204);
    expect((await send('Ailleurs')).body.landmark).toBe('Rue 22');
  });

  it('takes the unit again when she says it after the reservation ended', async () => {
    const shop = await h.openShop({ payment: 'manual' });
    const token = await shop.placed();
    await h.expireAll();
    expect((await shop.read(token)).payment.canDeclareLate).toBe(true);
    await declare(token).expect(200);
    expect(await h.stockOf(shop.variantId)).toBe(0);
    await answer(shop, true);
    expect((await shop.read(token)).paymentStatus).toBe('paid');
    expect(await h.stockOf(shop.variantId)).toBe(0);
  });

  it('asks for a refund when the unit was sold in the meantime', async () => {
    const shop = await h.openShop({ payment: 'manual' });
    const late = await shop.placed();
    await h.expireAll();
    const second = await shop.placed();
    await declare(second).expect(200);
    await declare(late).expect(200);
    await answer(shop, true, 2);
    expect((await shop.read(second)).paymentStatus).toBe('paid');
    expect((await shop.read(late)).paymentStatus).toBe('refund_due');
    expect(await h.stockOf(shop.variantId)).toBe(0);
  });

  it('refuses a Wave link that does not lead to Wave', async () => {
    const shop = await h.openShop({ payment: 'manual' });
    const body = { enabled: true, link: 'https://pay.wave.com.example.org/m/M_x' };
    const reply = await shop.seller.put('/seller/shop/payment-methods/wave', body, 400);
    expect(reply.code).toBe('BAD_WAVE_LINK');
  });

  it('offers only the services accepted by the admin', async () => {
    const shop = await h.openShop({ payment: 'manual' });
    await h.db.query(`UPDATE platform_settings SET value = 0 WHERE key = 'allow_orange_money'`);
    const { body } = await h.http.get(`/api/shops/${shop.slug}`).expect(200);
    expect(body.shop.paymentMethods).toEqual([{ kind: 'wave', label: 'Wave' }]);
  });

  it('uses the link again when the Wave key is refused or the option is off', async () => {
    const shop = await h.openShop({ payment: 'manual', stock: 2 });
    await shop.seller.put('/seller/shop/wave', { apiKey: WAVE_KEY });
    expect((await shop.read(await shop.placed())).payment.provider).toBe('wave');
    await h.db.query(`UPDATE platform_settings SET value = 0 WHERE key = 'allow_wave_api'`);
    expect((await shop.read(await shop.placed())).payment.provider).toBe('manual');
  });

  describe('with a helper on the second phone', () => {
    async function withHelper() {
      const shop = await h.openShop({ payment: 'manual', stock: 2 });
      const { path } = await shop.seller.post('/seller/helpers', { name: 'Coumba' }, 201);
      const token = path.replace('/aide/', '');
      const reply = await h.http.post('/api/auth/join').send({ token }).expect(200);
      expect(reply.body).toMatchObject({ isHelper: true, role: 'seller' });
      return { shop, token, helper: h.personFrom(reply) };
    }

    it('lets the helper confirm payments, and keeps her name', async () => {
      const { shop, helper } = await withHelper();
      const token = await shop.placed();
      await declare(token).expect(200);
      const [{ id }] = await helper.get('/seller/orders');
      // Both phones answer at the same moment: the payment counts once.
      const body = { orderIds: [id], received: true };
      await Promise.all([
        helper.post('/seller/orders/payments', body, 204),
        helper.post('/seller/orders/payments', body, 204),
      ]);
      const [order] = await shop.seller.get('/seller/orders');
      expect(order).toMatchObject({ paymentStatus: 'paid', answeredBy: 'Coumba' });
      const notes: { kind: string }[] = await shop.seller.get('/seller/notifications');
      expect(notes.filter((note) => note.kind === 'order_paid')).toHaveLength(1);
      expect(await h.stockOf(shop.variantId)).toBe(1);
    });

    it('keeps settings, payment methods, products and refunds for the owner', async () => {
      const { shop, helper } = await withHelper();
      const method = { enabled: true, number: '770000666' };
      expect(
        (await helper.put('/seller/shop/payment-methods/orange_money', method, 403)).code,
      ).toBe('OWNER_ONLY');
      await helper.patch('/seller/shop', { name: 'Autre' }, 403);
      await helper.put(`/seller/products/${shop.product.id}`, {}, 403);
      await helper.post(`/seller/orders/${shop.product.id}/cancel`, {}, 403);
      await helper.get('/seller/helpers', 403);
      await helper.post('/seller/shop', { name: 'Autre' }, 403);
      await helper.post('/seller/live/end', { archiveProducts: true }, 403);
    });

    it('closes the access as soon as the seller removes it', async () => {
      const { shop, helper } = await withHelper();
      const [{ id }] = await shop.seller.get('/seller/helpers');
      await shop.seller.delete(`/seller/helpers/${id}`);
      await helper.get('/seller/orders', 401);
    });

    it('accepts an invitation once, and only for 30 minutes', async () => {
      const { shop, token } = await withHelper();
      const join = (value: string) => h.http.post('/api/auth/join').send({ token: value });
      expect((await join(token)).body.code).toBe('INVITE_EXPIRED');
      const [{ id }] = await shop.seller.get('/seller/helpers');
      const { path } = await shop.seller.post(`/seller/helpers/${id}/invite`);
      await h.db.query(`UPDATE helpers SET invite_expires_at = now() - interval '1 second'`);
      expect((await join(path.replace('/aide/', ''))).body.code).toBe('INVITE_EXPIRED');
    });
  });
});

describe('Changing where the money goes', () => {
  const path = '/seller/shop/payment-methods/wave';
  const elsewhere = { enabled: true, link: 'https://pay.wave.com/m/M_other/c/sn/' };
  const phoneOf = async (person: Person) => (await person.get('/auth/me')).phone as string;
  const lastTo = (phone: string) => h.messages.findLast((message) => message.phone === phone)!.text;

  it('needs a fresh code, sent to the seller, and tells her', async () => {
    const { seller } = await h.openShop({ payment: 'manual' });
    const phone = await phoneOf(seller);
    await h.ageSessions();
    expect((await seller.put(path, elsewhere, 403)).code).toBe('CODE_REQUIRED');
    expect((await seller.put('/seller/shop/wave', { apiKey: WAVE_KEY }, 403)).code).toBe(
      'CODE_REQUIRED',
    );
    expect((await seller.get('/seller/shop')).paymentMethods).toContainEqual(
      expect.objectContaining({ kind: 'wave', link: WAVE_LINK }),
    );

    await seller.post('/auth/confirm/code', {}, 204);
    const code = /\d{6}/.exec(lastTo(phone))![0];
    await seller.post('/auth/confirm', { code: code === '000000' ? '111111' : '000000' }, 400);
    await seller.post('/auth/confirm', { code }, 204);
    await seller.post('/auth/confirm', { code }, 400);
    await seller.put(path, elsewhere);
    const [note] = await seller.get('/seller/notifications');
    expect(note).toMatchObject({ kind: 'payment_changed' });
    expect(note.text).toContain('M_other');
    expect(lastTo(phone)).toContain('M_other');
  });

  it('cannot be passed by deleting the method first, or with a sign-in code', async () => {
    const { seller } = await h.openShop({ payment: 'manual' });
    const phone = await phoneOf(seller);
    await h.ageSessions();
    await seller.delete(path, 200);
    await seller.put(path, elsewhere, 403);
    await h.http.post('/api/auth/code').send({ phone }).expect(204);
    await seller.post('/auth/confirm', { code: /\d{6}/.exec(lastTo(phone))![0] }, 400);
  });

  it('leaves the other changes free, and verifies only the session that typed the code', async () => {
    const { seller } = await h.openShop({ payment: 'manual' });
    await h.ageSessions();
    await seller.put(path, { enabled: false, link: WAVE_LINK, holder: 'Awa' });
    await h.signIn(await phoneOf(seller));
    await seller.put(path, elsewhere, 403);
  });

  it('is never open to a helper', async () => {
    const { seller } = await h.openShop({ payment: 'manual' });
    const invite = await seller.post('/seller/helpers', { name: 'Fatou' }, 201);
    const token = invite.path.split('/').at(-1);
    const helper = h.personFrom(await h.http.post('/api/auth/join').send({ token }).expect(200));
    await helper.post('/auth/confirm/code', {}, 403);
  });
});

describe('False orders', () => {
  const from = (shop: TestShop, ip: string, changes = {}) =>
    shop.order(changes).set('X-Forwarded-For', ip);
  const limit = (value: number) =>
    h.db.query(`UPDATE platform_settings SET value = $1 WHERE key = 'open_orders_per_network'`, [
      value,
    ]);
  afterEach(() => limit(50));

  it('limits the orders waiting behind one connection, even sent together', async () => {
    const shop = await h.openShop({ payment: 'manual', stock: 20 });
    await limit(2);
    const replies = await Promise.all(Array.from({ length: 6 }, () => from(shop, '41.82.10.7')));
    expect(replies.filter((reply) => reply.status === 201)).toHaveLength(2);
    expect(replies.find((reply) => reply.status !== 201)!.body.code).toBe('TOO_MANY_OPEN');
    expect(await h.stockOf(shop.variantId)).toBe(18);
    await from(shop, '41.82.10.8').expect(201);
    // Cancelled orders no longer count.
    const { token } = replies.find((reply) => reply.status === 201)!.body;
    await h.http.post(`/api/orders/${token}/cancel`).expect(200);
    await from(shop, '41.82.10.7').expect(201);
  });

  it('does not stop a known customer, nor count an internal address', async () => {
    const shop = await h.openShop({ payment: 'manual', stock: 20 });
    const customerPhone = h.nextPhone();
    await from(shop, '41.82.10.7', { customerPhone }).expect(201);
    const [order] = await shop.seller.get('/seller/orders');
    await shop.seller.post(
      '/seller/orders/payments',
      { orderIds: [order.id], received: true },
      204,
    );
    await limit(1);
    await from(shop, '41.82.10.7').expect(201);
    await from(shop, '41.82.10.7').expect(429);
    await from(shop, '41.82.10.7', { customerPhone }).expect(201);
    for (let i = 0; i < 3; i++) await from(shop, '10.0.0.4').expect(201);
  });

  it('points out a newcomer who holds most of the units', async () => {
    const shop = await h.openShop({ payment: 'manual', stock: 10 });
    await shop.placed({ customerName: 'Petite' });
    await shop.placed({ customerName: 'Grande', quantity: 6, expectedAmount: 76000 });
    const orders = await shop.seller.get('/seller/orders');
    const large = orders.filter((order: { large: boolean }) => order.large);
    expect(large.map((order: { customerName: string }) => order.customerName)).toEqual(['Grande']);
  });
});
