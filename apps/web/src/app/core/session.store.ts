import { inject, Injectable } from '@angular/core';
import { Router } from '@angular/router';
import { Api, ApiError } from './api';
import type { Account } from './models';

@Injectable({ providedIn: 'root' })
export class SessionStore {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private account: Account | null = null;

  /** Null when nobody is signed in. */
  async load(): Promise<Account | null> {
    if (this.account) return this.account;
    try {
      this.account = await this.api.get<Account>('/auth/me');
      return this.account;
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) return null;
      throw error;
    }
  }

  set(account: Account): void {
    this.account = account;
  }

  async signOut(): Promise<void> {
    await this.api.post('/auth/sign-out');
    this.account = null;
    await this.router.navigateByUrl('/vendeuse/connexion');
  }

  /** The session ended on the server, for example after 30 days. */
  async expired(): Promise<void> {
    this.account = null;
    await this.router.navigateByUrl('/vendeuse/connexion');
  }
}
