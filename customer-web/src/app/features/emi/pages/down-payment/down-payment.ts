import {
  ChangeDetectionStrategy,
  Component,
  OnInit,
  computed,
  inject,
  signal,
} from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { formatInr } from '../../../../shared/utils/currency';
import {
  CreatePaymentOrderResponse,
  DownPaymentContext,
  PaymentService,
  VerifyPaymentPayload,
} from '../../services/payment.service';
import { openRazorpayCheckout } from '../../utils/razorpay-checkout';
import { openCashfreeCheckout } from '../../utils/cashfree-checkout';
import { CartService } from '../../../cart/services/cart.service';
import { PendingCheckoutService } from '../../../checkout/services/pending-checkout.service';

@Component({
  selector: 'app-down-payment',
  templateUrl: './down-payment.html',
  styleUrl: './down-payment.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DownPaymentComponent implements OnInit {
  private readonly paymentApi = inject(PaymentService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly cartService = inject(CartService);
  private readonly pendingCheckout = inject(PendingCheckoutService);

  readonly loading = signal(true);
  readonly paying = signal(false);
  readonly error = signal<string | null>(null);
  /** True once the checkout was dismissed or payment failed. */
  readonly paymentFailed = signal(false);
  readonly cartItemCount = signal(0);
  readonly context = signal<DownPaymentContext | null>(null);
  private applicationId: string | undefined;

  readonly payLabel = computed(() => {
    const amount = this.context()?.paymentSummary.totalPayableToday;
    if (amount === undefined) return 'Pay Down Payment';
    return `Pay ${formatInr(amount)}`;
  });

  ngOnInit(): void {
    this.applicationId =
      this.route.snapshot.queryParamMap.get('applicationId') ?? undefined;
    this.loadContext();
  }

  formatMoney(value: number | null | undefined): string {
    if (value === null || value === undefined) return '—';
    return formatInr(value);
  }

  pay(): void {
    if (this.paying()) return;
    this.paying.set(true);
    this.error.set(null);
    this.paymentFailed.set(false);

    this.paymentApi.createOrder(this.applicationId).subscribe({
      next: (order) => {
        this.applicationId = order.applicationId || this.applicationId;
        if (order.paymentDevBypass) {
          this.completeWithDevBypass(order);
          return;
        }
        void this.openCheckout(order);
      },
      error: (err: unknown) => {
        this.paying.set(false);
        this.error.set(this.paymentApi.error() ?? 'Unable to start payment.');
        this.redirectFromError(err);
      },
    });
  }

  private loadContext(): void {
    this.loading.set(true);
    this.paymentApi.getDownPaymentContext(this.applicationId).subscribe({
      next: (data) => {
        this.loading.set(false);
        this.context.set(data);
        this.applicationId = data.applicationId || this.applicationId;
      },
      error: (err: unknown) => {
        this.loading.set(false);
        this.error.set(this.paymentApi.error() ?? 'Unable to load down payment details.');
        this.redirectFromError(err);
      },
    });
  }

  private completeWithDevBypass(order: CreatePaymentOrderResponse): void {
    // Cashfree dev bypass: backend already treats the order as PAID, just verify.
    if (order.gateway === 'cashfree') {
      this.verifyAndNavigate({ orderId: order.orderId });
      return;
    }
    this.paymentApi.createDevBypassSignature(order.razorpayOrderId).subscribe({
      next: (signed) => this.verifyAndNavigate(signed),
      error: () => {
        this.paying.set(false);
        this.error.set(this.paymentApi.error() ?? 'Dev payment bypass failed.');
      },
    });
  }

  private async openCheckout(order: CreatePaymentOrderResponse): Promise<void> {
    if (order.gateway === 'cashfree') {
      await this.openCashfree(order);
      return;
    }
    await this.openRazorpay(order);
  }

  private async openCashfree(order: CreatePaymentOrderResponse): Promise<void> {
    try {
      if (!order.paymentSessionId) {
        throw new Error('Missing Cashfree payment session');
      }
      const outcome = await openCashfreeCheckout(
        order.paymentSessionId,
        order.cashfreeMode ?? 'sandbox',
      );
      if (outcome === 'redirected') {
        return;
      }
      // Even if the popup was closed, the payment may have gone through
      // (e.g. UPI app), so always ask the backend.
      this.verifyCashfree(order.orderId, 0, outcome === 'dismissed');
    } catch {
      this.handleDismissed();
    }
  }

  /** Backend answers PAYMENT_NOT_PAID while payment is still processing, so retry a few times. */
  private verifyCashfree(orderId: string, attempt: number, fromDismiss: boolean): void {
    this.paymentApi.verify({ orderId }).subscribe({
      next: (result) => this.onVerified(result, orderId),
      error: (err: unknown) => {
        const code = (err as { error?: { details?: { code?: string }; code?: string } })?.error
          ?.details?.code;
        const maxAttempts = fromDismiss ? 1 : 4;
        if (code === 'PAYMENT_NOT_PAID' && attempt + 1 < maxAttempts) {
          setTimeout(() => this.verifyCashfree(orderId, attempt + 1, fromDismiss), 3000);
          return;
        }
        if (code === 'PAYMENT_NOT_PAID') {
          this.handleDismissed();
          return;
        }
        this.paying.set(false);
        this.error.set(this.paymentApi.error() ?? 'Payment verification failed.');
      },
    });
  }

  private async openRazorpay(order: CreatePaymentOrderResponse): Promise<void> {
    try {
      await openRazorpayCheckout({
        key: order.keyId,
        amount: order.amountPaise,
        currency: order.currency,
        name: 'LendCraft',
        description: 'EMI Down Payment',
        order_id: order.razorpayOrderId,
        prefill: order.prefill,
        notes: order.notes,
        theme: { color: '#1a56db' },
        handler: (response) => {
          this.verifyAndNavigate({
            razorpayOrderId: response.razorpay_order_id,
            razorpayPaymentId: response.razorpay_payment_id,
            razorpaySignature: response.razorpay_signature,
          });
        },
        modal: {
          ondismiss: () => this.handleDismissed(),
        },
      });
    } catch {
      this.handleDismissed();
    }
  }

  /** Customer closed the checkout without paying: remember the application for "Resume checkout". */
  private handleDismissed(): void {
    this.rememberPending();
    this.paying.set(false);
    this.paymentFailed.set(true);
    this.trackCartCount();
  }

  backToCart(): void {
    void this.router.navigateByUrl('/cart');
  }

  retryPayment(): void {
    this.pay();
  }

  private rememberPending(): void {
    if (this.applicationId) {
      this.pendingCheckout.save({
        kind: 'EMI_DOWN_PAYMENT',
        applicationId: this.applicationId,
      });
    }
  }

  private trackCartCount(): void {
    this.cartService.getCart().subscribe({
      next: (cart) => this.cartItemCount.set(cart.summary.totalItems),
      error: () => this.cartItemCount.set(0),
    });
  }

  private verifyAndNavigate(payload: VerifyPaymentPayload): void {
    this.paymentApi.verify(payload).subscribe({
      next: (result) =>
        this.onVerified(result, payload.razorpayPaymentId ?? payload.orderId ?? ''),
      error: () => {
        this.paying.set(false);
        this.error.set(this.paymentApi.error() ?? 'Payment verification failed.');
      },
    });
  }

  private onVerified(
    result: { orderNumber?: string | null; orderId?: string | null; alreadyProcessed?: boolean },
    paymentRef: string,
  ): void {
    this.paying.set(false);
    this.pendingCheckout.clear();
    this.cartService.invalidate();
    const orderRef = result.orderNumber || result.orderId;
    if (orderRef) {
      void this.router.navigate(['/orders', orderRef], {
        queryParams: { autopay: 1 },
        replaceUrl: true,
      });
      return;
    }
    void this.router.navigate(['/my-orders'], {
      queryParams: {
        paymentSuccess: 'true',
        paymentId: paymentRef,
        ...(result.alreadyProcessed ? { alreadyProcessed: 'true' } : {}),
      },
      replaceUrl: true,
    });
  }

  private redirectFromError(err: unknown): void {
    const body = err as {
      error?: {
        details?: {
          status?: string;
          code?: string;
          nextStep?: string;
          orderNumber?: string | null;
          orderId?: string | null;
        };
        code?: string;
      };
    };
    const status = body?.error?.details?.status;
    const code = body?.error?.details?.code ?? body?.error?.code;
    const next = body?.error?.details?.nextStep;
    const orderNumber = body?.error?.details?.orderNumber;
    const orderId = body?.error?.details?.orderId;
    const q = this.applicationId ? { applicationId: this.applicationId } : undefined;

    if (code === 'PAYMENT_ALREADY_COMPLETED' || next === 'ORDER_CONFIRMATION') {
      this.pendingCheckout.clear();
      if (orderNumber || orderId) {
        void this.router.navigate(['/order/confirmation'], {
          queryParams: {
            ...(orderNumber ? { orderNumber } : {}),
            ...(orderId ? { orderId } : {}),
            paymentSuccess: 'true',
            alreadyProcessed: 'true',
          },
          replaceUrl: true,
        });
        return;
      }
      void this.router.navigateByUrl('/my-orders');
      return;
    }

    if (status === 'APPROVED') {
      void this.router.navigate(['/application/approved'], { queryParams: q });
      return;
    }

    if (status === 'PENDING' || status === 'UNDER_REVIEW') {
      void this.router.navigate(['/application/pending'], { queryParams: q });
      return;
    }

    if (status === 'REJECTED') {
      void this.router.navigate(['/application/rejected'], { queryParams: q });
    }
  }
}