import { Component, computed, effect, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Api } from '../core/api';
import { ago, choiceText, fcfa, phoneText, plural } from '../core/format';
import type { SellerOrder } from '../core/models';
import { SellerStore } from './seller.store';

const TYPING_MS = 200;

/**
 * Starts from the money, not from what customers say: she types what she sees in Wave or
 * Orange Money and gets the order it pays for. A false "J'ai payé" costs her nothing.
 */
@Component({
  selector: 'app-money-search',
  imports: [RouterLink],
  template: `
    <label class="field"
      ><h2>Argent reçu ?</h2>
      <input
        class="input"
        type="search"
        autocomplete="off"
        placeholder="Montant ou fin du numéro"
        [value]="text()"
        (input)="text.set($any($event.target).value)"
      />
    </label>
    @for (order of rows(); track order.id) {
      <article>
        <div class="between">
          <div>
            <strong>{{ order.customerName }}</strong>
            <div class="small">{{ phoneText(order.customerPhone) }}</div>
            <div class="tiny muted">{{ order.item.code }} {{ choiceText(order.item) }}</div>
          </div>
          <div class="side">
            <b class="display">{{ fcfa(order.amountDue) }}</b>
            <div class="tiny muted">
              {{ order.methodLabel }}, {{ ago(order.submittedAt ?? order.createdAt) }}
            </div>
            @if (order.paymentStatus === 'expired') {
              <div class="tiny">Réservation terminée</div>
            }
          </div>
        </div>
        <button
          type="button"
          class="btn"
          [attr.aria-label]="'Confirmer le paiement de ' + order.customerName"
          (click)="confirm(order)"
        >
          Confirmer
        </button>
      </article>
    }
    @if (!query()) {
      <div class="between small muted">
        <span>{{ announced() }}</span>
        <a routerLink="/vendeuse/commandes" [queryParams]="{ onglet: 'check' }">Voir</a>
      </div>
    } @else if (searched() && !rows().length) {
      <p role="status">Aucune commande ne correspond. Essayez la fin du numéro.</p>
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 14px;
    }
    .input {
      min-height: 60px;
      font-size: 20px;
      font-weight: 700;
    }
    article {
      display: flex;
      flex-direction: column;
      gap: 12px;
      padding: 14px;
      border-radius: 16px;
      background: var(--soft);
    }
    .side {
      text-align: right;
      white-space: nowrap;
    }
    .side b {
      font-size: 22px;
    }
  `,
})
export class MoneySearch {
  protected readonly store = inject(SellerStore);
  private readonly api = inject(Api);
  protected readonly ago = ago;
  protected readonly choiceText = choiceText;
  protected readonly fcfa = fcfa;
  protected readonly phoneText = phoneText;

  protected readonly text = signal('');
  protected readonly query = computed(() => {
    const text = this.text().trim();
    return text.length < 2 ? '' : text;
  });
  private readonly found = signal<SellerOrder[]>([]);
  protected readonly searched = signal(false);
  protected readonly rows = computed(() => {
    const answered = new Set(this.store.answered()?.orders.map((order) => order.id));
    return this.query() ? this.found().filter((order) => !answered.has(order.id)) : [];
  });
  /** A count and nothing more: anyone can say they paid. */
  protected readonly announced = computed(() => {
    const said = this.store.toCheck().filter((order) => order.paymentStatus === 'submitted').length;
    return said
      ? plural(said, 'paiement annoncé, pas encore reçu', 'paiements annoncés, pas encore reçus')
      : 'Aucun paiement annoncé';
  });

  constructor() {
    // Searches again when the orders change: the customer may order while she is typing.
    effect((onCleanup) => {
      const query = this.query();
      this.store.orders();
      if (!query) return this.found.set([]);
      let current = true;
      const timer = setTimeout(async () => {
        const path = `/seller/orders/search?q=${encodeURIComponent(query)}`;
        const orders = await this.api.get<SellerOrder[]>(path).catch(() => null);
        if (!current || !orders) return;
        this.found.set(orders);
        this.searched.set(true);
      }, TYPING_MS);
      onCleanup(() => {
        current = false;
        this.searched.set(false);
        clearTimeout(timer);
      });
    });
  }

  protected confirm(order: SellerOrder): void {
    this.store.answerSoon([order], true);
    this.text.set('');
  }
}
