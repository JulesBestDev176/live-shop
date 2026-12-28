import { Component, inject, type OnInit, signal } from '@angular/core';
import { Router } from '@angular/router';
import { Api } from '../core/api';
import type { Account } from '../core/models';
import { SessionStore } from '../core/session.store';
import { Toast } from '../core/toast';

@Component({
  template: `<main class="phone">
    <form class="body" (submit)="submit($event)">
      @switch (step()) {
        @case ('phone') {
          <h1>Vendez pendant vos lives.</h1>
          <p class="muted">
            Entrez votre numéro, vous recevez un code sur WhatsApp pour vous connecter.
          </p>
          <label class="field"
            >Numéro de téléphone
            <input
              class="input"
              type="tel"
              autocomplete="tel"
              required
              [value]="phone()"
              (input)="phone.set($any($event.target).value)"
            />
          </label>
        }
        @case ('code') {
          <h1>Entrez le code reçu au {{ phone() }}</h1>
          <label class="field"
            >Code à 6 chiffres
            <input
              class="input code"
              inputmode="numeric"
              autocomplete="one-time-code"
              maxlength="6"
              required
              [value]="code()"
              (input)="code.set($any($event.target).value)"
            />
          </label>
          <button type="button" class="link" (click)="step.set('phone')">Changer de numéro</button>
        }
        @case ('shop') {
          <h1>Comment s’appelle votre boutique ?</h1>
          <label class="field"
            >Nom de la boutique
            <input
              class="input"
              maxlength="28"
              required
              [value]="name()"
              (input)="name.set($any($event.target).value)"
            />
          </label>
          <p class="small muted">Vous pourrez ajouter votre logo et votre couleur juste après.</p>
        }
      }
      <button class="btn" [disabled]="busy()">
        {{ { phone: 'Recevoir le code', code: 'Me connecter', shop: 'Créer ma boutique' }[step()] }}
      </button>
    </form>
  </main>`,
  styles: `
    .body {
      justify-content: center;
    }
    .code {
      min-height: 72px;
      text-align: center;
      letter-spacing: 0.25em;
      font: 700 34px var(--display);
    }
  `,
})
export default class SignInPage implements OnInit {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly session = inject(SessionStore);
  private readonly toast = inject(Toast);

  protected readonly step = signal<'phone' | 'code' | 'shop'>('phone');
  protected readonly phone = signal('');
  protected readonly code = signal('');
  protected readonly name = signal('');
  protected readonly busy = signal(false);

  async ngOnInit(): Promise<void> {
    const account = await this.session.load();
    if (account) await this.enter(account);
  }

  protected async submit(event: Event): Promise<void> {
    event.preventDefault();
    if (this.busy()) return;
    this.busy.set(true);
    await this.toast.attempt(async () => {
      switch (this.step()) {
        case 'phone':
          await this.api.post('/auth/code', { phone: this.phone() });
          this.code.set('');
          this.step.set('code');
          break;
        case 'code':
          await this.enter(
            await this.api.post<Account>('/auth/sign-in', {
              phone: this.phone(),
              code: this.code().trim(),
            }),
          );
          break;
        case 'shop':
          await this.api.post('/seller/shop', { name: this.name() });
          this.session.set({ ...(await this.session.load())!, hasShop: true });
          await this.router.navigateByUrl('/vendeuse/boutique');
      }
    });
    this.busy.set(false);
  }

  private async enter(account: Account): Promise<void> {
    this.session.set(account);
    if (account.hasShop) await this.router.navigateByUrl('/vendeuse');
    else if (account.role === 'admin') await this.router.navigateByUrl('/admin');
    else this.step.set('shop');
  }
}
