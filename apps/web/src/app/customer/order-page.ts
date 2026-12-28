import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, DestroyRef, inject, input, signal } from '@angular/core';
import { Router } from '@angular/router';
import { Api, ApiError } from '../core/api';
import { clockTime, duration, fcfa, phoneText, plural, textOn, whatsappUrl } from '../core/format';
import type { CustomerOrder } from '../core/models';
import { liveUpdates } from '../core/live-updates';
import { Toast } from '../core/toast';
import { isInAppBrowser } from './in-app-browser';
import { rememberPaymentOpened, wasPaymentOpened } from './my-orders';
import { Icon, ItemLine, Logo, TopBar } from '../shared/ui';

type View =
  | 'pay_wave'
  | 'pay_manual'
  | 'checking'
  | 'not_found'
  | 'expired'
  | 'cancelled'
  | 'thanks'
  | 'tracking';

/** The whole life of an order at one address: payment, confirmation, then delivery. */
@Component({
  imports: [Icon, ItemLine, Logo, NgTemplateOutlet, TopBar],
  templateUrl: './order-page.html',
  styleUrl: './order-page.css',
  host: { '[style.--accent]': 'accent()', '[style.--on]': 'on()' },
})
export default class OrderPage {
  readonly token = input.required<string>();

  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly toast = inject(Toast);
  protected readonly fcfa = fcfa;
  protected readonly phoneText = phoneText;
  protected readonly whatsappUrl = whatsappUrl;

  protected readonly order = signal<CustomerOrder | null>(null);
  protected readonly error = signal('');
  protected readonly inApp = isInAppBrowser(navigator.userAgent);
  private readonly openedNow = signal(false);
  protected readonly opened = computed(() => this.openedNow() || wasPaymentOpened(this.token()));
  protected readonly copied = signal('');
  protected readonly busy = signal(false);
  private readonly showTracking = signal(false);
  /** Only someone who just paid sees the thank-you page. Later visits go to the tracking. */
  private readonly sawPayment = signal(false);
  private readonly secondsLeft = signal(0);
  private deadline = 0;

  protected readonly accent = computed(() => this.order()?.shop.accentColor ?? '#16181D');
  protected readonly on = computed(() => textOn(this.accent()));

  protected readonly view = computed<View | null>(() => {
    const order = this.order();
    if (!order) return null;
    switch (order.paymentStatus) {
      case 'pending':
        // A few seconds may pass before the server ends it: "J'ai payé" must stay possible.
        if (this.secondsLeft() <= 0 && order.payment?.provider !== 'manual') return 'expired';
        return order.payment?.provider === 'manual' ? 'pay_manual' : 'pay_wave';
      case 'submitted':
        return 'checking';
      case 'expired':
        return order.payment?.declared ? 'not_found' : 'expired';
      case 'cancelled':
      case 'refund_due':
      case 'refunded':
        return 'cancelled';
      case 'paid':
        return this.sawPayment() && !this.showTracking() ? 'thanks' : 'tracking';
    }
  });

  protected readonly clock = computed(() => {
    const seconds = Math.max(0, this.secondsLeft());
    return duration(seconds);
  });
  protected readonly firstName = computed(() => this.order()?.customerName.split(' ')[0] ?? '');
  protected readonly feeLabel = computed(() => {
    const order = this.order();
    return order?.method === 'delivery' ? `Livraison ${order.zoneName}` : 'Retrait à la boutique';
  });
  protected readonly feeText = computed(() => {
    const order = this.order();
    if (!order?.deliveryFee) return 'Gratuit';
    const later = order.feeMode === 'on_delivery' ? ' à la livraison' : '';
    return fcfa(order.deliveryFee) + later;
  });
  protected readonly delay = computed(() => {
    const days = this.order()?.preorderDays;
    if (days) return `Sous ${plural(days, 'jour', 'jours')}`;
    return this.order()?.method === 'pickup'
      ? 'La boutique vous prévient'
      : 'La boutique vous appelle';
  });
  protected readonly cancelledTitle = computed(() => {
    const status = this.order()?.paymentStatus;
    if (status === 'refunded') return 'Commande annulée, vous êtes remboursée.';
    if (status === 'refund_due') return 'Commande annulée, la boutique doit vous rembourser.';
    return 'Votre commande est annulée.';
  });
  protected readonly trackingTitle = computed(() => {
    const order = this.order();
    const pickup = order?.method === 'pickup';
    switch (order?.fulfillmentStatus) {
      case 'prepared':
        return pickup ? 'Votre commande vous attend à la boutique.' : 'Votre commande est prête.';
      case 'on_the_way':
        return 'Votre commande est en route.';
      case 'delivered':
        return pickup ? 'Votre commande est retirée.' : 'Votre commande est livrée.';
      case 'awaiting_stock':
        return 'Votre précommande est payée.';
      default:
        return 'Votre commande est payée.';
    }
  });
  protected readonly steps = computed(() => {
    const order = this.order();
    if (!order) return [];
    const pickup = order.method === 'pickup';
    return [
      { label: 'Payée', at: order.paidAt },
      { label: 'Préparée', at: order.preparedAt },
      ...(pickup ? [] : [{ label: 'En route', at: order.departedAt }]),
      { label: pickup ? 'Retirée' : 'Livrée', at: order.deliveredAt },
    ].map((step) => ({ ...step, time: clockTime(step.at) }));
  });
  protected readonly promised = computed(() => {
    const date = this.order()?.promisedAt;
    return date
      ? new Date(date).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })
      : '';
  });

  constructor() {
    liveUpdates({ follow: () => `order=${this.token()}`, refresh: () => this.load() });
    const timer = setInterval(() => this.tick(), 500);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }

  protected paymentOpened(): void {
    rememberPaymentOpened(this.token());
    // After the tap: replacing the link during it could stop the app from opening.
    setTimeout(() => this.openedNow.set(true), 1000);
  }

  protected declarePaid(): Promise<void> {
    return this.act(() => this.api.post<CustomerOrder>(`/orders/${this.token()}/paid`));
  }

  protected cancel(): Promise<void> {
    return this.act(() => this.api.post<CustomerOrder>(`/orders/${this.token()}/cancel`));
  }

  protected cancelPaid(): Promise<void> {
    if (!confirm('Annuler cette commande et être remboursée ?')) return Promise.resolve();
    return this.cancel();
  }

  protected async copy(value: string | number): Promise<void> {
    try {
      await navigator.clipboard.writeText(String(value));
      this.copied.set(String(value));
    } catch {
      this.toast.show('Impossible de copier sur ce téléphone.');
    }
  }

  protected localNumber(number: string): string {
    return number.replace(/^\+221/, '');
  }

  protected saveLandmark(landmark: string): Promise<void> {
    return this.act(() =>
      this.api.put<CustomerOrder>(`/orders/${this.token()}/landmark`, { landmark }),
    );
  }

  protected track(): void {
    this.showTracking.set(true);
  }

  protected toShop(): void {
    const slug = this.order()?.shop.slug;
    if (slug) void this.router.navigate(['/b', slug]);
  }

  private async act(send: () => Promise<CustomerOrder>): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    await this.toast.attempt(async () => this.apply(await send()));
    this.busy.set(false);
  }

  private async load(): Promise<void> {
    try {
      this.apply(await this.api.get<CustomerOrder>(`/orders/${this.token()}`));
      this.error.set('');
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      if (!this.order()) this.error.set(error.message);
    }
  }

  private apply(order: CustomerOrder): void {
    if (order.paymentStatus === 'pending' || order.paymentStatus === 'submitted') {
      this.sawPayment.set(true);
    }
    this.deadline = Date.now() + order.holdSecondsLeft * 1000;
    this.order.set(order);
    this.tick();
  }

  private tick(): void {
    this.secondsLeft.set(Math.ceil((this.deadline - Date.now()) / 1000));
  }
}
