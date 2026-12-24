# AeroPool — Permanent Engineering Instructions (`AGENTS.md`)

> Read `AGENTS.md` and `docs/PROJECT_STATUS.md` before every subsequent task.

## 1. Project Overview
- **Project**: AeroPool
- **Objective**: Production-oriented airport ride-sharing platform connecting verified passengers travelling along compatible routes, allowing them to share a premium cab, reduce individual fares, and generate predictable driver earnings and platform commission.
- **Initial Operating Location**: Mumbai Airport (`BOM` — Chhatrapati Shivaji Maharaj International Airport, Terminal 1 Domestic & Terminal 2 International).
- **Account Types**:
  1. `PASSENGER` (Passenger)
  2. `DRIVER` (Driver)
  3. `ADMIN` (Administrator)

## 2. Core Features
- Flight-aware and cross-flight passenger matching.
- Multi-destination route optimization.
- Seat and luggage capacity management.
- Intelligent individual fare splitting.
- Smart waiting and flight delay handling.
- Driver allocation and ride management.
- Secure payments, commissions and refunds.
- Passenger verification, live tracking and safety.
- Responsive website and installable PWA.

## 3. Approved Tech Stack & Architecture
- **Architecture**: Modular monolith with clear frontend/backend separation via npm workspaces (`apps/web`, `apps/api`, `packages/shared`). Avoid unnecessary microservices and unnecessary dependencies.
- **Frontend**: Next.js (App Router), React, TypeScript, Tailwind CSS, shadcn/ui, installable PWA.
- **Backend**: Node.js, Express, TypeScript, Socket.IO.
- **Database**: PostgreSQL, PostGIS, Prisma (cloud target: **Neon**).
- **External Services & Free-Tier Architecture**:
  - **Supabase Auth** (`@supabase/supabase-js` + `@supabase/ssr`: Email/Password, Google OAuth, PKCE SSR cookies, server-side `getUser()` verification; Neon PostgreSQL remains the application database & role source of truth)
  - **Geoapify + Leaflet.js** (Address Autocomplete, Geocoding, Reverse Geocoding, Routing, Route Matrix & interactive maps with Geoapify/OpenStreetMap attribution)
  - **Aviationstack** (HTTPS flights endpoint with monthly quota budget, caching, deduplication & manual arrival fallback)
  - **Razorpay** (future payment integration)
  - **OneSignal** (planned web push notifications)
- **Deployment & Design Plan**:
  - Frontend: **Vercel**
  - Backend: **Render**
  - Cloud PostgreSQL: **Neon**
  - UI/UX: **Figma MCP**

## 4. Development Rules
1. Inspect the existing project before making changes.
2. Reuse existing working code and components.
3. Implement only the current prompt's scope.
4. Do not rebuild unrelated working modules.
5. Avoid speculative features, excessive documentation and unnecessary dependencies.
6. Keep code modular, secure, typed and maintainable.
7. Never expose API secrets or commit environment credentials.
8. Provide `.env.example` with required variable names.
9. Clearly distinguish `mock`, `sandbox` and `live` integrations.
10. Never fabricate successful payments, verification, live data or test results.
11. Use targeted tests and builds instead of repeatedly scanning the entire repository.
12. Preserve backward compatibility wherever applicable.
13. Maintain a concise `docs/PROJECT_STATUS.md` containing completed features, pending work and blockers.
14. Store these permanent instructions in `AGENTS.md` and read them before every subsequent task.

## 5. Mandatory GitHub Workflow
After completing each implementation task:
1. Run `git status --short`. (On this Windows host, if `git` is not on default PATH, invoke `C:\Users\Krutarth\Documents\Git\cmd\git.exe`.)
2. Review the task-related changes.
3. Run affected tests, lint and type checks.
4. Stage only relevant files.
5. Commit with a meaningful conventional commit message (`feat:`, `fix:`, `chore:`, `refactor:`, `test:`, `docs:`).
6. Push to the configured GitHub remote (`origin`) and current branch (`main`).
7. Verify that the push succeeded.

**Safety Guards**:
- Never force-push, overwrite unrelated changes, or commit secrets.
- If no GitHub remote or authorization exists, report the exact blocker and request the repository URL or authentication.
- If critical tests fail, fix them before committing and pushing. If they cannot be fixed, report the failure honestly.

## 6. Credit Optimization
- Read only relevant files, avoid repeated analysis, minimize unnecessary tool calls, use existing libraries and provide concise completion summaries.
