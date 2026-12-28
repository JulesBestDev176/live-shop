import type { Routes } from '@angular/router';

// Each audience downloads only its own pages.
export const routes: Routes = [
  { path: 'b/:slug', loadChildren: () => import('./customer/shop.routes') },
  { path: 'c/:token', loadComponent: () => import('./customer/order-page') },
  { path: 'aide/:token', loadComponent: () => import('./seller/join-page') },
  { path: 'connexion', redirectTo: 'vendeuse/connexion' },
  // Inside the installed application, which only covers /vendeuse.
  { path: 'vendeuse/connexion', loadComponent: () => import('./seller/sign-in-page') },
  { path: 'vendeuse', loadChildren: () => import('./seller/seller.routes') },
  { path: 'admin', loadChildren: () => import('./admin/admin.routes') },
  { path: '', pathMatch: 'full', redirectTo: 'vendeuse' },
  { path: '**', loadComponent: () => import('./not-found-page') },
];
