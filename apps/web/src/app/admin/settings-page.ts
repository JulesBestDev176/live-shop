import { Component, computed, inject, type OnInit, signal } from '@angular/core';
import { Api } from '../core/api';
import { digits } from '../core/format';
import { Toast } from '../core/toast';
import { Switch } from '../shared/ui';

type Settings = Record<string, number>;

const DEFAULTS: [key: string, label: string, unit: string][] = [
  ['hold_minutes', 'Temps pour payer', 'minutes'],
  ['answer_hours', 'Annuler sans argent reçu', 'heures'],
  ['preorder_days', 'Délai de précommande', 'jours'],
  ['delivery_reminder_days', 'Relance si non livrée', 'jours'],
  ['block_after', 'Bloquer un numéro après', 'faux paiements'],
  ['delivery_fee', 'Frais de livraison', 'F CFA'],
];
const PLATFORM: [key: string, label: string, unit: string][] = [
  ['keep_expired_days', 'Réservations expirées', 'jours'],
  ['keep_unsold_photo_days', 'Photos jamais vendues', 'jours'],
  ['keep_customer_months', 'Infos des clientes', 'mois'],
  ['keep_order_years', 'Commandes', 'ans'],
];
const PROTECTION: [key: string, label: string, unit: string][] = [
  ['open_orders_per_network', 'En attente par connexion', 'commandes par boutique'],
];
const SWITCHES: [key: string, label: string, text: string][] = [
  [
    'require_approval',
    'Valider chaque nouvelle vendeuse',
    'Elle ne peut pas lancer de live avant votre accord.',
  ],
  ['allow_wave', 'Wave', 'Lien, QR code ou numéro de la vendeuse.'],
  ['allow_orange_money', 'Orange Money', 'Lien, QR code ou numéro de la vendeuse.'],
  ['allow_yas', 'Mixx by Yas', 'Lien, QR code ou numéro de la vendeuse.'],
  ['allow_other', 'Autre moyen', 'La vendeuse lui donne un nom.'],
  [
    'allow_wave_api',
    'Autoriser la confirmation automatique de Wave',
    'Pour les vendeuses qui ont une clé développeur Wave. Les autres confirment elles-mêmes.',
  ],
];
const GROUPS = [
  {
    title: 'Valeurs de départ des boutiques',
    text: 'Chaque vendeuse les change ensuite comme elle veut.',
    rows: DEFAULTS,
  },
  {
    title: 'Fausses commandes',
    text: 'Plusieurs téléphones d’un même opérateur peuvent partager une connexion. Augmentez ce nombre si de vraies clientes sont refusées.',
    rows: PROTECTION,
  },
  { title: 'Conservation des données', text: '', rows: PLATFORM },
];

@Component({
  imports: [Switch],
  template: `
    @if (ready()) {
      <div class="page">
        <div class="between">
          <div>
            <h1>Réglages</h1>
            <p class="muted">Les règles de vente appartiennent à chaque vendeuse.</p>
          </div>
          <button type="button" class="btn slim" [disabled]="busy()" (click)="save()">
            {{ saved() ? 'Enregistré' : 'Enregistrer' }}
          </button>
        </div>
        @for (group of GROUPS; track group.title) {
          <section>
            <h2>{{ group.title }}</h2>
            @if (group.text) {
              <p class="muted">{{ group.text }}</p>
            }
            <div class="keep">
              @for (row of group.rows; track row[0]) {
                <label class="stack">
                  <strong>{{ row[1] }}</strong>
                  <span class="row"
                    ><input
                      class="input small"
                      inputmode="numeric"
                      [value]="settings()[row[0]]"
                      (input)="set(row[0], digits($any($event.target).value))"
                    />{{ row[2] }}</span
                  >
                </label>
              }
            </div>
          </section>
        }
        <section>
          @for (row of SWITCHES; track row[0]) {
            <div class="between">
              <div>
                <strong>{{ row[1] }}</strong>
                <div class="muted">{{ row[2] }}</div>
              </div>
              <app-switch
                [label]="row[1]"
                [on]="settings()[row[0]] === 1"
                (onChange)="set(row[0], $event ? 1 : 0)"
              />
            </div>
          }
        </section>
      </div>
    }
  `,
  styles: `
    .keep {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
      gap: 20px 28px;
    }
  `,
})
export class AdminSettingsPage implements OnInit {
  private readonly api = inject(Api);
  private readonly toast = inject(Toast);
  protected readonly GROUPS = GROUPS;
  protected readonly SWITCHES = SWITCHES;
  protected readonly digits = digits;

  protected readonly settings = signal<Settings>({});
  protected readonly ready = computed(() => Object.keys(this.settings()).length > 0);
  protected readonly saved = signal(false);
  protected readonly busy = signal(false);

  ngOnInit(): void {
    void this.toast.attempt(async () =>
      this.settings.set(await this.api.get<Settings>('/admin/settings')),
    );
  }

  protected set(key: string, value: number): void {
    this.saved.set(false);
    this.settings.update((all) => ({ ...all, [key]: value }));
  }

  protected async save(): Promise<void> {
    this.busy.set(true);
    const settings = Object.entries(this.settings()).map(([key, value]) => ({ key, value }));
    const done = await this.toast.attempt(async () =>
      this.settings.set(await this.api.put<Settings>('/admin/settings', { settings })),
    );
    this.saved.set(done);
    this.busy.set(false);
  }
}
