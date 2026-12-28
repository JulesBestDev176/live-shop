import { Component, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { Api } from '../core/api';
import { ago, choiceText, fcfa, plural } from '../core/format';
import { Toast } from '../core/toast';
import { Icon, Photo } from '../shared/ui';
import { Helpers } from './helpers';
import { keepAwake } from './keep-awake';
import { MoneySearch } from './money-search';
import { SellerStore } from './seller.store';

@Component({
  imports: [Helpers, Icon, MoneySearch, Photo, RouterLink],
  template: `
    @let live = store.live();
    <header>
      <div class="between">
        <h1>
          {{
            store.isHelper()
              ? 'Vous aidez ' + store.shop()?.name
              : running()
                ? 'En live'
                : 'Prête pour le live ?'
          }}
        </h1>
        <button type="button" class="btn slim" (click)="sharing.set(true)">Partager</button>
      </div>
      @if (live) {
        <div>
          <div class="display amount">{{ fcfa(live.revenue) }}</div>
          <strong
            >{{ running() ? '' : 'Dernier live : '
            }}{{ plural(live.paidOrders, 'vente', 'ventes') }}</strong
          >
        </div>
      }
    </header>
    <div class="body">
      @if (store.shop()?.status === 'pending') {
        <p class="note warn">
          Votre boutique attend sa validation. Préparez vos articles, vous pourrez lancer un live
          juste après.
        </p>
      }
      @if (store.shop()?.status === 'suspended') {
        <p class="note warn">Votre boutique est suspendue. Contactez l’administration.</p>
      }
      @if (store.shop()?.status === 'active' && !store.shop()?.canSell && !store.isHelper()) {
        <a class="alert" routerLink="/vendeuse/boutique/paiement">
          <span>Ajoutez un moyen de paiement</span>
          <app-icon name="next" />
        </a>
      }
      @if (running()) {
        @if (featured(); as product) {
          <section>
            <div class="between shown">
              <button
                type="button"
                class="icon-btn soft"
                aria-label="Article précédent"
                (click)="move(-1)"
              >
                <app-icon name="back" />
              </button>
              <app-photo [url]="product.photoUrl" />
              <div class="grow">
                <div class="tiny muted">Vous montrez</div>
                <b class="display">{{ product.code }}</b>
                <div class="small">{{ product.name }}</div>
              </div>
              <button
                type="button"
                class="icon-btn soft"
                aria-label="Article suivant"
                (click)="move(1)"
              >
                <app-icon name="next" />
              </button>
            </div>
            <ul class="chips">
              @for (color of stockNow(); track color.name) {
                <li class="row">
                  <span class="dot" [style.background]="color.hex"></span>{{ color.name }}
                  <b class="display">{{ color.left || 'Épuisé' }}</b>
                </li>
              }
            </ul>
          </section>
        }
      }
      <app-money-search />
      @if (!running() && !store.isHelper()) {
        <button type="button" class="btn" [disabled]="busy()" (click)="start()">
          Lancer le live avec {{ plural(store.products().length, 'article', 'articles') }}
        </button>
      }

      <section>
        <h2>Dernières ventes</h2>
        @for (order of sales(); track order.id) {
          <div class="between listed">
            <app-photo [url]="order.item.photoUrl" />
            <div class="grow">
              <strong>{{ order.customerName }}</strong>
              <div class="tiny muted">{{ order.item.code }} {{ choiceText(order.item) }}</div>
            </div>
            <b class="display">{{ fcfa(order.amountDue) }}</b>
          </div>
        } @empty {
          <p class="muted listed">Les ventes confirmées s’affichent ici.</p>
        }
      </section>
      @if (alerts().length) {
        <section>
          <div class="between">
            <h2>À savoir</h2>
            <button type="button" class="link small" (click)="markRead()">C’est vu</button>
          </div>
          @for (note of alerts(); track note.id) {
            <div class="between listed">
              <span>{{ note.text }}</span>
              <span class="tiny muted when">{{ ago(note.createdAt) }}</span>
            </div>
          }
        </section>
      }

      @if (running() && !store.isHelper()) {
        <button type="button" class="btn quiet" (click)="ending.set(true)">Terminer le live</button>
      }
    </div>

    @if (sharing()) {
      <div class="sheet">
        <div role="dialog" aria-label="Partager">
          <h2>Le lien pour vos clientes</h2>
          <code>{{ link() }}</code>
          <button type="button" class="btn" (click)="copyLink()">
            {{ copied() ? 'Lien copié' : 'Copier le lien' }}
          </button>
          @if (!store.isHelper()) {
            <div class="rule"></div>
            <h2>Quelqu’un vous aide ?</h2>
            <app-helpers />
          }
          <button type="button" class="btn quiet" (click)="sharing.set(false)">Fermer</button>
        </div>
      </div>
    }
    @if (ending()) {
      <div class="sheet">
        <div role="dialog" aria-label="Terminer le live">
          <h2>Terminer le live ?</h2>
          <p>
            Rangez les articles dans les archives pour repartir de zéro, ou laissez-les en vente sur
            votre lien.
          </p>
          <button type="button" class="btn" [disabled]="busy()" (click)="end(false)">
            Terminer et laisser en vente
          </button>
          <button type="button" class="btn quiet" [disabled]="busy()" (click)="end(true)">
            Terminer et archiver les articles
          </button>
          <button type="button" class="link" (click)="ending.set(false)">Continuer le live</button>
        </div>
      </div>
    }
  `,
  styles: `
    header {
      display: flex;
      flex-direction: column;
      gap: 16px;
      padding: 24px 20px 22px;
      background: var(--accent);
      color: var(--on);
    }
    header h1 {
      font-size: 22px;
    }
    header .btn {
      background: var(--on);
      color: var(--accent);
    }
    .amount {
      font-size: 50px;
      font-weight: 800;
      line-height: 1;
      margin-bottom: 4px;
    }
    .alert {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      min-height: 52px;
      padding: 10px 16px;
      border-radius: 14px;
      background: var(--alert);
      font-weight: 700;
      text-decoration: none;
    }
    .shown app-photo {
      width: 72px;
      height: 72px;
      flex: none;
      border-radius: 14px;
    }
    .listed app-photo {
      width: 48px;
      height: 48px;
      flex: none;
      border-radius: 10px;
    }
    .shown b {
      font-size: 34px;
      font-weight: 800;
      line-height: 1;
    }
    section ul {
      margin-top: 12px;
    }
    li.row {
      gap: 8px;
      min-height: 44px;
      padding: 0 12px;
      border-radius: 12px;
      background: var(--soft);
    }
    li b {
      font-size: 20px;
    }
    code {
      overflow-wrap: anywhere;
    }
    .when {
      flex: none;
    }
  `,
})
export class LivePage {
  protected readonly store = inject(SellerStore);
  private readonly api = inject(Api);
  private readonly toast = inject(Toast);
  private readonly router = inject(Router);
  protected readonly fcfa = fcfa;
  protected readonly plural = plural;
  protected readonly ago = ago;
  protected readonly choiceText = choiceText;

  protected readonly copied = signal(false);
  protected readonly sharing = signal(false);
  protected readonly link = computed(() => `${location.origin}/b/${this.store.shop()?.slug}`);
  protected readonly ending = signal(false);
  protected readonly busy = signal(false);
  protected readonly running = computed(() => {
    const live = this.store.live();
    return !!live && !live.endedAt;
  });
  protected readonly sales = computed(() =>
    this.store
      .orders()
      .filter((order) => order.paymentStatus === 'paid')
      .sort((a, b) => b.paidAt!.localeCompare(a.paidAt!))
      .slice(0, 5),
  );
  /** Refunds to make, late deliveries. Sales have their own list. */
  protected readonly alerts = computed(() =>
    this.store.notifications().filter((note) => !note.read && note.kind !== 'order_paid'),
  );
  protected readonly featured = computed(() => {
    const products = this.store.products();
    const id = this.store.live()?.featuredProductId;
    return products.find((product) => product.id === id) ?? products[0];
  });
  /** What she can say out loud: "plus que 2 en rouge". */
  protected readonly stockNow = computed(() => {
    const byColor = Map.groupBy(this.featured()?.variants ?? [], (variant) => variant.colorName);
    return [...byColor].map(([name, variants]) => ({
      name,
      hex: variants[0]!.colorHex,
      left: variants.reduce((sum, variant) => sum + variant.stock, 0),
    }));
  });

  constructor() {
    keepAwake(this.running);
  }

  protected async copyLink(): Promise<void> {
    try {
      await navigator.clipboard.writeText(this.link());
      this.copied.set(true);
      setTimeout(() => this.copied.set(false), 3000);
    } catch {
      this.toast.show('Impossible de copier. Gardez le doigt sur le lien pour le copier.');
    }
  }

  protected async start(): Promise<void> {
    if (!this.store.products().length) {
      await this.router.navigateByUrl('/vendeuse/articles/nouveau');
      return;
    }
    await this.run(() => this.api.post('/seller/live'));
  }

  protected async move(by: 1 | -1): Promise<void> {
    const products = this.store.products();
    const at = products.findIndex((product) => product.id === this.featured()?.id);
    const productId = products[(at + by + products.length) % products.length]!.id;
    // Shown at once: the seller is talking and cannot wait for the network.
    this.store.live.update((live) => live && { ...live, featuredProductId: productId });
    await this.toast.attempt(() => this.api.put('/seller/live/featured', { productId }));
  }

  protected async end(archiveProducts: boolean): Promise<void> {
    await this.run(() => this.api.post('/seller/live/end', { archiveProducts }));
    this.ending.set(false);
  }

  protected markRead(): Promise<void> {
    return this.run(() => this.api.post('/seller/notifications/read'));
  }

  private async run(action: () => Promise<unknown>): Promise<void> {
    this.busy.set(true);
    await this.toast.attempt(action);
    await this.store.refresh();
    this.busy.set(false);
  }
}
