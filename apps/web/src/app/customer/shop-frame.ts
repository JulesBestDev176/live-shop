import { Component, computed, effect, inject, input } from '@angular/core';
import { Title } from '@angular/platform-browser';
import { RouterOutlet } from '@angular/router';
import { textOn } from '../core/format';
import { liveUpdates } from '../core/live-updates';
import { CatalogStore } from './catalog.store';

/** Loads the catalogue once for the shop's pages and keeps it fresh during the live. */
@Component({
  imports: [RouterOutlet],
  template: `<main class="phone">
    @if (store.catalog()) {
      <router-outlet />
    } @else if (store.error(); as message) {
      <div class="body">
        <h1>{{ message }}</h1>
        <button type="button" class="btn quiet" (click)="store.refresh(slug())">Réessayer</button>
      </div>
    } @else {
      <div class="body muted" role="status">Chargement de la boutique…</div>
    }
  </main>`,
  host: { '[style.--accent]': 'accent()', '[style.--on]': 'on()' },
})
export class ShopFrame {
  readonly slug = input.required<string>();
  protected readonly store = inject(CatalogStore);
  protected readonly accent = computed(() => this.store.catalog()?.shop.accentColor ?? '#16181D');
  protected readonly on = computed(() => textOn(this.accent()));

  constructor() {
    const title = inject(Title);
    effect(() => {
      const name = this.store.catalog()?.shop.name;
      if (name) title.setTitle(name);
    });
    liveUpdates({
      follow: () => `slug=${encodeURIComponent(this.slug())}`,
      refresh: () => this.store.refresh(this.slug()),
      receive: (catalog) => this.store.catalog.set(catalog),
    });
  }
}
