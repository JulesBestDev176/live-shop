import { inject } from '@angular/core';
import { type CanActivateFn, RedirectCommand, Router, type Routes } from '@angular/router';
import { SessionStore } from '../core/session.store';
import { BlockedPage } from './blocked-page';
import { DeliverySettingsPage } from './delivery-settings-page';
import { HelpersPage } from './helpers';
import { LivePage } from './live-page';
import { OfflinePage } from './offline-page';
import { OrdersPage } from './orders-page';
import { PaymentSettingsPage } from './payment-settings-page';
import { ProductPage } from './product-page';
import { ProductsPage } from './products-page';
import { RulesPage } from './rules-page';
import { SellerFrame } from './seller-frame';
import { SellerStore } from './seller.store';
import { ShopSettingsPage } from './shop-settings-page';

const hasShop: CanActivateFn = async () => {
  const router = inject(Router);
  let account;
  try {
    account = await inject(SessionStore).load();
  } catch {
    return new RedirectCommand(router.parseUrl('/vendeuse/hors-ligne'), {
      skipLocationChange: true,
    });
  }
  if (!account) return router.parseUrl('/vendeuse/connexion');
  if (account.hasShop) return true;
  return router.parseUrl(account.role === 'admin' ? '/admin' : '/vendeuse/connexion');
};

const isOwner: CanActivateFn = async () => {
  const router = inject(Router);
  const account = await inject(SessionStore).load();
  return account?.isHelper ? router.parseUrl('/vendeuse/live') : true;
};

const routes: Routes = [
  { path: 'hors-ligne', component: OfflinePage },
  {
    path: '',
    component: SellerFrame,
    canActivate: [hasShop],
    providers: [SellerStore],
    children: [
      { path: '', pathMatch: 'full', redirectTo: 'live' },
      { path: 'live', component: LivePage },
      { path: 'commandes', component: OrdersPage },
      {
        path: '',
        canActivate: [isOwner],
        children: [
          { path: 'articles', component: ProductsPage },
          { path: 'articles/:id', component: ProductPage },
          { path: 'boutique', component: ShopSettingsPage },
          { path: 'boutique/paiement', component: PaymentSettingsPage },
          { path: 'boutique/livraison', component: DeliverySettingsPage },
          { path: 'boutique/regles', component: RulesPage },
          { path: 'boutique/bloques', component: BlockedPage },
          { path: 'boutique/aides', component: HelpersPage },
        ],
      },
    ],
  },
];
export default routes;
