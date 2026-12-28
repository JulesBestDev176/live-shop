import { inject } from '@angular/core';
import { type CanActivateFn, Router, type Routes } from '@angular/router';
import { SessionStore } from '../core/session.store';
import { AdminFrame } from './admin-frame';
import { AdminPaymentsPage } from './payments-page';
import { AdminSettingsPage } from './settings-page';
import { AdminShopsPage } from './shops-page';
import { OverviewPage } from './overview-page';

const isAdmin: CanActivateFn = async () => {
  const router = inject(Router);
  const account = await inject(SessionStore).load();
  if (account?.role === 'admin') return true;
  return router.parseUrl(account ? '/vendeuse' : '/vendeuse/connexion');
};

const routes: Routes = [
  {
    path: '',
    component: AdminFrame,
    canActivate: [isAdmin],
    children: [
      { path: '', component: OverviewPage },
      { path: 'vendeuses', component: AdminShopsPage },
      { path: 'paiements', component: AdminPaymentsPage },
      { path: 'reglages', component: AdminSettingsPage },
    ],
  },
];
export default routes;
