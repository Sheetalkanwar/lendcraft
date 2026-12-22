import {
  ChangeDetectionStrategy,
  Component,
  OnInit,
  inject,
  signal,
} from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { AuthService } from '../../../../core/services/auth.service';
import { PaymentService } from '../../services/payment.service';

@Component({
  selector: 'app-payment-status',
  standalone: true,
  template: `
    <div class="lx-paystat">
      <section class="lx-paystat__card">
        @if (state() === 'verifying') {
          <div class="lx-paystat__icon is-loading">
            <i class="pi pi-spin pi-spinner" aria-hidden="true"></i>
          </div>
          <h1>Confirming Your Payment…</h1>
          <p>{{ message() }}</p>
        } @else if (state() === 'success') {
          <div class="lx-paystat__icon is-ok">
            <i class="pi pi-check" aria-hidden="true"></i>
          </div>
          <h1>Payment Successful!</h1>
          <p>{{ message() }}</p>
          <div class="lx-paystat__actions">
            <button type="button" class="lx-paystat__btn" (click)="continueNext()">
              {{ nextLabel() }}
            </button>
            @if (appReturnUrl()) {
              <button type="button" class="lx-paystat__btn is-secondary" (click)="viewWebsiteNext()">
                View Verified KYC on Website
              </button>
            }
          </div>
        } @else {
          <div class="lx-paystat__icon is-warn">
            <i class="pi pi-exclamation-triangle" aria-hidden="true"></i>
          </div>
          <h1>Payment Not Confirmed Yet</h1>
          <p>{{ message() }}</p>
          <div class="lx-paystat__actions">
            @if (orderId()) {
              <button type="button" class="lx-paystat__btn" (click)="recheckNow()">
                Check Payment Status Again
              </button>
            }
            <button type="button" class="lx-paystat__btn is-secondary" (click)="goBack()">
              {{ backLabel() }}
            </button>
          </div>
        }
      </section>
    </div>
  `,
  styles: [
    `
      .lx-paystat {
        min-height: 60vh;
        display: grid;
        place-items: center;
        padding: 2rem 1rem;
      }
      .lx-paystat__card {
        width: 100%;
        max-width: 440px;
        background: #ffffff;
        border: 1px solid #e2e8f0;
        border-radius: 1.25rem;
        padding: 2rem 1.5rem;
        text-align: center;
        box-shadow: 0 12px 32px rgba(13, 59, 62, 0.08);
      }
      .lx-paystat__icon {
        width: 4rem;
        height: 4rem;
        border-radius: 999px;
        display: grid;
        place-items: center;
        margin: 0 auto 1rem;
        font-size: 1.75rem;
      }
      .lx-paystat__icon.is-loading {
        background: #eff6ff;
        color: #1d4ed8;
      }
      .lx-paystat__icon.is-ok {
        background: #dcfce7;
        color: #15803d;
      }
      .lx-paystat__icon.is-warn {
        background: #fef3c7;
        color: #b45309;
      }
      .lx-paystat__card h1 {
        margin: 0 0 0.5rem;
        font-size: 1.4rem;
        font-weight: 800;
        color: #0f172a;
      }
      .lx-paystat__card p {
        margin: 0 0 1.5rem;
        color: #475569;
        font-size: 0.95rem;
        line-height: 1.5;
      }
      .lx-paystat__actions {
        display: flex;
        flex-direction: column;
        gap: 0.65rem;
      }
      .lx-paystat__btn {
        width: 100%;
        padding: 0.85rem 1.2rem;
        border-radius: 0.75rem;
        border: none;
        background: #0d3b3e;
        color: #ffffff;
        font-weight: 700;
        font-size: 0.95rem;
        cursor: pointer;
      }
      .lx-paystat__btn.is-secondary {
        background: #f1f5f9;
        color: #0f172a;
        border: 1px solid #cbd5e1;
      }
    `,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PaymentStatusComponent implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly paymentApi = inject(PaymentService);
  private readonly auth = inject(AuthService);

  readonly state = signal<'verifying' | 'success' | 'pending'>('verifying');
  readonly message = signal('Please wait while we verify your payment with Cashfree…');
  readonly orderId = signal<string>('');
  readonly purpose = signal<string>('kyc_fee');
  readonly nextRoute = signal<string>('/verification');
  readonly nextLabel = signal<string>('Continue to KYC Verification');
  readonly backLabel = signal<string>('Back to KYC Verification');
  readonly appReturnUrl = signal<string | null>(null);

  ngOnInit(): void {
    const qp = this.route.snapshot.queryParamMap;
    const oid = (qp.get('order_id') || qp.get('orderId') || '').trim();
    const rawPurpose = (qp.get('purpose') || '').trim().toLowerCase();
    const resolvedPurpose =
      rawPurpose || (oid.startsWith('cf_kyc_') ? 'kyc_fee' : 'down_payment');

    this.orderId.set(oid);
    this.purpose.set(resolvedPurpose);

    if (resolvedPurpose === 'kyc_fee') {
      const returnUrl = this.readAppHandoffReturnUrl(true);
      this.appReturnUrl.set(returnUrl);
      this.nextRoute.set('/verification');
      this.nextLabel.set(returnUrl ? 'Return to LendCraft App' : 'View Verified KYC');
      this.backLabel.set('Return to KYC Verification');
    } else if (resolvedPurpose === 'down_payment') {
      this.nextRoute.set('/order/confirmation');
      this.nextLabel.set('View Order Confirmation');
      this.backLabel.set('Return to Down Payment');
    } else if (resolvedPurpose === 'emi') {
      this.nextRoute.set('/my-emi');
      this.nextLabel.set('Go to My EMIs');
      this.backLabel.set('Go to My EMIs');
    } else {
      this.nextRoute.set('/my-orders');
      this.nextLabel.set('View My Orders');
      this.backLabel.set('Go to My Orders');
    }

    if (!oid) {
      this.state.set('pending');
      this.message.set('Missing order reference. Return to your previous page to check payment status.');
      return;
    }

    this.verifyWithRetry(0);
  }

  recheckNow(): void {
    this.state.set('verifying');
    this.message.set('Re-checking payment status with Cashfree…');
    this.verifyWithRetry(0);
  }

  continueNext(): void {
    const returnUrl = this.appReturnUrl();
    if (returnUrl && typeof window !== 'undefined') {
      window.location.href = returnUrl;
      return;
    }
    void this.router.navigateByUrl(this.nextRoute());
  }

  viewWebsiteNext(): void {
    void this.router.navigateByUrl(this.nextRoute());
  }

  goBack(): void {
    if (this.purpose() === 'down_payment') {
      void this.router.navigateByUrl('/application/down-payment');
      return;
    }
    void this.router.navigateByUrl(this.nextRoute());
  }

  private readAppHandoffReturnUrl(completed: boolean): string | null {
    if (typeof window === 'undefined' || typeof sessionStorage === 'undefined') {
      return null;
    }
    try {
      const raw = (sessionStorage.getItem('lx_app_handoff_return') || '').trim();
      if (!raw.startsWith('lendcraft://')) return null;
      if (!completed || raw.includes('kycCompleted=')) return raw;
      return `${raw}${raw.includes('?') ? '&' : '?'}kycCompleted=1`;
    } catch {
      return null;
    }
  }

  private verifyWithRetry(attempt: number): void {
    const oid = this.orderId();
    const p = this.purpose();

    if (p === 'kyc_fee') {
      this.paymentApi.verifyKycFee({ orderId: oid }).subscribe({
        next: () => {
          const returnUrl = this.appReturnUrl();
          this.state.set('success');
          this.message.set(
            returnUrl
              ? '₹399 KYC verification fee confirmed! Returning you to the LendCraft app…'
              : '₹399 KYC verification fee confirmed! Your KYC is now verified and permanently locked.',
          );
          this.auth.fetchMe().subscribe({ error: () => undefined });
          window.setTimeout(() => {
            if (returnUrl && typeof window !== 'undefined') {
              window.location.href = returnUrl;
              return;
            }
            void this.router.navigateByUrl('/verification');
          }, 1200);
        },
        error: (err: unknown) => this.handleVerifyError(err, attempt),
      });
      return;
    }

    if (p === 'down_payment') {
      this.paymentApi.verify({ orderId: oid }).subscribe({
        next: () => {
          this.state.set('success');
          this.message.set('Your down payment is confirmed! Redirecting to order confirmation…');
          window.setTimeout(() => void this.router.navigateByUrl('/order/confirmation'), 1500);
        },
        error: (err: unknown) => this.handleVerifyError(err, attempt),
      });
      return;
    }

    // Fallback for direct / emi return
    this.state.set('success');
    this.message.set('Thank you! Redirecting you to view your updated status.');
    window.setTimeout(() => void this.router.navigateByUrl(this.nextRoute()), 1500);
  }

  private handleVerifyError(err: unknown, attempt: number): void {
    const httpErr = err as {
      error?: { code?: string; message?: string; details?: { code?: string } };
    };
    const code = httpErr?.error?.code || httpErr?.error?.details?.code;
    if (code === 'PAYMENT_NOT_PAID' && attempt < 4) {
      window.setTimeout(() => this.verifyWithRetry(attempt + 1), 2000);
      return;
    }
    this.state.set('pending');
    this.message.set(
      httpErr?.error?.message ||
        'We have not received final confirmation from your UPI app yet. If the amount was debited, tap "Check Payment Status Again".',
    );
  }
}
