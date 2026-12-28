import type { Routes } from '@angular/router';
import { ArticlePage } from './article-page';
import { CatalogStore } from './catalog.store';
import { CheckoutStore } from './checkout.store';
import { CheckoutPage } from './checkout-page';
import { ShopFrame } from './shop-frame';
import { ShopPage } from './shop-page';

const routes: Routes = [
  {
    path: '',
    component: ShopFrame,
    providers: [CatalogStore, CheckoutStore],
    children: [
      { path: '', component: ShopPage },
      { path: ':productId', component: ArticlePage },
      { path: ':productId/livraison', component: CheckoutPage },
    ],
  },
];
export default routes;
