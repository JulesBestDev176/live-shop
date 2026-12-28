import { Injectable, signal } from '@angular/core';
import { ApiError } from './api';

@Injectable({ providedIn: 'root' })
export class Toast {
  readonly text = signal('');
  private timer?: ReturnType<typeof setTimeout>;

  show(text: string): void {
    clearTimeout(this.timer);
    this.text.set(text);
    this.timer = setTimeout(() => this.text.set(''), 5000);
  }

  /** Runs an action and shows its error, if any. Returns whether it worked. */
  async attempt(action: () => Promise<unknown>): Promise<boolean> {
    try {
      await action();
      return true;
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      this.show(error.message);
      return false;
    }
  }
}
