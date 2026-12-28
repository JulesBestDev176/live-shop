import { Component, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { Toast } from './core/toast';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet],
  template: `
    <router-outlet />
    <div class="toast" role="alert">
      @if (toast.text(); as text) {
        <span>{{ text }}</span>
      }
    </div>
  `,
  styles: `
    .toast {
      position: fixed;
      inset: auto 0 96px;
      z-index: 10;
      display: flex;
      justify-content: center;
      padding: 0 20px;
      pointer-events: none;
    }
    span {
      max-width: 440px;
      padding: 14px 18px;
      border-radius: 14px;
      background: var(--ink);
      color: #fff;
      font-weight: 600;
      font-size: 15px;
    }
  `,
})
export class App {
  protected readonly toast = inject(Toast);
}
