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
- Implemented **Deterministic Flight-Aware Passenger Matching Engine** (no LLMs/ML):
  - Shared contracts (`packages/shared/src/schemas/matching.ts`), vehicle capacity specs (`SEDAN`, `SUV`, `XL_VAN`), luggage unit weights, configurable 45/25/15/10/5 score weights, and `extractGeneralDestinationArea()` PII redaction.
  - Prisma migration `20261220150000_add_passenger_matching` applied to Neon adding opt-in pooling flags (`optInPooling`, `allowCrossTerminal`, `maxCoPassengers`), `MatchGroup`, `MatchGroupMember`, and a partial unique index preventing duplicate active allocations.
  - `MatchingEngine` + `PrismaMatchingRepository` (`apps/api/src/modules/matching/`): PostGIS `ST_DWithin` pre-filtering, single bounded Geoapify Route Matrix call, exhaustive drop-off sequence optimization, mandatory verification/capacity/waiting/detour/corridor/savings gates, transactional `FOR UPDATE` allocation, cancellation & expiry auto-release, and `MATCHED` flight-delay re-match advisories.
  - Privacy-safe passenger matching API (`/api/v1/passenger/matches`) and `PassengerMatchesPanel` UI on `/passenger`.
- Implemented **Shared Ride Booking Engine, Smart Waiting & Integer-Paise Fair Fare Splitting**:
  - Shared contracts (`packages/shared/src/schemas/bookings.ts`), all 11 ride lifecycle states (`SEARCHING` → `COMPLETED`, plus `CANCELLED`/`EXPIRED`) with strict transition guardrails, operator rate cards in integer paise (`SEDAN`, `SUV`, `XL_VAN`), and `formatPaiseToInr()`.
  - Prisma migration `20261220180000_add_shared_ride_bookings` applied to Neon adding `RideBooking`, `RideBookingMember`, and a partial unique index preventing duplicate active reservations per trip.
  - Integer-paise segment fare calculator (`apps/api/src/modules/fares/fare-calculator.ts`): largest-remainder allocation guaranteeing exact-sum invariants (`sum === quotedGroupFarePaise`, `commission + payout === quotedGroupFarePaise`), shared vs exclusive detour leg splitting, minimum savings threshold enforcement.
  - Booking service & repository (`apps/api/src/modules/rides/`): time-limited seat reservations, `DEPART_IMMEDIATELY` vs `WAIT_FOR_MORE`, accept/decline, quote locking (`acceptedQuoteVersion`, `quoteLockedAt`), mandatory `REACCEPTANCE_REQUIRED` on any group change (never silently increasing remaining passengers' fares), incomplete `< 2` cancellation release, expiry sweep, verified fleet capacity checks, and `/api/v1/passenger/bookings` endpoints + `PassengerBookingsPanel` UI.
- Implemented **Driver & Vehicle Management, Compliance & Automated Cab Allocation** (registered partner taxi operators only; no Uber/Ola APIs):
  - Shared contracts (`packages/shared/src/schemas/driver.ts`), extended driver verification (`insuranceExpiryDate`, `permitExpiryDate`) and vehicle/availability profiles (`partnerOperatorName`, `vehicleCategory`, `availabilityStatus`, `preferredTerminal`).
  - Prisma migration `20261220210000_add_driver_dispatch_and_otp` applied to Neon (7/7 migrations) adding `DriverAssignment`, PostGIS GIST index on `DriverProfile.currentLocation`, and partial unique indexes preventing multiple accepted drivers per booking or multiple active assignments per driver.
  - Compliance enforcement (`apps/api/src/modules/auth/auth.repository.ts`, `apps/api/src/modules/driver/dispatch.repository.ts`): expired license/insurance/permit blocks admin `VERIFIED` approval (`400 EXPIRED_DRIVER_DOCUMENT`) and blocks going `ONLINE` (`403 DRIVER_NOT_COMPLIANT`).
  - Dispatch engine (`apps/api/src/modules/driver/dispatch.service.ts`): PostGIS/Haversine pickup-zone filtering, vehicle tier compatibility, deterministic candidate ranking (55% ETA, 30% suitability, 15% terminal readiness), transactional `FOR UPDATE` acceptance preventing multi-driver races, and automatic reassignment on decline, pre-trip cancellation, and offer timeout.
  - Pickup & trip execution: individual 4-digit boarding OTP generation and timing-safe verification (OTP visible only to the owning passenger during `DRIVER_ASSIGNED`/`PICKUP`), mandatory all-boarded check before `IN_PROGRESS`, individual passenger drop-off tracking, automatic completion (`payoutStatus = SCHEDULED`, driver returns `ONLINE`), trip history, and earnings summary.
  - APIs (`/api/v1/driver/*`, `/api/v1/admin/dispatch/*`, `/api/v1/passenger/bookings/:bookingId/dispatch`) and UI (`DriverConsolePanel` on `/driver` + boarding OTP display in `PassengerBookingsPanel`).

## Future Development & Infrastructure Plan
1. Live Socket.IO tracking & passenger safety workflows.
2. **Razorpay** payments, captures, driver payouts & refunds.
3. **OneSignal** web push notifications & Admin BOM operations controls.
4. Cloud & design targets: **Neon** (cloud PostgreSQL + PostGIS — active), **Render** (backend), **Vercel** (frontend), and **Figma MCP** (UI/UX).

## Limitations & Manual Configuration Notes
- Aviationstack free tier is capped at **100 requests/month** and covers current-day flights only; future flights and exhausted quotas fall back to manual arrival-time entry.
- Geoapify road routing provides modeled drive durations without live traffic; actual Mumbai travel times may vary.
- Local `.env` files currently still have `MAPS_PROVIDER_MODE=mock` and `FLIGHT_PROVIDER_MODE=mock`. Switch them to `live` (and ensure `GEOAPIFY_API_KEY` / `AVIATIONSTACK_API_KEY` stay strictly in `apps/api/.env` or root `.env`, not in `apps/web/.env.local`).
- Optional: set a domain-restricted `NEXT_PUBLIC_GEOAPIFY_MAPS_API_KEY` in `apps/web/.env.local` for Geoapify map tiles (otherwise Leaflet uses OpenStreetMap standard tiles).
