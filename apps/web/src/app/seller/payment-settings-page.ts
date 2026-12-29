import { Component, computed, inject, signal } from '@angular/core';
import { Api, ApiError } from '../core/api';
import { phoneText } from '../core/format';
import type { PaymentMethod, PaymentMethodKind, SellerShop } from '../core/models';
import { Toast } from '../core/toast';
import { Icon, Switch } from '../shared/ui';
import { PageTitle } from './page-title';
import { readQr } from './read-qr';
import { SellerStore } from './seller.store';

const KINDS: [PaymentMethodKind, string][] = [
  ['wave', 'Wave'],
  ['orange_money', 'Orange Money'],
  ['yas', 'Mixx by Yas'],
  ['other', 'Autre moyen'],
];

/** A change, and what to do once it is saved. */
interface Change {
  send: () => Promise<SellerShop>;
  done: () => void;
}

@Component({
  imports: [Icon, PageTitle, Switch],
  template: `
    <app-page-title title="Paiement" back="/vendeuse/boutique" />
    <div class="body">
      <p>
        L’argent arrive directement chez vous. La cliente choisit un moyen, paie, puis touche « J’ai
        payé ». Vous confirmez quand vous voyez l’argent.
      </p>
      <div>
        @for (row of rows(); track row.kind) {
          <button type="button" class="between listed method" (click)="edit(row.kind)">
            <span>
              <strong>{{ row.label }}</strong><br />
              <span class="tiny muted">{{ row.text }}</span>
            </span>
            <app-icon name="next" />
          </button>
        }
      </div>
      <p class="note warn">
        <strong>Vérifiez toujours dans votre application.</strong> Une capture d’écran envoyée par
        une cliente peut être fausse.
      </p>

      @if (store.shop()?.waveApiAllowed) {
        <details>
          <summary>Confirmation automatique avec une clé Wave</summary>
          <form class="stack" (submit)="connectWave($event)">
            <p class="small">
              Seulement si vous avez l’espace Développeur de Wave Business.
              {{ waveText() }}
            </p>
            <label class="field"
              >Clé Wave Business
              <input class="input" name="apiKey" type="password" autocomplete="off" required />
            </label>
            <label class="field"
              >Secret du webhook (facultatif)
              <input class="input" name="webhookSecret" type="password" autocomplete="off" />
            </label>
            <p class="tiny muted">
              Adresse du webhook : <code>{{ webhookUrl() }}</code>
            </p>
            <button class="btn quiet" [disabled]="busy()">Relier mon compte</button>
          </form>
        </details>
      }
    </div>

    @if (blocked()) {
      <div class="sheet">
        <form role="dialog" aria-label="Confirmer avec un code" (submit)="confirm($event)">
          <h2>Entrez le code reçu sur WhatsApp</h2>
          <p>Vous changez l’endroit où arrive votre argent. Ce code vérifie que c’est bien vous.</p>
          <label class="field"
            >Code à 6 chiffres
            <input
              class="input"
              name="code"
              inputmode="numeric"
              autocomplete="one-time-code"
              maxlength="6"
              required
            />
          </label>
          <button class="btn" [disabled]="busy()">Confirmer</button>
          <button type="button" class="link" [disabled]="busy()" (click)="sendCode()">
            Renvoyer le code
          </button>
          <button type="button" class="link" (click)="blocked.set(null)">Annuler</button>
        </form>
      </div>
    } @else if (draft(); as draft) {
      <div class="sheet">
        <form role="dialog" [attr.aria-label]="draft.label" (submit)="save($event)">
          <div class="between">
            <h2>{{ draft.kind === 'other' ? 'Autre moyen' : draft.label }}</h2>
            <app-switch
              label="Proposer ce moyen de paiement"
              [on]="draft.enabled"
              (onChange)="patch({ enabled: $event })"
            />
          </div>
          @if (draft.kind === 'other') {
            <label class="field"
              >Nom affiché
              <input
                class="input"
                maxlength="30"
                required
                [value]="draft.label"
                (input)="patch({ label: $any($event.target).value })"
              />
            </label>
          }
          <label class="field"
            >Lien de paiement
            <input
              class="input"
              type="url"
              [placeholder]="draft.kind === 'wave' ? 'https://pay.wave.com/…' : 'https://…'"
              [value]="draft.link ?? ''"
              (input)="patch({ link: $any($event.target).value })"
            />
          </label>
          <label class="btn quiet file">
            <app-icon name="upload" [size]="18" />Lire le lien dans mon QR code
            <input type="file" accept="image/*" (change)="importQr($event)" />
          </label>
          <label class="field"
            >Ou numéro qui reçoit l’argent
            <input
              class="input"
              type="tel"
              [value]="phoneText(draft.number ?? '')"
              (change)="patch({ number: $any($event.target).value })"
            />
          </label>
          <label class="field"
            >Nom qui s’affiche à l’envoi
            <input
              class="input"
              maxlength="60"
              [value]="draft.holder ?? ''"
              (input)="patch({ holder: $any($event.target).value })"
            />
          </label>
          <button class="btn" [disabled]="busy()">Enregistrer</button>
          @if (isSaved(draft.kind)) {
            <button type="button" class="link" (click)="remove(draft.kind)">
              Supprimer ce moyen
            </button>
          }
          <button type="button" class="link" (click)="close()">Annuler</button>
        </form>
      </div>
    }
  `,
  styles: `
    .method {
      width: 100%;
    }
    .file {
      position: relative;
      cursor: pointer;
    }
    .file input {
      position: absolute;
      inset: 0;
      opacity: 0;
      cursor: pointer;
    }
    summary {
      min-height: 44px;
      display: flex;
      align-items: center;
      font-weight: 600;
      text-decoration: underline;
      cursor: pointer;
    }
    code {
      overflow-wrap: anywhere;
    }
  `,
})
export class PaymentSettingsPage {
  protected readonly store = inject(SellerStore);
  private readonly api = inject(Api);
  private readonly toast = inject(Toast);
  protected readonly phoneText = phoneText;

  protected readonly draft = signal<PaymentMethod | null>(null);
  protected readonly busy = signal(false);
  /** Waits for the code sent to the seller. */
  protected readonly blocked = signal<Change | null>(null);
  private readonly saved = computed(() => this.store.shop()?.paymentMethods ?? []);
  protected readonly rows = computed(() =>
    KINDS.filter(([kind]) => this.store.shop()?.allowedMethods.includes(kind)).map(
      ([kind, label]) => {
        const method = this.saved().find((row) => row.kind === kind);
        if (!method) return { kind, label, text: 'Ajouter' };
        const target = [method.link && 'Lien', method.number && phoneText(method.number)];
        const text = method.enabled ? target.filter(Boolean).join(', ') : 'Désactivé';
        return { kind, label: method.label, text };
      },
    ),
  );
  protected readonly waveText = computed(
    () =>
      ({
        none: '',
        connected: 'Votre compte est relié.',
        rejected: 'Wave refuse votre clé actuelle : collez-en une autre.',
      })[this.store.shop()?.waveStatus ?? 'none'],
  );
  protected readonly webhookUrl = computed(
    () => location.origin + (this.store.shop()?.waveWebhookPath ?? ''),
  );

  protected isSaved(kind: PaymentMethodKind): boolean {
    return this.saved().some((method) => method.kind === kind);
  }

  protected edit(kind: PaymentMethodKind): void {
    const label = kind === 'other' ? '' : KINDS.find(([name]) => name === kind)![1];
    const empty = { kind, label, link: null, number: null, holder: null, enabled: true };
    this.draft.set({ ...(this.saved().find((method) => method.kind === kind) ?? empty) });
  }

  protected close(): void {
    this.draft.set(null);
  }

  protected patch(change: Partial<PaymentMethod>): void {
    this.draft.update((draft) => draft && { ...draft, ...change });
  }

  protected async importQr(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    const text = await readQr(file).catch(() => null);
    if (!text) return this.toast.show('Aucun QR code lisible sur cette image.');
    if (!text.startsWith('https://')) {
      return this.toast.show('Ce QR code ne contient pas de lien. Indiquez plutôt votre numéro.');
    }
    this.patch({ link: text });
  }

  protected async save(event: Event): Promise<void> {
    event.preventDefault();
    const { kind, label, link, number, holder, enabled } = this.draft()!;
    await this.run({
      send: () =>
        this.api.put<SellerShop>(`/seller/shop/payment-methods/${kind}`, {
          enabled,
          label,
          ...(link?.trim() && { link }),
          ...(number?.trim() && { number }),
          ...(holder?.trim() && { holder }),
        }),
      done: () => this.close(),
    });
  }

  protected async remove(kind: PaymentMethodKind): Promise<void> {
    await this.run({
      send: () => this.api.delete<SellerShop>(`/seller/shop/payment-methods/${kind}`),
      done: () => this.close(),
    });
  }

  protected async connectWave(event: Event): Promise<void> {
    event.preventDefault();
    const form = event.target as HTMLFormElement;
    const { apiKey, webhookSecret } = Object.fromEntries(new FormData(form));
    await this.run({
      send: () =>
        this.api.put<SellerShop>('/seller/shop/wave', {
          apiKey,
          ...(webhookSecret && { webhookSecret }),
        }),
      done: () => form.reset(),
    });
  }

  protected async confirm(event: Event): Promise<void> {
    event.preventDefault();
    const change = this.blocked();
    if (!change || this.busy()) return;
    const code = String(new FormData(event.target as HTMLFormElement).get('code')).trim();
    this.busy.set(true);
    const confirmed = await this.toast.attempt(() => this.api.post('/auth/confirm', { code }));
    this.busy.set(false);
    if (!confirmed) return;
    this.blocked.set(null);
    await this.run(change);
  }

  protected async sendCode(): Promise<boolean> {
    this.busy.set(true);
    const sent = await this.toast.attempt(() => this.api.post('/auth/confirm/code'));
    this.busy.set(false);
    return sent;
  }

  private async run(change: Change): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    let codeNeeded = false;
    const saved = await this.toast.attempt(async () => {
      try {
        this.store.shop.set(await change.send());
      } catch (error) {
        codeNeeded = error instanceof ApiError && error.code === 'CODE_REQUIRED';
        if (!codeNeeded) throw error;
      }
    });
    this.busy.set(false);
    if (codeNeeded) {
      if (await this.sendCode()) this.blocked.set(change);
    } else if (saved) change.done();
  }
}
