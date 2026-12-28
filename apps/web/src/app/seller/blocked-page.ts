import { Component, inject, type OnInit, signal } from '@angular/core';
import { Api } from '../core/api';
import { phoneText } from '../core/format';
import { Toast } from '../core/toast';
import { PageTitle } from './page-title';

interface Blocked {
  phone: string;
  name: string;
  times: number;
}

@Component({
  imports: [PageTitle],
  template: `
    <app-page-title title="Numéros bloqués" back="/vendeuse/boutique/regles" />
    <div class="body">
      <p>
        Ces numéros ont annoncé des paiements qui ne sont jamais arrivés. Ils ne peuvent plus
        réserver chez vous.
      </p>
      <div>
        @for (person of people(); track person.phone) {
          <div class="between listed">
            <div>
              <strong>{{ person.name }}</strong>
              <div class="tiny muted">{{ phoneText(person.phone) }}</div>
            </div>
            <button type="button" class="btn quiet slim" (click)="unblock(person)">
              Débloquer
            </button>
          </div>
        } @empty {
          <p class="muted">Aucun numéro bloqué.</p>
        }
      </div>
    </div>
  `,
})
export class BlockedPage implements OnInit {
  private readonly api = inject(Api);
  private readonly toast = inject(Toast);
  protected readonly phoneText = phoneText;
  protected readonly people = signal<Blocked[]>([]);

  ngOnInit(): void {
    void this.toast.attempt(() => this.load());
  }

  protected async unblock({ phone }: Blocked): Promise<void> {
    await this.toast.attempt(async () => {
      await this.api.post('/seller/blocked/unblock', { phone });
      await this.load();
    });
  }

  private async load(): Promise<void> {
    this.people.set(await this.api.get<Blocked[]>('/seller/blocked'));
  }
}
