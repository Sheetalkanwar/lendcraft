import crypto from 'node:crypto';
import axios from 'axios';
import { env } from '../../../config/env';
import { BadRequestError } from '../../../common/errors/app-error';
import { isPaymentDevBypass } from './razorpay.service';

const BASE =
  env.CASHFREE_ENV === 'production'
    ? 'https://api.cashfree.com/pg'
    : 'https://sandbox.cashfree.com/pg';

/** Check docs.cashfree.com for the latest version if Cashfree ever rejects this one. */
const API_VERSION = '2025-01-01';

const headers = () => ({
  'x-client-id': env.CASHFREE_APP_ID,
  'x-client-secret': env.CASHFREE_SECRET_KEY,
  'x-api-version': API_VERSION,
  'Content-Type': 'application/json',
});

const HTTP = { timeout: 15_000 };

/** Turns a Cashfree/axios error into a readable BadRequestError. */
function toCashfreeError(err: unknown, fallback: string): never {
  const e = err as any;
  const msg = e?.response?.data?.message || e?.response?.data?.error_description || e?.message;
  console.error('[Cashfree]', fallback, e?.response?.status, e?.response?.data ?? e?.message);
  throw new BadRequestError(`${fallback}${msg ? `: ${msg}` : ''}`, {
    code: 'CASHFREE_ERROR',
    status: e?.response?.status ?? null,
  });
}

/** Cashfree ids: letters, numbers, _ and - only, max 50 chars. */
function cleanId(v: string): string {
  return String(v).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 50);
}

/** Cashfree needs a 10-digit Indian mobile number. */
function cleanPhone(v?: string): string {
  const digits = String(v || '').replace(/\D/g, '');
  return digits.slice(-10).padStart(10, '9');
}

/** Rupees with max 2 decimals (Cashfree takes rupees, not paise). */
function roundRupees(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export async function createCashfreeOrder(input: {
  amountInr: number; // RUPEES
  receipt: string; // becomes the start of the order id
  customerId: string;
  customerPhone?: string;
  customerEmail?: string;
  returnUrl: string; // e.g. https://site.com/payment-status?order_id={order_id}
  notes?: Record<string, string>;
}): Promise<{ id: string; paymentSessionId: string; amount: number; currency: string }> {
  // Always start with "cf_" so payment.service.ts can tell Cashfree orders from
  // Razorpay ones. Max 50 chars: prefix + receipt (<=33) + "_" + 13-digit timestamp.
  const base = input.receipt.startsWith('cf_') ? input.receipt : `cf_${input.receipt}`;
  const orderId = cleanId(`${cleanId(base).slice(0, 35)}_${Date.now()}`);
  const amount = roundRupees(input.amountInr);

  if (!(amount >= 1)) {
    throw new BadRequestError('Cashfree minimum order amount is ₹1.', {
      code: 'INVALID_AMOUNT',
    });
  }

  if (isPaymentDevBypass()) {
    return {
      id: orderId,
      paymentSessionId: `session_dev_${crypto.randomBytes(8).toString('hex')}`,
      amount,
      currency: 'INR',
    };
  }

  try {
    const { data } = await axios.post(
      `${BASE}/orders`,
      {
        order_id: orderId,
        order_amount: amount,
        order_currency: 'INR',
        customer_details: {
          customer_id: cleanId(input.customerId),
          customer_phone: cleanPhone(input.customerPhone),
          ...(input.customerEmail ? { customer_email: input.customerEmail } : {}),
        },
        order_meta: { return_url: input.returnUrl },
        ...(input.notes ? { order_tags: input.notes } : {}),
      },
      { headers: headers(), ...HTTP },
    );

    return {
      id: String(data.order_id),
      paymentSessionId: String(data.payment_session_id),
      amount: Number(data.order_amount),
      currency: String(data.order_currency ?? 'INR'),
    };
  } catch (err) {
    toCashfreeError(err, 'Could not create Cashfree order');
  }
}

/** Source of truth for payment status. Only order_status === 'PAID' means success. */
export async function fetchCashfreeOrder(orderId: string): Promise<{
  id: string;
  status: string; // ACTIVE | PAID | EXPIRED | TERMINATED
  amount: number; // RUPEES
  currency: string;
}> {
  if (isPaymentDevBypass()) {
    return { id: orderId, status: 'PAID', amount: 0, currency: 'INR' };
  }
  try {
    const { data } = await axios.get(`${BASE}/orders/${encodeURIComponent(orderId)}`, {
      headers: headers(),
      ...HTTP,
    });
    return {
      id: String(data.order_id),
      status: String(data.order_status),
      amount: Number(data.order_amount ?? 0),
      currency: String(data.order_currency ?? 'INR'),
    };
  } catch (err) {
    toCashfreeError(err, 'Could not fetch Cashfree order');
  }
}

export async function fetchCashfreeOrderPayments(orderId: string): Promise<
  Array<{
    id: string;
    status: string; // SUCCESS | FAILED | PENDING | USER_DROPPED | NOT_ATTEMPTED
    orderId: string;
    amount: number; // RUPEES
    currency: string;
    method: string | null;
  }>
> {
  if (isPaymentDevBypass()) {
    return [
      {
        id: `cf_dev_${crypto.randomBytes(6).toString('hex')}`,
        status: 'SUCCESS',
        orderId,
        amount: 0,
        currency: 'INR',
        method: 'dev',
      },
    ];
  }
  try {
    const { data } = await axios.get(
      `${BASE}/orders/${encodeURIComponent(orderId)}/payments`,
      { headers: headers(), ...HTTP },
    );
    const items = Array.isArray(data) ? data : [];
    return items.map((p: any) => ({
      id: String(p.cf_payment_id),
      status: String(p.payment_status ?? ''),
      orderId,
      amount: Number(p.payment_amount ?? 0),
      currency: String(p.payment_currency ?? 'INR'),
      method: p.payment_group ? String(p.payment_group) : null,
    }));
  } catch (err) {
    toCashfreeError(err, 'Could not fetch Cashfree payments');
  }
}

/**
 * Used by payment.service.ts instead of Razorpay's signature check.
 * paid = order is PAID at Cashfree. amount is in RUPEES.
 */
export async function verifyCashfreeOrderPaid(orderId: string): Promise<{
  paid: boolean;
  paymentId: string | null;
  amount: number;
}> {
  const order = await fetchCashfreeOrder(orderId);
  if (order.status !== 'PAID') {
    return { paid: false, paymentId: null, amount: order.amount };
  }
  const payments = await fetchCashfreeOrderPayments(orderId);
  const ok = payments.find((p) => p.status === 'SUCCESS');
  return { paid: true, paymentId: ok?.id ?? null, amount: order.amount };
}

/** Webhook signature: base64(HMAC-SHA256(timestamp + rawBody, secret)). */
export function verifyCashfreeWebhookSignature(
  rawBody: string | Buffer,
  signature: string,
  timestamp: string,
): boolean {
  if (!env.CASHFREE_SECRET_KEY || !signature || !timestamp) return false;
  const body = typeof rawBody === 'string' ? rawBody : rawBody.toString('utf8');
  const expected = crypto
    .createHmac('sha256', env.CASHFREE_SECRET_KEY)
    .update(timestamp + body)
    .digest('base64');
  try {
    const a = Buffer.from(expected, 'utf8');
    const b = Buffer.from(String(signature), 'utf8');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

/** Cashfree refunds are made against the ORDER id (not the payment id). */
export async function createCashfreeRefund(input: {
  orderId: string;
  amountInr: number; // RUPEES
  refundId?: string;
  note?: string;
}): Promise<{ id: string; status: string; amount: number }> {
  const amount = roundRupees(input.amountInr);

  if (isPaymentDevBypass()) {
    return {
      id: `rfnd_dev_${crypto.randomBytes(6).toString('hex')}`,
      status: 'SUCCESS',
      amount,
    };
  }
  if (!input.orderId) throw new BadRequestError('orderId is required for refund');
  if (!(amount > 0)) throw new BadRequestError('Invalid refund amount');

  const refundId = cleanId(input.refundId || `rf_${input.orderId.slice(0, 30)}_${Date.now()}`);

  try {
    const { data } = await axios.post(
      `${BASE}/orders/${encodeURIComponent(input.orderId)}/refunds`,
      {
        refund_id: refundId,
        refund_amount: amount,
        ...(input.note ? { refund_note: input.note.slice(0, 100) } : {}),
      },
      { headers: headers(), ...HTTP },
    );
    return {
      id: String(data.refund_id ?? refundId),
      status: String(data.refund_status ?? 'PENDING'),
      amount: Number(data.refund_amount ?? amount),
    };
  } catch (err) {
    toCashfreeError(err, 'Could not create Cashfree refund');
  }
}
