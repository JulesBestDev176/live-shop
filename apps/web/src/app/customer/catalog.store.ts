import { inject, Injectable, signal } from '@angular/core';
import { Api, ApiError } from '../core/api';
import type { Catalog } from '../core/models';

@Injectable()
export class CatalogStore {
  private readonly api = inject(Api);
  readonly catalog = signal<Catalog | null>(null);
  readonly error = signal('');

  async refresh(slug: string): Promise<void> {
    try {
      this.catalog.set(await this.api.get<Catalog>(`/shops/${encodeURIComponent(slug)}`));
      this.error.set('');
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      // During a network cut, what is already on screen stays usable.
      if (!this.catalog() || error.status === 404) {
        this.catalog.set(null);
        this.error.set(error.message);
      }
    }
  }
}
