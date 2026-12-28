import sharp from 'sharp';

export const ICON_SIZES = [180, 192, 512];

const BAG = `<path d="M9 12h14l1.500 13h-17zM12.500 12a3.500 3.500 0 0 1 7 0" fill="none" stroke="#16181D" stroke-width="2.200" stroke-linejoin="round"/>`;
/** Android crops icons down to a circle of 80 %: the logo stays well inside. */
const LOGO_SHARE = 0.66;

/** Square icon in the colour of the shop, with its logo in a white circle, or a bag without one. */
export async function appIcon(color: string, logo: Buffer | null, size: number): Promise<Buffer> {
  const inner = Math.round(size * LOGO_SHARE);
  const svg = (side: number, content: string) =>
    Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${side}" height="${side}" viewBox="0 0 32 32">${content}</svg>`,
    );
  const circle = svg(inner, '<circle cx="16" cy="16" r="16" fill="#fff"/>');
  const middle = logo
    ? await sharp(logo)
        .resize(inner, inner, { fit: 'cover' })
        .flatten({ background: '#fff' })
        .ensureAlpha()
        .composite([{ input: circle, blend: 'dest-in' }])
        .png()
        .toBuffer()
    : svg(inner, `<circle cx="16" cy="16" r="16" fill="#fff"/>${BAG}`);
  return sharp({ create: { width: size, height: size, channels: 3, background: color } })
    .composite([{ input: middle }])
    .png()
    .toBuffer();
}
