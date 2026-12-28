import { Component, inject, ViewEncapsulation } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { SessionStore } from '../core/session.store';

@Component({
  imports: [RouterLink, RouterLinkActive, RouterOutlet],
  template: `<div class="admin">
    <nav aria-label="Menu admin">
      <strong class="display">Administration</strong>
      <a
        routerLink="/admin"
        routerLinkActive="on"
        ariaCurrentWhenActive="page"
        [routerLinkActiveOptions]="{ exact: true }"
        >Vue d’ensemble</a
      >
      <a routerLink="/admin/vendeuses" routerLinkActive="on" ariaCurrentWhenActive="page"
        >Vendeuses</a
      >
      <a routerLink="/admin/paiements" routerLinkActive="on" ariaCurrentWhenActive="page"
        >Paiements</a
      >
      <a routerLink="/admin/reglages" routerLinkActive="on" ariaCurrentWhenActive="page"
        >Réglages</a
      >
      <button type="button" (click)="session.signOut()">Me déconnecter</button>
    </nav>
    <main><router-outlet /></main>
  </div>`,
  styleUrl: './admin.css',
  // The admin pages share these table and layout styles.
  encapsulation: ViewEncapsulation.None,
})
export class AdminFrame {
  protected readonly session = inject(SessionStore);
}
