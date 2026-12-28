import { Component, inject, input, signal } from '@angular/core';
import { Router } from '@angular/router';
import { Api } from '../core/api';
import type { Account } from '../core/models';
import { SessionStore } from '../core/session.store';
import { Toast } from '../core/toast';

@Component({
  template: `<main class="phone">
    <div class="body">
      <h1>On vous demande de l’aide pour un live.</h1>
      <p>
        Vous allez voir les commandes et confirmer les paiements depuis ce téléphone. Il n’y a rien
        à installer.
      </p>
      <button type="button" class="btn" [disabled]="busy()" (click)="join()">Commencer</button>
    </div>
  </main>`,
  styles: `
    .body {
      justify-content: center;
    }
  `,
})
export default class JoinPage {
  readonly token = input.required<string>();
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly session = inject(SessionStore);
  private readonly toast = inject(Toast);
  protected readonly busy = signal(false);

  protected async join(): Promise<void> {
    this.busy.set(true);
    await this.toast.attempt(async () => {
      this.session.set(await this.api.post<Account>('/auth/join', { token: this.token() }));
      await this.router.navigateByUrl('/vendeuse/live', { replaceUrl: true });
    });
    this.busy.set(false);
  }
}
