import { computed, DestroyRef, inject, Injectable, signal } from '@angular/core';
import { Api, ApiError } from '../core/api';
import type {
  LiveSummary,
  SellerNotification,
  SellerOrder,
  SellerProduct,
  SellerShop,
  Zone,
} from '../core/models';
import { SessionStore } from '../core/session.store';
import { Toast } from '../core/toast';

const UNDO_MS = 5000;

export interface Answer {
  orders: SellerOrder[];
  received: boolean;
  sent?: boolean;
}

/** Data shared by the seller's pages. Refreshed in the background while a page is open. */
@Injectable()
export class SellerStore {
  private readonly api = inject(Api);
  private readonly session = inject(SessionStore);
  private readonly toast = inject(Toast);

  readonly shop = signal<SellerShop | null>(null);
  readonly products = signal<SellerProduct[]>([]);
  readonly orders = signal<SellerOrder[]>([]);
  readonly live = signal<LiveSummary | null>(null);
  readonly notifications = signal<SellerNotification[]>([]);
  readonly loaded = signal(false);
  readonly offline = signal(false);

  readonly isHelper = signal(false);

  /** What the seller just answered, not sent yet so that she can undo it. */
  readonly answered = signal<Answer | null>(null);
  /** Those who say they paid first, and among them the customers the shop already knows. */
  readonly toCheck = computed(() => {
    const hidden = new Set(this.answered()?.orders.map((order) => order.id));
    const rank = (order: SellerOrder) =>
      (order.paymentStatus === 'submitted' ? 0 : 2) + (order.known ? 0 : 1);
    return this.orders()
      .filter(
        (o) =>
          (o.paymentStatus === 'submitted' || o.paymentStatus === 'pending') && !hidden.has(o.id),
      )
      .sort((a, b) => rank(a) - rank(b));
  });
  private answerTimer?: ReturnType<typeof setTimeout>;

  constructor() {
    const leave = () => {
      if (document.hidden) void this.sendAnswer();
    };
    document.addEventListener('visibilitychange', leave);
    inject(DestroyRef).onDestroy(() => {
      document.removeEventListener('visibilitychange', leave);
      void this.sendAnswer();
    });
    void this.session.load().then((account) => this.isHelper.set(!!account?.isHelper));
  }

  /** Waits a few seconds: a wrong tap in the middle of a live must not cost anything. */
  answerSoon(orders: SellerOrder[], received: boolean): void {
    void this.sendAnswer();
    this.answered.set({ orders, received });
    this.answerTimer = setTimeout(() => void this.sendAnswer(), UNDO_MS);
  }

  undoAnswer(): void {
    clearTimeout(this.answerTimer);
    this.answered.set(null);
  }

  private async sendAnswer(): Promise<void> {
    clearTimeout(this.answerTimer);
    const answer = this.answered();
    if (!answer || answer.sent) return;
    // Stays hidden until the list is up to date, so the row does not flash back.
    this.answered.set({ ...answer, sent: true });
    const orderIds = answer.orders.map((order) => order.id);
    await this.toast.attempt(() =>
      this.api.post('/seller/orders/payments', { orderIds, received: answer.received }),
    );
    await this.refresh();
    this.answered.update((current) => (current?.orders === answer.orders ? null : current));
  }

  /** What moves during a live. */
  async refresh(): Promise<void> {
    try {
      const [live, orders, notifications, products, shop] = await Promise.all([
        this.api.get<LiveSummary | null>('/seller/live'),
        this.api.get<SellerOrder[]>('/seller/orders'),
        this.api.get<SellerNotification[]>('/seller/notifications'),
        this.api.get<SellerProduct[]>('/seller/products'),
        this.api.get<SellerShop>('/seller/shop'),
      ]);
      this.live.set(live);
      this.orders.set(orders);
      this.notifications.set(notifications);
      this.products.set(products);
      this.shop.set(shop);
      this.loaded.set(true);
      this.offline.set(false);
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      if (error.status === 401) await this.session.expired();
      else this.offline.set(true);
    }
  }

  async updateShop(changes: object): Promise<void> {
    this.shop.set(await this.api.patch<SellerShop>('/seller/shop', changes));
  }

  zones(): Promise<Zone[]> {
    return this.api.get<Zone[]>('/seller/shop/zones');
  }
}
