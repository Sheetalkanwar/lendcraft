import { Routes } from '@angular/router';
import { guestGuard } from '../../core/guards/auth.guard';

export const AUTH_ROUTES: Routes = [
  {
    path: '',
    redirectTo: 'login',
    pathMatch: 'full',
  },
  {
    path: 'login',
    canActivate: [guestGuard],
    loadComponent: () => import('./pages/login/login').then((m) => m.Login),
    title: 'Sign In — LendCraft',
  },
  {
    path: 'signup',
    canActivate: [guestGuard],
    loadComponent: () => import('./pages/signup/signup').then((m) => m.Signup),
    title: 'Create Account — LendCraft',
  },
  {
    path: 'complete-profile',
    canActivate: [guestGuard],
    loadComponent: () =>
      import('./pages/complete-profile/complete-profile').then((m) => m.CompleteProfile),
    title: 'Complete Profile — LendCraft',
  },
  {
    path: 'forgot-password',
    redirectTo: 'login',
    pathMatch: 'full',
  },
  {
    path: 'reset-password',
    redirectTo: 'login',
    pathMatch: 'full',
  },
];
