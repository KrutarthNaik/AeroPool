import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, it } from "node:test";
import type {
  LuggageSize,
  PassengerTripDto,
  RideBookingDto,
  RouteMatrixResponseDto,
} from "@aeropool/shared";
import express from "express";
import { createApp } from "../../app.js";
import { loadEnv } from "../../config/env.js";
import { errorHandler } from "../../shared/middleware/error-handler.js";
import { InMemoryAuthRepository } from "../auth/auth.repository.js";
import { MockAuthIdentityResolver } from "../auth/supabase-verifier.js";
import { MockFlightAdapter } from "../flights/aviationstack.adapter.js";
import { InMemoryApiUsageBudgetStore } from "../flights/usage-budget.js";
import { InMemoryMatchingRepository } from "../matching/matching.repository.js";
import { MockMapsAdapter, type CoordinatePoint } from "../routing/maps.adapter.js";
import { InMemoryTripsRepository } from "../trips/trips.repository.js";
import { InMemoryRideBookingsRepository } from "./bookings.repository.js";
import { createPassengerBookingsRouter } from "./bookings.routes.js";
import { RideBookingsService } from "./bookings.service.js";

class CorridorMapsAdapter extends MockMapsAdapter {
  private key(p: CoordinatePoint): string {
    return `${p.latitude.toFixed(3)},${p.longitude.toFixed(3)}`;
  }

  public override async computeRouteMatrix(params: {
    sources: CoordinatePoint[];
    targets: CoordinatePoint[];
  }): Promise<RouteMatrixResponseDto> {
    const label = (p: CoordinatePoint): string => {
      const k = this.key(p);
      if (k === "19.097,72.874") return "BOM";
      if (k === "19.060,72.830") return "BANDRA";
      if (k === "19.018,72.816") return "WORLI";
      if (k === "18.998,72.838") return "PAREL";
      return "OTHER";
    };
    const edge: Record<string, [number, number]> = {
      "BOM->BANDRA": [8500, 1080],
      "BOM->WORLI": [13500, 1680],
      "BOM->PAREL": [15000, 1920],
      "BANDRA->WORLI": [5200, 600],
      "WORLI->BANDRA": [5800, 660],
      "BANDRA->PAREL": [7500, 840],
      "PAREL->BANDRA": [7800, 900],
      "WORLI->PAREL": [3100, 420],
      "PAREL->WORLI": [3300, 480],
    };

    const cells: RouteMatrixResponseDto["cells"] = [];
    params.sources.forEach((s, si) => {
      params.targets.forEach((t, ti) => {
        if (si === ti) {
          cells.push({ sourceIndex: si, targetIndex: ti, distanceMeters: 0, durationSeconds: 0 });
          return;
        }
        const f = edge[`${label(s)}->${label(t)}`] ?? [30000, 3600];
        cells.push({ sourceIndex: si, targetIndex: ti, distanceMeters: f[0], durationSeconds: f[1] });
      });
    });

    return {
      success: true,
      providerMode: "mock",
      cached: false,
      units: "metric",
      cells,
      attribution: "Mock Matrix | © OpenStreetMap contributors",
      estimationNote: "Deterministic corridor matrix.",
    };
  }
}

describe("@aeropool/api shared ride bookings, smart waiting & lifecycle", () => {
  const servers: Server[] = [];

  afterEach(async () => {
    while (servers.length > 0) {
      const server = servers.pop();
      if (!server) continue;
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    }
  });

  async function setupHarness() {
    const env = loadEnv({
      NODE_ENV: "test",
      AUTH_PROVIDER_MODE: "mock",
      MAPS_PROVIDER_MODE: "mock",
      FLIGHT_PROVIDER_MODE: "mock",
      PLATFORM_COMMISSION_BPS: "1500",
      BOOKING_MIN_SAVINGS_BPS: "500",
      BOOKING_RESERVATION_TTL_MINUTES: "15",
    });
    const authRepo = new InMemoryAuthRepository();
    const tripsRepo = new InMemoryTripsRepository();
    const matchingRepo = new InMemoryMatchingRepository(tripsRepo, authRepo);
    const bookingsRepo = new InMemoryRideBookingsRepository(tripsRepo, authRepo);

    const app = createApp(env, {
      authRepository: authRepo,
      identityResolver: new MockAuthIdentityResolver(),
      tripsRepository: tripsRepo,
      matchingRepository: matchingRepo,
      bookingsRepository: bookingsRepo,
      flightProvider: new MockFlightAdapter(),
      mapsProvider: new CorridorMapsAdapter(),
      apiUsageBudgetStore: new InMemoryApiUsageBudgetStore(),
    });
    const server = createServer(app);
    servers.push(server);

    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => resolve());
    });
    const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;

    async function makePassenger(id: string, email: string, phone: string) {
      const user = await authRepo.createPassengerUser({
        supabaseUserId: `mock:${id}`,
        email,
        phone,
        fullName: `Booking Rider ${id}`,
        documentType: "PASSPORT",
        documentReference: `BK-${id}`,
      });
      const profile = [...authRepo.passengers.values()].find((p) => p.userId === user.id)!;
      profile.verification.status = "VERIFIED";
      profile.verification.reviewedAt = new Date();
      tripsRepo.profileByUserId.set(user.id, profile.id);
      return { token: `mock-auth:${id}:${email}`, profileId: profile.id };
    }

    async function makeTrip(
      profileId: string,
      opts: {
        address: string;
        lat: number;
        lng: number;
        seatCount?: number;
        luggageCount?: number;
        luggageSize?: LuggageSize;
        maxWaitingMinutes?: number;
      },
    ): Promise<PassengerTripDto> {
      const start = new Date(Date.now() + 10 * 60_000);
      const maxWait = opts.maxWaitingMinutes ?? 45;
      return tripsRepo.createTrip(profileId, {
        airportCode: "BOM",
        terminalCode: "T2",
        flightNumber: "AI101",
        arrivalDate: "2026-12-22",
        flightStatus: "SCHEDULED",
        flightProviderMode: "mock",
        arrivalTimeSource: "MANUAL",
        scheduledArrivalAt: new Date(start.getTime() - 30 * 60_000),
        estimatedArrivalAt: new Date(start.getTime() - 30 * 60_000),
        delayMinutes: 0,
        destinationPlaceId: null,
        destinationAddress: opts.address,
        destinationLatitude: opts.lat,
        destinationLongitude: opts.lng,
        routeDistanceMeters: 10000,
        routeDurationSeconds: 1500,
        routeSummary: "Test route",
        routePolyline: null,
        seatCount: opts.seatCount ?? 1,
        luggageCount: opts.luggageCount ?? 1,
        luggageSize: opts.luggageSize ?? "MEDIUM",
        pickupReadinessMinutes: 30,
        maxWaitingMinutes: maxWait,
        maxAdditionalTravelMinutes: 30,
        pickupWindowStart: start,
        pickupWindowEnd: new Date(start.getTime() + maxWait * 60_000),
        matchingPreference: "SAME_OR_DIFFERENT_FLIGHT",
        optInPooling: true,
        allowCrossTerminal: false,
        maxCoPassengers: 3,
        travelProofStatus: "NOT_SUBMITTED",
        travelProofConsentAt: null,
        travelProofMethod: null,
        travelProofFlightHash: null,
      });
    }

    return { baseUrl, tripsRepo, bookingsRepo, makePassenger, makeTrip };
  }

  it("executes full 11-state lifecycle with quote locking and rejects invalid transitions", async () => {
    const h = await setupHarness();
    const p1 = await h.makePassenger("bk_p1", "bkp1@example.com", "+919844444401");
    const p2 = await h.makePassenger("bk_p2", "bkp2@example.com", "+919844444402");
    const t1 = await h.makeTrip(p1.profileId, {
      address: "Flat 5, Sea View, Bandra West, Mumbai",
      lat: 19.06,
      lng: 72.83,
    });
    const t2 = await h.makeTrip(p2.profileId, {
      address: "Flat 9, Secret Bldg, Worli, Mumbai",
      lat: 19.018,
      lng: 72.816,
    });

    const createRes = await fetch(`${h.baseUrl}/passenger/bookings`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${p1.token}`,
      },
      body: JSON.stringify({
        tripId: t1.id,
        candidateTripIds: [t2.id],
        departureMode: "DEPART_IMMEDIATELY",
      }),
    });
    assert.equal(createRes.status, 201);
    const { booking } = (await createRes.json()) as { booking: RideBookingDto };
    assert.equal(booking.status, "AWAITING_ACCEPTANCE");
    assert.equal(booking.quoteVersion, 1);
    assert.equal(booking.vehicleCategory, "SEDAN");
    assert.equal(
      booking.members.reduce((sum, m) => sum + m.fareBreakdown.totalFarePaise, 0),
      booking.quotedGroupFarePaise,
    );
    assert.equal(
      booking.platformCommissionPaise + booking.driverPayoutPaise,
      booking.quotedGroupFarePaise,
    );

    // Privacy check: exact addresses never exposed
    const rawJson = JSON.stringify(booking);
    assert.equal(rawJson.includes("Secret Bldg"), false);
    assert.equal(rawJson.includes("bkp2@example.com"), false);

    // Invalid jump AWAITING_ACCEPTANCE -> IN_PROGRESS blocked (409)
    const badJump = await fetch(`${h.baseUrl}/passenger/bookings/${booking.id}/transition`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${p1.token}`,
      },
      body: JSON.stringify({ targetStatus: "IN_PROGRESS" }),
    });
    assert.equal(badJump.status, 409);

    // P1 accepts -> still AWAITING_ACCEPTANCE until P2 accepts
    const a1 = await fetch(`${h.baseUrl}/passenger/bookings/${booking.id}/respond`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${p1.token}`,
      },
      body: JSON.stringify({ action: "ACCEPT", expectedQuoteVersion: 1 }),
    });
    assert.equal(a1.status, 200);
    const a1Body = (await a1.json()) as { booking: RideBookingDto };
    assert.equal(a1Body.booking.status, "AWAITING_ACCEPTANCE");
    assert.ok(a1Body.booking.currentUserSummary.quoteLockedAt);

    // P2 accepts -> advances automatically to AWAITING_PAYMENT
    const a2 = await fetch(`${h.baseUrl}/passenger/bookings/${booking.id}/respond`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${p2.token}`,
      },
      body: JSON.stringify({ action: "ACCEPT", expectedQuoteVersion: 1 }),
    });
    assert.equal(a2.status, 200);
    const a2Body = (await a2.json()) as { booking: RideBookingDto };
    assert.equal(a2Body.booking.status, "AWAITING_PAYMENT");

    // Walk full remaining lifecycle
    for (const nextStatus of [
      "CONFIRMED",
      "DRIVER_ASSIGNED",
      "PICKUP",
      "IN_PROGRESS",
      "COMPLETED",
    ]) {
      const tr = await fetch(`${h.baseUrl}/passenger/bookings/${booking.id}/transition`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${p1.token}`,
        },
        body: JSON.stringify({ targetStatus: nextStatus }),
      });
      assert.equal(tr.status, 200);
    }

    // Cannot cancel a COMPLETED ride
    const cancelCompleted = await fetch(`${h.baseUrl}/passenger/bookings/${booking.id}/transition`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${p1.token}`,
      },
      body: JSON.stringify({ targetStatus: "CANCELLED" }),
    });
    assert.equal(cancelCompleted.status, 409);
  });

  it("handles smart waiting join, mandatory REACCEPTANCE_REQUIRED on join/cancel, stale quote rejection, and incomplete group cancellation", async () => {
    const h = await setupHarness();
    const p1 = await h.makePassenger("w_p1", "wp1@example.com", "+919855555501");
    const p2 = await h.makePassenger("w_p2", "wp2@example.com", "+919855555502");
    const p3 = await h.makePassenger("w_p3", "wp3@example.com", "+919855555503");

    const t1 = await h.makeTrip(p1.profileId, { address: "Bandra West, Mumbai", lat: 19.06, lng: 72.83 });
    const t2 = await h.makeTrip(p2.profileId, { address: "Worli, Mumbai", lat: 19.018, lng: 72.816 });
    const t3 = await h.makeTrip(p3.profileId, { address: "Lower Parel, Mumbai", lat: 18.998, lng: 72.838 });

    const createRes = await fetch(`${h.baseUrl}/passenger/bookings`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${p1.token}` },
      body: JSON.stringify({
        tripId: t1.id,
        candidateTripIds: [t2.id],
        departureMode: "WAIT_FOR_MORE",
      }),
    });
    assert.equal(createRes.status, 201);
    const { booking: v1Booking } = (await createRes.json()) as { booking: RideBookingDto };

    // P1 accepts v1 while waiting for more riders (stays AWAITING_ACCEPTANCE)
    await fetch(`${h.baseUrl}/passenger/bookings/${v1Booking.id}/respond`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${p1.token}` },
      body: JSON.stringify({ action: "ACCEPT", expectedQuoteVersion: 1 }),
    });

    // P3 joins -> quoteVersion bumps to 2 and P1 MUST re-accept (REACCEPTANCE_REQUIRED)
    const joinRes = await fetch(`${h.baseUrl}/passenger/bookings/${v1Booking.id}/join`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${p3.token}` },
      body: JSON.stringify({ tripId: t3.id }),
    });
    assert.equal(joinRes.status, 200);
    const { booking: v2Booking } = (await joinRes.json()) as { booking: RideBookingDto };
    assert.equal(v2Booking.quoteVersion, 2);
    assert.equal(v2Booking.activeMemberCount, 3);
    assert.equal(v2Booking.reacceptanceRequiredCount, 1);

    // Accepting stale quoteVersion 1 fails with 409 QUOTE_VERSION_STALE
    const staleAccept = await fetch(`${h.baseUrl}/passenger/bookings/${v1Booking.id}/respond`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${p2.token}` },
      body: JSON.stringify({ action: "ACCEPT", expectedQuoteVersion: 1 }),
    });
    assert.equal(staleAccept.status, 409);

    // P3 cancels -> remaining 2 passengers do NOT get silently charged more; quote bumps to v3 + REACCEPTANCE_REQUIRED
    const p3Cancel = await fetch(`${h.baseUrl}/passenger/bookings/${v1Booking.id}/cancel`, {
      method: "POST",
      headers: { Authorization: `Bearer ${p3.token}` },
    });
    assert.equal(p3Cancel.status, 200);
    const { booking: v3Booking } = (await p3Cancel.json()) as { booking: RideBookingDto };
    assert.equal(v3Booking.quoteVersion, 3);
    assert.equal(v3Booking.status, "AWAITING_ACCEPTANCE");
    assert.equal(v3Booking.reacceptanceRequiredCount, 2);
    assert.equal(h.tripsRepo.trips.get(t3.id)?.status, "UNMATCHED");

    // P2 declines v3 -> only 1 passenger left => booking CANCELLED & P1 released to UNMATCHED
    const p2Decline = await fetch(`${h.baseUrl}/passenger/bookings/${v1Booking.id}/respond`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${p2.token}` },
      body: JSON.stringify({ action: "DECLINE", expectedQuoteVersion: 3 }),
    });
    assert.equal(p2Decline.status, 200);
    const { booking: finalBooking } = (await p2Decline.json()) as { booking: RideBookingDto };
    assert.equal(finalBooking.status, "CANCELLED");
    assert.equal(h.tripsRepo.trips.get(t1.id)?.status, "UNMATCHED");
    assert.equal(h.tripsRepo.trips.get(t2.id)?.status, "UNMATCHED");
  });

  it("prevents concurrent double-booking, enforces verified fleet capacity, and expires stale reservations", async () => {
    const h = await setupHarness();
    const p1 = await h.makePassenger("r_p1", "rp1@example.com", "+919866666601");
    const p2 = await h.makePassenger("r_p2", "rp2@example.com", "+919866666602");
    const p3 = await h.makePassenger("r_p3", "rp3@example.com", "+919866666603");

    const t1 = await h.makeTrip(p1.profileId, { address: "Bandra West, Mumbai", lat: 19.06, lng: 72.83 });
    const t2 = await h.makeTrip(p2.profileId, { address: "Worli, Mumbai", lat: 19.018, lng: 72.816 });
    const t3 = await h.makeTrip(p3.profileId, { address: "Lower Parel, Mumbai", lat: 18.998, lng: 72.838 });

    // Competing concurrent reservations for t2: exactly one 201 and one 409
    const [res1, res2] = await Promise.all([
      fetch(`${h.baseUrl}/passenger/bookings`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${p1.token}` },
        body: JSON.stringify({ tripId: t1.id, candidateTripIds: [t2.id] }),
      }),
      fetch(`${h.baseUrl}/passenger/bookings`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${p3.token}` },
        body: JSON.stringify({ tripId: t3.id, candidateTripIds: [t2.id] }),
      }),
    ]);
    assert.deepEqual([res1.status, res2.status].sort(), [201, 409]);

    const winner = res1.status === 201 ? res1 : res2;
    const winnerBody = (await winner.json()) as { booking: RideBookingDto };

    // Expire reservation -> auto-marks EXPIRED and releases trips back to UNMATCHED
    const stored = h.bookingsRepo.bookings.get(winnerBody.booking.id)!;
    stored.reservationExpiresAt = new Date(Date.now() - 60_000);
    const expiredAccept = await fetch(
      `${h.baseUrl}/passenger/bookings/${winnerBody.booking.id}/respond`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${p2.token}`,
        },
        body: JSON.stringify({ action: "ACCEPT", expectedQuoteVersion: 1 }),
      },
    );
    assert.equal(expiredAccept.status, 409);
    assert.equal(stored.status, "EXPIRED");
    assert.equal(h.tripsRepo.trips.get(t2.id)?.status, "UNMATCHED");

    // Enforce verified fleet capacity limit
    h.bookingsRepo.verifiedCapacityOverride = { maxSeatCapacity: 1, maxLuggageCapacity: 2 };
    const overCap = await fetch(`${h.baseUrl}/passenger/bookings`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${p1.token}` },
      body: JSON.stringify({ tripId: t1.id, candidateTripIds: [t2.id] }),
    });
    assert.equal(overCap.status, 409);
    const overCapBody = (await overCap.json()) as { error: { code: string } };
    assert.equal(overCapBody.error.code, "CAPACITY_EXCEEDED");
  });

  it("blocks passengers from directly triggering driver-managed ride transitions outside test mode", async () => {
    const env = loadEnv({ NODE_ENV: "test", AUTH_PROVIDER_MODE: "mock" });
    const authRepo = new InMemoryAuthRepository();
    const tripsRepo = new InMemoryTripsRepository();
    const matchingRepo = new InMemoryMatchingRepository(tripsRepo, authRepo);
    const bookingsRepo = new InMemoryRideBookingsRepository(tripsRepo, authRepo);

    const guardUser = await authRepo.createPassengerUser({
      supabaseUserId: "mock:guard_p1",
      email: "gp1@example.com",
      phone: "+919877777701",
      fullName: "Guard Rider",
      documentType: "PASSPORT",
      documentReference: "BK-guard",
    });
    const guardProfile = [...authRepo.passengers.values()].find((p) => p.userId === guardUser.id)!;
    tripsRepo.profileByUserId.set(guardUser.id, guardProfile.id);

    const bookingsService = new RideBookingsService(
      bookingsRepo,
      matchingRepo,
      new CorridorMapsAdapter(),
      env.bookingPricingConfig,
    );
    const strictApp = express();
    strictApp.use(express.json());
    strictApp.use(
      "/api/v1/passenger/bookings",
      createPassengerBookingsRouter(
        authRepo,
        new MockAuthIdentityResolver(),
        tripsRepo,
        bookingsService,
        undefined,
        undefined,
        undefined,
        { allowDriverManagedTransitions: false },
      ),
    );
    strictApp.use(errorHandler);

    const strictServer = createServer(strictApp);
    servers.push(strictServer);
    await new Promise<void>((resolve) => {
      strictServer.listen(0, "127.0.0.1", () => resolve());
    });
    const addr = strictServer.address() as AddressInfo;

    for (const targetStatus of ["DRIVER_ASSIGNED", "PICKUP", "IN_PROGRESS", "COMPLETED"]) {
      const res = await fetch(`http://127.0.0.1:${addr.port}/api/v1/passenger/bookings/bk-1/transition`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer mock-auth:guard_p1:gp1@example.com",
        },
        body: JSON.stringify({ targetStatus }),
      });
      assert.equal(res.status, 403);
      const body = (await res.json()) as { error: { code: string } };
      assert.equal(body.error.code, "FORBIDDEN_STATE_TRANSITION");
    }
  });

  it("auto-normalizes full-seat WAIT_FOR_MORE bookings, blocks invalid DECLINE/departure updates, and enforces explicit re-acceptance", async () => {
    const h = await setupHarness();
    const p1 = await h.makePassenger("lc_p1", "lcp1@example.com", "+919866666601");
    const p2 = await h.makePassenger("lc_p2", "lcp2@example.com", "+919866666602");
    const p3 = await h.makePassenger("lc_p3", "lcp3@example.com", "+919866666603");

    const t1 = await h.makeTrip(p1.profileId, { address: "Bandra West, Mumbai", lat: 19.06, lng: 72.83, seatCount: 1 });
    const t2 = await h.makeTrip(p2.profileId, { address: "Worli, Mumbai", lat: 19.018, lng: 72.816, seatCount: 1 });
    const t3 = await h.makeTrip(p3.profileId, { address: "Lower Parel, Mumbai", lat: 18.998, lng: 72.838, seatCount: 1 });

    // 3/3 seats in a SEDAN auto-normalizes WAIT_FOR_MORE -> DEPART_IMMEDIATELY
    const fullRes = await fetch(`${h.baseUrl}/passenger/bookings`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${p1.token}` },
      body: JSON.stringify({
        tripId: t1.id,
        candidateTripIds: [t2.id, t3.id],
        departureMode: "WAIT_FOR_MORE",
      }),
    });
    assert.equal(fullRes.status, 201);
    const { booking: full } = (await fullRes.json()) as { booking: RideBookingDto };
    assert.equal(full.totalSeatsUsed, 3);
    assert.equal(full.maxSeats, 3);
    assert.equal(full.departureMode, "DEPART_IMMEDIATELY");

    // Switching a full vehicle back to WAIT_FOR_MORE is rejected with 409 CAPACITY_FULL
    const revertWait = await fetch(`${h.baseUrl}/passenger/bookings/${full.id}/departure-mode`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${p1.token}` },
      body: JSON.stringify({ departureMode: "WAIT_FOR_MORE" }),
    });
    assert.equal(revertWait.status, 409);

    // P1 accepts v1 idempotently (double click returns 200), then cannot DECLINE an already-accepted quote
    const acc1 = await fetch(`${h.baseUrl}/passenger/bookings/${full.id}/respond`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${p1.token}` },
      body: JSON.stringify({ action: "ACCEPT", expectedQuoteVersion: 1 }),
    });
    assert.equal(acc1.status, 200);
    const accRepeat = await fetch(`${h.baseUrl}/passenger/bookings/${full.id}/respond`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${p1.token}` },
      body: JSON.stringify({ action: "ACCEPT", expectedQuoteVersion: 1 }),
    });
    assert.equal(accRepeat.status, 200);
    const declineAccepted = await fetch(`${h.baseUrl}/passenger/bookings/${full.id}/respond`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${p1.token}` },
      body: JSON.stringify({ action: "DECLINE", expectedQuoteVersion: 1 }),
    });
    assert.equal(declineAccepted.status, 409);

    // Expired reservations reject DECLINE and departure-mode changes
    h.bookingsRepo.bookings.get(full.id)!.reservationExpiresAt = new Date(Date.now() - 60_000);
    const declineExpired = await fetch(`${h.baseUrl}/passenger/bookings/${full.id}/respond`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${p2.token}` },
      body: JSON.stringify({ action: "DECLINE", expectedQuoteVersion: 1 }),
    });
    assert.equal(declineExpired.status, 409);

    // Open 2/3 WAIT_FOR_MORE booking: DEPART_IMMEDIATELY keeps AWAITING_ACCEPTANCE until all explicitly accept
    const p4 = await h.makePassenger("lc_p4", "lcp4@example.com", "+919866666604");
    const p5 = await h.makePassenger("lc_p5", "lcp5@example.com", "+919866666605");
    const t4 = await h.makeTrip(p4.profileId, { address: "Bandra West, Mumbai", lat: 19.06, lng: 72.83 });
    const t5 = await h.makeTrip(p5.profileId, { address: "Worli, Mumbai", lat: 19.018, lng: 72.816 });
    const openRes = await fetch(`${h.baseUrl}/passenger/bookings`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${p4.token}` },
      body: JSON.stringify({
        tripId: t4.id,
        candidateTripIds: [t5.id],
        departureMode: "WAIT_FOR_MORE",
      }),
    });
    assert.equal(openRes.status, 201);
    const { booking: openB } = (await openRes.json()) as { booking: RideBookingDto };
    assert.equal(openB.departureMode, "WAIT_FOR_MORE");
    const switchRes = await fetch(`${h.baseUrl}/passenger/bookings/${openB.id}/departure-mode`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${p4.token}` },
      body: JSON.stringify({ departureMode: "DEPART_IMMEDIATELY" }),
    });
    assert.equal(switchRes.status, 200);
    const { booking: switched } = (await switchRes.json()) as { booking: RideBookingDto };
    assert.equal(switched.status, "AWAITING_ACCEPTANCE");
  });
});
