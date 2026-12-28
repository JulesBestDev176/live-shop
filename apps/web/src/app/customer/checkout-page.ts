import { Component, computed, inject, input } from '@angular/core';
import { Router } from '@angular/router';
import { fcfa } from '../core/format';
import { ItemLine, TopBar } from '../shared/ui';
import { CatalogStore } from './catalog.store';
import { type Choice, CheckoutStore, PICKUP } from './checkout.store';
import { MethodPicker } from './method-picker';
import { OrderProblem } from './order-problem';

@Component({
  imports: [OrderProblem, ItemLine, MethodPicker, TopBar],
  template: `
    @if (store.catalog(); as catalog) {
      <app-top-bar title="Commander" [shop]="catalog.shop" (back)="toArticle()" />
      @if (choice(); as choice) {
        <form class="body" id="checkout" (submit)="pay($event, choice)">
          <app-item-line [item]="item()!" />
          <div class="rule"></div>
          <h1>Où vous livrer ?</h1>
          <label class="field"
            >Votre téléphone, celui avec lequel vous payez
            <input
              class="input"
              type="tel"
              autocomplete="tel"
              required
              [value]="checkout.details().phone"
              (input)="checkout.set({ phone: $any($event.target).value })"
            />
          </label>
          <label class="field"
            >Votre prénom
            <input
              class="input"
              autocomplete="given-name"
              required
              maxlength="60"
              [value]="checkout.details().name"
              (input)="checkout.set({ name: $any($event.target).value })"
            />
          </label>
          <label class="field"
            >Quartier
            <select
              class="input"
              required
              (change)="checkout.set({ place: $any($event.target).value })"
            >
              <option value="" disabled [selected]="!checkout.place()">Choisissez</option>
              @for (zone of catalog.zones; track zone.id) {
                <option [value]="zone.id" [selected]="checkout.place() === zone.id">
                  {{ zone.name }} ({{ zone.fee ? fcfa(zone.fee) : 'gratuit' }})
                </option>
              }
              @if (catalog.shop.pickupEnabled) {
                <option [value]="PICKUP" [selected]="checkout.place() === PICKUP">
                  Retrait à la boutique (gratuit)
                </option>
              }
            </select>
          </label>
          @if (checkout.methods().length > 1) {
            <div class="stack">
              <strong class="small">Payer avec</strong>
              <app-method-picker />
            </div>
          }
          <p class="small muted">À remplir une seule fois. Ensuite, vous payez directement.</p>
          <app-order-problem />
        </form>
        <div class="actions">
          @if (checkout.place()) {
            <div class="between small">
              <span class="muted">{{ checkout.feeLabel() }}</span><strong>{{
                checkout.feeText()
              }}</strong>
            </div>
          }
          <button class="btn" type="submit" form="checkout" [disabled]="checkout.sending()">
            Payer {{ fcfa(checkout.due(choice)) }} avec {{ checkout.method()?.label }}
          </button>
        </div>
      } @else {
        <div class="body">
          <h1>Cet article n’est plus disponible.</h1>
          <button type="button" class="btn" (click)="toArticle()">Retour à l’article</button>
        </div>
      }
    }
  `,
  styles: `
    :host {
      display: contents;
    }
    h1 {
      font-size: 24px;
    }
  `,
})
export class CheckoutPage {
  readonly slug = input.required<string>();
  readonly productId = input.required<string>();
  readonly v = input<string>();
  readonly n = input<string>();

  protected readonly store = inject(CatalogStore);
  protected readonly checkout = inject(CheckoutStore);
  private readonly router = inject(Router);
  protected readonly fcfa = fcfa;
  protected readonly PICKUP = PICKUP;

  protected readonly choice = computed<Choice | null>(() => {
    const product = this.store.catalog()?.products.find((p) => p.id === this.productId());
    const variant = product?.variants.find((option) => option.id === this.v());
    const quantity = Math.max(1, Math.floor(Number(this.n())) || 1);
    return product && variant ? { product, variant, quantity } : null;
  });
  protected readonly item = computed(() => {
    const choice = this.choice();
    if (!choice) return null;
    const { product, variant, quantity } = choice;
    return {
      name: product.name,
      photoUrl: product.photoUrl,
      colorName: variant.colorName,
      size: variant.size,
      quantity,
      unitPrice: product.price,
      preorder: variant.stock === 0,
    };
  });

  constructor() {
    this.checkout.problem.set('');
  }

  protected pay(event: Event, choice: Choice): Promise<void> {
    event.preventDefault();
    return this.checkout.pay(choice);
  }

  protected toArticle(): void {
    void this.router.navigate(['/b', this.slug(), this.productId()], {
      queryParams: { v: this.v(), n: this.n() },
    });
  }
}
