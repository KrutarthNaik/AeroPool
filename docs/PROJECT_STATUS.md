# AeroPool — Project Status

Last Updated: 2026-12-17

## Completed
- Initialized npm workspaces modular monolith (`apps/web`, `apps/api`, `packages/shared`) with Git config, `AGENTS.md`, `README.md`, and `.env.example` templates.
- Configured PostgreSQL + PostGIS Prisma schema (`User`, `Session`, `PassengerProfile`, `PassengerVerification`, `DriverProfile`, `DriverDocumentVerification`, `AirportZone`), initial SQL migration (`20261217000000_init_foundation_auth`), and development-only seed (`prisma/seed.ts`).
- Implemented Firebase Phone OTP authentication (`firebase-admin` live verifier + explicit `mock` OTP flow blocked in production), `HttpOnly` SHA-256 hashed server sessions, logout, session expiration, and configurable login rate limiting.
- Implemented Passenger and Driver registration with explicit `PENDING` / `VERIFIED` / `REJECTED` verification status models (enforcing that mock or unreviewed identities are never marked `VERIFIED`).
- Restricted Administrator creation to authorized server provisioning (`X-Admin-Provision-Secret` or `PROVISIONED_ADMIN_PHONES`), blocking public admin self-registration (`403`).
- Enforced server-side RBAC middleware and protected `/passenger`, `/driver`, and `/admin` dashboards with responsive navigation, `/login`, `/register`, and `/unauthorized` UI.
- Verified with unit & HTTP integration tests covering shared schemas, auth, RBAC, invalid/expired sessions, logout, rate limiting, and route-protection logic.

## Pending Work
1. FlightAware AeroAPI integration + flight delay & smart waiting handling.
2. Flight-aware & cross-flight passenger matching + seat/luggage capacity constraints.
3. Google Maps multi-destination route optimization & PostGIS corridor matching.
4. Intelligent individual fare splitting & platform commission calculation.
5. Driver allocation, ride lifecycle management & Socket.IO live tracking + safety.
6. Razorpay payments, captures, driver payouts & refunds.
7. Firebase Cloud Messaging push alerts & Admin BOM operations controls.

## Blockers
- Local PostgreSQL/PostGIS instance and live Firebase/Google Maps/FlightAware/Razorpay credentials are not yet provisioned in `.env`; live database migration deployment (`npm run db:migrate`) and live SMS OTP verification require a running PostgreSQL+PostGIS server and Firebase project credentials.
