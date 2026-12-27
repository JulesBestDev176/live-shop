import { ADMIN_PHONE, Harness } from './harness.js';

const h = new Harness();
beforeAll(() => h.start());
beforeEach(() => h.reset());
afterAll(() => h.stop());

describe('Delivery', () => {
  it('works from payment to delivery without any courier', async () => {
    const shop = await h.openShop();
    const token = await shop.paid();
    const [order] = await shop.seller.get('/seller/orders');
    const step = (name: string) =>
      shop.seller.post('/seller/orders/step', { orderIds: [order.id], step: name }, 204);

    await step('depart');
    let view = await shop.read(token);
    expect(view).toMatchObject({ fulfillmentStatus: 'on_the_way', courier: null });
    await step('deliver');
    view = await shop.read(token);
    expect(view.fulfillmentStatus).toBe('delivered');
    expect(view.preparedAt).not.toBeNull();
  });

  it('asks a courier for the code, and limits the tries', async () => {
    const shop = await h.openShop({ stock: 2, shop: { couriersEnabled: true } });
    const token = await shop.paid();
    const courier = { name: 'Ibrahima', phone: '770000001', areas: 'Médina' };
    await shop.seller.post('/seller/couriers', courier, 204);
    const [{ id: courierId }] = await shop.seller.get('/seller/couriers');
    const [order] = await shop.seller.get('/seller/orders');
    expect((await shop.read(token)).courier).toBeNull();

    const { path } = await shop.seller.post('/seller/orders/assign', {
      courierId,
      orderIds: [order.id],
    });
    const tour = `/api/tours/${path.replace('/t/', '')}`;
    const { handoverCode } = (await shop.read(token)).courier;
    const stops = (await h.http.get(tour).expect(200)).body.stops;
    expect(JSON.stringify(stops)).not.toContain(handoverCode);

    const deliver = (code: string) =>
      h.http.post(`${tour}/orders/${order.id}/deliver`).send({ code });
    const wrong = handoverCode === '0000' ? '1111' : '0000';
    expect((await deliver(wrong)).body.code).toBe('WRONG_CODE');
    await deliver(handoverCode).expect(200);
    expect((await shop.read(token)).fulfillmentStatus).toBe('delivered');

    await h.db.query(`UPDATE orders SET fulfillment_status = 'on_the_way', handover_attempts = 5`);
    expect((await deliver(handoverCode)).body.code).toBe('CODE_LOCKED');
  });

  it('sends a failed delivery back to the seller', async () => {
    const shop = await h.openShop({ shop: { couriersEnabled: true } });
    await shop.paid();
    const courier = { name: 'Ibrahima', phone: '770000001', areas: '' };
    await shop.seller.post('/seller/couriers', courier, 204);
    const [{ id: courierId }] = await shop.seller.get('/seller/couriers');
    const [{ id }] = await shop.seller.get('/seller/orders');
    const { path } = await shop.seller.post('/seller/orders/assign', { courierId, orderIds: [id] });
    const url = `/api/tours/${path.replace('/t/', '')}/orders/${id}/issue`;
    await h.http.post(url).send({ issue: 'absent' }).expect(200);
    const [order] = await shop.seller.get('/seller/orders');
    expect(order).toMatchObject({
      fulfillmentStatus: 'prepared',
      deliveryIssue: 'La cliente est absente',
    });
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
    await h.http.get(`/api/tours/${token}`).expect(404);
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
  it('holds sellers inside the limits, and approves new shops', async () => {
    const admin = await h.signIn(ADMIN_PHONE);
    await admin.put('/admin/settings', { settings: [{ key: 'require_approval', value: 1 }] });
    const shop = await h.openShop();
    expect((await shop.order()).body.code).toBe('SHOP_CLOSED');
    const [row] = await admin.get('/admin/shops');
    await admin.put(`/admin/shops/${row.id}/status`, { status: 'active' }, 204);
    await shop.order().expect(201);

    const set = (minutes: number, status: number) =>
      shop.seller.patch('/seller/shop', { settings: { hold_minutes: minutes } }, status);
    await set(31, 400);
    await set(20, 200);
    // Lowering the maximum applies at once to shops above it.
    const settings = [{ key: 'hold_minutes', value: 10, min: 5, max: 15 }];
    await admin.put('/admin/settings', { settings });
    const { settings: mine } = await shop.seller.get('/seller/shop');
    expect(mine.find((s: { key: string }) => s.key === 'hold_minutes').value).toBe(15);
    const tooLong = [{ key: 'hold_minutes', value: 10, min: 5, max: 45 }];
    await admin.put('/admin/settings', { settings: tooLong }, 400);
    await admin.put('/admin/settings', { settings: [{ key: 'hold_minutes', value: 10, max: 30 }] });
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
