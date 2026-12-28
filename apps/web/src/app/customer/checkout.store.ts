import { computed, inject, Injectable, signal } from '@angular/core';
import { Router } from '@angular/router';
import { Api, ApiError } from '../core/api';
import { fcfa } from '../core/format';
import { newId } from '../core/new-id';
import type { CatalogProduct, Variant } from '../core/models';
import { CatalogStore } from './catalog.store';
import { myDetails, type MyDetails, rememberDetails, rememberOrder } from './my-orders';

export const PICKUP = 'pickup';

export interface Choice {
  product: CatalogProduct;
  variant: Variant;
  quantity: number;
}

/** Who is buying, where to deliver and how to pay. Asked once, then remembered on the phone. */
@Injectable()
export class CheckoutStore {
  private readonly catalogStore = inject(CatalogStore);
  private readonly api = inject(Api);
  private readonly router = inject(Router);

  readonly details = signal(myDetails());
  readonly sending = signal(false);
  readonly problem = signal('');
  /** Only the shop can help then. */
  readonly blocked = signal(false);
  /** One id per attempt: a repeated tap or a retry after a network cut cannot order twice. */
  private requestId = newId();

  private readonly catalog = this.catalogStore.catalog;
  readonly place = computed(() => {
    const { place } = this.details();
    if (place === PICKUP) return this.catalog()?.shop.pickupEnabled ? PICKUP : '';
    // A zone remembered from another shop does not exist here.
    return this.zones().some((zone) => zone.id === place) ? place : '';
  });
  readonly zones = computed(() => this.catalog()?.zones ?? []);
  readonly zone = computed(() => this.zones().find((zone) => zone.id === this.place()));
  /** Known customers skip the form. */
  readonly known = computed(() => {
    const { name, phone } = this.details();
    return !!name && !!phone && !!this.place();
  });
  readonly methods = computed(() => this.catalog()?.shop.paymentMethods ?? []);
  readonly method = computed(
    () => this.methods().find(({ kind }) => kind === this.details().method) ?? this.methods()[0],
  );

  private readonly feeNow = computed(() => this.catalog()?.shop.feeMode === 'with_order');
  readonly feeLabel = computed(() =>
    this.zone() ? `Livraison ${this.zone()!.name}` : 'Retrait à la boutique',
  );
  readonly feeText = computed(() => {
    const fee = this.zone()?.fee ?? 0;
    if (!fee) return 'Gratuit';
    return this.feeNow() ? fcfa(fee) : `${fcfa(fee)} à la livraison`;
  });

  due({ product, quantity }: Choice): number {
    return product.price * quantity + (this.feeNow() ? (this.zone()?.fee ?? 0) : 0);
  }

  set(change: Partial<MyDetails>): void {
    this.details.update((details) => ({ ...details, ...change }));
  }

  async pay(choice: Choice): Promise<void> {
    const shop = this.catalog()?.shop;
    if (!shop || this.sending()) return;
    this.sending.set(true);
    this.problem.set('');
    const { name, phone } = this.details();
    try {
      const { token } = await this.api.post<{ token: string }>('/orders', {
        requestId: this.requestId,
        shopSlug: shop.slug,
        variantId: choice.variant.id,
        quantity: choice.quantity,
        preorder: choice.variant.stock === 0,
        expectedAmount: this.due(choice),
        customerName: name,
        customerPhone: phone,
        ...(this.zone() && { zoneId: this.zone()!.id }),
        paymentMethod: this.method()?.kind,
      });
      this.requestId = newId();
      rememberDetails(this.details());
      rememberOrder({ token, slug: shop.slug, name: choice.product.name });
      await this.router.navigate(['/c', token]);
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      this.problem.set(error.message);
      this.blocked.set(error.code === 'BLOCKED');
      // Refused for sure: the next try is a new order. On a network cut the id is kept.
      if (error.status !== 0 && error.status < 500) this.requestId = newId();
      await this.catalogStore.refresh(shop.slug);
    } finally {
      this.sending.set(false);
    }
  }
}
