import { Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { fcfa, plural } from '../core/format';
import type { CatalogProduct } from '../core/models';
import { Logo, Photo } from '../shared/ui';
import { CatalogStore } from './catalog.store';
import { myOrders } from './my-orders';

const stockOf = (product: CatalogProduct) =>
  product.variants.reduce((sum, variant) => sum + variant.stock, 0);

function statusOf(product: CatalogProduct): string {
  const stock = stockOf(product);
  if (stock > 0) return `${stock} en stock`;
  if (product.preorderLeft > 0) {
    return `Sur commande, ${plural(product.preorderDays, 'jour', 'jours')}`;
  }
  return 'Épuisé';
}

@Component({
  imports: [RouterLink, Logo, Photo],
  template: `
    @if (store.catalog(); as catalog) {
      <header>
        <app-logo [shop]="catalog.shop" style="--size: 60px" />
        <div class="grow">
          <h1>{{ catalog.shop.name }}</h1>
          <strong class="small">{{
            catalog.shop.live ? 'En live maintenant' : 'Pas de live en ce moment'
          }}</strong>
        </div>
      </header>

      <div class="content">
        @if (featured(); as product) {
          <a class="featured" [routerLink]="product.id">
            <app-photo [url]="product.photoUrl" [eager]="true" />
            <span>
              <strong class="tiny muted">À l’écran du live</strong>
              <b class="display code">{{ product.code }}</b>
              <strong>{{ product.name }}</strong>
              <span class="display price">{{ fcfa(product.price) }}</span>
            </span>
          </a>
        } @else {
          <div class="plain"></div>
        }

        @if (!catalog.shop.open) {
          <p class="note warn">
            Cette boutique ne prend pas de commande pour le moment. Revenez un peu plus tard.
          </p>
        }
        @for (order of orders(); track order.token) {
          <a class="note between" [routerLink]="['/c', order.token]">
            <span>Votre commande : {{ order.name }}</span
            ><strong>Suivre</strong>
          </a>
        }

        <h2>{{ catalog.shop.live ? 'Tous les articles du live' : 'Les articles' }}</h2>
        <div class="grid">
          @for (product of others(); track product.id) {
            <a [routerLink]="product.id">
              <span class="frame">
                <app-photo [url]="product.photoUrl" />
                <span class="code-tag">{{ product.code }}</span>
              </span>
              <strong class="small">{{ product.name }}</strong>
              <span class="display">{{ fcfa(product.price) }}</span>
              <span class="tiny muted">{{ statusOf(product) }}</span>
            </a>
          } @empty {
            @if (!featured()) {
              <p class="muted">Les articles arrivent bientôt.</p>
            }
          }
        </div>
      </div>
    }
  `,
  styles: `
    :host {
      display: contents;
    }
    a {
      text-decoration: none;
    }
    header {
      display: flex;
      align-items: center;
      gap: 14px;
      padding: 26px 20px 92px;
      background: var(--accent);
      color: var(--on);
    }
    h1 {
      font-size: 28px;
      overflow-wrap: anywhere;
    }
    .content {
      margin-top: -72px;
      padding: 0 20px 28px;
      display: flex;
      flex-direction: column;
      gap: 20px;
    }
    .plain {
      height: 72px;
    }
    .featured {
      display: flex;
      overflow: hidden;
      border-radius: 20px;
      background: #fff;
      box-shadow: 0 8px 28px rgb(22 24 29 / 0.16);
    }
    .featured app-photo {
      width: 150px;
      min-height: 170px;
    }
    .featured > span {
      flex: 1;
      padding: 16px;
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .code {
      font-size: 46px;
      font-weight: 800;
      line-height: 0.9;
    }
    .price {
      font-size: 20px;
    }
    .grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 20px 14px;
    }
    .grid a {
      display: flex;
      flex-direction: column;
      gap: 2px;
    }
    .frame {
      position: relative;
      margin-bottom: 6px;
    }
    .frame app-photo {
      aspect-ratio: 1;
      border-radius: 16px;
    }
    .code-tag {
      position: absolute;
      left: 10px;
      top: 10px;
    }
  `,
})
export class ShopPage {
  readonly slug = input.required<string>();
  protected readonly store = inject(CatalogStore);
  protected readonly fcfa = fcfa;
  protected readonly statusOf = statusOf;
  protected readonly orders = computed(() => myOrders(this.slug()).slice(0, 3));
  protected readonly featured = computed(() => {
    const catalog = this.store.catalog();
    return catalog?.products.find((product) => product.id === catalog.featuredProductId);
  });
  protected readonly others = computed(
    () => this.store.catalog()?.products.filter((p) => p.id !== this.featured()?.id) ?? [],
  );
}
