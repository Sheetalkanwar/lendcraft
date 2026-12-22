import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';

/**
 * DigiLocker provider return target.
 * - Popup opener: notify parent and close (parent owns fetch).
 * - Same-tab fallback: resume on /verification with client_id.
 * Never falls through to app `**` → Home.
 */
@Component({
  selector: 'app-digilocker-callback',
  standalone: true,
  template: `
    <div class="lx-dl-cb">
      <p>{{ message() }}</p>
      @if (appReturnUrl()) {
        <a [href]="appReturnUrl()" class="lx-dl-cb__btn">Return to LendCraft App</a>
      }
    </div>
  `,
  styles: [
    `
      .lx-dl-cb {
        min-height: 40vh;
        display: grid;
        place-items: center;
        align-content: center;
        gap: 1rem;
        padding: 2rem;
        text-align: center;
        color: #334155;
        font-family: system-ui, sans-serif;
      }
      .lx-dl-cb__btn {
        display: inline-block;
        padding: 0.8rem 1.4rem;
        border-radius: 0.75rem;
        background: #ea580c;
        color: #ffffff;
        font-weight: 700;
        text-decoration: none;
      }
    `,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DigilockerCallbackComponent implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);

  readonly message = signal('Completing DigiLocker verification…');
  readonly appReturnUrl = signal<string | null>(null);

  ngOnInit(): void {
    const params = this.route.snapshot.queryParamMap;
    const clientId =
      params.get('client_id') ||
      params.get('clientId') ||
      params.get('verification_id') ||
      (typeof localStorage !== 'undefined'
        ? localStorage.getItem('digilocker_client_id')
        : null);
    const source = (params.get('source') || '').trim().toLowerCase();

    if (source === 'app') {
      const deepLink = clientId
        ? `lendcraft://digilocker-callback?client_id=${encodeURIComponent(clientId)}`
        : 'lendcraft://digilocker-callback';
      this.appReturnUrl.set(deepLink);
      this.message.set('Completing Aadhaar verification… Returning to LendCraft.');
      if (typeof window !== 'undefined') {
        try {
          window.location.replace(deepLink);
        } catch {
          window.location.href = deepLink;
        }
      }
      return;
    }

    const hasOpener =
      typeof window !== 'undefined' &&
      !!window.opener &&
      !window.opener.closed;

    if (hasOpener) {
      try {
        window.opener.postMessage(
          {
            type: 'lendcraft-digilocker-complete',
            client_id: clientId,
          },
          window.location.origin,
        );
      } catch {
        /* cross-origin opener — parent still polls */
      }
      this.message.set('Verification complete. You can close this window.');
      window.setTimeout(() => {
        try {
          window.close();
        } catch {
          /* ignore */
        }
        // If the browser blocks close, still land on verification.
        void this.router.navigate(['/verification'], {
          queryParams: clientId ? { client_id: clientId } : {},
          replaceUrl: true,
        });
      }, 400);
      return;
    }

    void this.router.navigate(['/verification'], {
      queryParams: clientId ? { client_id: clientId } : {},
      replaceUrl: true,
    });
  }
}
