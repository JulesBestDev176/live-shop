import { Component, computed, inject } from '@angular/core';
import { whatsappUrl } from '../core/format';
import { CatalogStore } from './catalog.store';
import { CheckoutStore } from './checkout.store';

/** Why the last order was refused. */
@Component({
  selector: 'app-order-problem',
  template: `@if (checkout.problem(); as message) {
    <div class="note warn stack" role="alert">
      <span>{{ message }}</span>
      @if (checkout.blocked()) {
        <a class="btn quiet" target="_blank" rel="noopener" [href]="contact()"
          >Écrire à la boutique</a
        >
      }
    </div>
  }`,
})
export class OrderProblem {
  protected readonly checkout = inject(CheckoutStore);
  private readonly catalogStore = inject(CatalogStore);
  protected readonly contact = computed(() =>
    whatsappUrl(this.catalogStore.catalog()?.shop.contactPhone ?? ''),
  );
}
