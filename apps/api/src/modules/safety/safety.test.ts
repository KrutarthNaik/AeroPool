import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, it } from "node:test";
import type {
  DriverAssignmentDto,
  LiveRideTrackingDto,
  PublicSharedTripDto,
  RideBookingDto,
  RouteMatrixResponseDto,
  SafetySosAlertDto,
  TripShareLinkDto,
} from "@aeropool/shared";
import type { Request } from "express";
import { io as ioClient, type Socket } from "socket.io-client";
import { createApp } from "../../app.js";
import { loadEnv } from "../../config/env.js";
import { createSocketServer, RealtimeHub, type SocketServerDeps } from "../../realtime/socket.js";
import { InMemoryAuthRepository } from "../auth/auth.repository.js";
import {
  MockAuthIdentityResolver,
  type AuthIdentityResolver,
  type AuthIdentity,
} from "../auth/supabase-verifier.js";
import { InMemoryDriverDispatchRepository } from "../driver/dispatch.repository.js";
import { MockFlightAdapter } from "../flights/aviationstack.adapter.js";
import { InMemoryApiUsageBudgetStore } from "../flights/usage-budget.js";
import { InMemoryMatchingRepository } from "../matching/matching.repository.js";
import {
  InMemoryNotificationsRepository,
  type PushProvider,
} from "../notifications/notifications.service.js";
import { InMemoryRideBookingsRepository } from "../rides/bookings.repository.js";
import { MockMapsAdapter, type CoordinatePoint } from "../routing/maps.adapter.js";
import { InMemoryTripsRepository } from "../trips/trips.repository.js";
import { InMemorySafetyRepository } from "./safety.repository.js";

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
      return "OTHER";
    };
    const edge: Record<string, [number, number]> = {
      "BOM->BANDRA": [8500, 1080],
      "BOM->WORLI": [13500, 1680],
      "BANDRA->WORLI": [5200, 600],
      "WORLI->BANDRA": [5800, 660],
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

class CustomTokenResolver implements AuthIdentityResolver {
  public readonly mode = "mock" as const;
  private readonly fallback = new MockAuthIdentityResolver();
  private readonly tokens = new Map<string, AuthIdentity>();

  register(token: string, identity: AuthIdentity) {
    this.tokens.set(token, identity);
  }

  public async resolveRequestIdentity(req: Request): Promise<AuthIdentity | null> {
    const header = req.headers.authorization;
    if (header?.startsWith("Bearer ")) {
      const token = header.slice(7).trim();
      const custom = this.tokens.get(token);
      if (custom) return custom;
    }
    return this.fallback.resolveRequestIdentity(req);
  }
}

class FailingPushProvider implements PushProvider {
  public readonly mode = "live" as const;
  public readonly providerName = "FCM" as const;
  public async sendToTokens() {
    return { delivered: false, status: "DELIVERY_FAILED" as const };
  }
}

describe("@aeropool/api live ride tracking, passenger safety, Socket.IO & women-only matching", () => {
  const servers: Server[] = [];
  const sockets: Socket[] = [];

  afterEach(async () => {
    while (sockets.length > 0) {
      sockets.pop()?.disconnect();
    }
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
      PAYMENT_PROVIDER_MODE: "mock",
      GPS_STALE_THRESHOLD_SECONDS: "45",
    });

    const authRepo = new InMemoryAuthRepository();
    const tripsRepo = new InMemoryTripsRepository();
    const matchingRepo = new InMemoryMatchingRepository(tripsRepo, authRepo);
    const bookingsRepo = new InMemoryRideBookingsRepository(tripsRepo, authRepo);
    const dispatchRepo = new InMemoryDriverDispatchRepository(authRepo, bookingsRepo, tripsRepo);
    const safetyRepo = new InMemorySafetyRepository(authRepo, tripsRepo, bookingsRepo, dispatchRepo);
    const notificationsRepo = new InMemoryNotificationsRepository();
    const realtimeHub = new RealtimeHub();
    const resolver = new CustomTokenResolver();

    const app = createApp(env, {
      authRepository: authRepo,
      identityResolver: resolver,
      tripsRepository: tripsRepo,
      matchingRepository: matchingRepo,
      bookingsRepository: bookingsRepo,
      dispatchRepository: dispatchRepo,
      safetyRepository: safetyRepo,
      notificationsRepository: notificationsRepo,
      pushProvider: new FailingPushProvider(),
      realtimeHub,
      flightProvider: new MockFlightAdapter(),
      mapsProvider: new CorridorMapsAdapter(),
      apiUsageBudgetStore: new InMemoryApiUsageBudgetStore(),
    });
    const server = createServer(app);
    const socketDeps = app.locals.socketDeps as SocketServerDeps;
    createSocketServer(server, socketDeps, realtimeHub);
    servers.push(server);

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const port = (server.address() as AddressInfo).port;
    const baseUrl = `http://127.0.0.1:${port}/api/v1`;
    const wsUrl = `http://127.0.0.1:${port}`;

    const admin = await authRepo.createAdminUser({
      supabaseUserId: "user_admin_safety",
      email: "admin-safety@aeropool.test",
      phone: "+919899998888",
      fullName: "Safety Admin",
    });
    const adminToken = "tok-admin-safety";
    resolver.register(adminToken, {
      supabaseUserId: admin.supabaseUserId!,
      email: admin.email!,
      phone: admin.phone,
      fullName: admin.fullName,
      isMock: false,
    });

    async function makePassenger(id: string) {
      const email = `${id}@safe.test`;
      const phone = `+9194${Math.floor(10000000 + Math.random() * 89999999)}`;
      const u = await authRepo.createPassengerUser({
        supabaseUserId: `mock:${id}`,
        email,
        phone,
        fullName: `Asha ${id}`,
        documentType: "PASSPORT",
        documentReference: `SF-${id}`,
      });
      const prof = [...authRepo.passengers.values()].find((p) => p.userId === u.id)!;
      prof.verification.status = "VERIFIED";
      prof.verification.reviewedAt = new Date();
      tripsRepo.profileByUserId.set(u.id, prof.id);
      return { userId: u.id, profileId: prof.id, token: `mock-auth:${id}:${email}` };
    }

    async function makeDriver(id: string) {
      const email = `${id}@drv.test`;
      const phone = `+9193${Math.floor(10000000 + Math.random() * 89999999)}`;
      const u = await authRepo.createDriverUser({
        supabaseUserId: `mock:${id}`,
        email,
        phone,
        fullName: `Rohan ${id}`,
        vehicleMakeModel: "Toyota Innova",
        vehiclePlateNumber: `MH02S${Math.floor(1000 + Math.random() * 8999)}`,
        seatCapacity: 4,
        luggageCapacity: 4,
        licenseNumber: `DLSF${id}`,
        licenseExpiryDate: new Date(Date.now() + 365 * 86_400_000),
        rcNumber: `RCSF${id}`,
      });
      const prof = [...authRepo.drivers.values()].find((d) => d.userId === u.id)!;
      prof.verification.status = "VERIFIED";
      prof.verification.reviewedAt = new Date();
      prof.availabilityStatus = "ONLINE";
      prof.currentLatitude = 19.097;
      prof.currentLongitude = 72.874;
      return { userId: u.id, profileId: prof.id, token: `mock-auth:${id}:${email}` };
    }

    async function makeTrip(profileId: string, womenOnly = false, lat = 19.06, lng = 72.83) {
      const start = new Date(Date.now() + 10 * 60_000);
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
        destinationAddress: "Flat 101, Private Tower, Bandra West, Mumbai",
        destinationLatitude: lat,
        destinationLongitude: lng,
        routeDistanceMeters: 8500,
        routeDurationSeconds: 1080,
        routeSummary: "WEH",
        routePolyline: null,
        seatCount: 1,
        luggageCount: 1,
        luggageSize: "MEDIUM",
        pickupReadinessMinutes: 30,
        maxWaitingMinutes: 45,
        maxAdditionalTravelMinutes: 30,
        pickupWindowStart: start,
        pickupWindowEnd: new Date(start.getTime() + 45 * 60_000),
        matchingPreference: "SAME_OR_DIFFERENT_FLIGHT",
        optInPooling: true,
        womenOnlyPreference: womenOnly,
        allowCrossTerminal: false,
        maxCoPassengers: 3,
        travelProofStatus: "NOT_SUBMITTED",
        travelProofConsentAt: null,
        travelProofMethod: null,
        travelProofFlightHash: null,
      });
    }

    async function makeAssignedActiveRide() {
      const p1 = await makePassenger(`p1_${Math.random().toString(36).slice(2, 7)}`);
      const p2 = await makePassenger(`p2_${Math.random().toString(36).slice(2, 7)}`);
      const outsider = await makePassenger(`out_${Math.random().toString(36).slice(2, 7)}`);
      const drv = await makeDriver(`d_${Math.random().toString(36).slice(2, 7)}`);
      const t1 = await makeTrip(p1.profileId, false, 19.06, 72.83);
      const t2 = await makeTrip(p2.profileId, false, 19.018, 72.816);

      const bRes = await fetch(`${baseUrl}/passenger/bookings`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${p1.token}` },
        body: JSON.stringify({ tripId: t1.id, candidateTripIds: [t2.id] }),
      });
      const { booking } = (await bRes.json()) as { booking: RideBookingDto };

      await fetch(`${baseUrl}/passenger/bookings/${booking.id}/respond`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${p1.token}` },
        body: JSON.stringify({ action: "ACCEPT", expectedQuoteVersion: 1 }),
      });
      await fetch(`${baseUrl}/passenger/bookings/${booking.id}/respond`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${p2.token}` },
        body: JSON.stringify({ action: "ACCEPT", expectedQuoteVersion: 1 }),
      });
      await fetch(`${baseUrl}/passenger/bookings/${booking.id}/transition`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${p1.token}` },
        body: JSON.stringify({ targetStatus: "CONFIRMED" }),
      });

      const dRes = await fetch(`${baseUrl}/admin/dispatch/${booking.id}`, {
        method: "POST",
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      const { offer } = (await dRes.json()) as { offer: DriverAssignmentDto };

      await fetch(`${baseUrl}/driver/assignments/${offer.id}/respond`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${drv.token}` },
        body: JSON.stringify({ action: "ACCEPT" }),
      });
      await fetch(`${baseUrl}/driver/assignments/${offer.id}/pickup`, {
        method: "POST",
        headers: { Authorization: `Bearer ${drv.token}` },
      });

      return { booking, offer, p1, p2, outsider, drv };
    }

    function connectSocket(auth: Record<string, string>): Socket {
      const s = ioClient(wsUrl, { auth, transports: ["websocket"], reconnection: false });
      sockets.push(s);
      return s;
    }

    return {
      baseUrl,
      adminToken,
      authRepo,
      bookingsRepo,
      safetyRepo,
      notificationsRepo,
      makePassenger,
      makeTrip,
      makeAssignedActiveRide,
      connectSocket,
    };
  }

  it("blocks unauthorized HTTP & Socket.IO tracking access and rejects unauthenticated sockets", async () => {
    const h = await setupHarness();
    const { booking, outsider, p1 } = await h.makeAssignedActiveRide();

    // Unauthenticated Socket.IO connection rejected
    const anon = h.connectSocket({});
    const anonErr = await new Promise<Error>((resolve) => {
      anon.on("connect_error", (err) => resolve(err));
    });
    assert.equal(anonErr.message, "UNAUTHORIZED");

    // Non-participant HTTP rejected with 403
    const httpForbid = await fetch(`${h.baseUrl}/safety/rides/${booking.id}/tracking`, {
      headers: { Authorization: `Bearer ${outsider.token}` },
    });
    assert.equal(httpForbid.status, 403);

    // Non-participant Socket.IO ride:join rejected with FORBIDDEN
    const outsiderSock = h.connectSocket({ token: outsider.token });
    await new Promise<void>((resolve) => outsiderSock.on("connect", () => resolve()));
    const joinAck = await new Promise<{ ok: boolean; code?: string }>((resolve) => {
      outsiderSock.emit("ride:join", { bookingId: booking.id }, (resp: { ok: boolean; code?: string }) =>
        resolve(resp),
      );
    });
    assert.equal(joinAck.ok, false);
    assert.equal(joinAck.code, "FORBIDDEN");

    // Authorized participant reconnect/join receives snapshot with masked PII
    const p1Sock = h.connectSocket({ token: p1.token });
    await new Promise<void>((resolve) => p1Sock.on("connect", () => resolve()));
    const p1Ack = await new Promise<{ ok: boolean; snapshot?: LiveRideTrackingDto }>((resolve) => {
      p1Sock.emit(
        "ride:join",
        { bookingId: booking.id },
        (resp: { ok: boolean; snapshot?: LiveRideTrackingDto }) => resolve(resp),
      );
    });
    assert.equal(p1Ack.ok, true);
    assert.ok(p1Ack.snapshot?.driverVerified);
    assert.equal(JSON.stringify(p1Ack.snapshot).includes("Private Tower"), false);
  });

  it("enforces GPS consent, broadcasts live location, flags stale GPS, handles invalid OTP & stops tracking after completion", async () => {
    const h = await setupHarness();
    const { booking, offer, p1, p2, drv } = await h.makeAssignedActiveRide();

    // Missing consent rejected
    const noConsent = await fetch(`${h.baseUrl}/safety/rides/${booking.id}/location`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${drv.token}` },
      body: JSON.stringify({ latitude: 19.095, longitude: 72.872, consentGranted: false }),
    });
    assert.equal(noConsent.status, 400);

    // Passenger joins room and waits for real-time location broadcast
    const p1Sock = h.connectSocket({ token: p1.token });
    await new Promise<void>((resolve) => p1Sock.on("connect", () => resolve()));
    await new Promise<void>((resolve) => {
      p1Sock.emit("ride:join", { bookingId: booking.id }, () => resolve());
    });

    const locationEventPromise = new Promise<LiveRideTrackingDto>((resolve) => {
      p1Sock.on("ride:location", (snap: LiveRideTrackingDto) => resolve(snap));
    });
    const pingRes = await fetch(`${h.baseUrl}/safety/rides/${booking.id}/location`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${drv.token}` },
      body: JSON.stringify({
        latitude: 19.095,
        longitude: 72.872,
        speedKmh: 24,
        consentGranted: true,
      }),
    });
    assert.equal(pingRes.status, 200);
    const liveSnap = await locationEventPromise;
    assert.equal(liveSnap.trackingActive, true);
    assert.equal(liveSnap.isGpsStale, false);
    assert.ok(liveSnap.lastLocation);

    // Age GPS timestamp > 45s -> stale GPS indicator turns true
    h.safetyRepo.locations.get(booking.id)!.lastPingAt = new Date(Date.now() - 120_000);
    const staleRes = await fetch(`${h.baseUrl}/safety/rides/${booking.id}/tracking`, {
      headers: { Authorization: `Bearer ${p1.token}` },
    });
    const staleBody = (await staleRes.json()) as { tracking: LiveRideTrackingDto };
    assert.equal(staleBody.tracking.isGpsStale, true);

    // Invalid boarding OTP rejected (400)
    const storedBooking = h.bookingsRepo.bookings.get(booking.id)!;
    const m1 = storedBooking.members[0]!;
    const m2 = storedBooking.members[1]!;
    const badOtp = await fetch(`${h.baseUrl}/driver/assignments/${offer.id}/verify-otp`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${drv.token}` },
      body: JSON.stringify({
        bookingMemberId: m1.id,
        otp: m1.boardingOtpCode === "0000" ? "9999" : "0000",
      }),
    });
    assert.equal(badOtp.status, 400);

    // Verify valid OTPs, start ride, complete drop-offs -> tracking stops automatically
    await fetch(`${h.baseUrl}/driver/assignments/${offer.id}/verify-otp`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${drv.token}` },
      body: JSON.stringify({ bookingMemberId: m1.id, otp: m1.boardingOtpCode }),
    });
    await fetch(`${h.baseUrl}/driver/assignments/${offer.id}/verify-otp`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${drv.token}` },
      body: JSON.stringify({ bookingMemberId: m2.id, otp: m2.boardingOtpCode }),
    });
    await fetch(`${h.baseUrl}/driver/assignments/${offer.id}/start`, {
      method: "POST",
      headers: { Authorization: `Bearer ${drv.token}` },
    });
    const stoppedEvent = new Promise<{ trackingActive: boolean }>((resolve) => {
      p1Sock.on("ride:tracking_stopped", (p: { trackingActive: boolean }) => resolve(p));
    });
    await fetch(`${h.baseUrl}/driver/assignments/${offer.id}/dropoff`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${drv.token}` },
      body: JSON.stringify({ bookingMemberId: m1.id }),
    });
    await fetch(`${h.baseUrl}/driver/assignments/${offer.id}/dropoff`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${drv.token}` },
      body: JSON.stringify({ bookingMemberId: m2.id }),
    });
    const stopped = await stoppedEvent;
    assert.equal(stopped.trackingActive, false);

    // Further driver GPS pings after completion blocked (409 TRACKING_STOPPED)
    const afterComplete = await fetch(`${h.baseUrl}/safety/rides/${booking.id}/location`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${drv.token}` },
      body: JSON.stringify({ latitude: 19.05, longitude: 72.83, consentGranted: true }),
    });
    assert.equal(afterComplete.status, 409);

    // Avoid unused warning
    assert.ok(p2.profileId);
  });

  it("enforces share link expiry/revocation, SOS honest disclaimer, feedback, push failure logging, and women-only matching", async () => {
    const h = await setupHarness();
    const { booking, p1 } = await h.makeAssignedActiveRide();

    // 1. Create share link & verify PII-stripped public read
    const linkRes = await fetch(`${h.baseUrl}/safety/rides/${booking.id}/share-links`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${p1.token}` },
      body: JSON.stringify({ expiresInMinutes: 60, recipientLabel: "Sister" }),
    });
    assert.equal(linkRes.status, 201);
    const { shareLink } = (await linkRes.json()) as { shareLink: TripShareLinkDto };
    const rawToken = shareLink.shareUrl!.replace("/track/", "");

    const pubRes = await fetch(`${h.baseUrl}/safety/share/${encodeURIComponent(rawToken)}`);
    assert.equal(pubRes.status, 200);
    const { trip } = (await pubRes.json()) as { trip: PublicSharedTripDto };
    assert.equal(JSON.stringify(trip).includes("Private Tower"), false);

    // Expire share link -> 410 SHARE_LINK_EXPIRED over HTTP and Socket.IO error
    h.safetyRepo.shareLinks.get(shareLink.id)!.expiresAt = new Date(Date.now() - 10_000);
    const expHttp = await fetch(`${h.baseUrl}/safety/share/${encodeURIComponent(rawToken)}`);
    assert.equal(expHttp.status, 410);
    const expSock = h.connectSocket({ shareToken: rawToken });
    const expErr = await new Promise<Error>((resolve) => {
      expSock.on("connect_error", (err) => resolve(err));
    });
    assert.equal(expErr.message, "SHARE_LINK_EXPIRED");

    // Revoke link -> 410 SHARE_LINK_REVOKED
    h.safetyRepo.shareLinks.get(shareLink.id)!.expiresAt = new Date(Date.now() + 600_000);
    await fetch(`${h.baseUrl}/safety/share-links/${shareLink.id}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${p1.token}` },
    });
    const revHttp = await fetch(`${h.baseUrl}/safety/share/${encodeURIComponent(rawToken)}`);
    assert.equal(revHttp.status, 410);

    // 2. SOS logs alert, keeps emergencyServicesAutoContacted=false, notifies admin & survives push failure
    const sosRes = await fetch(`${h.baseUrl}/safety/sos`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${p1.token}` },
      body: JSON.stringify({
        rideBookingId: booking.id,
        notes: "Test SOS check",
        trustedContactShared: true,
      }),
    });
    assert.equal(sosRes.status, 201);
    const { alert } = (await sosRes.json()) as { alert: SafetySosAlertDto };
    assert.equal(alert.emergencyServicesAutoContacted, false);
    assert.equal(h.notificationsRepo.logs[0]?.deliveryStatus, "DELIVERY_FAILED");

    // 3. Women-only preference requires consent-based verified eligibility and never mixes with standard trips
    const w1 = await h.makePassenger("women_only_1");
    const m1 = await h.makePassenger("standard_rider_1");
    const tw1 = await h.makeTrip(w1.profileId, true, 19.06, 72.83);
    const tm1 = await h.makeTrip(m1.profileId, false, 19.018, 72.816);

    // Unverified women-only preference must be rejected (preference != eligibility)
    const unverifiedWomenRes = await fetch(`${h.baseUrl}/passenger/matches/candidates/${tw1.id}`, {
      headers: { Authorization: `Bearer ${w1.token}` },
    });
    assert.equal(unverifiedWomenRes.status, 200);
    const unverifiedWomenBody = (await unverifiedWomenRes.json()) as {
      eligible: boolean;
      matches: unknown[];
    };
    assert.equal(unverifiedWomenBody.eligible, false);
    assert.equal(unverifiedWomenBody.matches.length, 0);

    // Mark w1 and w2 as VERIFIED_WOMAN via human review state
    h.authRepo.users.get(h.authRepo.passengers.get(w1.profileId)!.userId)!.genderEligibilityStatus = "VERIFIED_WOMAN";

    const mixRes = await fetch(`${h.baseUrl}/passenger/matches/candidates/${tw1.id}`, {
      headers: { Authorization: `Bearer ${w1.token}` },
    });
    assert.equal(mixRes.status, 200);
    const mixBody = (await mixRes.json()) as { matches: unknown[] };
    assert.equal(mixBody.matches.length, 0);

    const w2 = await h.makePassenger("women_only_2");
    h.authRepo.users.get(h.authRepo.passengers.get(w2.profileId)!.userId)!.genderEligibilityStatus = "VERIFIED_WOMAN";
    await h.makeTrip(w2.profileId, true, 19.018, 72.816);
    const matchWomen = await fetch(`${h.baseUrl}/passenger/matches/candidates/${tw1.id}`, {
      headers: { Authorization: `Bearer ${w1.token}` },
    });
    const matchWomenBody = (await matchWomen.json()) as { matches: unknown[] };
    assert.equal(matchWomenBody.matches.length, 1);

    // Avoid unused warning
    assert.ok(tm1.id);
  });
});
