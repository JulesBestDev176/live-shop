import { Component, inject } from '@angular/core';
import { CheckoutStore } from './checkout.store';

@Component({
  selector: 'app-method-picker',
  template: `@if (checkout.methods().length > 1) {
    <div role="group" aria-label="Payer avec">
      @for (option of checkout.methods(); track option.kind) {
        <button
          type="button"
          [attr.aria-pressed]="checkout.method()?.kind === option.kind"
          (click)="checkout.set({ method: option.kind })"
        >
          {{ option.label }}
        </button>
      }
    </div>
  }`,
  styles: `
    div {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
    }
    button {
      flex: 1 1 40%;
      min-height: 46px;
      padding: 0 10px;
      border: 2px solid #d5d8de;
      border-radius: 12px;
      font-weight: 700;
      text-align: center;
    }
    button[aria-pressed='true'] {
      border-color: var(--ink);
    }
  `,
})
export class MethodPicker {
  protected readonly checkout = inject(CheckoutStore);
}
