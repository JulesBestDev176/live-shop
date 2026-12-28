import jsQR from 'jsqr';
import { qrPath } from './shop-qr';

it('draws a code that reads back as the link of the shop', async () => {
  const link = 'https://boutique.example/b/awa-couture-et-accessoires';
  const { path, side } = await qrPath(link);
  const zoom = 4;
  const width = side * zoom;
  const pixels = new Uint8ClampedArray(width * width * 4).fill(255);
  for (const [, x, y] of path.matchAll(/M(\d+) (\d+)/g)) {
    for (let i = 0; i < zoom * zoom; i++) {
      const at = (Number(y) * zoom + Math.floor(i / zoom)) * width + Number(x) * zoom + (i % zoom);
      pixels.fill(0, at * 4, at * 4 + 3);
    }
  }
  expect(jsQR(pixels, width, width)?.data).toBe(link);
});
