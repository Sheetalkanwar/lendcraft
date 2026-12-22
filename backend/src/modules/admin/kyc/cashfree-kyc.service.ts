import crypto from 'node:crypto';
import axios from 'axios';
import FormData from 'form-data';
import { BadRequestError } from '../../../common/errors/app-error';
import { env } from '../../../config/env';

const SECURE_ID_BASE =
  env.CASHFREE_SECURE_ID_ENV === 'production'
    ? 'https://api.cashfree.com/verification'
    : 'https://sandbox.cashfree.com/verification';
const PAYMENT_BASE =
  env.CASHFREE_ENV === 'production'
    ? 'https://api.cashfree.com/pg'
    : 'https://sandbox.cashfree.com/pg';
const SECURE_ID_VERSION = '2023-12-18';
const PAYMENT_LINK_VERSION = '2025-01-01';

function secureIdHeaders() {
  if (!env.CASHFREE_SECURE_ID_CLIENT_ID || !env.CASHFREE_SECURE_ID_CLIENT_SECRET) {
    throw new BadRequestError('Cashfree Secure ID is not configured on the backend.', {
      code: 'CASHFREE_SECURE_ID_NOT_CONFIGURED',
    });
  }
  const headers: Record<string, string> = {
    'x-client-id': env.CASHFREE_SECURE_ID_CLIENT_ID,
    'x-client-secret': env.CASHFREE_SECURE_ID_CLIENT_SECRET,
    'x-api-version': SECURE_ID_VERSION,
    'Content-Type': 'application/json',
  };
  if (env.CASHFREE_SECURE_ID_PUBLIC_KEY) {
    try {
      const rawKey = env.CASHFREE_SECURE_ID_PUBLIC_KEY;
      const pemKey = rawKey.includes('-----')
        ? rawKey.replace(/\\n/g, '\n')
        : `-----BEGIN PUBLIC KEY-----\n${rawKey.replace(/\\n/g, '\n')}\n-----END PUBLIC KEY-----`;
      const timestamp = Math.floor(Date.now() / 1000);
      const payload = `${env.CASHFREE_SECURE_ID_CLIENT_ID}.${timestamp}`;
      const encrypted = crypto.publicEncrypt(
        {
          key: pemKey,
          padding: crypto.constants.RSA_PKCS1_OAEP_PADDING,
          oaepHash: 'sha1',
        },
        Buffer.from(payload),
      );
      headers['x-cf-signature'] = encrypted.toString('base64');
    } catch (sigErr) {
      console.error('[CashfreeKYC] Failed to generate x-cf-signature (skipping):', (sigErr as Error).message);
    }
  }
  console.info('[CashfreeKYC] Request auth context', {
    secureIdEnv: env.CASHFREE_SECURE_ID_ENV,
    secureIdBase: SECURE_ID_BASE,
    clientIdPrefix: env.CASHFREE_SECURE_ID_CLIENT_ID.slice(0, 12),
    clientIdLen: env.CASHFREE_SECURE_ID_CLIENT_ID.length,
    hasPublicKey: Boolean(env.CASHFREE_SECURE_ID_PUBLIC_KEY),
    publicKeyLen: env.CASHFREE_SECURE_ID_PUBLIC_KEY.length,
    hasSignature: Boolean(headers['x-cf-signature']),
  });
  return headers;
}

export function isCashfreeSecureIdConfigured(): boolean {
  return Boolean(
    env.CASHFREE_SECURE_ID_CLIENT_ID?.trim() &&
      env.CASHFREE_SECURE_ID_CLIENT_SECRET?.trim(),
  );
}

function paymentHeaders() {
  if (!env.CASHFREE_APP_ID || !env.CASHFREE_SECRET_KEY) {
    throw new BadRequestError('Cashfree payment credentials are not configured.', {
      code: 'CASHFREE_PAYMENT_NOT_CONFIGURED',
    });
  }
  return {
    'x-client-id': env.CASHFREE_APP_ID,
    'x-client-secret': env.CASHFREE_SECRET_KEY,
    'x-api-version': PAYMENT_LINK_VERSION,
    'Content-Type': 'application/json',
  };
}

function friendlyProviderMessage(operation: string, status?: number, providerMessage?: string): string {
  const msg = (providerMessage ?? '').toLowerCase();
  if (msg.includes('timeout') || msg.includes('econnaborted')) {
    return 'Verification request timed out. Please try again.';
  }
  if (status === 401 || status === 403 || msg.includes('signature') || msg.includes('ip ') || msg.includes('unauthorized') || msg.includes('authentication')) {
    return 'Verification service is temporarily unavailable. Please contact support or try again later.';
  }
  if (msg.includes('insufficient') || msg.includes('balance') || msg.includes('quota')) {
    return 'Verification service is temporarily unavailable. Please try again later.';
  }
  if (msg.includes('ifsc')) {
    return 'Invalid IFSC code. Please check the 11-character IFSC code and try again.';
  }
  if (operation.includes('PAN')) {
    if (msg.includes('invalid') || msg.includes('not found') || msg.includes('does not exist') || status === 400 || status === 422) {
      return 'Invalid PAN number. Please check the 10-character PAN and try again.';
    }
    return 'PAN verification could not be completed. Please check the PAN number and try again.';
  }
  if (operation.includes('bank')) {
    if (msg.includes('name') && (msg.includes('mismatch') || msg.includes('not match'))) {
      return 'Account holder name does not match the name registered with the bank. Please check and try again.';
    }
    if (msg.includes('invalid') || msg.includes('not found') || msg.includes('incorrect') || status === 400 || status === 422) {
      return 'Invalid bank account number or IFSC code. Please check the details and try again.';
    }
    return 'Bank account verification could not be completed. Please check the account details and try again.';
  }
  if (operation.includes('DigiLocker') || operation.includes('Aadhaar')) {
    return 'Aadhaar DigiLocker verification could not be completed. Please ask the customer to retry.';
  }
  if (operation.includes('face liveness')) {
    return 'Face liveness check could not be completed. Please capture a clear live selfie in bright lighting and try again.';
  }
  if (operation.includes('payment')) {
    return 'Payment link request could not be completed. Please check the customer mobile number and try again.';
  }
  return 'Verification could not be completed. Please check the entered details and try again.';
}

function providerError(error: unknown, operation: string): never {
  const axiosErr = axios.isAxiosError(error) ? error : null;
  const status = axiosErr?.response?.status;
  const payload = axiosErr?.response?.data as Record<string, unknown> | undefined;
  const providerMessage =
    typeof payload?.message === 'string'
      ? payload.message
      : typeof payload?.error_description === 'string'
        ? payload.error_description
        : typeof payload?.error === 'string'
          ? payload.error
          : axiosErr?.message;
  console.error('[CashfreeKYC]', {
    operation,
    url: axiosErr?.config?.url ?? null,
    method: axiosErr?.config?.method ?? null,
    secureIdEnv: env.CASHFREE_SECURE_ID_ENV,
    paymentEnv: env.CASHFREE_ENV,
    status: status ?? 'NO_STATUS',
    payload: payload ?? (error instanceof Error ? error.message : String(error)),
  });
  throw new BadRequestError(
    friendlyProviderMessage(operation, status, providerMessage),
    {
      code: 'CASHFREE_VERIFICATION_FAILED',
      status: status ?? null,
      providerCode: typeof payload?.code === 'string' ? payload.code : null,
      providerType: typeof payload?.type === 'string' ? payload.type : null,
    },
  );
}

async function withSecureIdRetry<T>(
  operation: string,
  fn: (headers: Record<string, string>) => Promise<T>,
  maxAttempts = 6,
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const headers = secureIdHeaders();
      if (attempt > 1) {
        headers['Connection'] = 'close';
      }
      return await fn(headers);
    } catch (error) {
      lastError = error;
      const status = axios.isAxiosError(error) ? error.response?.status : undefined;
      const msg = axios.isAxiosError(error)
        ? String(error.response?.data?.message ?? '').toLowerCase()
        : '';
      const isSigMismatch = status === 401 && msg.includes('signature mismatch');
      if (!isSigMismatch || attempt === maxAttempts) {
        providerError(error, operation);
      }
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
  }
  providerError(lastError, operation);
}

export async function createDigiLockerSession(input: {
  verificationId: string;
  userFlow: 'signin' | 'signup';
  redirectUrl?: string;
}) {
  const redirectUrl =
    input.redirectUrl?.trim() || process.env['CASHFREE_SECURE_ID_REDIRECT_URL']?.trim();
  return withSecureIdRetry('DigiLocker request', async (headers) => {
    const { data } = await axios.post(
      `${SECURE_ID_BASE}/digilocker`,
      {
        verification_id: input.verificationId,
        document_requested: ['AADHAAR'],
        user_flow: input.userFlow,
        ...(redirectUrl ? { redirect_url: redirectUrl } : {}),
      },
      { headers, timeout: 15_000 },
    );
    return data;
  });
}

export async function fetchDigiLockerStatus(verificationId: string) {
  return withSecureIdRetry('DigiLocker status check', async (headers) => {
    const { data } = await axios.get(`${SECURE_ID_BASE}/digilocker`, {
      params: { verification_id: verificationId },
      headers,
      timeout: 15_000,
    });
    return data;
  });
}

export async function fetchDigiLockerAadhaar(verificationId?: string, referenceId?: string) {
  return withSecureIdRetry('Aadhaar document retrieval', async (headers) => {
    const params: Record<string, string> = {};
    if (verificationId) params.verification_id = verificationId;
    if (referenceId) params.reference_id = referenceId;
    const { data } = await axios.get(`${SECURE_ID_BASE}/digilocker/document/AADHAAR`, {
      params,
      headers,
      timeout: 15_000,
    });
    return data;
  });
}

export async function verifyPan(input: { pan: string; name: string }) {
  return withSecureIdRetry('PAN verification', async (headers) => {
    const { data } = await axios.post(
      `${SECURE_ID_BASE}/pan`,
      { pan: input.pan, ...(input.name.trim() ? { name: input.name.trim() } : {}) },
      { headers, timeout: 15_000 },
    );
    return data;
  });
}

export async function verifyBankAccount(input: {
  accountNumber: string;
  ifsc: string;
  name: string;
  phone?: string;
}) {
  return withSecureIdRetry('bank account verification', async (headers) => {
    const { data } = await axios.post(
      `${SECURE_ID_BASE}/bank-account/sync`,
      {
        bank_account: input.accountNumber,
        ifsc: input.ifsc,
        ...(input.name.trim() ? { name: input.name.trim() } : {}),
        ...(input.phone?.trim() ? { phone: input.phone.trim() } : {}),
      },
      { headers, timeout: 15_000 },
    );
    return data;
  });
}

export async function verifyFaceLiveness(input: {
  verificationId: string;
  imageBuffer: Buffer;
  filename?: string;
  contentType?: string;
}) {
  return withSecureIdRetry('face liveness verification', async (baseHeaders) => {
    const form = new FormData();
    form.append('verification_id', input.verificationId);
    form.append('image', input.imageBuffer, {
      filename: input.filename || 'selfie.jpg',
      contentType: input.contentType || 'image/jpeg',
    });

    const headers: Record<string, string> = {
      ...baseHeaders,
      'x-api-version': '2024-12-01',
      ...form.getHeaders(),
    };
    delete headers['Content-Type'];

    const { data } = await axios.post(`${SECURE_ID_BASE}/face-liveness`, form, {
      headers,
      timeout: 30_000,
      maxBodyLength: Infinity,
      maxContentLength: Infinity,
    });
    return data;
  });
}

export async function createKycPaymentLink(input: {
  linkId: string;
  name: string;
  mobile: string;
  email?: string;
}) {
  if (!/^\d{10}$/.test(input.mobile)) {
    throw new BadRequestError('Customer must have a valid 10-digit mobile number for payment link.', {
      code: 'INVALID_CUSTOMER_MOBILE',
    });
  }
  const notifyUrl = env.API_PUBLIC_URL
    ? `${env.API_PUBLIC_URL.replace(/\/+$/, '')}${env.API_PREFIX}/payments/kyc-link-webhook`
    : undefined;
  if (notifyUrl && env.NODE_ENV === 'production' && !notifyUrl.startsWith('https://')) {
    throw new BadRequestError('API_PUBLIC_URL must use HTTPS in production.', {
      code: 'INVALID_WEBHOOK_URL',
    });
  }
  try {
    const { data } = await axios.post(
      `${PAYMENT_BASE}/links`,
      {
        link_id: input.linkId,
        link_amount: 399,
        link_currency: 'INR',
        link_purpose: 'LendCraft KYC verification fee',
        customer_details: {
          customer_name: input.name?.trim() || 'LendCraft Customer',
          customer_phone: input.mobile,
          ...(input.email && input.email.includes('@') ? { customer_email: input.email } : {}),
        },
        link_notify: { send_sms: true, send_email: false },
        ...(notifyUrl ? { link_meta: { notify_url: notifyUrl } } : {}),
        link_notes: { purpose: 'KYC_VERIFICATION' },
      },
      { headers: paymentHeaders(), timeout: 15_000 },
    );
    return data;
  } catch (error) {
    providerError(error, 'payment link creation');
  }
}

export async function fetchKycPaymentLink(linkId: string) {
  try {
    const { data } = await axios.get(
      `${PAYMENT_BASE}/links/${encodeURIComponent(linkId)}`,
      { headers: paymentHeaders(), timeout: 15_000 },
    );
    return data;
  } catch (error) {
    providerError(error, 'payment link status check');
  }
}

export function verifySecureIdWebhookSignature(
  rawBody: Buffer,
  timestamp: string,
  signature: string,
): boolean {
  if (!env.CASHFREE_SECURE_ID_CLIENT_SECRET || !timestamp || !signature) return false;
  const expected = crypto
    .createHmac('sha256', env.CASHFREE_SECURE_ID_CLIENT_SECRET)
    .update(timestamp + rawBody.toString('utf8'))
    .digest('base64');
  const expectedBytes = Buffer.from(expected);
  const receivedBytes = Buffer.from(signature);
  return (
    expectedBytes.length === receivedBytes.length &&
    crypto.timingSafeEqual(expectedBytes, receivedBytes)
  );
}

export function verifyPaymentLinkWebhookSignature(
  rawBody: Buffer,
  timestamp: string,
  signature: string,
): boolean {
  if (!env.CASHFREE_SECRET_KEY || !timestamp || !signature) return false;
  const expected = crypto
    .createHmac('sha256', env.CASHFREE_SECRET_KEY)
    .update(timestamp + rawBody.toString('utf8'))
    .digest('base64');
  const expectedBytes = Buffer.from(expected);
  const receivedBytes = Buffer.from(signature);
  return (
    expectedBytes.length === receivedBytes.length &&
    crypto.timingSafeEqual(expectedBytes, receivedBytes)
  );
}
