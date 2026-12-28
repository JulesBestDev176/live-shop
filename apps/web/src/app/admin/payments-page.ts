import { Component, inject, signal } from '@angular/core';
import { Api } from '../core/api';
import { fcfa } from '../core/format';
import type { PaymentStatus } from '../core/models';
import { poll } from '../core/poll';
import { Toast } from '../core/toast';
import type { RefundDue } from './overview-page';

interface AdminPayments {
  refunds: RefundDue[];
  payments: {
    orderId: string;
    number: number;
    createdAt: string;
    shopName: string;
    customerPhone: string;
    amount: number;
    status: PaymentStatus;
    method: string | null;
  }[];
}

const STATUS: Record<PaymentStatus, { label: string; style: string }> = {
  pending: { label: 'En attente', style: 'plain' },
  submitted: { label: 'À vérifier', style: 'todo' },
  paid: { label: 'Payé', style: '' },
  expired: { label: 'Non payé, expiré', style: 'plain' },
  cancelled: { label: 'Annulé', style: 'plain' },
  refund_due: { label: 'À rembourser', style: 'todo' },
  refunded: { label: 'Remboursé', style: 'dark' },
};

@Component({
  template: `<div class="page">
    <h1>Paiements</h1>
    <p class="muted">
      L’argent va directement de la cliente à la vendeuse, qui confirme l’avoir reçu.
    </p>
    @if (data()?.refunds?.length) {
      <section>
        <h2>À rembourser par la vendeuse</h2>
        @for (refund of data()!.refunds; track refund.orderId) {
          <div class="task">
            <div>
              <strong>{{
                refund.late ? 'Payé après la réservation' : 'Commande annulée après paiement'
              }}</strong><br /><span class="muted"
                >{{ refund.shopName }}, commande nº {{ refund.number }},
                {{ fcfa(refund.amount) }}.</span
              >
            </div>
            <button type="button" class="btn quiet slim" (click)="remind(refund)">
              Relancer la vendeuse
            </button>
          </div>
        }
      </section>
    }
    <section>
      <h2>Derniers paiements</h2>
      <div class="scroll">
        <table>
          <thead>
            <tr>
              <th scope="col">Commande</th>
              <th scope="col">Date</th>
              <th scope="col">Boutique</th>
              <th scope="col">Cliente</th>
              <th scope="col">Moyen</th>
              <th scope="col" class="n">Montant</th>
              <th scope="col">État</th>
            </tr>
          </thead>
          <tbody>
            @for (payment of data()?.payments; track payment.orderId) {
              <tr>
                <th scope="row">nº {{ payment.number }}</th>
                <td>{{ when(payment.createdAt) }}</td>
                <td>{{ payment.shopName }}</td>
                <td>{{ payment.customerPhone }}</td>
                <td>{{ payment.method }}</td>
                <td class="n">{{ fcfa(payment.amount) }}</td>
                <td>
                  <span class="tag" [class]="STATUS[payment.status].style">{{
                    STATUS[payment.status].label
                  }}</span>
                </td>
              </tr>
            } @empty {
              <tr>
                <td colspan="7" class="muted">Aucun paiement pour le moment.</td>
              </tr>
            }
          </tbody>
        </table>
      </div>
    </section>
  </div>`,
})
export class AdminPaymentsPage {
  private readonly api = inject(Api);
  private readonly toast = inject(Toast);
  protected readonly STATUS = STATUS;
  protected readonly fcfa = fcfa;
  protected readonly data = signal<AdminPayments | null>(null);

  constructor() {
    poll(10_000, () =>
      this.toast.attempt(async () => this.data.set(await this.api.get('/admin/payments'))),
    );
  }

  protected when(date: string): string {
    return new Date(date).toLocaleString('fr-FR', {
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  }

  protected async remind(refund: RefundDue): Promise<void> {
    const done = await this.toast.attempt(() =>
      this.api.post(`/admin/refunds/${refund.orderId}/remind`),
    );
    if (done) this.toast.show(`${refund.shopName} est relancée.`);
  }
}
