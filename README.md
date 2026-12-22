# LendCraft — Digital Lending & EMI Commerce Platform

A full-stack fintech and EMI commerce demo platform featuring a customer storefront, an admin operations portal, and a Node.js/Express REST API.

> **Portfolio Demo Mode:** Configured with `DEMO_MODE=true` by default so payments, OTP verification, and bank/KYC checks run cleanly without paid third-party API keys.

## Architecture

| App | Folder | Tech Stack |
| --- | --- | --- |
| **Customer Storefront** | `customer-web/` | Angular 20, PrimeNG 20, Tailwind CSS v4 (Forest Teal & Fresh Mint theme) |
| **Admin Portal** | `admin-web/` | Angular 20, PrimeNG 20, Tailwind CSS v4 |
| **Backend API** | `backend/` | Express 5, TypeScript, MongoDB Atlas, JWT Auth, Swagger/OpenAPI |

## Free Deployment Guide (Vercel Hobby + MongoDB Atlas M0)

### 1. Free Database — MongoDB Atlas M0 (Free Forever)
1. Go to [MongoDB Atlas](https://www.mongodb.com/atlas) and create a free **M0 Sandbox** cluster (no credit card required).
2. Under **Network Access**, allow access from anywhere (`0.0.0.0/0`) so Vercel serverless functions can connect.
3. Under **Database Access**, create a database user and copy your connection string (`MONGODB_URI`).

### 2. Deploy Backend (`backend/`) on Vercel
1. In your Vercel dashboard, click **Add New → Project** and import this GitHub repository.
2. Set **Root Directory** to `backend`.
3. Add these Environment Variables (see `backend/.env.example`):
   - `MONGODB_URI` — your MongoDB Atlas connection string
   - `MONGODB_DB_NAME` — `lendcraft`
   - `JWT_ACCESS_SECRET` — any 32+ character random string
   - `JWT_REFRESH_SECRET` — any 32+ character random string
   - `DEMO_MODE` — `true`
   - `CORS_ORIGINS` — comma-separated URLs of your deployed Customer Web & Admin Web
4. Deploy and copy your live backend URL (e.g., `https://lendcraft-api.vercel.app`).

### 3. Deploy Customer Web (`customer-web/`) & Admin Web (`admin-web/`) on Vercel
1. If your backend URL is different from `https://lendcraft-api.vercel.app`, update `apiBaseUrl` in:
   - `customer-web/src/environments/environment.ts` & `customer-web/vercel.json`
   - `admin-web/src/environments/environment.ts`
2. In Vercel, import the same repo twice:
   - **Project 2:** Root Directory = `customer-web`
   - **Project 3:** Root Directory = `admin-web`
3. Update `CORS_ORIGINS` on your backend Vercel project with the two live frontend URLs and redeploy.

## Local Development

```bash
# Backend
cd backend && npm install && npm run dev

# Customer Web
cd customer-web && npm install && npm start

# Admin Web
cd admin-web && npm install && npm start
```
