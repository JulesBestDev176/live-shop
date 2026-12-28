import { computed, effect, Injectable, isDevMode, type Signal, signal } from '@angular/core';
import { brandColor } from '../core/format';
import type { ShopBrand } from '../core/models';

/** Not in the TypeScript library: only Chromium browsers send it. */
interface InstallPromptEvent extends Event {
  prompt(): Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

/** Puts the seller's space on the home screen, under the name and logo of the shop. */
@Injectable({ providedIn: 'root' })
export class Installable {
  private readonly promptEvent = signal<InstallPromptEvent | null>(null);
  private readonly installed = signal(matchMedia('(display-mode: standalone)').matches);

  /** `button`: we can ask the browser. `iphone`, `menu`: she does it herself. */
  readonly way = computed<'button' | 'iphone' | 'menu' | null>(() => {
    // Browsers refuse to install a page opened over plain http.
    if (this.installed() || !isSecureContext) return null;
    if (this.promptEvent()) return 'button';
    return isIphone() ? 'iphone' : 'menu';
  });

  constructor() {
    addEventListener('beforeinstallprompt', (event) => {
      event.preventDefault();
      this.promptEvent.set(event as InstallPromptEvent);
    });
    addEventListener('appinstalled', () => this.installed.set(true));
  }

  async install(): Promise<void> {
    const event = this.promptEvent();
    // The browser accepts each event only once, and sends another one if she refuses.
    this.promptEvent.set(null);
    await event?.prompt();
  }

  /** Only while the seller's pages are shown: customers are never invited to install. */
  offer(shop: Signal<ShopBrand | null>): void {
    effect((onCleanup) => {
      const brand = shop();
      if (!brand) return;
      const base = `/api/shops/${brand.slug}`;
      const version = encodeURIComponent(`${brand.accentColor}${brand.logoUrl ?? ''}`);
      const tags = [
        tag('link', { rel: 'manifest', href: `${base}/app.webmanifest` }),
        tag('link', { rel: 'apple-touch-icon', href: `${base}/icon/180?v=${version}` }),
        tag('meta', { name: 'apple-mobile-web-app-title', content: brand.name }),
        tag('meta', { name: 'theme-color', content: brandColor(brand.accentColor) }),
      ];
      document.head.append(...tags);
      onCleanup(() => tags.forEach((element) => element.remove()));
    });
    void keepAppFiles();
  }
}

function tag(name: 'link' | 'meta', attributes: Record<string, string>): HTMLElement {
  const element = document.createElement(name);
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
  return element;
}

const isIphone = () =>
  /iPhone|iPad/.test(navigator.userAgent) ||
  // Recent iPads say they are a Mac.
  (navigator.userAgent.includes('Macintosh') && navigator.maxTouchPoints > 1);

/** Without this the space still works, it just cannot open while the network is down. */
async function keepAppFiles(): Promise<void> {
  if (isDevMode() || !('serviceWorker' in navigator)) return;
  try {
    const registration = await navigator.serviceWorker.register('/app-worker.js', {
      scope: '/vendeuse',
    });
    // Not `serviceWorker.ready`: it never comes when she arrived by a page outside the scope.
    const worker = registration.installing ?? registration.waiting ?? registration.active;
    const files = performance
      .getEntriesByType('resource')
      .map((entry) => new URL(entry.name))
      .filter((url) => url.origin === location.origin)
      .map((url) => url.pathname);
    worker?.postMessage({ files });
  } catch (error) {
    console.warn('The application files are not kept', error);
  }
}
