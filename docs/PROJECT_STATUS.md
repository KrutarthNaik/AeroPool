# AeroPool — Project Status

Last Updated: 2026-12-20

## Completed
- Initialized npm workspaces modular monolith (`apps/web`, `apps/api`, `packages/shared`) with Git config, `AGENTS.md`, `README.md`, and `.env.example` templates.
- Configured PostgreSQL 17 + PostGIS 3.7 Prisma schema and applied migrations (`20261217000000_init_foundation_auth`, `20261218000000_add_clerk_auth_support`, `20261220000000_add_passenger_trips`).
- Integrated **Clerk** (`@clerk/nextjs` + `@clerk/express`) in live mode with Email and Google Sign-In, server-side RBAC (`PASSENGER`, `DRIVER`, `ADMIN`), restricted admin provisioning, and `PENDING`/`VERIFIED`/`REJECTED` identity verification invariants.
- Implemented **Passenger Trip Registration & Airport Arrival Management** for Mumbai Airport (`BOM` T1/T2):
  - Shared Zod contracts (`packages/shared/src/schemas/trips.ts`) with MMR geographic bounds validation, manual arrival fallback, seat/luggage capacity, pickup readiness/waiting/extra travel times, and `SAME_FLIGHT_ONLY` vs `SAME_OR_DIFFERENT_FLIGHT` matching preference.
  - FlightAware AeroAPI backend adapter (`apps/api/src/modules/flights/`) with 5-minute TTL caching, delay detection, graceful fallback, and dev-only mock adapter.
  - Google Maps / Places / Directions backend adapter (`apps/api/src/modules/routing/`) with Mumbai autocomplete, geocoding, PostGIS `geography(Point, 4326)` storage + GIST index, route distance/duration estimation, TTL caching, and dev-only mock adapter.
  - Passenger trip CRUD & delay refresh endpoints (`GET/POST /api/v1/passenger/trips`, `PATCH /:tripId`, `POST /:tripId/cancel`, `POST /:tripId/refresh-flight`) with pickup window recalculation and optional consent-based boarding-pass travel proof stored solely as a SHA-256 hash (distinct from `PassengerVerification` identity KYC).
  - Responsive `PassengerTripsManager` UI mounted on `/passenger`.

## Pending Work
1. Flight-aware & cross-flight passenger matching engine + seat/luggage capacity enforcement.
2. Multi-destination route optimization & PostGIS corridor matching.
3. Intelligent individual fare splitting & platform commission calculation.
4. Driver allocation, ride lifecycle management & Socket.IO live tracking + safety.
5. Razorpay payments, captures, driver payouts & refunds.
6. Firebase Cloud Messaging push alerts & Admin BOM operations controls.

## Blockers
- Live `GOOGLE_MAPS_SERVER_API_KEY`, `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY`, and `FLIGHTAWARE_API_KEY` are not yet configured in local `.env` files; both providers safely operate in explicit `mock` mode with `MOCK` UI badges until keys are supplied.
