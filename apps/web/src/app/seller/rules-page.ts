import { Component, computed, inject, linkedSignal, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { digits } from '../core/format';
import type { CancelPolicy, ShopRule } from '../core/models';
import { Toast } from '../core/toast';
import { Icon, Segmented, Switch } from '../shared/ui';
import { PageTitle } from './page-title';
import { SellerStore } from './seller.store';

const RULES: [key: ShopRule, label: string, unit: string][] = [
  ['hold_minutes', 'Temps pour payer', 'minutes'],
  ['answer_hours', 'Annuler sans argent reçu après', 'heures'],
  ['preorder_days', 'Délai de précommande', 'jours'],
  ['max_quantity', 'Articles par commande', 'au plus'],
  ['delivery_reminder_days', 'Me relancer si non livrée après', 'jours'],
  ['block_after', 'Bloquer un numéro après', 'faux paiements'],
];

@Component({
  imports: [Icon, PageTitle, RouterLink, Segmented, Switch],
  template: `
    <app-page-title title="Règles de vente" back="/vendeuse/boutique" />
    <div class="body">
      <div>
        @for (rule of RULES; track rule[0]) {
          <label class="between listed">
            <strong>{{ rule[1] }}</strong>
            <span class="row">
              <input
                class="input compact"
                inputmode="numeric"
                [value]="values()[rule[0]] || ''"
                (input)="set(rule[0], $any($event.target).value)"
              />
              <span class="unit muted">{{ rule[2] }}</span>
            </span>
          </label>
        }
        <div class="stack listed">
          <strong>La cliente peut annuler</strong>
          <app-segmented [(value)]="cancelPolicy" [options]="policies" />
        </div>
        <div class="between listed">
          <div>
            <strong>Accepter un paiement en retard</strong>
            <div class="tiny muted">S’il reste du stock. Sinon, la cliente est remboursée.</div>
          </div>
          <app-switch label="Accepter un paiement en retard" [(on)]="acceptLate" />
        </div>
      </div>
      <a class="between listed" routerLink="/vendeuse/boutique/bloques">
        <strong>Numéros bloqués</strong><app-icon name="next" />
      </a>
      <p class="tiny muted">
        Une commande annulée sans argent reçu peut encore être confirmée si l’argent arrive. Un
        article peut avoir son propre délai de précommande. Un changement ne touche pas les
        commandes déjà passées.
      </p>
    </div>
    <div class="actions">
      <button type="button" class="btn" [disabled]="busy()" (click)="save()">Enregistrer</button>
    </div>
  `,
  styles: `
    label .input {
      width: 84px;
      text-align: center;
      font-weight: 700;
    }
    .unit {
      width: 76px;
    }
  `,
})
export class RulesPage {
  private readonly store = inject(SellerStore);
  private readonly router = inject(Router);
  private readonly toast = inject(Toast);

  protected readonly policies: [CancelPolicy, string][] = [
    ['never', 'Jamais'],
    ['before_preparation', 'Avant préparation'],
    ['before_departure', 'Avant départ'],
  ];
  protected readonly RULES = RULES;
  /** Rebuilt only when the saved values change, so a refresh keeps what is being typed. */
  protected readonly values = linkedSignal(() => this.savedRules());
  private readonly savedRules = computed(() => this.store.shop()!.settings, {
    equal: (a, b) => RULES.every(([key]) => a[key] === b[key]),
  });
  private readonly savedPolicy = computed(() => this.store.shop()!.cancelPolicy);
  private readonly savedLate = computed(() => this.store.shop()!.acceptLatePayment);
  protected readonly cancelPolicy = linkedSignal<CancelPolicy>(() => this.savedPolicy());
  protected readonly acceptLate = linkedSignal(() => this.savedLate());
  protected readonly busy = signal(false);

  protected set(key: ShopRule, text: string): void {
    this.values.update((values) => ({ ...values, [key]: digits(text) }));
  }

  protected async save(): Promise<void> {
    this.busy.set(true);
    const done = await this.toast.attempt(() =>
      this.store.updateShop({
        settings: this.values(),
        cancelPolicy: this.cancelPolicy(),
        acceptLatePayment: this.acceptLate(),
      }),
    );
    this.busy.set(false);
    if (done) await this.router.navigateByUrl('/vendeuse/boutique');
  }
}
