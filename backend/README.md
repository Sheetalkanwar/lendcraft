# LendCraft API

Production-ready authentication API for LendCraft.

## Stack

- Node.js + Express + TypeScript
- PostgreSQL + Prisma
- JWT (access + refresh)
- Zod validation
- bcrypt password hashing
- Helmet, CORS, rate limiting

## Prerequisites

PostgreSQL 14+ running locally, **or** Docker:

```bash
docker compose up -d
```

Default connection (see `.env`):

```
postgresql://postgres:postgres@localhost:5432/lendcraft?schema=public
```

Create the database if needed:

```sql
CREATE DATABASE lendcraft;
```

## Quick start

```bash
cd backend
npm install
npx prisma migrate deploy
npx prisma generate
npm run dev
```

API base: `http://localhost:4000/api/v1/auth`

Health check: `http://localhost:4000/health`

## Auth endpoints

| Method | Path | Description |
|--------|------|-------------|
| POST | `/register` | Create account + send OTP |
| POST | `/login` | Login with email/mobile + password |
| POST | `/send-otp` | Send OTP |
| POST | `/verify-otp` | Verify OTP (activates account on register) |
| POST | `/forgot-password` | Send password-reset OTP |
| POST | `/reset-password` | Reset password with OTP |
| POST | `/refresh-token` | Rotate refresh token |
| POST | `/logout` | Revoke refresh token |

In development, OTPs are printed to the server console (`OTP_DEV_ECHO=true`) and may also be returned as `devOtp` in API responses.

## Admin-assisted customer KYC

The admin portal's **Candidate KYC** flow works only with existing customer accounts and requires the `customers.edit` permission. Cashfree Secure ID calls are server-side; set these backend environment variables separately from Payment Gateway credentials:

```text
CASHFREE_SECURE_ID_CLIENT_ID=
CASHFREE_SECURE_ID_CLIENT_SECRET=
CASHFREE_SECURE_ID_ENV=sandbox
CASHFREE_SECURE_ID_PUBLIC_KEY=   # Optional when Cashfree account uses public-key 2FA
CASHFREE_ENV=sandbox             # Payment Links environment
API_PUBLIC_URL=https://api.example.com
SUPABASE_URL=
SUPABASE_SERVICE_ROLE_KEY=
```

Configure Cashfree webhooks to reach:

- `${API_PUBLIC_URL}${API_PREFIX}/verification/cashfree-webhook` for Secure ID/DigiLocker
- `${API_PUBLIC_URL}${API_PREFIX}/payments/kyc-link-webhook` for payment links

Both webhook endpoints verify Cashfree's HMAC signature against the raw request body. Set up a **private** Supabase Storage bucket named `kyc-payment-proofs`; the backend rejects missing or public buckets. Payment screenshots are restricted to JPEG, PNG, or WebP, re-encoded to remove metadata, limited to 5 MB, and served only with a one-minute signed URL to admins with `customers.edit`.

The Aadhaar step uses Cashfree DigiLocker (customer OTP entry and consent happen directly in DigiLocker; LendCraft never receives the OTP). Cashfree returns a masked Aadhaar identifier, so duplicate checks can conservatively block an identical masked suffix but cannot distinguish two different Aadhaar numbers sharing the same last four digits. PAN and bank-account duplicate checks use keyed fingerprints.
