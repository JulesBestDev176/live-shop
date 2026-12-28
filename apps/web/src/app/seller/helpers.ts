import { Component, inject, type OnInit, signal } from '@angular/core';
import { Api } from '../core/api';
import { ago } from '../core/format';
import type { Helper } from '../core/models';
import { Toast } from '../core/toast';
import { PageTitle } from './page-title';

interface Invite {
  path: string;
  minutes: number;
}

@Component({
  selector: 'app-helpers',
  template: `
    <p class="small muted">
      Cette personne voit le live et les commandes, jamais vos réglages ni vos moyens de paiement.
    </p>
    @for (helper of helpers(); track helper.id) {
      <div class="between listed">
        <div>
          <strong>{{ helper.name }}</strong>
          <div class="tiny muted">
            {{
              helper.joinedAt ? 'Accès ouvert, ' + ago(helper.joinedAt) : 'N’a pas encore rejoint'
            }}
          </div>
        </div>
        <div class="row">
          @if (!helper.joinedAt) {
            <button type="button" class="link small" (click)="renew(helper)">Nouveau lien</button>
          }
          <button type="button" class="link small" (click)="remove(helper)">Retirer</button>
        </div>
      </div>
    }
    @if (link(); as url) {
      <div class="note">
        <strong>Envoyez ce lien à votre aide.</strong> Il est valable 30 minutes, une seule fois.
        <a class="btn" target="_blank" rel="noopener" [href]="shareUrl()">Envoyer sur WhatsApp</a>
        <code>{{ url }}</code>
      </div>
    }
    <form class="row" (submit)="add($event)">
      <input
        class="input compact grow"
        name="name"
        aria-label="Prénom de la personne"
        placeholder="Prénom"
        required
        maxlength="40"
      />
      <button class="btn quiet slim">Inviter par un lien</button>
    </form>
  `,
  styles: `
    .link {
      white-space: nowrap;
    }
    :host {
      display: flex;
      flex-direction: column;
      gap: 12px;
    }
    .note {
      display: flex;
      flex-direction: column;
      gap: 10px;
    }
    code {
      font-size: 13px;
      overflow-wrap: anywhere;
    }
  `,
})
export class Helpers implements OnInit {
  private readonly api = inject(Api);
  private readonly toast = inject(Toast);
  protected readonly ago = ago;
  protected readonly helpers = signal<Helper[]>([]);
  protected readonly link = signal('');

  ngOnInit(): void {
    void this.toast.attempt(() => this.load());
  }

  protected shareUrl(): string {
    const text = `Aide-moi pendant mon live : ${this.link()}`;
    return `https://wa.me/?text=${encodeURIComponent(text)}`;
  }

  protected async add(event: Event): Promise<void> {
    event.preventDefault();
    const form = event.target as HTMLFormElement;
    const done = await this.invite('/seller/helpers', Object.fromEntries(new FormData(form)));
    if (done) form.reset();
  }

  protected renew(helper: Helper): Promise<boolean> {
    return this.invite(`/seller/helpers/${helper.id}/invite`);
  }

  protected async remove(helper: Helper): Promise<void> {
    if (!confirm(`Retirer l’accès de ${helper.name} ?`)) return;
    await this.toast.attempt(async () => {
      await this.api.delete(`/seller/helpers/${helper.id}`);
      this.link.set('');
      await this.load();
    });
  }

  private invite(path: string, body?: object): Promise<boolean> {
    return this.toast.attempt(async () => {
      const invite = await this.api.post<Invite>(path, body);
      this.link.set(location.origin + invite.path);
      await this.load();
    });
  }

  private async load(): Promise<void> {
    this.helpers.set(await this.api.get<Helper[]>('/seller/helpers'));
  }
}

@Component({
  imports: [Helpers, PageTitle],
  template: `
    <app-page-title title="Aides" back="/vendeuse/boutique" />
    <div class="body">
      <p>Une aide peut tenir le second téléphone pendant votre live. Ce n’est pas obligatoire.</p>
      <app-helpers />
    </div>
  `,
})
export class HelpersPage {}
