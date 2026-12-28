import { Component, computed, inject, output, resource, signal } from '@angular/core';
import { Toast } from '../core/toast';
import { Logo } from '../shared/ui';
import { Helpers } from './helpers';
import { keepAwake } from './keep-awake';
import { SellerStore } from './seller.store';
import { posterImage, qrPath } from './shop-qr';

/** The link of the shop: to copy, to show to the camera as a QR code, or to print. */
@Component({
  selector: 'app-share-shop',
  imports: [Helpers, Logo],
  template: `
    @if (store.shop(); as shop) {
      @if (fullScreen()) {
        <div class="full" role="dialog" aria-label="QR code de la boutique">
          <div class="brand">
            <app-logo [shop]="shop" style="--size: 52px" />
            <span class="display">{{ shop.name }}</span>
          </div>
          @if (qr.value(); as code) {
            <svg
              [attr.viewBox]="'0 0 ' + code.side + ' ' + code.side"
              role="img"
              aria-label="QR code vers votre boutique"
              shape-rendering="crispEdges"
            >
              <path [attr.d]="code.path" />
            </svg>
          }
          <div class="display address">{{ address() }}</div>
          <button type="button" class="btn quiet" (click)="fullScreen.set(false)">Fermer</button>
        </div>
      } @else {
        <div class="sheet">
          <div role="dialog" aria-label="Partager">
            <h2>Le lien pour vos clientes</h2>
            <code>{{ link() }}</code>
            <button type="button" class="btn" (click)="copyLink()">
              {{ copied() ? 'Lien copié' : 'Copier le lien' }}
            </button>
            <button type="button" class="btn quiet" (click)="fullScreen.set(true)">
              Montrer le QR code en grand
            </button>
            <button type="button" class="btn quiet" [disabled]="busy()" (click)="saveImage()">
              Enregistrer l’image à imprimer
            </button>
            @if (!store.isHelper()) {
              <div class="rule"></div>
              <h2>Quelqu’un vous aide ?</h2>
              <app-helpers />
            }
            <button type="button" class="btn quiet" (click)="closed.emit()">Fermer</button>
          </div>
        </div>
      }
    }
  `,
  styles: `
    code {
      overflow-wrap: anywhere;
    }
    .full {
      position: fixed;
      inset: 0;
      z-index: 6;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 12px;
      padding-bottom: 16px;
      overflow-y: auto;
      background: #fff;
    }
    .brand {
      align-self: stretch;
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 12px;
      padding: 14px 20px;
      background: var(--accent);
      color: var(--on);
      font-size: 26px;
      overflow-wrap: anywhere;
    }
    svg {
      flex: none;
      width: min(100vw, 100dvh - 260px);
      min-width: 200px;
      margin: auto;
      fill: var(--ink);
    }
    .address {
      padding: 0 16px;
      font-size: clamp(22px, 7vw, 44px);
      font-weight: 800;
      line-height: 1.15;
      text-align: center;
      overflow-wrap: anywhere;
    }
    .full .btn {
      width: min(320px, 100% - 40px);
    }
  `,
})
export class ShareShop {
  readonly closed = output<void>();
  protected readonly store = inject(SellerStore);
  private readonly toast = inject(Toast);

  protected readonly address = computed(() => `${location.host}/b/${this.store.shop()?.slug}`);
  protected readonly link = computed(() => `${location.protocol}//${this.address()}`);
  protected readonly qr = resource({
    params: () => this.link(),
    loader: ({ params }) => qrPath(params),
  });
  protected readonly fullScreen = signal(false);
  protected readonly copied = signal(false);
  protected readonly busy = signal(false);

  constructor() {
    keepAwake(this.fullScreen);
  }

  protected async copyLink(): Promise<void> {
    try {
      await navigator.clipboard.writeText(this.link());
      this.copied.set(true);
      setTimeout(() => this.copied.set(false), 3000);
    } catch {
      this.toast.show('Impossible de copier. Gardez le doigt sur le lien pour le copier.');
    }
  }

  protected async saveImage(): Promise<void> {
    const shop = this.store.shop()!;
    this.busy.set(true);
    try {
      const image = await posterImage(shop, this.link(), this.address());
      const file = new File([image], `qr-${shop.slug}.png`, { type: 'image/png' });
      if (!(await shareFile(file))) download(file);
    } catch {
      this.toast.show('L’image n’a pas pu être créée. Réessayez.');
    } finally {
      this.busy.set(false);
    }
  }
}

/** On a phone, the share menu is the way to the photos, WhatsApp or a printer. */
async function shareFile(file: File): Promise<boolean> {
  const phone = matchMedia('(pointer: coarse)').matches;
  if (!phone || !navigator.canShare?.({ files: [file] })) return false;
  try {
    await navigator.share({ files: [file] });
    return true;
  } catch (error) {
    // Closing the menu is a choice, anything else falls back to a download.
    return error instanceof DOMException && error.name === 'AbortError';
  }
}

function download(file: File): void {
  const url = URL.createObjectURL(file);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = file.name;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
