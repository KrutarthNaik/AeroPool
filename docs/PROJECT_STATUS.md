# AeroPool — Project Status

Last Updated: 2026-12-18

## Completed
- Initialized npm workspaces modular monolith (`apps/web`, `apps/api`, `packages/shared`) with Git config, `AGENTS.md`, `README.md`, and `.env.example` templates.
- Configured PostgreSQL + PostGIS Prisma schema (`User`, `Session`, `PassengerProfile`, `PassengerVerification`, `DriverProfile`, `DriverDocumentVerification`, `AirportZone`), initial migration (`20261217000000_init_foundation_auth`), additive Clerk migration (`20261218000000_add_clerk_auth_support`), and development-only seed (`prisma/seed.ts`).
- Migrated authentication from Firebase Phone OTP to **Clerk** (`@clerk/nextjs` + `@clerk/ui` + `@clerk/express`) linked to AeroPool Clerk application `app_3NcuuV3J2ELoqUh0j95GEpWy14F` with Email and Google Sign-In enabled.
- Removed obsolete `firebase` and `firebase-admin` authentication dependencies while retaining FCM notification placeholders (`FCM_PROVIDER_MODE=mock`).
- Preserved server-side RBAC (`PASSENGER`, `DRIVER`, `ADMIN`), Passenger/Driver registration with `PENDING` verification, restricted Administrator provisioning (`X-Admin-Provision-Secret` / `PROVISIONED_ADMIN_EMAILS`), configurable auth rate limiting, and verification review invariants (`mock:` identities cannot be marked `VERIFIED`).
- Protected `/passenger`, `/driver`, and `/admin` routes with Clerk server auth (`await auth()`) and role checks, plus `/sign-in`, `/sign-up`, `/register`, and `/unauthorized`.

## Pending Work
1. FlightAware AeroAPI integration + flight delay & smart waiting handling.
2. Flight-aware & cross-flight passenger matching + seat/luggage capacity constraints.
3. Google Maps multi-destination route optimization & PostGIS corridor matching.
4. Intelligent individual fare splitting & platform commission calculation.
5. Driver allocation, ride lifecycle management & Socket.IO live tracking + safety.
6. Razorpay payments, captures, driver payouts & refunds.
7. Firebase Cloud Messaging push alerts & Admin BOM operations controls.

## Blockers
- Paste your `CLERK_SECRET_KEY` into `apps/api/.env` and `apps/web/.env.local` (and `.env` if used) before starting the live dev servers.
- Local PostgreSQL/PostGIS instance and live Google Maps/FlightAware/Razorpay/FCM credentials are not yet provisioned; run `npm run db:migrate` once PostgreSQL+PostGIS is running.
