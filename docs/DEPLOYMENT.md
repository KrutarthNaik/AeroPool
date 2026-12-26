# AeroPool — Production Deployment & Operations Runbook

> **Important Launch Disclaimer:** Codebase builds, tests, and security hardening are verified locally. **AeroPool is NOT cleared for real-world commercial passenger launch** until all external API keys, merchant approvals (Razorpay live/Route KYC), commercial taxi-operator agreements, Mumbai Airport (`BOM`) pickup permissions, and live end-to-end tests are completed.

## 1. Deployment Topology

| Component | Target Host | Notes |
| --- | --- | --- |
| Frontend (Next.js App Router + PWA) | **Vercel** (`apps/web`) | Rewrites `/api/v1/*` to `API_INTERNAL_ORIGIN`; includes security headers in `next.config.ts` |
| Backend (Express + Socket.IO) | **Render** (`render.yaml`) or **Railway** (`railway.json`) | Persistent WebSocket-capable Node.js service (do **not** run Socket.IO on serverless functions) |
| Database (PostgreSQL + PostGIS) | **Neon** | Pooled `DATABASE_URL` (`-pooler.`) for runtime + direct `DIRECT_URL` for `prisma migrate deploy` |

## 2. Database Setup & Production Migrations (Neon)

1. Provision a Neon PostgreSQL database with **PostGIS** enabled.
2. Copy both connection strings:
   - `DATABASE_URL`: Pooled endpoint (hostname contains `-pooler.`, append `?sslmode=require`).
   - `DIRECT_URL`: Direct non-pooled endpoint (`?sslmode=require`).
   - Backend startup (`apps/api/src/config/env.ts`) **fails fast** if a Neon pooler URL is used without a non-pooled `DIRECT_URL`.
3. Apply migrations before starting the API (`prisma migrate deploy` — never `migrate dev` in production):
   ```bash
   npm run db:migrate
   ```
   Both `render.yaml` (`preDeployCommand`) and `railway.json` (`startCommand`) execute this automatically.
4. **Never** run `npm run db:seed` in production (`seed.ts` explicitly refuses `NODE_ENV=production`). Provision BOM terminal zones via the Admin Dashboard or an approved SQL migration.
5. Verify database & PostGIS connectivity after deploy:
   - `GET https://<api-domain>/api/v1/health` → `200 OK` (service + integration modes)
   - `GET https://<api-domain>/api/v1/health/db` → `200 OK` (`database: "connected"`, `postgisVersion`)

## 3. Backend Deployment (Render or Railway)

### Render (recommended via `render.yaml`)
1. Connect the GitHub repository in Render and create a Blueprint from [render.yaml](../render.yaml).
2. Set every secret marked `sync: false` in the Render dashboard:
   - `CORS_ORIGIN`: **Required in production** (no localhost fallback when `NODE_ENV=production`). Set to the exact deployed frontend origin(s), comma-separated (e.g. `https://<your-vercel-app>.vercel.app`). **No `*` wildcard, no `localhost`/`127.0.0.1`/`[::1]`/`0.0.0.0`, no placeholders, and no path/query/hash allowed.**
   - Render environment variables always take precedence over local `.env` files (`loadMonorepoEnv` skips local `.env` files completely when `RENDER=true`).
   - `DATABASE_URL`, `DIRECT_URL`
   - `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY` (`sb_secret_...` server-side only; never expose to the browser)
   - `ADMIN_PROVISIONING_SECRET` (minimum 16 chars), `PROVISIONED_ADMIN_EMAILS` / `PROVISIONED_ADMIN_PHONES`
   - `AEROSHIELD_ENCRYPTION_KEY` (**required in production**, minimum 32 chars, used for AES-256-GCM encryption of trusted contacts and companion names)
   - AeroShield escalation defaults (`AEROSHIELD_HUMAN_RESPONDER_AVAILABLE=false`, `AEROSHIELD_SOS_ESCALATION_REMINDER_SECONDS=120`, `AEROSHIELD_SOS_ESCALATION_CRITICAL_SECONDS=300`)
   - Provider keys when switching modes from `mock` → `sandbox`/`live`
3. Render automatically injects `PORT`; the API binds `0.0.0.0:$PORT` and trusts 1 proxy hop (`trust proxy: 1`) so client IP rate limiting works accurately.
4. Health check path: `/api/v1/health`.

### Railway (via `railway.json`)
1. Create a Railway service from the GitHub repository (uses [railway.json](../railway.json) Nixpacks config).
2. Configure the same environment variables as Render.
3. Railway injects `PORT` and monitors `/api/v1/health`.

## 4. Frontend Deployment (Vercel)

1. Import the repository in Vercel with **Root Directory** set to `apps/web` (uses [apps/web/vercel.json](../apps/web/vercel.json)).
2. Configure environment variables (placeholders in [apps/web/.env.example](../apps/web/.env.example)):
   - `NEXT_PUBLIC_APP_URL=https://<frontend-domain>`
   - `NEXT_PUBLIC_API_URL=/api/v1`
   - `API_INTERNAL_ORIGIN=https://<api-domain>` (no trailing slash needed; `API_INTERNAL_URL` derives automatically)
   - `NEXT_PUBLIC_WS_URL=https://<api-domain>`
   - `NEXT_PUBLIC_APP_MODE=live`
   - `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` (publishable key only — never put `SUPABASE_SECRET_KEY` in Vercel client env vars)
   - Optional: `NEXT_PUBLIC_RAZORPAY_KEY_ID`, `NEXT_PUBLIC_GEOAPIFY_MAPS_API_KEY`, `NEXT_PUBLIC_ONESIGNAL_APP_ID`, `NEXT_PUBLIC_ONESIGNAL_SAFARI_WEB_ID`
3. **Never** put `DATABASE_URL`, `DIRECT_URL`, `SUPABASE_SECRET_KEY`, `GEOAPIFY_API_KEY`, `AVIATIONSTACK_API_KEY`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `ONESIGNAL_REST_API_KEY`, or `ADMIN_PROVISIONING_SECRET` in Vercel client env vars.

## 5. External Services Configuration

### Supabase Auth (Neon PostgreSQL Retained for App Data)
- Set **Site URL** in Supabase Dashboard (*Authentication → URL Configuration*) to `https://<frontend-domain>`.
- Add **Redirect URLs**:
  - `https://<frontend-domain>/auth/callback`
  - `https://<frontend-domain>/reset-password`
  - (Local dev: `http://localhost:3000/auth/callback`, `http://localhost:3000/reset-password`)
- Enable **Email** (with password) and **Google OAuth** providers in *Authentication → Providers*.
- Configure custom SMTP for production confirmation & password-reset emails (Supabase default email rate limits apply otherwise).
- `AUTH_PROVIDER_MODE=mock` is blocked at startup when `NODE_ENV=production`.
- Legacy Clerk users (`clerkUserId` retained non-destructively in Neon) are never silently auto-linked by email — after signing in with a verified Supabase email matching an existing live Clerk record, `/register` prompts explicit confirmation via `POST /api/v1/auth/relink`, preserving all roles, bookings, payments, and history.
- Development test accounts (`*@example.com`, `*@aeropool.local`) are blocked when `NODE_ENV=production` (`403 DEV_TEST_ACCOUNT_FORBIDDEN`).

### Razorpay Payments & Webhooks
- **Test mode**: `PAYMENT_PROVIDER_MODE=sandbox` with `RAZORPAY_KEY_ID=rzp_test_...`
- **Live mode**: `PAYMENT_PROVIDER_MODE=live` with `RAZORPAY_KEY_ID=rzp_live_...` (requires full Razorpay merchant KYC approval).
- Configure the **Webhook URL** in Razorpay Dashboard:
  ```text
  https://<api-domain>/api/v1/payments/webhooks/razorpay
  ```
- Subscribe to events: `payment.captured`, `payment.failed`, `refund.processed`, `refund.failed`, `transfer.processed`, `transfer.failed`.
- Store the signing secret in `RAZORPAY_WEBHOOK_SECRET` (signature verified via raw-body HMAC-SHA256 with replay window `WEBHOOK_REPLAY_TOLERANCE_SECONDS=900` and `eventId` idempotency).
- Keep `RAZORPAY_ROUTE_ENABLED=false` until Razorpay Route marketplace approval is granted and driver linked accounts (`acc_...`) are onboarded. Setting `RAZORPAY_ROUTE_ENABLED=true` with `PAYMENT_PROVIDER_MODE=mock` is rejected at startup.

### Geoapify Maps & Restrictions
- Keep `GEOAPIFY_API_KEY` strictly on the backend (`Render`/`Railway`).
- If using Geoapify tiles in the browser via `NEXT_PUBLIC_GEOAPIFY_MAPS_API_KEY`, create a **separate** key restricted by HTTP referrer to `https://<frontend-domain>/*`. Leave blank to fall back to OpenStreetMap standard tiles.

### Aviationstack Flight Status
- Requires `AVIATIONSTACK_BASE_URL=https://api.aviationstack.com/v1` (HTTPS enforced at startup).
- Free tier allows **100 requests/month** (current-day flights only). Upgrade to a paid plan before enabling `FLIGHT_PROVIDER_MODE=live` for production passenger volume; otherwise manual arrival entry remains available as fallback.

### OneSignal Web Push & Firebase FCM (Optional)
- See [ONESIGNAL_SETUP.md](ONESIGNAL_SETUP.md) for OneSignal Web SDK v16 setup (`/push/onesignal/` isolated worker scope) and optional HS256 Identity Verification (`ONESIGNAL_IDENTITY_VERIFICATION_ENABLED=true` + `ONESIGNAL_JWT_SECRET`).
- **Firebase Note:** Firebase Auth and Clerk Auth are fully replaced by Supabase Auth. Only optional **Firebase Cloud Messaging (FCM)** HTTP v1 fallback remains (`FCM_PROJECT_ID`, `FCM_ACCESS_TOKEN`) when OneSignal is not configured.

## 6. Rollback Procedures

- **Frontend (Vercel):** Open *Deployments* → select the last known good production deployment → **Promote to Production** (instant rollback).
- **Backend (Render / Railway):** Open *Deploys* → select the previous healthy build → **Rollback / Redeploy**. Confirm `GET /api/v1/health` and `GET /api/v1/health/db` return `200 OK`.
- **Database (Neon):**
  - Prefer **expand-and-contract** forward-only migrations rather than destructive drops.
  - For severe data incidents, use **Neon Point-in-Time Restore (PITR)** into a branch, verify integrity, update `DATABASE_URL`/`DIRECT_URL`, and restart the API.

## 7. Launch Readiness Matrix

| Area | Status | Notes |
| --- | --- | --- |
| Auth, RBAC, Admin Provisioning, Socket.IO Live Auth | **Verified in code/tests** | Supabase Auth (`getUser()` + PKCE SSR cookies); dev test emails blocked in prod on HTTP & Socket.IO; configure prod redirect URLs, Google OAuth & SMTP |
| Matching, Detour, Capacity, Fare Splitting, OTP | **Verified in code/tests** | Integer-paise math & transactional concurrency tested |
| Post-Ride UPI/Cash Payments, Commission Ledger, Webhooks & Refunds | **Verified in code/tests** | Rate-limited signed webhooks + dual-confirmed cash; requires Razorpay live KYC & Route approval |
| Live Tracking, AeroShield 2.0, Share Links, PWA | **Verified in code/tests** | Requires `AEROSHIELD_ENCRYPTION_KEY` (32+ chars) in prod & browser HTTPS; foreground GPS & non-24/7 staffing honestly disclosed |
| Maps & Flight Integrations | **Verified in code/tests** | Geoapify + Aviationstack live locally with free-tier quotas (100 req/month flights); `render.yaml` defaults to `mock` until prod keys/quotas are set |
| Commercial Fleet & Airport Pickup Permissions | **External dependency** | Partner taxi contracts & Mumbai Airport (`BOM`) pickup approvals required |
| Emergency Services Dispatch | **External dependency** | Manual `tel:` dial links only (`112`/`100`/`1091`/`108`); no automated PSAP integration |
