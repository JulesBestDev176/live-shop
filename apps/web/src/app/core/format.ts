const NBSP = '\u00a0';

/** 12500 becomes "12 500 F", without line breaks inside. */
export const fcfa = (amount: number): string =>
  String(amount).replace(/\B(?=(\d{3})+(?!\d))/g, NBSP) + NBSP + 'F';

export function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((start) => {
    const value = parseInt(hex.slice(start, start + 2), 16) / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Lowest contrast that keeps large or bold text readable (WCAG AA). */
const MIN_CONTRAST = 3;

/** The colour of a shop as a background: text on it is always white, so light colours get darker. */
export function brandColor(hex: string): string {
  let color = hex;
  for (let share = 0.98; 1.05 / (luminance(color) + 0.05) < MIN_CONTRAST; share -= 0.02) {
    color = darken(hex, share);
  }
  return color;
}

function darken(hex: string, share: number): string {
  const part = (start: number) =>
    Math.round(parseInt(hex.slice(start, start + 2), 16) * share)
      .toString(16)
      .padStart(2, '0');
  return `#${part(1)}${part(3)}${part(5)}`.toUpperCase();
}

export const initials = (name: string): string =>
  name
    .split(/\s+/)
    .map((word) => word[0] ?? '')
    .join('')
    .slice(0, 2)
    .toUpperCase();

/** 77 123 45 67, without the country code for Senegal. */
export function phoneText(phone: string): string {
  const local = /^\+221(\d{2})(\d{3})(\d{2})(\d{2})$/.exec(phone);
  return local ? local.slice(1).join(NBSP) : phone;
}

export const whatsappUrl = (phone: string, text = ''): string =>
  `https://wa.me/${phone.replace(/\D/g, '')}${text ? `?text=${encodeURIComponent(text)}` : ''}`;

export function choiceText(item: {
  colorName: string;
  size: string;
  quantity: number;
  preorder?: boolean;
}): string {
  const size = item.size ? `, taille ${item.size}` : '';
  return `${item.colorName}${size} × ${item.quantity}${item.preorder ? ', sur commande' : ''}`;
}

export function ago(date: string, now = Date.now()): string {
  const minutes = Math.floor((now - Date.parse(date)) / 60_000);
  if (minutes < 1) return 'à l’instant';
  if (minutes < 60) return `${minutes} min`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)} h`;
  return new Date(date).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
}

export const clockTime = (date: string | null): string =>
  date ? new Date(date).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) : '';

export const digits = (text: string): number => Number(text.replace(/\D/g, '') || 0);

export const plural = (count: number, one: string, many: string): string =>
  `${count}${NBSP}${count > 1 ? many : one}`;

/** 9:05 under an hour, 2 h 05 under a day, then days. Sellers choose how long they wait. */
export function duration(seconds: number): string {
  const two = (value: number) => String(value).padStart(2, '0');
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}:${two(seconds % 60)}`;
  const hours = Math.floor(minutes / 60);
  return hours < 48 ? `${hours} h ${two(minutes % 60)}` : `${Math.floor(hours / 24)} jours`;
}
