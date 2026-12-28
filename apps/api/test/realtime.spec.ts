import type { AddressInfo } from 'node:net';
import { WebSocket } from 'ws';
import { Harness, type Person } from './harness.js';

const h = new Harness();
const open: WebSocket[] = [];
beforeAll(() => h.start());
beforeEach(() => h.reset());
afterEach(() => open.splice(0).forEach((socket) => socket.terminate()));
afterAll(() => h.stop());

interface Message {
  type: string;
  catalog?: { products: { variants: { stock: number }[] }[] };
}

/** Follows something the way a page does. */
function follow(query: string, headers: Record<string, string> = {}) {
  const { port } = h.app.getHttpServer().address() as AddressInfo;
  const socket = new WebSocket(`ws://localhost:${port}/api/ws?${query}`, { headers });
  open.push(socket);
  const messages: Message[] = [];
  let closed = 0;
  socket.on('message', (data) => messages.push(JSON.parse(String(data)) as Message));
  socket.on('close', (code) => (closed = code));
  const has = (type: string) => messages.filter((message) => message.type === type);
  return {
    has,
    ready: () => vi.waitFor(() => expect(has('ready')).toHaveLength(1)),
    changed: () => vi.waitFor(() => expect(has('changed').length).toBeGreaterThan(0)),
    refused: () => vi.waitFor(() => expect(closed).toBe(4403)),
  };
}
const asSeller = (person: Person) => follow('seller', { Cookie: person.cookie });

describe('Real time', () => {
  it('tells the seller about a new order, and the customer about the answer', async () => {
    const shop = await h.openShop({ payment: 'manual' });
    const seller = asSeller(shop.seller);
    await seller.ready();
    const token = await shop.placed();
    await seller.changed();

    const customer = follow(`order=${token}`);
    await customer.ready();
    const [order] = await shop.seller.get('/seller/orders');
    await shop.seller.post(
      '/seller/orders/payments',
      { orderIds: [order.id], received: true },
      204,
    );
    await customer.changed();
    expect((await shop.read(token)).paymentStatus).toBe('paid');
  });

  it('sends the new stock to everyone looking at the shop', async () => {
    const shop = await h.openShop({ stock: 2 });
    const viewers = [follow(`slug=${shop.slug}`), follow(`slug=${shop.slug}`)];
    await Promise.all(viewers.map((viewer) => viewer.ready()));
    await shop.placed();
    for (const viewer of viewers) {
      await vi.waitFor(() =>
        expect(viewer.has('catalog').at(-1)?.catalog?.products[0]?.variants[0]?.stock).toBe(1),
      );
    }
  });

  it('keeps one shop out of another', async () => {
    const [mine, other] = [await h.openShop(), await h.openShop()];
    const seller = asSeller(mine.seller);
    await seller.ready();
    await other.placed();
    // My own change comes later: once it is here, the other one would be too.
    await mine.seller.patch('/seller/shop', { pickupEnabled: true });
    await seller.changed();
    expect(seller.has('changed')).toHaveLength(1);
  });

  it('refuses strangers, forged links and other sites', async () => {
    const shop = await h.openShop();
    await follow('seller').refused();
    await follow('order=AAAA').refused();
    await follow('slug=unknown').refused();
    await follow('seller', {
      Cookie: shop.seller.cookie,
      Origin: 'https://evil.example',
    }).refused();
  });
});
