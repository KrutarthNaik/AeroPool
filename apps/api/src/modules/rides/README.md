# `rides` Module
Scope: Shared ride booking engine (`bookings.repository.ts`, `bookings.service.ts`, `bookings.routes.ts`) featuring time-limited seat reservations, accept/decline workflows, smart waiting (`DEPART_IMMEDIATELY` / `WAIT_FOR_MORE`), 11-state ride lifecycle machine, transactional row locking + partial unique index preventing overbooking and duplicate memberships, quote locking, and mandatory renewed acceptance whenever a quote changes (never silently increasing remaining passengers' fares).
Status: Active.
