import { Component, computed, inject } from '@angular/core';
import { Installable } from './installable';
import { SellerStore } from './seller.store';

@Component({
  selector: 'app-install-app',
  template: `
    @if (installable.way(); as way) {
      <section class="stack">
        <div class="row">
          <img [src]="icon()" alt="" width="56" height="56" />
          <div>
            <strong>Votre boutique sur l’écran d’accueil</strong>
            <p class="small muted">
              @switch (way) {
                @case ('button') {
                  Elle s’ouvre en plein écran, comme une application.
                }
                @case ('iphone') {
                  Dans Safari, touchez Partager, puis « Sur l’écran d’accueil ». Vous devrez vous
                  reconnecter une fois.
                }
                @case ('menu') {
                  Dans le menu de votre navigateur, choisissez « Installer » ou « Ajouter à l’écran
                  d’accueil ».
                }
              }
            </p>
          </div>
        </div>
        @if (way === 'button') {
          <button type="button" class="btn quiet" (click)="installable.install()">Installer</button>
        }
      </section>
    }
  `,
  styles: `
    img {
      flex: none;
      border-radius: 14px;
    }
  `,
})
export class InstallApp {
  protected readonly installable = inject(Installable);
  private readonly store = inject(SellerStore);

  protected readonly icon = computed(() => {
    const shop = this.store.shop();
    const version = encodeURIComponent(`${shop?.accentColor}${shop?.logoUrl ?? ''}`);
    return `/api/shops/${shop?.slug}/icon/180?v=${version}`;
  });
}
