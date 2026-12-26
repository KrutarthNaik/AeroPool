# AeroPool

Production-oriented airport ride-sharing platform connecting verified passengers travelling along compatible routes from **Mumbai Airport (`BOM`)** in shared premium cabs.

## Architecture (Modular Monolith)

```text
AeroPool/
├── apps/
│   ├── api/                 # Express + Socket.IO + Prisma (PostgreSQL/PostGIS) modular monolith
│   │   ├── prisma/          # Prisma schema & PostgreSQL/PostGIS configuration
│   │   └── src/
│   │       ├── config/      # Typed Zod environment & integration mode loader
│   │       ├── modules/     # Bounded domain modules (auth, users, flights, matching, routing, fares, rides, payments, notifications, admin)
│       │       ├── realtime/    # Socket.IO server scaffolding
│   │       ├── routes/      # HTTP route registration (health check, versioned API)
│   │       └── shared/      # Errors and middleware
│   └── web/                 # Next.js (App Router) + React + Tailwind CSS + shadcn/ui + PWA
│       ├── public/          # Static assets & PWA icons
│       └── src/
│           ├── app/         # App Router pages, manifest.ts, and role route groups
│           ├── components/  # Reusable UI components
│           └── lib/         # Utilities & typed public env config
├── packages/
│   └── shared/              # Shared TypeScript types, airport constants (BOM), and schemas
├── docs/
│   └── PROJECT_STATUS.md    # Concise tracker of completed work, pending work, and blockers
├── AGENTS.md                # Permanent engineering & GitHub workflow instructions
└── .env.example             # Root environment variable template
```

## Tech Stack

- **Frontend**: Next.js, React, TypeScript, Tailwind CSS, shadcn/ui, Web App Manifest (PWA)
- **Backend**: Node.js, Express, TypeScript, Socket.IO
- **Database**: PostgreSQL, PostGIS, Prisma (cloud target: **Neon**)
- **Integrations**: **Supabase Auth** (Email/Password, Google OAuth, SSR cookies), **Geoapify + Leaflet.js**, **Aviationstack**, **Razorpay** (Standard Checkout + Route settlements), **OneSignal** (Web Push v16, with optional FCM fallback)
- **Safety Framework**: **AeroShield 2.0 — Intelligent Passenger Protection** (Emergency & Silent SOS with frozen dossier, independent passenger/cab live tracking with post-exit consent, offline SOS queue with idempotent retry, automated escalation sweep, Safe Exit landmarks with non-guarantee disclaimer, Guardian Mode Plus, driver/vehicle change alerts, and Admin Emergency Command Center)
- **Deployment & Design**: Frontend on **Vercel** (`apps/web/vercel.json`), Backend on **Render** (`render.yaml`) or **Railway** (`railway.json`), Cloud DB on **Neon** (PostgreSQL + PostGIS), UI/UX via **Figma MCP**
- **Guides**: [Deployment & Production Runbook](docs/DEPLOYMENT.md) • [OneSignal Web Push Setup](docs/ONESIGNAL_SETUP.md) • [Project Status](docs/PROJECT_STATUS.md)

## Integration Modes

All external providers explicitly declare their operating mode via environment variables (`mock`, `sandbox`, or `live`) and never silently fall back or fabricate live results:

- `AUTH_PROVIDER_MODE`: `mock` | `live`
- `MAPS_PROVIDER_MODE`: set `live` with a valid server-only `GEOAPIFY_API_KEY` for real address search and road routing anywhere supported in India. Explicit `mock` is for development (sample place names and illustrative routes only). If omitted, a configured key enables live maps outside tests. The API loads `apps/api/.env` before root `.env`; restart after changing the mode.
- `FLIGHT_PROVIDER_MODE`: `mock` | `sandbox` | `live` (`Aviationstack`, HTTPS only, 100 req/month free-tier budget)
- `PAYMENT_PROVIDER_MODE`: `mock` | `sandbox` | `live` (`Razorpay` post-ride UPI/checkout; dual-confirmed post-ride Cash also supported; `RAZORPAY_WEBHOOK_SECRET` optional in local dev, required in prod/live)
- `NOTIFICATIONS_PROVIDER_MODE`: `mock` | `live` (`OneSignal` Web Push v16; optional FCM fallback)

## Getting Started

1. **Prerequisites**: Node.js `>= 20`, npm `>= 10`, PostgreSQL with PostGIS (when running DB features).
2. **Install dependencies**:
   ```bash
   npm install
   ```
3. **Configure environment files**:
   Copy `.env.example` to `.env` (and configure `apps/api/.env` and `apps/web/.env.local` as needed). Never commit `.env*` files.
4. **Generate Prisma client**:
   ```bash
   npm run db:generate
   ```
5. **Verify typecheck, tests, and build**:
   ```bash
   npm run typecheck
   npm run test
   npm run build
   ```
6. **Run development servers**:
   ```bash
   npm run dev:api
   npm run dev:web
   ```
