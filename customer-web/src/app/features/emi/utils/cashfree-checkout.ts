declare global {
  interface Window {
    Cashfree?: (opts: { mode: 'sandbox' | 'production' }) => {
      checkout: (o: { paymentSessionId: string; redirectTarget?: string }) => Promise<any>;
    };
  }
}

const SDK_URL = 'https://sdk.cashfree.com/js/v3/cashfree.js';

function ensureCashfreeScript(): Promise<void> {
  if (window.Cashfree) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>('script[data-cashfree]');
    if (existing) {
      existing.addEventListener('load', () => resolve());
      existing.addEventListener('error', () => reject(new Error('Cashfree SDK load failed')));
      return;
    }
    const script = document.createElement('script');
    script.src = SDK_URL;
    script.async = true;
    script.dataset['cashfree'] = 'true';
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('Cashfree SDK load failed'));
    document.body.appendChild(script);
  });
}

export type CashfreeOutcome = 'completed' | 'dismissed' | 'redirected';

/** Detect mobile phones/tablets where UPI Intent (GPay, PhonePe, Paytm) requires _self redirect. */
export function isMobileBrowser(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /Android|iPhone|iPad|iPod|IEMobile|Opera Mini|Mobile/i.test(navigator.userAgent || '');
}

/**
 * Opens Cashfree Checkout.
 * - On mobile browsers: uses `redirectTarget: '_self'` (full-page checkout) so
 *   UPI Intent apps (Google Pay, PhonePe, Paytm, BHIM) open directly on the phone
 *   instead of being blocked inside an iframe modal (which falls back to QR only).
 *   Cashfree then redirects back to `/payment-status?order_id=...&purpose=...`.
 * - On desktop browsers: uses `redirectTarget: '_modal'` popup overlay.
 */
export async function openCashfreeCheckout(
  paymentSessionId: string,
  mode: 'sandbox' | 'production',
): Promise<CashfreeOutcome> {
  await ensureCashfreeScript();
  if (!window.Cashfree) throw new Error('Cashfree SDK failed to load');
  const cashfree = window.Cashfree({ mode });

  if (isMobileBrowser()) {
    const result = await cashfree.checkout({ paymentSessionId, redirectTarget: '_self' });
    if (result?.error) return 'dismissed';
    return 'redirected';
  }

  const result = await cashfree.checkout({ paymentSessionId, redirectTarget: '_modal' });
  if (result?.error) return 'dismissed';
  return 'completed';
}