import { Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Icon } from '../shared/ui';

@Component({
  selector: 'app-page-title',
  imports: [Icon, RouterLink],
  template: `
    <a class="icon-btn" aria-label="Retour" [routerLink]="back()">
      <app-icon name="back" [size]="22" />
    </a>
    <h1>{{ title() }}</h1>
  `,
  styles: `
    :host {
      display: flex;
      align-items: center;
      gap: 4px;
      padding: 12px 12px 4px;
    }
    h1 {
      font-size: 22px;
    }
  `,
})
export class PageTitle {
  readonly title = input.required<string>();
  readonly back = input.required<string>();
}
