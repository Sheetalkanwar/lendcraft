import { randomBytes } from 'crypto';
import { config as loadEnv } from 'dotenv';
import { z } from 'zod';

loadEnv();
loadEnv({ path: '.env.local', override: true });

for (const [key, value] of Object.entries(process.env)) {
  if (value === '[SENSITIVE]') {
    delete process.env[key];
  }
}

// Portfolio Demo Mode defaults to ON unless explicitly disabled (DEMO_MODE=false).
// Allows full end-to-end flows on Vercel Hobby Free without paid payment/SMS/KYC API keys.
const isDemoMode = process.env.DEMO_MODE !== 'false';

if (process.env.NODE_ENV !== 'production' || isDemoMode) {
  process.env.NODE_ENV ??= 'development';
  if (!process.env.JWT_ACCESS_SECRET || process.env.JWT_ACCESS_SECRET.length < 16) {
    process.env.JWT_ACCESS_SECRET = randomBytes(32).toString('hex');
  }
  if (!process.env.JWT_REFRESH_SECRET || process.env.JWT_REFRESH_SECRET.length < 16) {
    process.env.JWT_REFRESH_SECRET = randomBytes(32).toString('hex');
  }
  process.env.RAZORPAY_KEY_ID ??= 'rzp_test_lendcraft_demo';
  process.env.RAZORPAY_KEY_SECRET ??= 'lendcraft_demo_razorpay_secret';
  process.env.PAYMENT_GATEWAY ??= 'cashfree';
  process.env.SUPABASE_SYNC_MODE ??= 'source';
  process.env.DATA_PRIMARY ??= 'mongodb';

  const cashfreeConfigured =
    process.env.PAYMENT_GATEWAY === 'cashfree' &&
    Boolean(process.env.CASHFREE_APP_ID?.trim()) &&
    Boolean(process.env.CASHFREE_SECRET_KEY?.trim());
  process.env.PAYMENT_DEV_BYPASS ??= cashfreeConfigured ? 'false' : 'true';

  const cashfreeSecureIdConfigured =
    Boolean(process.env.CASHFREE_SECURE_ID_CLIENT_ID?.trim()) &&
    Boolean(process.env.CASHFREE_SECURE_ID_CLIENT_SECRET?.trim());
  process.env.BANK_VERIFICATION_TEMP_BYPASS ??= cashfreeSecureIdConfigured ? 'false' : 'true';

  if (isDemoMode) {
    process.env.OTP_DEV_ECHO ??= 'true';
  }
}

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  DEMO_MODE: z
    .string()
    .optional()
    .default('true')
    .transform((value) => value !== 'false'),
  PORT: z.coerce.number().default(4000),
  APP_NAME: z.string().default('LendCraft API'),
  API_PREFIX: z.string().default('/api/v1'),
  /** MongoDB Atlas Free M0 is the single source of truth. */
  MONGODB_URI: z
    .string()
    .trim()
    .min(1, 'MONGODB_URI is required — set your free MongoDB Atlas connection string'),
  MONGODB_DB_NAME: z.string().optional().default('lendcraft'),
  JWT_ACCESS_SECRET: z.string().min(16),
  JWT_REFRESH_SECRET: z.string().min(16),
  JWT_ACCESS_EXPIRES_IN: z.string().default('15m'),
  JWT_ADMIN_ACCESS_EXPIRES_IN: z.string().default('8h'),
  JWT_REFRESH_EXPIRES_IN: z.string().default('7d'),
  CORS_ORIGINS: z
    .string()
    .default(
      'https://lendcraft-web.vercel.app,https://lendcraft-admin.vercel.app,http://localhost:4200,http://localhost:4300,http://localhost:8081',
    ),
  FRONTEND_URL: z.string().optional().default('https://lendcraft-web.vercel.app'),
  OTP_LENGTH: z.coerce.number().default(6),
  OTP_EXPIRES_MINUTES: z.coerce.number().default(10),
  OTP_DEV_ECHO: z
    .string()
    .optional()
    .transform((value) => value === 'true'),
  OTP_MAX_ATTEMPTS: z.coerce.number().default(5),
  OTP_MAX_RESEND: z.coerce.number().default(3),
  OTP_RESEND_COOLDOWN_SECONDS: z.coerce.number().default(30),
  AUTHKEY_API_KEY: z.string().optional().default(''),
  AUTHKEY_SENDER_ID: z.string().default('LENDCR'),
  AUTHKEY_TEMPLATE_ID: z.string().optional().default(''),
  AUTHKEY_PE_ID: z.string().optional().default(''),
  AUTHKEY_SID: z.string().optional().default(''),
  AUTHKEY_COUNTRY_CODE: z.string().default('91'),
  NOTIFY_SMS_TEMPLATE_ID: z.string().optional().default(''),
  NOTIFY_SMS_SENDER_ID: z.string().optional().default(''),
  SMTP_HOST: z.string().optional().default(''),
  SMTP_PORT: z.coerce.number().default(587),
  SMTP_SECURE: z
    .string()
    .optional()
    .transform((value) => value === 'true'),
  SMTP_USER: z.string().optional().default(''),
  SMTP_PASS: z.string().optional().default(''),
  SMTP_FROM: z
    .string()
    .optional()
    .default('LendCraft Notifications <no-reply@lendcraft.demo>'),
  WHATSAPP_ACCESS_TOKEN: z.string().optional().default(''),
  WHATSAPP_PHONE_NUMBER_ID: z.string().optional().default(''),
  WHATSAPP_TEMPLATE_NAME: z.string().optional().default('lendcraft_notification'),
  WHATSAPP_LANGUAGE_CODE: z.string().optional().default('en'),
  WHATSAPP_API_VERSION: z.string().optional().default('v21.0'),
  BCRYPT_SALT_ROUNDS: z.coerce.number().default(12),
  RATE_LIMIT_WINDOW_MS: z.coerce.number().default(900_000),
  RATE_LIMIT_MAX: z.coerce.number().default(2_000),
  AUTH_RATE_LIMIT_MAX: z.coerce.number().default(60),
  MOBILE_OTP_EXPIRES_MINUTES: z.coerce.number().default(5),
  MOBILE_OTP_MAX_RESEND: z.coerce.number().default(3),
  MOBILE_OTP_MAX_ATTEMPTS: z.coerce.number().default(5),
  MOBILE_OTP_RESEND_COOLDOWN_MS: z.coerce.number().default(30_000),
  AADHAAR_OTP_EXPIRES_MINUTES: z.coerce.number().default(5),
  AADHAAR_OTP_MAX_RESEND: z.coerce.number().default(3),
  AADHAAR_OTP_MAX_ATTEMPTS: z.coerce.number().default(5),
  AADHAAR_OTP_RESEND_COOLDOWN_MS: z.coerce.number().default(60_000),
  VERIFICATION_RATE_LIMIT_MAX: z.coerce.number().default(120),
  RAZORPAY_KEY_ID: z.string().optional().default(''),
  RAZORPAY_KEY_SECRET: z.string().optional().default(''),
  RAZORPAY_WEBHOOK_SECRET: z.string().optional().default(''),
  RAZORPAY_CURRENCY: z.string().default('INR'),
  PAYMENT_GATEWAY: z.literal('cashfree').default('cashfree'),
  CASHFREE_APP_ID: z.string().optional().default(''),
  CASHFREE_SECRET_KEY: z.string().optional().default(''),
  CASHFREE_ENV: z.enum(['sandbox', 'production']).default('sandbox'),
  CASHFREE_SECURE_ID_CLIENT_ID: z.string().optional().default(''),
  CASHFREE_SECURE_ID_CLIENT_SECRET: z.string().optional().default(''),
  CASHFREE_SECURE_ID_ENV: z.enum(['sandbox', 'production']).default('sandbox'),
  CASHFREE_SECURE_ID_PUBLIC_KEY: z.string().optional().default(''),
  KYC_PROVIDER: z.enum(['cashfree', 'idspay', 'auto']).default('auto'),
  API_PUBLIC_URL: z.string().optional().default(''),
  GST_PERCENT: z.coerce.number().default(18),
  EMI_LATE_FEE_PERCENT: z.coerce.number().default(2),
  COD_MAX_AMOUNT: z.coerce.number().default(50_000),
  AUTOPAY_PROVIDER: z.string().default('RAZORPAY'),
  PAYMENT_DEV_BYPASS: z
    .string()
    .optional()
    .transform((value) => value === 'true'),
  SUPABASE_URL: z.string().optional().default(''),
  SUPABASE_SERVICE_ROLE_KEY: z.string().optional().default(''),
  CRON_SECRET: z.string().optional().default(''),
  DIGILOCKER_API_ID: z.string().optional().default(''),
  DIGILOCKER_API_KEY: z.string().optional().default(''),
  DIGILOCKER_TOKEN_ID: z.string().optional().default(''),
  BANK_VERIFICATION_PROVIDER: z.string().optional().default(''),
  BANK_VERIFICATION_TEMP_BYPASS: z
    .string()
    .optional()
    .transform((value) => value === 'true'),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  console.error('Invalid environment configuration', parsed.error.flatten().fieldErrors);
  process.exit(1);
}

export const env = parsed.data;

if (!env.MONGODB_URI?.trim()) {
  console.error(
    '[BOOT-FAIL] MONGODB_URI is not configured. Set MONGODB_URI (MongoDB Atlas Free M0) in .env and restart.',
  );
  process.exit(1);
}

if (!env.DEMO_MODE && env.PAYMENT_GATEWAY === 'cashfree' && (!env.CASHFREE_APP_ID || !env.CASHFREE_SECRET_KEY)) {
  console.error(
    '[BOOT-FAIL] PAYMENT_GATEWAY=cashfree but CASHFREE_APP_ID / CASHFREE_SECRET_KEY are not set.',
  );
  process.exit(1);
}

if (env.DEMO_MODE) {
  console.log('[DEMO_MODE] Running LendCraft API in portfolio demo mode (mocked payments, OTP echo, bypassed KYC).');
} else if (env.NODE_ENV === 'production') {
  if (env.OTP_DEV_ECHO) {
    console.error('[SECURITY] OTP_DEV_ECHO must be false in production — forcing off');
    (env as { OTP_DEV_ECHO: boolean }).OTP_DEV_ECHO = false;
  }
  if (env.PAYMENT_DEV_BYPASS) {
    console.error('[SECURITY] PAYMENT_DEV_BYPASS must be false in production — forcing off');
    (env as { PAYMENT_DEV_BYPASS: boolean }).PAYMENT_DEV_BYPASS = false;
  }
}

const REQUIRED_PRODUCTION_ORIGINS = [
  'https://lendcraft-web.vercel.app',
  'https://lendcraft-admin.vercel.app',
];

export const corsOrigins = [
  ...env.CORS_ORIGINS.split(','),
  env.FRONTEND_URL ?? '',
  ...(env.NODE_ENV === 'production' ? REQUIRED_PRODUCTION_ORIGINS : []),
]
  .map((origin) => origin.trim())
  .filter(Boolean)
  .filter((origin) => {
    if (env.NODE_ENV === 'production' && !env.DEMO_MODE && /localhost|127\.0\.0\.1/i.test(origin)) {
      return false;
    }
    return true;
  })
  .filter((origin, index, all) => all.indexOf(origin) === index);
