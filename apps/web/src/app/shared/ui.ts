import { Component, computed, input, model, output } from '@angular/core';
import { choiceText, fcfa, initials } from '../core/format';
import type { OrderItem, ShopBrand } from '../core/models';

const ICONS = {
  back: 'M15 5l-7 7 7 7',
  next: 'M9 5l7 7-7 7',
  plus: 'M12 5v14M5 12h14',
  minus: 'M5 12h14',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  chat: 'M4 20l1.4-4.2A8 8 0 1 1 8.5 19z',
  phone:
    'M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a1 1 0 0 1-1 1A15 15 0 0 1 4 5a1 1 0 0 1 1-1z',
  map: 'M12 21s7-6.2 7-11.5A7 7 0 0 0 5 9.5C5 14.8 12 21 12 21zM12 12a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z',
  upload: 'M12 16V4M7 9l5-5 5 5M4 20h16',
  photo: 'M4 6h16v13H4zM4 16l5-5 4 4 2-2 5 5M15.500 10h.01',
  bell: 'M6 16V11a6 6 0 0 1 12 0v5l1.500 2h-15zM10 21h4',
  trash: 'M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13',
} as const;

@Component({
  selector: 'app-icon',
  template: `<svg
    [attr.width]="size()"
    [attr.height]="size()"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="2"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <path [attr.d]="path()" />
  </svg>`,
  styles: `
    :host {
      display: inline-flex;
    }
  `,
})
export class Icon {
  readonly name = input.required<keyof typeof ICONS>();
  readonly size = input(20);
  protected readonly path = computed(() => ICONS[this.name()]);
}

@Component({
  selector: 'app-logo',
  template: `@if (shop().logoUrl; as url) {
      <img [src]="url" alt="" />
    } @else {
      {{ mono() }}
    }`,
  styles: `
    :host {
      width: var(--size, 40px);
      height: var(--size, 40px);
      flex: none;
      display: flex;
      align-items: center;
      justify-content: center;
      overflow: hidden;
      border-radius: 50%;
      background: #fff;
      color: var(--ink);
      font: 700 calc(var(--size, 40px) * 0.37) var(--display);
    }
    img {
      width: 100%;
      height: 100%;
      object-fit: cover;
    }
  `,
})
export class Logo {
  readonly shop = input.required<Pick<ShopBrand, 'name' | 'logoUrl'>>();
  protected readonly mono = computed(() => initials(this.shop().name));
}

@Component({
  selector: 'app-photo',
  imports: [Icon],
  template: `@if (url(); as src) {
      <img [src]="src" [alt]="alt()" [attr.loading]="eager() ? 'eager' : 'lazy'" decoding="async" />
    } @else {
      <app-icon name="photo" [size]="28" />
    }`,
  styles: `
    :host {
      display: flex;
      align-items: center;
      justify-content: center;
      overflow: hidden;
      background: var(--photo);
      color: var(--field);
    }
    img {
      width: 100%;
      height: 100%;
      object-fit: cover;
    }
  `,
})
export class Photo {
  readonly url = input.required<string | null>();
  readonly alt = input('');
  readonly eager = input(false);
}

/** Coloured bar at the top of a customer page. */
@Component({
  selector: 'app-top-bar',
  imports: [Icon, Logo],
  template: `
    <button type="button" class="icon-btn" aria-label="Retour" (click)="back.emit()">
      <app-icon name="back" [size]="22" />
    </button>
    <strong class="grow">{{ title() }}</strong>
    <app-logo [shop]="shop()" />
  `,
  styles: `
    :host {
      display: flex;
      align-items: center;
      gap: 6px;
      padding: 10px 20px 10px 12px;
      background: var(--accent);
      color: var(--on);
      font-size: 17px;
    }
  `,
})
export class TopBar {
  readonly title = input.required<string>();
  readonly shop = input.required<ShopBrand>();
  readonly back = output();
}

@Component({
  selector: 'app-item-line',
  imports: [Photo],
  template: `
    <app-photo [url]="item().photoUrl" />
    <div class="grow">
      <strong>{{ item().name }}</strong>
      <div class="small muted">{{ choice() }}</div>
    </div>
    <span class="display price">{{ total() }}</span>
  `,
  styles: `
    :host {
      display: flex;
      align-items: center;
      gap: 14px;
    }
    app-photo {
      width: 76px;
      height: 76px;
      flex: none;
      border-radius: 14px;
    }
    .price {
      font-size: 19px;
      white-space: nowrap;
    }
  `,
})
export class ItemLine {
  readonly item =
    input.required<
      Pick<
        OrderItem,
        'name' | 'photoUrl' | 'colorName' | 'size' | 'quantity' | 'unitPrice' | 'preorder'
      >
    >();
  protected readonly choice = computed(() => choiceText(this.item()));
  protected readonly total = computed(() => fcfa(this.item().unitPrice * this.item().quantity));
}

@Component({
  selector: 'app-switch',
  template: `<button
    type="button"
    role="switch"
    [attr.aria-checked]="on()"
    [attr.aria-label]="label()"
    [disabled]="disabled()"
    (click)="on.set(!on())"
  >
    <span [class.on]="on()"><i></i></span>
  </button>`,
  styles: `
    button {
      width: 60px;
      height: 44px;
      padding: 5px 0;
      flex: none;
    }
    span {
      display: flex;
      width: 60px;
      height: 34px;
      padding: 4px;
      border-radius: 17px;
      background: var(--field);
    }
    span.on {
      justify-content: flex-end;
      background: var(--ink);
    }
    i {
      width: 26px;
      height: 26px;
      border-radius: 50%;
      background: #fff;
    }
  `,
})
export class Switch {
  readonly on = model.required<boolean>();
  readonly label = input.required<string>();
  readonly disabled = input(false);
}

@Component({
  selector: 'app-segmented',
  template: `@for (option of options(); track option[0]) {
    <button
      type="button"
      [attr.aria-pressed]="value() === option[0]"
      (click)="value.set(option[0])"
    >
      {{ option[1] }}
    </button>
  }`,
  styles: `
    :host {
      display: flex;
      gap: 4px;
      padding: 4px;
      border-radius: 12px;
      background: var(--soft);
    }
    button {
      flex: 1;
      min-height: 44px;
      padding: 4px 6px;
      border-radius: 9px;
      font-size: 15px;
      font-weight: 600;
      line-height: 1.2;
      text-align: center;
    }
    button[aria-pressed='true'] {
      background: var(--ink);
      color: #fff;
    }
  `,
})
export class Segmented<T extends string> {
  readonly value = model.required<T>();
  readonly options = input.required<readonly (readonly [T, string])[]>();
}

@Component({
  selector: 'app-stepper',
  imports: [Icon],
  template: `
    <button
      type="button"
      class="icon-btn"
      [attr.aria-label]="'Diminuer : ' + label()"
      [disabled]="disabled() || value() <= min()"
      (click)="move(-1)"
    >
      <app-icon name="minus" [size]="18" />
    </button>
    <span aria-live="polite">{{ value() }}{{ unit() ? ' ' + unit() : '' }}</span>
    <button
      type="button"
      class="icon-btn"
      [attr.aria-label]="'Augmenter : ' + label()"
      [disabled]="disabled() || value() >= max()"
      (click)="move(1)"
    >
      <app-icon name="plus" [size]="18" />
    </button>
  `,
  styles: `
    :host {
      display: inline-flex;
      align-items: center;
      flex: none;
      border: 1.5px solid var(--field);
      border-radius: 12px;
    }
    span {
      min-width: 28px;
      text-align: center;
      font-weight: 700;
      white-space: nowrap;
    }
  `,
})
export class Stepper {
  readonly value = model.required<number>();
  readonly min = input(1);
  readonly max = input.required<number>();
  readonly by = input(1);
  readonly unit = input('');
  readonly label = input.required<string>();
  readonly disabled = input(false);

  protected move(direction: 1 | -1): void {
    const next = this.value() + direction * this.by();
    this.value.set(Math.min(this.max(), Math.max(this.min(), next)));
  }
}
