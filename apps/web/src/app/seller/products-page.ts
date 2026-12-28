import { Component, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Api } from '../core/api';
import { fcfa, plural } from '../core/format';
import type { SellerProduct } from '../core/models';
import { Toast } from '../core/toast';
import { Icon, Photo } from '../shared/ui';
import { SellerStore } from './seller.store';

@Component({
  imports: [Icon, Photo, RouterLink],
  template: `
    <div class="body">
      <div class="between">
        <h1>Articles</h1>
        <a class="btn slim" routerLink="nouveau"><app-icon name="plus" [size]="18" />Ajouter</a>
      </div>
      <div class="chips">
        <button type="button" class="chip" [attr.aria-pressed]="!archived()" (click)="showSale()">
          En vente
        </button>
        <button type="button" class="chip" [attr.aria-pressed]="!!archived()" (click)="showOld()">
          Archivés
        </button>
      </div>
      <div>
        @for (product of archived() ?? store.products(); track product.id) {
          <div class="row listed">
            <a class="row grow" [routerLink]="product.id">
              <app-photo [url]="product.photoUrl" />
              <span class="grow">
                <span class="row head">
                  <span class="code-tag">{{ product.code }}</span>
                  <span class="display">{{ fcfa(product.price) }}</span>
                </span>
                <strong>{{ product.name }}</strong><br />
                <span class="tiny muted">{{ preorderText(product) }}</span>
              </span>
              @if (!product.archived) {
                <span class="stock">
                  <b class="display">{{ total(product) }}</b>
                  <span class="tiny muted">en stock</span>
                </span>
              }
            </a>
            @if (product.archived) {
              <button type="button" class="btn quiet slim" (click)="restore(product)">
                Remettre
              </button>
            }
          </div>
        } @empty {
          <p class="muted listed">
            {{
              archived()
                ? 'Aucun article archivé.'
                : 'Ajoutez les articles que vous allez montrer, avec leurs couleurs et quantités.'
            }}
          </p>
        }
      </div>
    </div>
  `,
  styles: `
    a {
      text-decoration: none;
    }
    app-photo {
      width: 78px;
      height: 78px;
      flex: none;
      border-radius: 14px;
    }
    .head {
      gap: 8px;
    }
    .stock {
      display: flex;
      flex-direction: column;
      text-align: right;
    }
    .stock b {
      font-size: 28px;
    }
  `,
})
export class ProductsPage {
  protected readonly store = inject(SellerStore);
  private readonly api = inject(Api);
  private readonly toast = inject(Toast);
  protected readonly fcfa = fcfa;
  /** Null while the products on sale are shown. */
  protected readonly archived = signal<SellerProduct[] | null>(null);

  protected total(product: SellerProduct): number {
    return product.variants.reduce((sum, variant) => sum + variant.stock, 0);
  }

  protected preorderText(product: SellerProduct): string {
    if (!product.preorderEnabled) return 'Sans précommande';
    return `Précommande, encore ${plural(product.preorderLeft, 'place', 'places')}`;
  }

  protected showSale(): void {
    this.archived.set(null);
  }

  protected async showOld(): Promise<void> {
    await this.toast.attempt(async () => {
      this.archived.set(await this.api.get<SellerProduct[]>('/seller/products?archived=true'));
    });
  }

  protected async restore(product: SellerProduct): Promise<void> {
    const done = await this.toast.attempt(() =>
      this.api.post(`/seller/products/${product.id}/restore`),
    );
    if (!done) return;
    await this.store.refresh();
    this.showSale();
  }
}
