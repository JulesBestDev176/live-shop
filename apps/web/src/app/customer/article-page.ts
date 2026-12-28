import { Component, computed, inject, input, linkedSignal } from '@angular/core';
import { Router } from '@angular/router';
import { fcfa, plural } from '../core/format';
import type { Variant } from '../core/models';
import { Photo, Stepper, TopBar } from '../shared/ui';
import { CatalogStore } from './catalog.store';
import { type Choice, CheckoutStore } from './checkout.store';
import { MethodPicker } from './method-picker';
import { OrderProblem } from './order-problem';

@Component({
  imports: [OrderProblem, MethodPicker, Photo, Stepper, TopBar],
  template: `
    @if (store.catalog(); as catalog) {
      <app-top-bar [title]="catalog.shop.name" [shop]="catalog.shop" (back)="toShop()" />
      @if (product(); as product) {
        <div class="hero">
          <app-photo [url]="product.photoUrl" [alt]="product.name" [eager]="true" />
          <span class="display">{{ product.code }}</span>
        </div>
        <div class="body">
          <div class="between title">
            <h1>{{ product.name }}</h1>
            <span class="display price">{{ fcfa(product.price) }}</span>
          </div>

          <div class="stack">
            <strong class="small">Couleur</strong>
            <div class="chips">
              @for (color of colors(); track color.colorName) {
                <button
                  type="button"
                  class="choice"
                  [attr.aria-pressed]="color.colorName === variant()?.colorName"
                  (click)="pickColor(color.colorName)"
                >
                  <span class="dot" [style.background]="color.colorHex"></span>{{ color.colorName }}
                </button>
              }
            </div>
          </div>

          <div class="options">
            @if (sizes().length > 1 || sizes()[0]?.size) {
              <div class="stack">
                <strong class="small">Taille</strong>
                <div class="chips">
                  @for (option of sizes(); track option.id) {
                    <button
                      type="button"
                      class="choice size"
                      [class.gone]="option.stock === 0 && product.preorderLeft === 0"
                      [attr.aria-pressed]="option.id === variant()?.id"
                      (click)="variantId.set(option.id)"
                    >
                      {{ option.size || 'Unique' }}
                    </button>
                  }
                </div>
              </div>
            }
            @if (max() > 0) {
              <div class="stack">
                <strong class="small">Nombre</strong>
                <app-stepper label="nombre" [(value)]="quantity" [max]="max()" />
              </div>
            }
          </div>

          @if (stock() > 0) {
            <p class="small muted">
              {{
                stock() === 1
                  ? 'Dernier disponible dans ce choix'
                  : 'Il en reste ' + stock() + ' dans ce choix'
              }}
            </p>
          } @else if (preorder()) {
            <p class="note warn">
              <strong>Sur commande</strong><br />Plus en stock dans ce choix. Livré sous
              {{ plural(product.preorderDays, 'jour', 'jours') }}, à payer en totalité maintenant.
            </p>
          } @else {
            <p class="note">
              <strong>Épuisé.</strong> Essayez une autre couleur ou un autre article.
            </p>
          }
          <app-order-problem />
        </div>
        <div class="actions">
          @if (!catalog.shop.open) {
            <button type="button" class="btn" disabled>Commandes fermées pour le moment</button>
          } @else if (max() > 0) {
            @if (checkout.known()) {
              <div class="between small">
                <span>
                  {{ checkout.feeLabel() }}, {{ checkout.feeText() }}<br />
                  <span class="muted">{{ checkout.details().phone }}</span>
                </span>
                <button type="button" class="link" (click)="toForm()">Modifier</button>
              </div>
              <app-method-picker />
              <button type="button" class="btn" [disabled]="checkout.sending()" (click)="pay()">
                Payer {{ fcfa(checkout.due(choice()!)) }} avec {{ checkout.method()?.label }}
              </button>
            } @else {
              <button type="button" class="btn" (click)="toForm()">
                {{ preorder() ? 'Précommander' : 'Commander' }} ·
                {{ fcfa(product.price * quantity()) }}
              </button>
            }
          } @else {
            <button type="button" class="btn quiet" (click)="toShop()">
              Voir les autres articles
            </button>
          }
        </div>
      } @else {
        <div class="body">
          <h1>Cet article n’est plus en vente.</h1>
          <button type="button" class="btn" (click)="toShop()">Voir les autres articles</button>
        </div>
      }
    }
  `,
  styles: `
    :host {
      display: contents;
    }
    .hero {
      position: relative;
    }
    .hero app-photo {
      height: min(320px, 42dvh);
    }
    .hero span {
      position: absolute;
      left: 16px;
      top: 14px;
      padding: 4px 12px;
      border-radius: 12px;
      background: #fff;
      font-size: 34px;
      font-weight: 800;
    }
    .title {
      align-items: baseline;
    }
    h1,
    .price {
      font-size: 23px;
    }
    .price {
      white-space: nowrap;
    }
    .choice {
      min-height: 46px;
      padding: 0 14px 0 10px;
      display: flex;
      align-items: center;
      gap: 8px;
      border: 2px solid #d5d8de;
      border-radius: 23px;
      font-weight: 600;
      font-size: 15px;
    }
    .choice.size {
      min-width: 48px;
      padding: 0 10px;
      justify-content: center;
      border-radius: 12px;
      font-weight: 700;
    }
    .choice[aria-pressed='true'] {
      border-color: var(--ink);
    }
    .gone {
      color: var(--muted);
      text-decoration: line-through;
    }
    .options {
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      gap: 16px;
    }
  `,
})
export class ArticlePage {
  readonly slug = input.required<string>();
  readonly productId = input.required<string>();
  /** Choice kept in the address, so coming back from the next page restores it. */
  readonly v = input<string>();
  readonly n = input<string>();

  protected readonly store = inject(CatalogStore);
  protected readonly checkout = inject(CheckoutStore);
  private readonly router = inject(Router);
  protected readonly fcfa = fcfa;
  protected readonly plural = plural;

  protected readonly product = computed(() =>
    this.store.catalog()?.products.find((product) => product.id === this.productId()),
  );
  protected readonly variantId = linkedSignal(() => this.v() ?? '');
  protected readonly variant = computed<Variant | undefined>(() => {
    const variants = this.product()?.variants ?? [];
    return (
      variants.find((variant) => variant.id === this.variantId()) ??
      variants.find((variant) => variant.stock > 0) ??
      variants[0]
    );
  });
  protected readonly stock = computed(() => this.variant()?.stock ?? 0);
  protected readonly preorder = computed(
    () => this.stock() === 0 && (this.product()?.preorderLeft ?? 0) > 0,
  );
  protected readonly max = computed(() =>
    Math.min(
      this.store.catalog()?.shop.maxQuantity ?? 1,
      this.preorder() ? (this.product()?.preorderLeft ?? 0) : this.stock(),
    ),
  );
  /** Follows the stock down when others buy while the page is open. */
  protected readonly quantity = linkedSignal<number, number>({
    source: this.max,
    computation: (max, previous) =>
      Math.max(1, Math.min(max, previous?.value ?? Number(this.n() ?? 1))),
  });
  protected readonly choice = computed<Choice | null>(() => {
    const [product, variant] = [this.product(), this.variant()];
    return product && variant ? { product, variant, quantity: this.quantity() } : null;
  });
  protected readonly colors = computed(() => {
    const seen = new Map<string, Variant>();
    for (const variant of this.product()?.variants ?? []) {
      if (!seen.has(variant.colorName)) seen.set(variant.colorName, variant);
    }
    return [...seen.values()];
  });
  protected readonly sizes = computed(() =>
    (this.product()?.variants ?? []).filter(
      (variant) => variant.colorName === this.variant()?.colorName,
    ),
  );

  constructor() {
    this.checkout.problem.set('');
  }

  protected pickColor(colorName: string): void {
    const options = this.product()?.variants.filter((v) => v.colorName === colorName) ?? [];
    const sameSize = options.find((v) => v.size === this.variant()?.size);
    const pick = sameSize?.stock ? sameSize : (options.find((v) => v.stock > 0) ?? sameSize);
    this.variantId.set((pick ?? options[0])?.id ?? '');
  }

  protected async toForm(): Promise<void> {
    const queryParams = { v: this.variant()!.id, n: this.quantity() };
    // Rewrites this entry first, so "back" finds the same choice.
    await this.router.navigate([], { queryParams, replaceUrl: true });
    await this.router.navigate(['/b', this.slug(), this.productId(), 'livraison'], { queryParams });
  }

  protected async pay(): Promise<void> {
    const choice = this.choice();
    if (choice) await this.checkout.pay(choice);
  }

  protected toShop(): void {
    void this.router.navigate(['/b', this.slug()]);
  }
}
