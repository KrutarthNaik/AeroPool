# OneSignal Web Push Setup & Manual Verification Guide

AeroPool integrates the **official OneSignal Web SDK v16** (`OneSignalSDK.page.js` / `OneSignalSDK.sw.js`) and the **official OneSignal REST API** (`POST https://api.onesignal.com/notifications`) for targeted transactional notifications only.

> AeroPool never uses `included_segments` broadcasts for private ride, match, flight, or payment events.

## 1. Environment Variables

### Backend (`apps/api/.env` or workspace root `.env`)
Never expose `ONESIGNAL_REST_API_KEY` or `ONESIGNAL_JWT_SECRET` in client code or commit them to Git.

```env
# Optional: leave unset to auto-detect "live" outside test mode when OneSignal keys are configured.
# NOTIFICATIONS_PROVIDER_MODE=live

ONESIGNAL_APP_ID=YOUR_ONESIGNAL_APP_ID
ONESIGNAL_REST_API_KEY=YOUR_ONESIGNAL_REST_API_KEY

# Optional: enable only if Identity Verification is turned ON in OneSignal Dashboard.
ONESIGNAL_IDENTITY_VERIFICATION_ENABLED=false
ONESIGNAL_JWT_SECRET=
```

### Frontend (`apps/web/.env.local`)
Public App ID only (never place REST API keys here):

```env
NEXT_PUBLIC_ONESIGNAL_APP_ID=YOUR_ONESIGNAL_APP_ID
# Optional (only needed for Safari legacy Web Push):
NEXT_PUBLIC_ONESIGNAL_SAFARI_WEB_ID=
```

## 2. OneSignal Dashboard Configuration (Web Push)

1. Open **OneSignal Dashboard → Settings → Platforms → Web Push**.
2. Choose **Typical Site** (or Custom Code) and enter:
   - **Site URL**: your deployed Vercel URL (or enable **Local Testing** for `http://localhost:3000`).
3. Service Worker path isolation (important so AeroPool's PWA `/sw.js` does not conflict):
   - AeroPool serves the OneSignal worker at `/push/onesignal/OneSignalSDKWorker.js` with scope `/push/onesignal/`.
   - `apps/web/public/sw.js` explicitly bypasses `/push/onesignal/` so both workers run side by side safely.
4. Keep **OneSignal Slide Prompt / Notify Button** disabled in the Dashboard if you want to use AeroPool's non-intrusive explicit **Enable Alerts** banner (`OneSignalManager`).
5. Copy your **App ID** and **REST API Key** into the environment files above.

## 3. Identity Verification (Clerk → AeroPool User ID)

- When a user signs in with Clerk, `OneSignalManager` fetches `GET /api/v1/notifications/onesignal/identity` with the Clerk Bearer token.
- The backend maps the Clerk session to AeroPool's stable internal `user.id` and returns:
  - `externalId`: AeroPool `user.id`
  - `identityJwt`: optional HS256 JWT (only when `ONESIGNAL_IDENTITY_VERIFICATION_ENABLED=true` and `ONESIGNAL_JWT_SECRET` is set)
- On sign-out, `OneSignal.logout()` clears the device alias cleanly.

## 4. Transactional Events Targeted by AeroPool

| Event Type | Trigger | Recipients |
| --- | --- | --- |
| `MATCH_FOUND` | `POST /api/v1/passenger/matches/confirm` | Matched passengers only |
| `RIDE_REQUEST` | `POST /api/v1/passenger/bookings` / driver offer dispatch | Booking passengers / assigned driver only |
| `BOOKING_CONFIRMED` | All required payments verified / `CONFIRMED` transition | Active booking passengers (+ driver if assigned) |
| `PAYMENT_VERIFIED` | `POST /api/v1/payments/verify`, `/sync`, or signed `payment.captured` webhook | Paying passenger only |
| `FLIGHT_DELAY` | `POST /api/v1/passenger/trips/:tripId/refresh-flight` (delay/status change) | Trip owner only |
| `RIDE_REMINDER` | `POST /api/v1/admin/notifications/ride-reminders/:bookingId` | Active booking participants |
| `RIDE_CANCELLED` | Passenger cancellation / refund cancel / driver cancel | Affected booking participants |
| `DRIVER_ARRIVED` | Driver starts pickup | Active booking participants |
| `RIDE_COMPLETED` | Final passenger drop-off | Active booking participants |

Every event includes a `dedupeKey` stored in PostgreSQL (`NotificationLog.dedupeKey` unique index) and mapped to a deterministic RFC 9562 UUID `idempotency_key` for OneSignal's REST API.

## 5. Manual Delivery Verification Checklist

1. Add `NEXT_PUBLIC_ONESIGNAL_APP_ID` to `apps/web/.env.local` and verify `ONESIGNAL_APP_ID` + `ONESIGNAL_REST_API_KEY` exist in `apps/api/.env` or root `.env`.
2. Verify `GET http://localhost:4000/api/v1/health` reports `"notifications": "live"`.
3. Sign in at `http://localhost:3000/sign-in` and open `/passenger`.
4. Confirm both service workers appear in browser DevTools → Application → Service Workers:
   - `/sw.js` (scope `/`)
   - `/push/onesignal/OneSignalSDKWorker.js` (scope `/push/onesignal/`)
5. Click **Enable Alerts** on the AeroPool banner and allow browser notifications.
6. Confirm the user's AeroPool `user.id` appears as `External ID` under **OneSignal Dashboard → Audience → Subscriptions**.
7. Trigger a real event (e.g., admin `POST /api/v1/admin/notifications/ride-reminders/:bookingId` or flight delay refresh) and verify delivery in **OneSignal Dashboard → Delivery → Messages** and in `GET /api/v1/notifications/my`.
8. Sign out and verify `OneSignal.logout()` clears the active user alias.
