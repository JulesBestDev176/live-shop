import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Api } from '../core/api';
import { ago, clockTime, fcfa, plural } from '../core/format';
import { poll } from '../core/poll';
import { Toast } from '../core/toast';

export interface RefundDue {
  orderId: string;
  number: number;
  shopName: string;
  amount: number;
  late: boolean;
}
interface Overview {
  lives: {
    shopName: string;
    startedAt: string;
    productCode: string | null;
    productName: string | null;
    holds: number;
    orders: number;
    revenue: number;
  }[];
  refunds: RefundDue[];
  rejectedKeys: { id: string; name: string; rejectedAt: string }[];
  pendingShops: { count: number; oldest: string | null };
}

@Component({
  imports: [RouterLink],
  template: `
    @if (data(); as data) {
      <div class="page">
        <h1>
          {{ plural(data.lives.length, 'live', 'lives') }} en cours,
          {{ plural(totals().orders, 'commande payée', 'commandes payées') }},
          {{ fcfa(totals().revenue) }} encaissés
        </h1>
        <section>
          <h2>À traiter</h2>
          @for (shop of data.rejectedKeys; track shop.id) {
            <div class="task">
              <div>
                <strong>Clé Wave refusée chez {{ shop.name }}</strong
                ><br /><span class="muted"
                  >La confirmation automatique est arrêtée depuis
                  {{ clockTime(shop.rejectedAt) }}.</span
                >
              </div>
              <a class="btn quiet slim" routerLink="/admin/vendeuses">Voir les boutiques</a>
            </div>
          }
          @for (refund of data.refunds; track refund.orderId) {
            <div class="task">
              <div>
                <strong>{{
                  refund.late
                    ? 'Paiement reçu après la réservation'
                    : 'Commande annulée, à rembourser'
                }}</strong><br /><span class="muted"
                  >{{ refund.shopName }}, {{ fcfa(refund.amount) }} à rembourser.</span
                >
              </div>
              <a class="btn quiet slim" routerLink="/admin/paiements">Voir le paiement</a>
            </div>
          }
          @if (data.pendingShops.count) {
            <div class="task">
              <div>
                <strong
                  >{{
                    plural(data.pendingShops.count, 'boutique attend', 'boutiques attendent')
                  }}
                  une validation</strong
                ><br /><span class="muted"
                  >Plus ancienne demande : {{ ago(data.pendingShops.oldest!) }}.</span
                >
              </div>
              <a class="btn quiet slim" routerLink="/admin/vendeuses">Examiner</a>
            </div>
          }
          @if (!data.rejectedKeys.length && !data.refunds.length && data.pendingShops.count === 0) {
            <p class="muted">Rien à traiter.</p>
          }
        </section>
        <section>
          <h2>Lives en cours</h2>
          <div class="scroll">
            <table>
              <thead>
                <tr>
                  <th scope="col">Boutique</th>
                  <th scope="col">Depuis</th>
                  <th scope="col">Article montré</th>
                  <th scope="col" class="n">Réservations</th>
                  <th scope="col" class="n">Commandes</th>
                  <th scope="col" class="n">Encaissé</th>
                </tr>
              </thead>
              <tbody>
                @for (live of data.lives; track live.shopName + live.startedAt) {
                  <tr>
                    <th scope="row">{{ live.shopName }}</th>
                    <td>{{ ago(live.startedAt) }}</td>
                    <td>{{ live.productCode }} {{ live.productName }}</td>
                    <td class="n">{{ live.holds }}</td>
                    <td class="n">{{ live.orders }}</td>
                    <td class="n">{{ fcfa(live.revenue) }}</td>
                  </tr>
                } @empty {
                  <tr>
                    <td colspan="6" class="muted">Aucun live en ce moment.</td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
        </section>
      </div>
    }
  `,
})
export class OverviewPage {
  private readonly api = inject(Api);
  private readonly toast = inject(Toast);
  protected readonly fcfa = fcfa;
  protected readonly ago = ago;
  protected readonly clockTime = clockTime;
  protected readonly plural = plural;
  protected readonly data = signal<Overview | null>(null);
  protected readonly totals = computed(() =>
    (this.data()?.lives ?? []).reduce(
      (sum, live) => ({ orders: sum.orders + live.orders, revenue: sum.revenue + live.revenue }),
      { orders: 0, revenue: 0 },
    ),
  );

  constructor() {
    poll(10_000, () =>
      this.toast.attempt(async () => this.data.set(await this.api.get('/admin/overview'))),
    );
  }
}
