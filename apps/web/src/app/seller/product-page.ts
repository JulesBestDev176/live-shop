import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { Router } from '@angular/router';
import { Api, ApiError } from '../core/api';
import { digits } from '../core/format';
import type { SellerProduct } from '../core/models';
import { Toast } from '../core/toast';
import { Icon, Photo, Switch } from '../shared/ui';
import { COLORS } from './colors';
import { PageTitle } from './page-title';
import { SellerStore } from './seller.store';

interface Cell {
  stock: number;
  /** Quantity when the form was opened, absent for a new choice. */
  previousStock?: number;
}
interface Color {
  name: string;
  hex: string;
  cells: Record<string, Cell>;
}

const SINGLE = '';

@Component({
  imports: [Icon, PageTitle, Photo, Switch],
  templateUrl: './product-page.html',
  styleUrl: './product-page.css',
})
export class ProductPage {
  /** A product id, or "nouveau". */
  readonly id = input.required<string>();

  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly toast = inject(Toast);
  protected readonly store = inject(SellerStore);
  protected readonly palette = COLORS;
  protected readonly digits = digits;

  protected readonly product = signal<SellerProduct | null>(null);
  protected readonly ready = signal(false);
  protected readonly saving = signal(false);
  protected readonly name = signal('');
  protected readonly price = signal(0);
  protected readonly sizes = signal<string[]>([SINGLE]);
  protected readonly colors = signal<Color[]>([]);
  protected readonly preorder = signal(false);
  protected readonly preorderDays = signal(0);
  protected readonly preorderMax = signal(20);
  protected readonly picking = signal<'color' | 'sizes' | null>(null);
  protected readonly sizesText = signal('');
  protected readonly otherName = signal('');
  protected readonly otherHex = signal('#C8104B');
  private readonly file = signal<File | null>(null);
  protected readonly preview = signal<string | null>(null);

  protected readonly isNew = computed(() => this.id() === 'nouveau');
  protected readonly photoUrl = computed(() => this.preview() ?? this.product()?.photoUrl ?? null);
  private readonly usualDays = computed(() => this.store.shop()?.settings.preorder_days ?? 0);
  protected readonly freeColors = computed(() =>
    COLORS.filter(([name]) => !this.colors().some((color) => color.name === name)),
  );

  constructor() {
    effect(() => {
      const id = this.id();
      untracked(() => void this.open(id));
    });
  }

  protected setQuantity(color: Color, size: string, text: string): void {
    this.colors.update((colors) =>
      colors.map((item) =>
        item === color
          ? {
              ...item,
              cells: { ...item.cells, [size]: { ...item.cells[size], stock: digits(text) } },
            }
          : item,
      ),
    );
  }

  protected addColor(name: string, hex: string): void {
    const clean = name.trim();
    if (!clean) return this.toast.show('Donnez un nom à cette couleur.');
    if (this.colors().some((color) => color.name.toLowerCase() === clean.toLowerCase())) {
      return this.toast.show('Cette couleur est déjà dans la liste.');
    }
    const cells = Object.fromEntries(this.sizes().map((size) => [size, { stock: 0 }]));
    this.colors.update((colors) => [...colors, { name: clean, hex, cells }]);
    this.otherName.set('');
    this.picking.set(null);
  }

  protected removeColor(color: Color): void {
    this.colors.update((colors) => colors.filter((item) => item !== color));
  }

  protected editSizes(): void {
    this.sizesText.set(this.sizes().filter(Boolean).join(', '));
    this.picking.set('sizes');
  }

  protected saveSizes(): void {
    const typed = this.sizesText()
      .split(/[,;\s]+/)
      .map((size) => size.trim().slice(0, 12))
      .filter(Boolean);
    const sizes = typed.length ? [...new Set(typed)] : [SINGLE];
    this.sizes.set(sizes);
    this.colors.update((colors) =>
      colors.map((color) => ({
        ...color,
        cells: Object.fromEntries(sizes.map((size) => [size, color.cells[size] ?? { stock: 0 }])),
      })),
    );
    this.picking.set(null);
  }

  protected choosePhoto(event: Event): void {
    const file = (event.target as HTMLInputElement).files?.[0];
    if (!file) return;
    this.file.set(file);
    this.preview.set(URL.createObjectURL(file));
  }

  protected async save(event: Event): Promise<void> {
    event.preventDefault();
    if (this.saving()) return;
    if (!this.colors().length) return this.toast.show('Ajoutez au moins une couleur.');
    this.saving.set(true);
    const saved = await this.toast.attempt(async () => {
      const body = {
        name: this.name(),
        price: this.price(),
        preorderEnabled: this.preorder(),
        preorderDays: this.preorder() && this.preorderDays() ? this.preorderDays() : null,
        preorderMax: this.preorder() ? this.preorderMax() : 0,
        variants: this.colors().flatMap((color) =>
          this.sizes().map((size) => ({
            colorName: color.name,
            colorHex: color.hex,
            size,
            ...color.cells[size]!,
          })),
        ),
      };
      const product = this.isNew()
        ? await this.api.post<SellerProduct>('/seller/products', body)
        : await this.api.put<SellerProduct>(`/seller/products/${this.id()}`, body);
      const file = this.file();
      if (!file) return;
      try {
        await this.api.upload(`/seller/products/${product.id}/photo`, file);
      } catch (error) {
        if (!(error instanceof ApiError)) throw error;
        // The product exists: staying on "nouveau" would create it twice.
        await this.store.refresh();
        await this.router.navigate(['/vendeuse/articles', product.id], { replaceUrl: true });
        this.fill(product);
        throw new ApiError(
          error.status,
          error.code,
          `Article enregistré sans la photo. ${error.message}`,
        );
      }
    });
    this.saving.set(false);
    if (saved) await this.leave();
  }

  protected async archive(): Promise<void> {
    if (!confirm('Retirer cet article de la vente ? Vous pourrez le remettre plus tard.')) return;
    const done = await this.toast.attempt(() =>
      this.api.post(`/seller/products/${this.id()}/archive`),
    );
    if (done) await this.leave();
  }

  private async open(id: string): Promise<void> {
    if (id === 'nouveau') {
      this.preorderDays.set(this.usualDays());
      this.ready.set(true);
      return;
    }
    if (this.product()?.id === id) return;
    const found = await this.toast.attempt(async () =>
      this.fill(await this.api.get<SellerProduct>(`/seller/products/${id}`)),
    );
    if (!found) await this.leave();
  }

  private fill(product: SellerProduct): void {
    this.product.set(product);
    this.name.set(product.name);
    this.price.set(product.price);
    this.preorder.set(product.preorderEnabled);
    this.preorderDays.set(product.preorderDays ?? this.usualDays());
    this.preorderMax.set(product.preorderMax || 20);
    this.sizes.set([...new Set(product.variants.map((variant) => variant.size))]);
    const colors = new Map<string, Color>();
    for (const { colorName, colorHex, size, stock } of product.variants) {
      const color = colors.get(colorName) ?? { name: colorName, hex: colorHex, cells: {} };
      color.cells[size] = { stock, previousStock: stock };
      colors.set(colorName, color);
    }
    this.colors.set([...colors.values()]);
    this.ready.set(true);
  }

  private async leave(): Promise<void> {
    await this.store.refresh();
    await this.router.navigateByUrl('/vendeuse/articles');
  }
}
