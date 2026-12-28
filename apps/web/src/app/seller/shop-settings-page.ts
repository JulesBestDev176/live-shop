import { Component, computed, inject, linkedSignal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Api } from '../core/api';
import { textOn } from '../core/format';
import type { SellerShop } from '../core/models';
import { SessionStore } from '../core/session.store';
import { Toast } from '../core/toast';
import { Icon, Logo } from '../shared/ui';
import { SHOP_COLORS } from './colors';
import { InstallApp } from './install-app';
import { SellerStore } from './seller.store';

@Component({
  imports: [Icon, InstallApp, Logo, RouterLink],
  template: `
    @if (store.shop(); as shop) {
      <div class="body">
        <h1>Ma boutique</h1>
        <div class="stack">
          <strong class="small">Ce que voient vos clientes</strong>
          <div class="preview" [style.--accent]="color()" [style.--on]="onColor()">
            <div class="row brand">
              <app-logo [shop]="{ name: name(), logoUrl: shop.logoUrl }" style="--size: 60px" />
              <div>
                <div class="display">{{ name() }}</div>
                <strong class="tiny">En live maintenant</strong>
              </div>
            </div>
            <div class="between sample">
              <b class="display">A1</b><span class="button">Commander</span>
            </div>
          </div>
        </div>

        <div class="row end">
          <label class="field grow"
            >Nom
            <input
              class="input"
              maxlength="28"
              [value]="name()"
              (input)="name.set($any($event.target).value)"
              (change)="save({ name: name() })"
            />
          </label>
          <label class="btn quiet slim logo">
            <app-icon name="upload" [size]="18" />{{
              shop.logoUrl ? 'Changer le logo' : 'Mon logo'
            }}
            <input type="file" accept="image/*" (change)="setLogo($event)" />
          </label>
        </div>

        <div class="stack">
          <strong class="small">Couleur</strong>
          <div class="between swatches">
            @for (option of palette; track option[1]) {
              <button
                type="button"
                [attr.aria-label]="option[0]"
                [attr.aria-pressed]="option[1] === color()"
                (click)="setColor(option[1])"
              >
                <span [style.background]="option[1]"></span>
              </button>
            }
          </div>
          <label class="between small">
            <strong>Choisir une autre couleur</strong>
            <input
              type="color"
              [value]="color().toLowerCase()"
              (input)="color.set($any($event.target).value.toUpperCase())"
              (change)="setColor($any($event.target).value.toUpperCase())"
            />
          </label>
        </div>

        <div>
          @for (link of links(); track link.path) {
            <a class="between listed" [routerLink]="link.path">
              <span
                ><strong>{{ link.label }}</strong
                ><br /><span class="tiny muted">{{ link.text }}</span></span
              >
              <app-icon name="next" />
            </a>
          }
        </div>
        <app-install-app />
        <a class="link small" [href]="'/b/' + shop.slug" target="_blank">Voir ma page cliente</a>
        <button type="button" class="link small" (click)="session.signOut()">Me déconnecter</button>
      </div>
    }
  `,
  styles: `
    .preview {
      overflow: hidden;
      border-radius: 20px;
      background: var(--photo);
    }
    .brand {
      padding: 18px 16px 20px;
      background: var(--accent);
      color: var(--on);
    }
    .brand .display {
      font-size: 24px;
      overflow-wrap: anywhere;
    }
    .sample {
      padding: 14px 16px;
    }
    .sample b {
      font-size: 24px;
    }
    .button {
      padding: 11px 14px;
      border-radius: 12px;
      background: var(--accent);
      color: var(--on);
      font-weight: 700;
      font-size: 15px;
    }
    .end {
      align-items: flex-end;
    }
    .logo {
      position: relative;
      min-height: 52px;
      cursor: pointer;
    }
    .logo input {
      position: absolute;
      inset: 0;
      opacity: 0;
      cursor: pointer;
    }
    .swatches {
      gap: 0;
    }
    .swatches button {
      width: 44px;
      height: 44px;
      padding: 3px;
      border: 3px solid transparent;
      border-radius: 50%;
    }
    .swatches button[aria-pressed='true'] {
      border-color: var(--ink);
    }
    .swatches span {
      display: block;
      height: 100%;
      border-radius: 50%;
    }
    input[type='color'] {
      width: 64px;
      height: 44px;
      padding: 4px;
      border: 1.5px solid var(--field);
      border-radius: 12px;
      background: #fff;
    }
    .listed {
      text-decoration: none;
      border-top: 1px solid var(--line);
      border-bottom: 0;
    }
  `,
})
export class ShopSettingsPage {
  protected readonly store = inject(SellerStore);
  protected readonly session = inject(SessionStore);
  private readonly api = inject(Api);
  private readonly toast = inject(Toast);
  protected readonly palette = SHOP_COLORS;

  private readonly savedName = computed(() => this.store.shop()?.name ?? '');
  private readonly savedColor = computed(() => this.store.shop()?.accentColor ?? '#16181D');
  protected readonly name = linkedSignal(() => this.savedName());
  protected readonly color = linkedSignal(() => this.savedColor());
  protected readonly onColor = computed(() => textOn(this.color()));

  protected readonly links = computed(() => {
    const shop = this.store.shop();
    const methods = shop?.paymentMethods.filter((method) => method.enabled) ?? [];
    const payment = methods.map((method) => method.label).join(', ');
    return [
      {
        path: 'paiement',
        label: 'Paiement',
        text: payment || 'À ajouter avant votre premier live',
      },
      { path: 'livraison', label: 'Livraison', text: 'Zones, tarifs et retrait' },
      { path: 'regles', label: 'Règles de vente', text: 'Réservation, précommande, annulation' },
      { path: 'aides', label: 'Aides', text: 'Pour tenir le second téléphone pendant le live' },
    ];
  });

  protected async save(changes: object): Promise<void> {
    if (!(await this.toast.attempt(() => this.store.updateShop(changes)))) {
      this.name.set(this.savedName());
      this.color.set(this.savedColor());
    }
  }

  protected setColor(color: string): void {
    this.color.set(color);
    void this.save({ accentColor: color });
  }

  protected async setLogo(event: Event): Promise<void> {
    const file = (event.target as HTMLInputElement).files?.[0];
    if (!file) return;
    await this.toast.attempt(async () =>
      this.store.shop.set(await this.api.upload<SellerShop>('/seller/shop/logo', file)),
    );
  }
}
