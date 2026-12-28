import sharp from 'sharp';
import { ADMIN_PHONE, Harness } from './harness.js';

const h = new Harness();
beforeAll(() => h.start());
beforeEach(() => h.reset());
afterAll(() => h.stop());

describe('Delivery', () => {
  it('works from payment to delivery step by step', async () => {
    const shop = await h.openShop();
    const token = await shop.paid();
    const [order] = await shop.seller.get('/seller/orders');
    const step = (name: string) =>
      shop.seller.post('/seller/orders/step', { orderIds: [order.id], step: name }, 204);

    await step('depart');
    let view = await shop.read(token);
    expect(view).toMatchObject({ fulfillmentStatus: 'on_the_way' });
    await step('deliver');
    view = await shop.read(token);
    expect(view.fulfillmentStatus).toBe('delivered');
    expect(view.preparedAt).not.toBeNull();
  });
});

describe('Cancelling', () => {
  it('refunds the customer and puts the unit back, once', async () => {
    const shop = await h.openShop();
    const token = await shop.paid();
    const cancel = () => h.http.post(`/api/orders/${token}/cancel`);
    const replies = await Promise.all([cancel(), cancel(), cancel()]);
    expect(replies.filter((r) => r.status === 200)).toHaveLength(1);
    expect((await shop.read(token)).paymentStatus).toBe('refunded');
    expect(h.onlySession().refunded).toBe(true);
    expect(await h.stockOf(shop.variantId)).toBe(1);
  });

  it('follows the rule in force when the order was placed', async () => {
    const shop = await h.openShop({ shop: { cancelPolicy: 'never' } });
    const token = await shop.paid();
    await shop.seller.patch('/seller/shop', { cancelPolicy: 'before_departure' });
    expect((await shop.read(token)).canCancel).toBe(false);
    await h.http.post(`/api/orders/${token}/cancel`).expect(409);
  });

  it('asks the seller to refund when Wave cannot', async () => {
    const shop = await h.openShop();
    const token = await shop.paid();
    h.wave.down = true;
    await h.http.post(`/api/orders/${token}/cancel`).expect(200);
    expect((await shop.read(token)).paymentStatus).toBe('refund_due');
    const [note] = await shop.seller.get('/seller/notifications');
    expect(note.kind).toBe('refund_due');
  });
});

describe('Access', () => {
  it('keeps each seller inside her own shop', async () => {
    const [awa, fatou] = [await h.openShop(), await h.openShop()];
    await awa.paid();
    const [order] = await awa.seller.get('/seller/orders');
    await fatou.seller.get(`/seller/products/${awa.product.id}`, 404);
    await fatou.seller.post(`/seller/orders/${order.id}/cancel`, {}, 404);
    await fatou.seller.post('/seller/orders/step', { orderIds: [order.id], step: 'depart' }, 204);
    expect((await awa.seller.get('/seller/orders'))[0].fulfillmentStatus).toBe('to_prepare');
    await awa.seller.get('/admin/shops', 403);
    await h.http.get('/api/seller/orders').expect(401);
  });

  it('rejects links that were not issued by us', async () => {
    const shop = await h.openShop();
    const token = await shop.placed();
    const forged = `${token.slice(0, -2)}${token.endsWith('AA') ? 'BB' : 'AA'}`;
    await h.http.get(`/api/orders/${forged}`).expect(404);
  });

  it('blocks a login code after five wrong tries', async () => {
    const phone = h.nextPhone();
    await h.http.post('/api/auth/code').send({ phone }).expect(204);
    const code = /\d{6}/.exec(h.messages.at(-1)!.text)![0];
    const wrong = code === '000000' ? '111111' : '000000';
    const attempt = (value: string) =>
      h.http.post('/api/auth/sign-in').send({ phone, code: value });
    for (let i = 0; i < 5; i++) await attempt(wrong).expect(400);
    await attempt(code).expect(400);
  });

  it('refuses writes coming from another site', async () => {
    await h.http
      .post('/api/auth/code')
      .set('Origin', 'https://evil.example')
      .send({ phone: h.nextPhone() })
      .expect(403);
  });
});

describe('Admin settings', () => {
  it('approves new shops before they sell', async () => {
    const admin = await h.signIn(ADMIN_PHONE);
    await admin.put('/admin/settings', { settings: [{ key: 'require_approval', value: 1 }] });
    const shop = await h.openShop();
    expect((await shop.order()).body.code).toBe('SHOP_CLOSED');
    const [row] = await admin.get('/admin/shops');
    await admin.put(`/admin/shops/${row.id}/status`, { status: 'active' }, 204);
    await shop.order().expect(201);
  });

  it('gives defaults, and leaves each seller free to choose', async () => {
    const admin = await h.signIn(ADMIN_PHONE);
    const shop = await h.openShop({ payment: 'manual' });
    const hold = async () => (await shop.seller.get('/seller/shop')).settings.hold_minutes;
    const choose = (minutes: unknown, status = 200) =>
      shop.seller.patch('/seller/shop', { settings: { hold_minutes: minutes } }, status);
    const setDefault = (value: number, status = 200) =>
      admin.put('/admin/settings', { settings: [{ key: 'hold_minutes', value }] }, status);

    await setDefault(15);
    expect(await hold()).toBe(15);
    await choose(180);
    await setDefault(10);
    expect(await hold()).toBe(180);
    const { holdSecondsLeft } = await shop.read(await shop.placed());
    expect(holdSecondsLeft).toBeGreaterThan(179 * 60);

    for (const impossible of [0, -5, 1.5, 'dix']) await choose(impossible, 400);
    await setDefault(0, 400);
  });

  it('hides customer numbers from the admin', async () => {
    const shop = await h.openShop();
    await shop.placed({ customerPhone: '+221771234541' });
    const admin = await h.signIn(ADMIN_PHONE);
    const { payments } = await admin.get('/admin/payments');
    expect(payments[0].customerPhone).toBe('77 *** ** 41');
  });
});

describe('Live', () => {
  it('runs one live at a time and counts its sales', async () => {
    const shop = await h.openShop({ stock: 2 });
    await shop.seller.post('/seller/live');
    await shop.seller.post('/seller/live', {}, 409);
    await shop.paid();
    expect(await shop.seller.get('/seller/live')).toMatchObject({ paidOrders: 1, revenue: 13500 });
    expect((await h.http.get(`/api/shops/${shop.slug}`)).body.shop.live).toBe(true);
    await shop.seller.post('/seller/live/end', { archiveProducts: true });
    expect(await shop.seller.get('/seller/products')).toHaveLength(0);
    await shop.seller.post(`/seller/products/${shop.product.id}/restore`, {}, 201);
    expect(await shop.seller.get('/seller/products')).toHaveLength(1);
  });
});

describe('Installed application', () => {
  it('carries the name, colour and icon of the shop, and nothing private', async () => {
    const shop = await h.openShop();
    const { slug, name, contactPhone } = await shop.seller.get('/seller/shop');
    const reply = await h.http.get(`/api/shops/${slug}/app.webmanifest`).buffer(true).expect(200);
    expect(reply.headers['content-type']).toContain('application/manifest+json');
    const manifest = JSON.parse(reply.text ?? String(reply.body));
    expect(manifest).toMatchObject({ name, scope: '/vendeuse', display: 'standalone' });
    expect(JSON.stringify(manifest)).not.toContain(contactPhone);

    for (const { src, sizes } of manifest.icons) {
      const icon = await h.http
        .get(src)
        .expect(200)
        .expect('Content-Type', /image\/png/);
      const { width, height } = await sharp(icon.body).metadata();
      expect(`${width}x${height}`).toBe(sizes);
    }
    await h.http.get(`/api/shops/${slug}/icon/4000`).expect(404);
    await h.http.get('/api/shops/unknown/app.webmanifest').expect(404);
  });
});
