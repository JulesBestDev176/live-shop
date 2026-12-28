import { Component, computed, inject } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { textOn } from '../core/format';
import { liveUpdates } from '../core/live-updates';
import { Installable } from './installable';
import { SellerStore } from './seller.store';

@Component({
  imports: [RouterLink, RouterLinkActive, RouterOutlet],
  template: `<div class="phone">
    @if (store.offline()) {
      <p class="offline" role="status">Pas de connexion. Les chiffres peuvent être en retard.</p>
    }
    @if (store.loaded()) {
      <main><router-outlet /></main>
      @if (store.answered(); as answer) {
        @if (!answer.sent) {
          <div class="undo" role="status">
            <span>{{ answerText() }}</span>
            <button type="button" (click)="store.undoAnswer()">Annuler</button>
          </div>
        }
      }
      <nav aria-label="Menu">
        <a routerLink="live" routerLinkActive="on" ariaCurrentWhenActive="page">Live</a>
        @if (!store.isHelper()) {
          <a routerLink="articles" routerLinkActive="on" ariaCurrentWhenActive="page">Articles</a>
        }
        <a routerLink="commandes" routerLinkActive="on" ariaCurrentWhenActive="page">Commandes</a>
        @if (!store.isHelper()) {
          <a routerLink="boutique" routerLinkActive="on" ariaCurrentWhenActive="page">Boutique</a>
        }
      </nav>
    } @else {
      <div class="body muted" role="status">Chargement…</div>
    }
  </div>`,
  styles: `
    main {
      flex: 1;
      display: flex;
      flex-direction: column;
    }
    .offline {
      padding: 10px 20px;
      background: var(--alert);
      font-size: 14px;
      font-weight: 600;
    }
    .undo {
      position: sticky;
      bottom: calc(66px + env(safe-area-inset-bottom));
      z-index: 3;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      margin: 0 12px 8px;
      padding: 6px 6px 6px 16px;
      border-radius: 14px;
      background: var(--ink);
      color: #fff;
      font-weight: 600;
    }
    .undo button {
      min-height: 44px;
      padding: 0 14px;
      text-decoration: underline;
    }
    nav {
      position: sticky;
      bottom: 0;
      z-index: 2;
      display: grid;
      grid-auto-flow: column;
      grid-auto-columns: minmax(0, 1fr);
      padding: 0 8px calc(10px + env(safe-area-inset-bottom));
      border-top: 1px solid var(--line);
      background: #fff;
    }
    nav a {
      display: flex;
      align-items: center;
      justify-content: center;
      min-height: 52px;
      border-top: 4px solid transparent;
      color: var(--muted);
      font-size: 14px;
      font-weight: 500;
      text-decoration: none;
    }
    nav a.on {
      border-color: var(--accent);
      color: var(--ink);
      font-weight: 700;
    }
    /* Pages with their own main button take the place of the menu. */
    .phone:has(.actions) nav {
      display: none;
    }
  `,
  host: { '[style.--accent]': 'accent()', '[style.--on]': 'on()' },
})
export class SellerFrame {
  protected readonly store = inject(SellerStore);
  protected readonly accent = computed(() => this.store.shop()?.accentColor ?? '#16181D');
  protected readonly on = computed(() => textOn(this.accent()));

  protected readonly answerText = computed(() => {
    const answer = this.store.answered();
    if (!answer) return '';
    const { orders, received } = answer;
    if (orders.length > 1) {
      return `${orders.length} paiements ${received ? 'confirmés' : 'annulés'}`;
    }
    const name = orders[0]!.customerName;
    return received ? `Paiement de ${name} confirmé` : `Commande de ${name} annulée`;
  });

  constructor() {
    // A helper's access ends one day: she keeps using her link.
    const ownShop = computed(() => (this.store.isHelper() ? null : this.store.shop()));
    inject(Installable).offer(ownShop);
    liveUpdates({ follow: () => 'seller', refresh: () => this.store.refresh() });
  }
}
