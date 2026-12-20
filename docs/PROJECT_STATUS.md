# AeroPool — Project Status

Last Updated: 2026-12-20

## Completed
- Initialized npm workspaces modular monolith (`apps/web`, `apps/api`, `packages/shared`) with Git config, `AGENTS.md`, `README.md`, and `.env.example` templates.
- Configured **Neon PostgreSQL** with **PostGIS 3.6** and Prisma (`DATABASE_URL` pooled runtime endpoint + `DIRECT_URL` direct migration endpoint); applied all 4 migrations (`20261217000000_init_foundation_auth`, `20261218000000_add_clerk_auth_support`, `20261220000000_add_passenger_trips`, `20261220120000_migrate_cost_efficient_providers`), seeded BOM T1/T2 PostGIS zones, added `GET /api/v1/health/db`, Neon pooler/`DIRECT_URL` validation, and graceful Prisma disconnect on shutdown.
- Integrated **Clerk** (`@clerk/nextjs` + `@clerk/express`) in live mode with Email and Google Sign-In, server-side RBAC (`PASSENGER`, `DRIVER`, `ADMIN`), restricted admin provisioning, and `PENDING`/`VERIFIED`/`REJECTED` identity verification invariants.
- Implemented **Passenger Trip Registration & Airport Arrival Management** for Mumbai Airport (`BOM` T1/T2) with shared Zod contracts, MMR geographic bounds, pickup window calculation, manual arrival fallback, and optional SHA-256 hashed boarding-pass travel proof (strictly separate from `PassengerVerification` KYC).
- Migrated external services to a **cost-efficient free-tier architecture**:
  - **Geoapify + Leaflet.js** (`apps/api/src/modules/routing/maps.adapter.ts`, `maps.routes.ts`, `apps/web/src/components/maps/trip-route-map.tsx`): Address Autocomplete (pre-populating geocode cache), Geocoding, Reverse Geocoding (`GET /api/v1/maps/reverse-geocode`), Road Routing with coordinate ordering & unit validation, Route Matrix (`POST /api/v1/maps/route-matrix`), TTL caching, in-flight deduplication, debouncing + `AbortController`, honest travel-time notes, and mandatory Geoapify + OpenStreetMap attribution.
  - **Aviationstack** (`apps/api/src/modules/flights/aviationstack.adapter.ts`, `usage-budget.ts`, `flights.routes.ts`): HTTPS flights endpoint only, 30-minute TTL cache, in-flight deduplication, future-date guard (avoids wasting free-tier credits), PostgreSQL-backed monthly usage budget (`ExternalApiMonthlyUsage`, default 100 req/month), per-IP lookup rate limiting, delay unit validation (minutes), manual arrival fallback, and confirmed-booking protection (`MATCHED` trips return advisory pickup recommendations without auto-mutation).
  - Backend now loads `apps/api/.env` first and falls back to workspace root `.env` (`override: false`).

## Future Development & Infrastructure Plan
1. Flight-aware & cross-flight passenger matching engine + seat/luggage capacity enforcement.
2. Multi-destination route optimization using Geoapify Route Matrix & PostGIS corridors.
3. Intelligent individual fare splitting & platform commission calculation.
4. Driver allocation, ride lifecycle management & Socket.IO live tracking + safety.
5. **Razorpay** payments, captures, driver payouts & refunds.
6. **OneSignal** web push notifications & Admin BOM operations controls.
7. Cloud & design targets: **Neon** (cloud PostgreSQL + PostGIS), **Render** (backend), **Vercel** (frontend), and **Figma MCP** (UI/UX).

## Limitations & Manual Configuration Notes
- Aviationstack free tier is capped at **100 requests/month** and covers current-day flights only; future flights and exhausted quotas fall back to manual arrival-time entry.
- Geoapify road routing provides modeled drive durations without live traffic; actual Mumbai travel times may vary.
- Local `.env` files currently still have `MAPS_PROVIDER_MODE=mock` and `FLIGHT_PROVIDER_MODE=mock`. Switch them to `live` (and ensure `GEOAPIFY_API_KEY` / `AVIATIONSTACK_API_KEY` stay strictly in `apps/api/.env` or root `.env`, not in `apps/web/.env.local`).
- Optional: set a domain-restricted `NEXT_PUBLIC_GEOAPIFY_MAPS_API_KEY` in `apps/web/.env.local` for Geoapify map tiles (otherwise Leaflet uses OpenStreetMap standard tiles).
