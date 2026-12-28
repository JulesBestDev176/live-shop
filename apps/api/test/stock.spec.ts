import { randomUUID } from 'node:crypto';
import { Harness } from './harness.js';

const h = new Harness();
beforeAll(() => h.start());
beforeEach(() => h.reset());
afterAll(() => h.stop());

describe('Stock', () => {
  it('sells the last units once when many customers order at the same moment', async () => {
    const shop = await h.openShop({ stock: 3 });
    const replies = await Promise.all(Array.from({ length: 60 }, () => shop.order()));
    expect(replies.filter((r) => r.status === 201)).toHaveLength(3);
    const refused = replies.filter((r) => r.status !== 201);
    expect(refused.every((r) => r.status === 409 && r.body.code === 'SOLD_OUT')).toBe(true);
    expect(await h.stockOf(shop.variantId)).toBe(0);
  });

  it('never exceeds the preorder maximum under the same rush', async () => {
    const shop = await h.openShop({
      stock: 0,
      product: { preorderEnabled: true, preorderMax: 4, preorderDays: 10 },
    });
    const replies = await Promise.all(
      Array.from({ length: 30 }, () => shop.order({ preorder: true })),
    );
    expect(replies.filter((r) => r.status === 201)).toHaveLength(4);
  });

  it('does not turn an order into a preorder without asking', async () => {
    const shop = await h.openShop({
      stock: 0,
      product: { preorderEnabled: true, preorderMax: 4 },
    });
    const reply = await shop.order({ preorder: false }).expect(409);
    expect(reply.body).toMatchObject({ code: 'SOLD_OUT', stock: 0, preorderLeft: 4 });
  });

  it('puts an unpaid reservation back on sale once', async () => {
    const shop = await h.openShop({ stock: 2 });
    const token = await shop.placed({ quantity: 2, expectedAmount: 26000 });
    expect(await h.stockOf(shop.variantId)).toBe(0);
    await h.expireAll();
    await h.scheduler.expireReservations();
    expect((await shop.read(token)).paymentStatus).toBe('expired');
    expect(await h.stockOf(shop.variantId)).toBe(2);
    expect(h.onlySession().checkout_status).toBe('expired');
  });

  it('lets a customer take everything in stock, and nothing more', async () => {
    const shop = await h.openShop({ stock: 12 });
    const reply = await shop.order({ quantity: 13, expectedAmount: 163500 }).expect(409);
    expect(reply.body).toMatchObject({ code: 'SOLD_OUT', stock: 12 });
    await shop.placed({ quantity: 12, expectedAmount: 151000 });
    expect(await h.stockOf(shop.variantId)).toBe(0);
  });

  it('returns the same order when the page sends it twice', async () => {
    const shop = await h.openShop({ stock: 5 });
    const requestId = randomUUID();
    const customerPhone = h.nextPhone();
    const replies = await Promise.all(
      [1, 2, 3].map(() => shop.order({ requestId, customerPhone })),
    );
    expect(new Set(replies.map((r) => r.body.token)).size).toBe(1);
    expect(await h.stockOf(shop.variantId)).toBe(4);
  });

  it('keeps units sold while the seller was editing the quantities', async () => {
    const shop = await h.openShop({ stock: 5 });
    await shop.placed();
    await shop.seller.put(`/seller/products/${shop.product.id}`, {
      name: 'Robe longue fluide',
      price: 12500,
      preorderEnabled: false,
      preorderMax: 0,
      variants: [
        { colorName: 'Rouge', colorHex: '#C4262E', size: 'M', stock: 7, previousStock: 5 },
      ],
    });
    expect(await h.stockOf(shop.variantId)).toBe(6);
  });

  it('allows a new customer one reservation at a time', async () => {
    const shop = await h.openShop({ stock: 10 });
    const customerPhone = h.nextPhone();
    const replies = await Promise.all(
      Array.from({ length: 8 }, () => shop.order({ customerPhone })),
    );
    expect(replies.filter((r) => r.status === 201)).toHaveLength(1);
    expect(await h.stockOf(shop.variantId)).toBe(9);
  });

  it('refuses a price that changed since the page was loaded', async () => {
    const shop = await h.openShop({ stock: 1 });
    const reply = await shop.order({ expectedAmount: 100 }).expect(409);
    expect(reply.body).toMatchObject({ code: 'PRICE_CHANGED', amount: 13500 });
    expect(await h.stockOf(shop.variantId)).toBe(1);
  });
});
