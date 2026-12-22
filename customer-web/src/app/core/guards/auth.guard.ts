import { isPlatformBrowser } from '@angular/common';
import { inject, PLATFORM_ID } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { map, switchMap } from 'rxjs';
import { AuthService } from '../services/auth.service';

const APP_HANDOFF_RETURN_KEY = 'lx_app_handoff_return';

function sanitizeReturnAppUrl(raw: string | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  return trimmed.startsWith('lendcraft://') ? trimmed : null;
}

export const authGuard: CanActivateFn = (route, state) => {
  const auth = inject(AuthService);
  const router = inject(Router);
  const platformId = inject(PLATFORM_ID);

  const handoffToken = route.queryParamMap.get('handoff')?.trim() || '';
  const source = route.queryParamMap.get('source')?.trim() || '';
  const rawReturnAppUrl = route.queryParamMap.get('returnAppUrl');

  if (handoffToken) {
    if (!isPlatformBrowser(platformId)) {
      // Never consume single-use handoff tokens on the SSR pass; let the browser exchange it.
      return true;
    }

    const safeReturn =
      sanitizeReturnAppUrl(rawReturnAppUrl) ||
      (source === 'app' ? 'lendcraft://kyc-verification' : null);
    if (safeReturn) {
      try {
        sessionStorage.setItem(APP_HANDOFF_RETURN_KEY, safeReturn);
      } catch {
        // Ignore storage access errors in restricted webviews.
      }
    }

    return auth.whenReady().pipe(
      switchMap(() => auth.exchangeWebHandoff(handoffToken)),
      map((exchanged) => {
        if (exchanged || auth.isAuthenticated()) {
          const cleanTree = router.parseUrl(state.url);
          delete cleanTree.queryParams['handoff'];
          delete cleanTree.queryParams['returnAppUrl'];
          delete cleanTree.queryParams['source'];
          return cleanTree;
        }

        auth.setReturnUrl(state.url);
        return router.createUrlTree(['/auth/login'], {
          queryParams: { returnUrl: state.url },
        });
      }),
    );
  }

  return auth.whenReady().pipe(
    map(() => {
      if (auth.isAuthenticated()) {
        return true;
      }

      auth.setReturnUrl(state.url);
      return router.createUrlTree(['/auth/login'], {
        queryParams: { returnUrl: state.url },
      });
    }),
  );
};

export const guestGuard: CanActivateFn = (_route, state) => {
  const auth = inject(AuthService);
  const router = inject(Router);

  return auth.whenReady().pipe(
    map(() => {
      if (!auth.isAuthenticated()) {
        return true;
      }

      // Prefer intended destination from query or in-memory returnUrl — never force Home.
      const queryReturn = state.root.queryParamMap.get('returnUrl');
      if (queryReturn) {
        auth.setReturnUrl(queryReturn);
      }
      const target = auth.getReturnUrl();
      return router.parseUrl(target);
    }),
  );
};
