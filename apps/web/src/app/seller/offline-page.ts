import { Component } from '@angular/core';

/** Shown when the space opens without a network. The address stays the one she asked for. */
@Component({
  template: `<div class="phone">
    <div class="body">
      <h1>Pas de connexion</h1>
      <p>
        Vos ventes et votre stock sont lus en direct. Ils s’affichent dès que le réseau revient.
      </p>
      <button type="button" class="btn" (click)="retry()">Réessayer</button>
    </div>
  </div>`,
  host: { '(window:online)': 'retry()' },
})
export class OfflinePage {
  protected retry(): void {
    location.reload();
  }
}
