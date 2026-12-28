import { Component, computed, inject, input, linkedSignal, signal } from '@angular/core';
import { Api } from '../core/api';
import {
  choiceText,
  clockTime,
  duration,
  fcfa,
  phoneText,
  plural,
  whatsappUrl,
} from '../core/format';
import type { SellerOrder } from '../core/models';
import { Toast } from '../core/toast';
import { Icon, Photo } from '../shared/ui';
import { SellerStore } from './seller.store';

type Tab = 'check' | 'todo' | 'road' | 'preorder' | 'refund' | 'done';
type Step = 'stock_arrived' | 'prepare' | 'depart' | 'deliver';

function tabOf(order: SellerOrder): Tab | null {
  if (order.paymentStatus === 'submitted' || order.paymentStatus === 'pending') return 'check';
  if (order.paymentStatus === 'refund_due') return 'refund';
  if (order.paymentStatus !== 'paid') return null;
  switch (order.fulfillmentStatus) {
    case 'to_prepare':
    case 'prepared':
      return 'todo';
    case 'on_the_way':
      return 'road';
    case 'awaiting_stock':
      return 'preorder';
    case 'delivered':
      return 'done';
    default:
      return null;
  }
}

const sum = (orders: SellerOrder[]) => orders.reduce((total, order) => total + order.amountDue, 0);

@Component({
  imports: [Icon, Photo],
  templateUrl: './orders-page.html',
  styleUrl: './orders-page.css',
})
export class OrdersPage {
  readonly onglet = input<string>();

  protected readonly store = inject(SellerStore);
  private readonly api = inject(Api);
  private readonly toast = inject(Toast);
  protected readonly fcfa = fcfa;
  protected readonly clockTime = clockTime;
  protected readonly choiceText = choiceText;
  protected readonly duration = duration;
  protected readonly plural = plural;
  protected readonly phoneText = phoneText;
  protected isPicked(order: SellerOrder): boolean {
    return this.picked().has(order.id);
  }
  protected readonly whatsappUrl = whatsappUrl;

  protected readonly tab = linkedSignal<Tab>(() => (this.onglet() as Tab | undefined) ?? 'check');
  protected readonly busy = signal(false);
  protected readonly opened = signal<SellerOrder | null>(null);

  private readonly picked = signal<ReadonlySet<string>>(new Set());
  /** Only those still waiting: another phone may have answered some of them. */
  protected readonly selected = computed(() =>
    this.store.toCheck().filter((order) => this.picked().has(order.id)),
  );
  protected readonly selectedTotal = computed(() => sum(this.selected()));
  /** One list per service, because the seller compares it with that app. */
  protected readonly checkGroups = computed(() =>
    [...Map.groupBy(this.store.toCheck(), (order) => order.methodLabel)].map(([label, orders]) => ({
      label,
      orders,
      total: sum(orders),
    })),
  );

  private readonly byTab = computed(() => Map.groupBy(this.store.orders(), tabOf));
  protected readonly tabs = computed(() => {
    const count = (tab: Tab) =>
      tab === 'check' ? this.store.toCheck().length : (this.byTab().get(tab)?.length ?? 0);
    const list: [Tab, string][] = [
      ['check', 'À vérifier'],
      ['todo', 'À livrer'],
      ['road', 'En route'],
      ['preorder', 'Sur commande'],
      ...(count('refund') ? ([['refund', 'À rembourser']] as [Tab, string][]) : []),
      ['done', 'Livrées'],
    ];
    return list.map(([id, label]) => ({ id, label: `${label} ${count(id)}` }));
  });
  protected readonly current = computed(() => this.byTab().get(this.tab()) ?? []);
  /** By neighbourhood: this is how the seller goes out. */
  protected readonly groups = computed(() =>
    [...Map.groupBy(this.current(), (order) => order.zoneName)].map(([zone, orders]) => ({
      zone,
      orders,
      pickup: orders[0]!.method === 'pickup',
    })),
  );

  protected step(orders: SellerOrder[], step: Step): Promise<boolean> {
    return this.run(() =>
      this.api.post('/seller/orders/step', { orderIds: orders.map((order) => order.id), step }),
    );
  }

  protected toggle(order: SellerOrder): void {
    this.picked.update((picked) => {
      const next = new Set(picked);
      if (!next.delete(order.id)) next.add(order.id);
      return next;
    });
  }

  protected toggleAll(orders: SellerOrder[]): void {
    const all = orders.every((order) => this.picked().has(order.id));
    this.picked.update((picked) => {
      const next = new Set(picked);
      for (const { id } of orders) {
        if (all) next.delete(id);
        else next.add(id);
      }
      return next;
    });
  }

  protected answer(received: boolean): void {
    this.store.answerSoon(this.selected(), received);
    this.picked.set(new Set());
  }

  protected async cancel(order: SellerOrder): Promise<void> {
    if (!confirm(`Annuler et rembourser ${fcfa(order.amountDue)} à ${order.customerName} ?`))
      return;
    if (await this.run(() => this.api.post(`/seller/orders/${order.id}/cancel`))) {
      this.opened.set(null);
    }
  }

  protected refunded(order: SellerOrder): Promise<boolean> {
    return this.run(() => this.api.post(`/seller/orders/${order.id}/refunded`));
  }

  protected retryRefund(order: SellerOrder): Promise<boolean> {
    return this.run(() => this.api.post(`/seller/orders/${order.id}/refund`));
  }

  private async run(action: () => Promise<unknown>): Promise<boolean> {
    if (this.busy()) return false;
    this.busy.set(true);
    const done = await this.toast.attempt(action);
    await this.store.refresh();
    this.busy.set(false);
    return done;
  }
}
