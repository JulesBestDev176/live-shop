import { Component, computed, inject, signal } from '@angular/core';
import { Api } from '../core/api';
import { ago, initials, brandColor } from '../core/format';
import { poll } from '../core/poll';
import { Toast } from '../core/toast';

type Status = 'pending' | 'active' | 'suspended';
interface AdminShop {
  id: string;
  name: string;
  accentColor: string;
  status: Status;
  paymentMethods: string[];
  live: boolean;
  lastLiveAt: string | null;
  orders30d: number;
}

const STATUS: Record<Status, { label: string; style: string; action: string }> = {
  active: { label: 'Active', style: '', action: 'Suspendre' },
  pending: { label: 'À valider', style: 'todo', action: 'Valider' },
  suspended: { label: 'Suspendue', style: 'dark', action: 'Réactiver' },
};

@Component({
  template: `<div class="page">
    <div class="between">
      <h1>Vendeuses</h1>
      <label class="field"
        >Chercher une boutique
        <input
          class="input compact"
          type="search"
          [value]="search()"
          (input)="search.set($any($event.target).value)"
        />
      </label>
    </div>
    <div class="chips">
      @for (filter of filters(); track filter.id) {
        <button
          type="button"
          class="chip"
          [attr.aria-pressed]="status() === filter.id"
          (click)="status.set(filter.id)"
        >
          {{ filter.label }}
        </button>
      }
    </div>
    <div class="scroll">
      <table>
        <thead>
          <tr>
            <th scope="col">Boutique</th>
            <th scope="col">Paiement</th>
            <th scope="col">Dernier live</th>
            <th scope="col" class="n">Commandes, 30 j</th>
            <th scope="col">Statut</th>
            <th scope="col"></th>
          </tr>
        </thead>
        <tbody>
          @for (shop of rows(); track shop.id) {
            <tr>
              <th scope="row">
                <span class="row">
                  <span
                    class="mono"
                    [style.background]="brandColor(shop.accentColor)"
                    style="color: var(--on)"
                    >{{ initials(shop.name) }}</span>{{ shop.name }}
                </span>
              </th>
              <td>{{ paymentText(shop) }}</td>
              <td>
                {{ shop.live ? 'En live' : shop.lastLiveAt ? ago(shop.lastLiveAt) : 'Jamais' }}
              </td>
              <td class="n">{{ shop.orders30d }}</td>
              <td>
                <span class="tag" [class]="STATUS[shop.status].style">{{
                  STATUS[shop.status].label
                }}</span>
              </td>
              <td class="n">
                <button type="button" class="btn quiet slim" (click)="change(shop)">
                  {{ STATUS[shop.status].action }}
                </button>
              </td>
            </tr>
          } @empty {
            <tr>
              <td colspan="6" class="muted">Aucune boutique ne correspond.</td>
            </tr>
          }
        </tbody>
      </table>
    </div>
  </div>`,
  styles: `
    .between {
      flex-wrap: wrap;
    }
    .mono {
      width: 36px;
      height: 36px;
      display: flex;
      align-items: center;
      justify-content: center;
      border-radius: 50%;
      font-size: 14px;
    }
    td .btn {
      display: inline-flex;
    }
  `,
})
export class AdminShopsPage {
  private readonly api = inject(Api);
  private readonly toast = inject(Toast);
  protected readonly STATUS = STATUS;
  protected readonly brandColor = brandColor;
  protected readonly initials = initials;
  protected readonly ago = ago;

  private readonly shops = signal<AdminShop[]>([]);
  protected readonly search = signal('');
  protected readonly status = signal<Status | 'all'>('all');
  protected readonly filters = computed(() => {
    const count = (status: Status) => this.shops().filter((s) => s.status === status).length;
    return [
      { id: 'all' as const, label: `Toutes ${this.shops().length}` },
      { id: 'active' as const, label: `Actives ${count('active')}` },
      { id: 'pending' as const, label: `À valider ${count('pending')}` },
      { id: 'suspended' as const, label: `Suspendues ${count('suspended')}` },
    ];
  });
  protected readonly rows = computed(() => {
    const text = this.search().trim().toLowerCase();
    const status = this.status();
    return this.shops().filter(
      (shop) =>
        (status === 'all' || shop.status === status) && shop.name.toLowerCase().includes(text),
    );
  });

  constructor() {
    poll(15_000, () => this.toast.attempt(() => this.load()));
  }

  protected paymentText(shop: AdminShop): string {
    return shop.paymentMethods.join(', ') || 'Aucun';
  }

  protected async change(shop: AdminShop): Promise<void> {
    const status = shop.status === 'active' ? 'suspended' : 'active';
    if (status === 'suspended' && !confirm(`Suspendre ${shop.name} ? Sa page ne vendra plus.`)) {
      return;
    }
    await this.toast.attempt(async () => {
      await this.api.put(`/admin/shops/${shop.id}/status`, { status });
      await this.load();
    });
  }

  private async load(): Promise<void> {
    this.shops.set(await this.api.get<AdminShop[]>('/admin/shops'));
  }
}
