import { initials, brandColor } from '../core/format';
import type { ShopBrand } from '../core/models';

const INK = '#16181D';
/** White modules around the code. Readers need them to find it. */
const QUIET = 4;

/** SVG path of the QR code of `text`, one unit per module, and the side of its square. */
export async function qrPath(text: string): Promise<{ path: string; side: number }> {
  const { encode } = await import('uqr');
  const { data, size } = encode(text, { ecc: 'M', border: QUIET });
  const path = data
    .flatMap((row, y) => row.map((dark, x) => (dark ? `M${x} ${y}h1v1h-1z` : '')))
    .join('');
  return { path, side: size };
}

/** A4 at 150 dots per inch. */
const WIDTH = 1240;
const HEIGHT = 1754;
const HEADER = 470;
const QR_SIDE = 860;
const MARGIN = 90;

/** Image to post or print: logo, name, QR code and address. The code stays black on white. */
export async function posterImage(
  shop: Pick<ShopBrand, 'name' | 'logoUrl' | 'accentColor'>,
  link: string,
  address: string,
): Promise<Blob> {
  const [{ path, side }, logo] = await Promise.all([
    qrPath(link),
    shop.logoUrl ? loadImage(shop.logoUrl) : null,
    document.fonts.load('800 90px "Bricolage Grotesque"'),
    document.fonts.load('700 50px Figtree'),
  ]);
  const canvas = document.createElement('canvas');
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const context = canvas.getContext('2d')!;
  const middle = WIDTH / 2;
  context.textAlign = 'center';
  context.textBaseline = 'middle';

  const write = (text: string, y: number, size: number, font: string, color: string) => {
    context.font = font.replace('SIZE', `${size}px`);
    const fit = Math.min(1, (WIDTH - 2 * MARGIN) / context.measureText(text).width);
    context.font = font.replace('SIZE', `${Math.floor(size * fit)}px`);
    context.fillStyle = color;
    context.fillText(text, middle, y);
  };
  const title = '800 SIZE "Bricolage Grotesque", sans-serif';
  const body = '700 SIZE Figtree, sans-serif';

  context.fillStyle = '#FFFFFF';
  context.fillRect(0, 0, WIDTH, HEIGHT);
  context.fillStyle = brandColor(shop.accentColor);
  context.fillRect(0, 0, WIDTH, HEADER);

  drawLogo(context, middle, 180, 105, logo);
  if (!logo) write(initials(shop.name), 184, 78, title, INK);
  write(shop.name, 380, 100, title, '#FFFFFF');

  write('Scannez pour commander', 560, 60, body, INK);
  context.save();
  context.translate(middle - QR_SIDE / 2, 600);
  context.scale(QR_SIDE / side, QR_SIDE / side);
  context.fillStyle = INK;
  context.fill(new Path2D(path));
  context.restore();

  write('ou tapez cette adresse', 1505, 44, body, '#5A5F6C');
  write(address, 1605, 84, title, INK);

  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('No image'))), 'image/png'),
  );
}

function drawLogo(
  context: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  logo: HTMLImageElement | null,
): void {
  context.save();
  context.beginPath();
  context.arc(x, y, radius, 0, 2 * Math.PI);
  context.fillStyle = '#FFFFFF';
  context.fill();
  if (logo) {
    context.clip();
    const scale = (2 * radius) / Math.min(logo.naturalWidth, logo.naturalHeight);
    const width = logo.naturalWidth * scale;
    const height = logo.naturalHeight * scale;
    context.drawImage(logo, x - width / 2, y - height / 2, width, height);
  }
  context.restore();
}

/** Null when the logo cannot be loaded: the initials take its place. */
async function loadImage(url: string): Promise<HTMLImageElement | null> {
  const image = new Image();
  image.src = url;
  try {
    await image.decode();
    return image;
  } catch {
    return null;
  }
}
