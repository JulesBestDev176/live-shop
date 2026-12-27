import type { Product, Shop, Variant } from '../database/entities.js';

export const mediaUrl = (key: string | null) => (key ? `/api/media/${key}` : null);

/** What anyone may see about a shop. */
export const presentShopBrand = (shop: Shop) => ({
  slug: shop.slug,
  name: shop.name,
  accentColor: shop.accentColor,
  logoUrl: mediaUrl(shop.logoKey),
  contactPhone: shop.contactPhone,
});

export const preorderLeft = (product: Product) =>
  product.preorderEnabled ? Math.max(0, product.preorderMax - product.preorderCount) : 0;

export const presentVariant = (variant: Variant) => ({
  id: variant.id,
  colorName: variant.colorName,
  colorHex: variant.colorHex,
  size: variant.size,
  stock: variant.stock,
});
