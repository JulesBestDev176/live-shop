import { Component, inject, type OnInit, signal } from '@angular/core';
import { Api } from '../core/api';
import { digits } from '../core/format';
import type { FeeMode, Zone } from '../core/models';
import { Toast } from '../core/toast';
import { Icon, Segmented, Switch } from '../shared/ui';
import { PageTitle } from './page-title';
import { SellerStore } from './seller.store';

@Component({
  imports: [Icon, PageTitle, Segmented, Switch],
  template: `
    <app-page-title title="Livraison" back="/vendeuse/boutique" />
    @if (store.shop(); as shop) {
      <div class="body">
        <div>
          <div class="between tiny muted">
            <span>Zone</span><span class="fee">Tarif (F CFA)</span>
          </div>
          @for (zone of zones(); track zone.id) {
            <div class="between zone">
              <strong class="grow">{{ zone.name }}</strong>
              <input
                class="input compact number fee"
                inputmode="numeric"
                [attr.aria-label]="'Tarif pour ' + zone.name"
                [value]="zone.fee"
                (change)="saveZone(zone.name, $any($event.target).value)"
              />
              <button
                type="button"
                class="icon-btn"
                [attr.aria-label]="'Supprimer ' + zone.name"
                (click)="removeZone(zone)"
              >
                <app-icon name="trash" [size]="18" />
              </button>
            </div>
          } @empty {
            <p class="muted listed">Ajoutez les quartiers que vous livrez.</p>
          }
          <form class="row add" (submit)="addZone($event)">
            <input
              class="input compact grow"
              aria-label="Nouvelle zone"
              placeholder="Nouvelle zone"
              maxlength="40"
              required
              [value]="newZone()"
              (input)="newZone.set($any($event.target).value)"
            />
            <button class="btn quiet slim">Ajouter</button>
          </form>
        </div>

        <div class="stack">
          <strong>Les frais sont payés</strong>
          <app-segmented
            [value]="shop.feeMode"
            (valueChange)="update({ feeMode: $event })"
            [options]="feeModes"
          />
        </div>
        <div class="between">
          <strong>Retrait à la boutique</strong>
          <app-switch
            label="Autoriser le retrait à la boutique"
            [on]="shop.pickupEnabled"
            (onChange)="update({ pickupEnabled: $event })"
          />
        </div>
      </div>
    }
  `,
  styles: `
    .zone {
      gap: 8px;
      padding: 6px 0;
      border-top: 1px solid var(--line);
    }
    .fee {
      width: 104px;
    }
    .add {
      gap: 8px;
      padding-top: 10px;
      border-top: 1px solid var(--line);
    }
  `,
})
export class DeliverySettingsPage implements OnInit {
  protected readonly store = inject(SellerStore);
  private readonly api = inject(Api);
  private readonly toast = inject(Toast);

  protected readonly feeModes: [FeeMode, string][] = [
    ['with_order', 'Avec la commande'],
    ['on_delivery', 'À la livraison'],
  ];
  protected readonly zones = signal<Zone[]>([]);
  protected readonly newZone = signal('');

  ngOnInit(): void {
    void this.toast.attempt(async () => {
      this.zones.set(await this.store.zones());
    });
  }

  protected update(changes: object): void {
    void this.toast.attempt(() => this.store.updateShop(changes));
  }

  protected async saveZone(name: string, fee: string): Promise<boolean> {
    const done = await this.toast.attempt(() =>
      this.api.put('/seller/shop/zones', { name, fee: digits(fee) }),
    );
    // A new array also puts the saved fee back when the typed one was refused.
    await this.toast.attempt(async () => this.zones.set(await this.store.zones()));
    return done;
  }

  protected async addZone(event: Event): Promise<void> {
    event.preventDefault();
    const fee = String(this.store.shop()?.suggestedDeliveryFee ?? 0);
    if (await this.saveZone(this.newZone(), fee)) this.newZone.set('');
  }

  protected async removeZone(zone: Zone): Promise<void> {
    await this.toast.attempt(async () => {
      await this.api.delete(`/seller/shop/zones/${zone.id}`);
      this.zones.set(await this.store.zones());
    });
  }
}
