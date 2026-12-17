# AeroPool — Project Status

Last Updated: 2026-12-17

## Completed
- Initialized npm workspaces modular monolith (`apps/web`, `apps/api`, `packages/shared`).
- Created Git configuration (`.gitignore`, `.gitattributes`, `.editorconfig`) and `tsconfig.base.json`.
- Created permanent engineering rules (`AGENTS.md`), repository `README.md`, and environment templates (`.env.example`, `apps/api/.env.example`, `apps/web/.env.example`) with explicit `mock` / `sandbox` / `live` mode separation.
- Set up `@aeropool/shared` with Mumbai Airport (`BOM`) Terminal 1/2 constants, `AccountRole` (`PASSENGER`, `DRIVER`, `ADMIN`), integration mode types, and unit tests.
- Set up `@aeropool/api` modular monolith skeleton with Express, Socket.IO scaffolding, Zod env validation, domain module directories, Prisma + PostgreSQL/PostGIS baseline schema, `/api/v1/health` endpoint, and targeted tests.
- Set up `@aeropool/web` Next.js App Router frontend with Tailwind CSS, shadcn/ui primitives, PWA `manifest.ts`, and architectural status landing page.

## Pending Work
1. Database core schema & PostGIS migrations + Firebase Auth RBAC (`Passenger`, `Driver`, `Administrator`).
2. Passenger verification & profile management (including emergency/safety contacts).
3. FlightAware AeroAPI integration + flight delay & smart waiting handling.
4. Flight-aware & cross-flight passenger matching + seat/luggage capacity constraints.
5. Google Maps multi-destination route optimization & PostGIS corridor matching.
6. Intelligent individual fare splitting & platform commission calculation.
7. Driver allocation, ride lifecycle management & Socket.IO live tracking + safety.
8. Razorpay payments, captures, driver payouts & refunds.
9. Firebase Cloud Messaging push alerts & Admin operations dashboard for `BOM`.

## Blockers
- External service credentials (PostgreSQL/PostGIS instance, Firebase, Google Maps, FlightAware AeroAPI, Razorpay) are not yet provisioned in local `.env`. The platform explicitly defaults to `mock` provider mode flags until live/sandbox credentials are supplied.
