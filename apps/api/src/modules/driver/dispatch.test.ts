import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, it } from "node:test";
import type {
  DriverAssignmentDto,
  DriverDispatchConsoleDto,
  RideBookingDto,
  RouteMatrixResponseDto,
  VehicleCategory,
} from "@aeropool/shared";
import { createApp } from "../../app.js";
import { loadEnv } from "../../config/env.js";
import { InMemoryAeroShieldRepository } from "../aeroshield/aeroshield.repository.js";
import { InMemoryAuthRepository } from "../auth/auth.repository.js";
import type { Request } from "express";
import {
  MockAuthIdentityResolver,
  type AuthIdentityResolver,
  type AuthIdentity,
} from "../auth/supabase-verifier.js";
import { MockFlightAdapter } from "../flights/aviationstack.adapter.js";
import { InMemoryApiUsageBudgetStore } from "../flights/usage-budget.js";
import { InMemoryMatchingRepository } from "../matching/matching.repository.js";
import { InMemoryRideBookingsRepository } from "../rides/bookings.repository.js";
import { MockMapsAdapter, type CoordinatePoint } from "../routing/maps.adapter.js";
import { InMemorySafetyRepository } from "../safety/safety.repository.js";
import { InMemoryTripsRepository } from "../trips/trips.repository.js";
import { InMemoryDriverDispatchRepository } from "./dispatch.repository.js";
import { rankDriverCandidates } from "./dispatch.service.js";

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

describe("@aeropool/api driver management, compliance & automated cab allocation", () => {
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
      DRIVER_DISPATCH_RADIUS_METERS: "12000",
      DRIVER_OFFER_TTL_SECONDS: "90",
    });

    const authRepo = new InMemoryAuthRepository();
    const tripsRepo = new InMemoryTripsRepository();
    const matchingRepo = new InMemoryMatchingRepository(tripsRepo, authRepo);
    const bookingsRepo = new InMemoryRideBookingsRepository(tripsRepo, authRepo);
    const dispatchRepo = new InMemoryDriverDispatchRepository(authRepo, bookingsRepo, tripsRepo);
    const safetyRepo = new InMemorySafetyRepository(authRepo, tripsRepo, bookingsRepo, dispatchRepo);
    const aeroShieldRepo = new InMemoryAeroShieldRepository(
      authRepo,
      tripsRepo,
      bookingsRepo,
      dispatchRepo,
      safetyRepo,
    );
    matchingRepo.setAeroShieldRepository(aeroShieldRepo);
    dispatchRepo.verifiedCompanionCountResolver = (ids) =>
      aeroShieldRepo.getVerifiedCompanionCountsByTripIds(ids);
    const resolver = new CustomTokenResolver();

    const app = createApp(env, {
      authRepository: authRepo,
      identityResolver: resolver,
      tripsRepository: tripsRepo,
      matchingRepository: matchingRepo,
      bookingsRepository: bookingsRepo,
      dispatchRepository: dispatchRepo,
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

    // Admin user
    const adminUser = await authRepo.createAdminUser({
      supabaseUserId: "user_admin_dispatch",
      email: "admin-dispatch@aeropool.test",
      phone: "+919899990000",
      fullName: "Dispatch Admin",
    });
    const adminToken = "tok-admin-dispatch";
    resolver.register(adminToken, {
      supabaseUserId: adminUser.supabaseUserId!,
      email: adminUser.email!,
      phone: adminUser.phone,
      fullName: adminUser.fullName,
      isMock: false,
    });

    async function makePassenger(id: string, email: string, phone: string) {
      const user = await authRepo.createPassengerUser({
        supabaseUserId: `mock:${id}`,
        email,
        phone,
        fullName: `Dispatch Rider ${id}`,
        documentType: "PASSPORT",
        documentReference: `DR-${id}`,
      });
      const profile = [...authRepo.passengers.values()].find((p) => p.userId === user.id)!;
      profile.verification.status = "VERIFIED";
      profile.verification.reviewedAt = new Date();
      tripsRepo.profileByUserId.set(user.id, profile.id);
      return { token: `mock-auth:${id}:${email}`, profileId: profile.id };
    }

    async function makeDriver(opts: {
      id: string;
      email: string;
      phone: string;
      vehicleCategory?: VehicleCategory;
      seatCapacity?: number;
      luggageCapacity?: number;
      status?: "PENDING" | "VERIFIED" | "REJECTED";
      licenseExpiryDaysOffset?: number;
      insuranceExpiryDaysOffset?: number;
      permitExpiryDaysOffset?: number;
      clerkUserId?: string;
      preferredTerminal?: "T1" | "T2";
      lat?: number;
      lng?: number;
      online?: boolean;
    }) {
      const clerkUserId = opts.clerkUserId ?? `mock:${opts.id}`;
      const now = Date.now();
      const user = await authRepo.createDriverUser({
        clerkUserId,
        email: opts.email,
        phone: opts.phone,
        fullName: `Driver ${opts.id}`,
        vehicleMakeModel: opts.vehicleCategory === "SUV" ? "Toyota Innova" : "Maruti Dzire",
        vehiclePlateNumber: `MH02${opts.id.toUpperCase().slice(0, 6)}`,
        seatCapacity: opts.seatCapacity ?? (opts.vehicleCategory === "SUV" ? 6 : 4),
        luggageCapacity: opts.luggageCapacity ?? (opts.vehicleCategory === "SUV" ? 6 : 4),
        licenseNumber: `MH022026${opts.id}`,
        licenseExpiryDate: new Date(now + (opts.licenseExpiryDaysOffset ?? 365) * 86_400_000),
        rcNumber: `RC${opts.id}`,
      });
      const profile = [...authRepo.drivers.values()].find((d) => d.userId === user.id)!;
      profile.vehicleCategory = opts.vehicleCategory ?? "SEDAN";
      profile.preferredTerminal = opts.preferredTerminal ?? "T2";
      profile.partnerOperatorName = "Mumbai Airport Partner Cabs";
      if (opts.insuranceExpiryDaysOffset !== undefined) {
        profile.verification.insuranceExpiryDate = new Date(
          now + opts.insuranceExpiryDaysOffset * 86_400_000,
        );
      }
      if (opts.permitExpiryDaysOffset !== undefined) {
        profile.verification.permitExpiryDate = new Date(
          now + opts.permitExpiryDaysOffset * 86_400_000,
        );
      }
      if (opts.status) {
        profile.verification.status = opts.status;
        if (opts.status === "VERIFIED") profile.verification.reviewedAt = new Date();
      }
      if (opts.lat !== undefined && opts.lng !== undefined) {
        profile.currentLatitude = opts.lat;
        profile.currentLongitude = opts.lng;
        profile.lastLocationAt = new Date();
      }
      if (opts.online) {
        profile.availabilityStatus = "ONLINE";
        if (profile.currentLatitude === null) {
          profile.currentLatitude = 19.097;
          profile.currentLongitude = 72.874;
        }
      }
      const token = clerkUserId.startsWith("mock:")
        ? `mock-auth:${opts.id}:${opts.email}`
        : `tok-${opts.id}`;
      if (!clerkUserId.startsWith("mock:")) {
        resolver.register(token, {
          clerkUserId,
          email: opts.email,
          phone: opts.phone,
          fullName: user.fullName,
          isMock: false,
        });
      }
      return { userId: user.id, profileId: profile.id, token };
    }

    async function makeConfirmedBooking(opts?: {
      p1Seats?: number;
      p2Seats?: number;
      p1Luggage?: number;
      p2Luggage?: number;
    }) {
      const p1 = await makePassenger(`p1_${Date.now()}_${Math.random()}`, `p1-${Math.random()}@t.dev`, `+9198${Math.floor(10000000 + Math.random() * 89999999)}`);
      const p2 = await makePassenger(`p2_${Date.now()}_${Math.random()}`, `p2-${Math.random()}@t.dev`, `+9198${Math.floor(10000000 + Math.random() * 89999999)}`);
      const start = new Date(Date.now() + 10 * 60_000);
      const t1 = await tripsRepo.createTrip(p1.profileId, {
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
        destinationAddress: "Bandra West, Mumbai",
        destinationLatitude: 19.06,
        destinationLongitude: 72.83,
        routeDistanceMeters: 8500,
        routeDurationSeconds: 1080,
        routeSummary: "WEH",
        routePolyline: null,
        seatCount: opts?.p1Seats ?? 1,
        luggageCount: opts?.p1Luggage ?? 1,
        luggageSize: "MEDIUM",
        pickupReadinessMinutes: 30,
        maxWaitingMinutes: 45,
        maxAdditionalTravelMinutes: 30,
        pickupWindowStart: start,
        pickupWindowEnd: new Date(start.getTime() + 45 * 60_000),
        matchingPreference: "SAME_OR_DIFFERENT_FLIGHT",
        optInPooling: true,
        allowCrossTerminal: false,
        maxCoPassengers: 3,
        travelProofStatus: "NOT_SUBMITTED",
        travelProofConsentAt: null,
        travelProofMethod: null,
        travelProofFlightHash: null,
      });
      const t2 = await tripsRepo.createTrip(p2.profileId, {
        airportCode: "BOM",
        terminalCode: "T2",
        flightNumber: "6E202",
        arrivalDate: "2026-12-22",
        flightStatus: "SCHEDULED",
        flightProviderMode: "mock",
        arrivalTimeSource: "MANUAL",
        scheduledArrivalAt: new Date(start.getTime() - 30 * 60_000),
        estimatedArrivalAt: new Date(start.getTime() - 30 * 60_000),
        delayMinutes: 0,
        destinationPlaceId: null,
        destinationAddress: "Worli, Mumbai",
        destinationLatitude: 19.018,
        destinationLongitude: 72.816,
        routeDistanceMeters: 13500,
        routeDurationSeconds: 1680,
        routeSummary: "Sea Link",
        routePolyline: null,
        seatCount: opts?.p2Seats ?? 1,
        luggageCount: opts?.p2Luggage ?? 1,
        luggageSize: "MEDIUM",
        pickupReadinessMinutes: 30,
        maxWaitingMinutes: 45,
        maxAdditionalTravelMinutes: 30,
        pickupWindowStart: start,
        pickupWindowEnd: new Date(start.getTime() + 45 * 60_000),
        matchingPreference: "SAME_OR_DIFFERENT_FLIGHT",
        optInPooling: true,
        allowCrossTerminal: false,
        maxCoPassengers: 3,
        travelProofStatus: "NOT_SUBMITTED",
        travelProofConsentAt: null,
        travelProofMethod: null,
        travelProofFlightHash: null,
      });

      if ((opts?.p1Seats ?? 1) > 1) {
        for (let i = 1; i < (opts?.p1Seats ?? 1); i++) {
          await aeroShieldRepo.addTripCompanion({
            tripRequestId: t1.id,
            linkedUserId: null,
            fullNameEncrypted: "enc_test_companion",
            maskedName: "Co***",
            isAdult: true,
            documentType: "PASSPORT",
            documentReferenceMasked: "X****1111",
            verificationStatus: "VERIFIED",
            now: new Date(),
          });
        }
      }
      if ((opts?.p2Seats ?? 1) > 1) {
        for (let i = 1; i < (opts?.p2Seats ?? 1); i++) {
          await aeroShieldRepo.addTripCompanion({
            tripRequestId: t2.id,
            linkedUserId: null,
            fullNameEncrypted: "enc_test_companion",
            maskedName: "Co***",
            isAdult: true,
            documentType: "PASSPORT",
            documentReferenceMasked: "X****2222",
            verificationStatus: "VERIFIED",
            now: new Date(),
          });
        }
      }

      const createRes = await fetch(`${baseUrl}/passenger/bookings`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${p1.token}` },
        body: JSON.stringify({
          tripId: t1.id,
          candidateTripIds: [t2.id],
          departureMode: "DEPART_IMMEDIATELY",
        }),
      });
      assert.equal(createRes.status, 201);
      const { booking } = (await createRes.json()) as { booking: RideBookingDto };

      // Both accept -> AWAITING_PAYMENT -> CONFIRMED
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
      const confirmRes = await fetch(`${baseUrl}/passenger/bookings/${booking.id}/transition`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${p1.token}` },
        body: JSON.stringify({ targetStatus: "CONFIRMED" }),
      });
      assert.equal(confirmRes.status, 200);
      const confirmed = ((await confirmRes.json()) as { booking: RideBookingDto }).booking;
      return { booking: confirmed, p1, p2 };
    }

    return { baseUrl, adminToken, authRepo, bookingsRepo, dispatchRepo, makeDriver, makeConfirmedBooking };
  }

  it("rejects admin approval on expired license and blocks non-compliant drivers from going ONLINE or receiving offers", async () => {
    const h = await setupHarness();
    const expiredDriver = await h.makeDriver({
      id: "drvexp",
      email: "expired@driver.test",
      phone: "+919811110001",
      supabaseUserId: "user_drv_expired_live",
      status: "PENDING",
      licenseExpiryDaysOffset: -5,
    });

    // Admin cannot approve expired license
    const approveRes = await fetch(`${h.baseUrl}/admin/verifications/driver/${expiredDriver.profileId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${h.adminToken}` },
      body: JSON.stringify({ status: "VERIFIED" }),
    });
    assert.equal(approveRes.status, 400);
    const approveBody = (await approveRes.json()) as { error: { code: string } };
    assert.equal(approveBody.error.code, "EXPIRED_DRIVER_DOCUMENT");

    // Non-compliant driver blocked from going ONLINE
    const onlineRes = await fetch(`${h.baseUrl}/driver/availability`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${expiredDriver.token}` },
      body: JSON.stringify({ availabilityStatus: "ONLINE", preferredTerminal: "T2" }),
    });
    assert.equal(onlineRes.status, 403);
    const onlineBody = (await onlineRes.json()) as { error: { code: string } };
    assert.equal(onlineBody.error.code, "DRIVER_NOT_COMPLIANT");

    // Force an expired VERIFIED driver and a REJECTED driver online in memory -> excluded from dispatch
    const dExpired = h.authRepo.drivers.get(expiredDriver.profileId)!;
    dExpired.verification.status = "VERIFIED";
    dExpired.availabilityStatus = "ONLINE";
    dExpired.currentLatitude = 19.097;
    dExpired.currentLongitude = 72.874;

    await h.makeDriver({
      id: "drvrej",
      email: "rejected@driver.test",
      phone: "+919811110002",
      status: "REJECTED",
      online: true,
    });

    const { booking } = await h.makeConfirmedBooking();
    const dispatchRes = await fetch(`${h.baseUrl}/admin/dispatch/${booking.id}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${h.adminToken}` },
    });
    assert.equal(dispatchRes.status, 200);
    const dispatchBody = (await dispatchRes.json()) as { assigned: boolean; reason: string };
    assert.equal(dispatchBody.assigned, false);
    assert.equal(dispatchBody.reason, "NO_ELIGIBLE_DRIVERS");
  });

  it("enforces vehicle category compatibility and deterministic ETA/suitability/terminal ranking", async () => {
    const ranked = rankDriverCandidates(
      [
        {
          driverProfileId: "suv-far",
          userId: "u1",
          vehicleCategory: "SUV",
          seatCapacity: 6,
          luggageCapacity: 6,
          preferredTerminal: "T1",
          currentLatitude: 19.12,
          currentLongitude: 72.9,
          distanceToTerminalMeters: 6000,
        },
        {
          driverProfileId: "sedan-close",
          userId: "u2",
          vehicleCategory: "SEDAN",
          seatCapacity: 4,
          luggageCapacity: 4,
          preferredTerminal: "T2",
          currentLatitude: 19.098,
          currentLongitude: 72.875,
          distanceToTerminalMeters: 500,
        },
      ],
      "SEDAN",
      "T2",
    );
    assert.equal(ranked[0]?.driverProfileId, "sedan-close");
    assert.ok(ranked[0]!.totalScore > ranked[1]!.totalScore);

    // End-to-end: SEDAN driver must be excluded for an SUV ride
    const h = await setupHarness();
    await h.makeDriver({
      id: "sedanonly",
      email: "sedan@driver.test",
      phone: "+919822220001",
      vehicleCategory: "SEDAN",
      seatCapacity: 4,
      luggageCapacity: 4,
      status: "VERIFIED",
      online: true,
    });
    const suv = await h.makeDriver({
      id: "suvok",
      email: "suv@driver.test",
      phone: "+919822220002",
      vehicleCategory: "SUV",
      seatCapacity: 6,
      luggageCapacity: 6,
      status: "VERIFIED",
      online: true,
    });

    const { booking } = await h.makeConfirmedBooking({ p1Seats: 2, p2Seats: 2, p1Luggage: 2, p2Luggage: 2 });
    assert.equal(booking.vehicleCategory, "SUV");

    const dispatchRes = await fetch(`${h.baseUrl}/admin/dispatch/${booking.id}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${h.adminToken}` },
    });
    assert.equal(dispatchRes.status, 200);
    const dispatchBody = (await dispatchRes.json()) as {
      assigned: boolean;
      offer: DriverAssignmentDto;
      rankedCount: number;
    };
    assert.equal(dispatchBody.assigned, true);
    assert.equal(dispatchBody.rankedCount, 1);
    assert.equal(dispatchBody.offer.driverProfileId, suv.profileId);
  });

  it("prevents concurrent double-acceptance and supports timeout-based & pre-trip cancellation reassignment", async () => {
    const h = await setupHarness();
    const d1 = await h.makeDriver({
      id: "conc1",
      email: "conc1@driver.test",
      phone: "+919833330001",
      status: "VERIFIED",
      online: true,
      lat: 19.097,
      lng: 72.874,
    });
    const d2 = await h.makeDriver({
      id: "conc2",
      email: "conc2@driver.test",
      phone: "+919833330002",
      status: "VERIFIED",
      online: true,
      lat: 19.105,
      lng: 72.88,
    });

    const { booking } = await h.makeConfirmedBooking();

    // Two competing offers created on the same booking: concurrent ACCEPT must yield [200, 409]
    const offer1 = await h.dispatchRepo.createAssignmentOffer({
      rideBookingId: booking.id,
      driverProfileId: d1.profileId,
      estimatedPickupEtaMinutes: 2,
      dispatchScore: 95,
      guaranteedPayoutPaise: booking.driverPayoutPaise,
      offerExpiresAt: new Date(Date.now() + 90_000),
    });
    const offer2 = await h.dispatchRepo.createAssignmentOffer({
      rideBookingId: booking.id,
      driverProfileId: d2.profileId,
      estimatedPickupEtaMinutes: 5,
      dispatchScore: 88,
      guaranteedPayoutPaise: booking.driverPayoutPaise,
      offerExpiresAt: new Date(Date.now() + 90_000),
    });

    const [a1, a2] = await Promise.all([
      fetch(`${h.baseUrl}/driver/assignments/${offer1.id}/respond`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${d1.token}` },
        body: JSON.stringify({ action: "ACCEPT" }),
      }),
      fetch(`${h.baseUrl}/driver/assignments/${offer2.id}/respond`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${d2.token}` },
        body: JSON.stringify({ action: "ACCEPT" }),
      }),
    ]);
    assert.deepEqual([a1.status, a2.status].sort(), [200, 409]);

    // Pre-trip cancellation by winner reverts booking to CONFIRMED and reassigns to the other driver
    const winner = a1.status === 200 ? { driver: d1, offer: offer1 } : { driver: d2, offer: offer2 };
    const other = a1.status === 200 ? d2 : d1;

    const cancelRes = await fetch(`${h.baseUrl}/driver/assignments/${winner.offer.id}/cancel`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${winner.driver.token}` },
      body: JSON.stringify({ reason: "Unexpected flat tyre" }),
    });
    assert.equal(cancelRes.status, 200);
    const cancelBody = (await cancelRes.json()) as {
      assignment: DriverAssignmentDto;
      reassignment?: { assigned: boolean; offer?: DriverAssignmentDto };
    };
    assert.equal(cancelBody.assignment.status, "CANCELLED");
    assert.equal(cancelBody.reassignment?.assigned, true);
    assert.equal(cancelBody.reassignment?.offer?.driverProfileId, other.profileId);

    // Timeout reassignment: expire an offer and trigger sweep -> re-offers to remaining eligible driver
    const d3 = await h.makeDriver({
      id: "conc3",
      email: "conc3@driver.test",
      phone: "+919833330003",
      status: "VERIFIED",
      online: true,
      lat: 19.108,
      lng: 72.882,
    });
    const storedOffer = h.dispatchRepo.assignments.get(cancelBody.reassignment!.offer!.id)!;
    storedOffer.offerExpiresAt = new Date(Date.now() - 10_000);

    const sweepRes = await fetch(`${h.baseUrl}/admin/dispatch/reassign-timeouts`, {
      method: "POST",
      headers: { Authorization: `Bearer ${h.adminToken}` },
    });
    assert.equal(sweepRes.status, 200);
    const sweepBody = (await sweepRes.json()) as {
      expiredBookings: number;
      reassignedOffers: DriverAssignmentDto[];
    };
    assert.equal(sweepBody.expiredBookings, 1);
    assert.equal(sweepBody.reassignedOffers[0]?.driverProfileId, d3.profileId);
  });

  it("enforces individual boarding OTP privacy & verification, drop-offs, completion, SCHEDULED payout & earnings", async () => {
    const h = await setupHarness();
    const drv = await h.makeDriver({
      id: "fullrun",
      email: "fullrun@driver.test",
      phone: "+919844440001",
      status: "VERIFIED",
      online: true,
    });
    const { booking, p1, p2 } = await h.makeConfirmedBooking();

    const dispatchRes = await fetch(`${h.baseUrl}/admin/dispatch/${booking.id}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${h.adminToken}` },
    });
    const { offer } = (await dispatchRes.json()) as { offer: DriverAssignmentDto };

    // Driver accepts
    const acceptRes = await fetch(`${h.baseUrl}/driver/assignments/${offer.id}/respond`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${drv.token}` },
      body: JSON.stringify({ action: "ACCEPT" }),
    });
    assert.equal(acceptRes.status, 200);

    // Move to PICKUP
    const pickupRes = await fetch(`${h.baseUrl}/driver/assignments/${offer.id}/pickup`, {
      method: "POST",
      headers: { Authorization: `Bearer ${drv.token}` },
    });
    assert.equal(pickupRes.status, 200);

    // Privacy check: each passenger sees ONLY their own boardingOtp
    const p1BookingsRes = await fetch(`${h.baseUrl}/passenger/bookings`, {
      headers: { Authorization: `Bearer ${p1.token}` },
    });
    const p1Bookings = ((await p1BookingsRes.json()) as { bookings: RideBookingDto[] }).bookings[0]!;
    const p1Self = p1Bookings.members.find((m) => m.isCurrentUser)!;
    const p1Co = p1Bookings.members.find((m) => !m.isCurrentUser)!;
    assert.match(p1Self.boardingOtp ?? "", /^\d{4}$/);
    assert.equal(p1Co.boardingOtp, null);

    const p2BookingsRes = await fetch(`${h.baseUrl}/passenger/bookings`, {
      headers: { Authorization: `Bearer ${p2.token}` },
    });
    const p2Bookings = ((await p2BookingsRes.json()) as { bookings: RideBookingDto[] }).bookings[0]!;
    const p2Self = p2Bookings.members.find((m) => m.isCurrentUser)!;
    const p2Co = p2Bookings.members.find((m) => !m.isCurrentUser)!;
    assert.match(p2Self.boardingOtp ?? "", /^\d{4}$/);
    assert.equal(p2Co.boardingOtp, null);

    const storedBooking = h.bookingsRepo.bookings.get(booking.id)!;
    const m1 = storedBooking.members.find((m) => m.boardingOtpCode === p1Self.boardingOtp)!;
    const m2 = storedBooking.members.find((m) => m.boardingOtpCode === p2Self.boardingOtp)!;

    // Wrong OTP rejected
    const wrongOtpRes = await fetch(`${h.baseUrl}/driver/assignments/${offer.id}/verify-otp`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${drv.token}` },
      body: JSON.stringify({
        bookingMemberId: m1.id,
        otp: p1Self.boardingOtp === "0000" ? "1111" : "0000",
      }),
    });
    assert.equal(wrongOtpRes.status, 400);
    assert.equal(((await wrongOtpRes.json()) as { error: { code: string } }).error.code, "INVALID_BOARDING_OTP");

    // Cannot start trip before all passengers board
    const prematureStart = await fetch(`${h.baseUrl}/driver/assignments/${offer.id}/start`, {
      method: "POST",
      headers: { Authorization: `Bearer ${drv.token}` },
    });
    assert.equal(prematureStart.status, 409);
    assert.equal(
      ((await prematureStart.json()) as { error: { code: string } }).error.code,
      "BOARDING_INCOMPLETE",
    );

    // Verify both OTPs and start trip
    assert.equal(
      (
        await fetch(`${h.baseUrl}/driver/assignments/${offer.id}/verify-otp`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${drv.token}` },
          body: JSON.stringify({ bookingMemberId: m1.id, otp: p1Self.boardingOtp }),
        })
      ).status,
      200,
    );
    assert.equal(
      (
        await fetch(`${h.baseUrl}/driver/assignments/${offer.id}/verify-otp`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${drv.token}` },
          body: JSON.stringify({ bookingMemberId: m2.id, otp: p2Self.boardingOtp }),
        })
      ).status,
      200,
    );
    assert.equal(
      (
        await fetch(`${h.baseUrl}/driver/assignments/${offer.id}/start`, {
          method: "POST",
          headers: { Authorization: `Bearer ${drv.token}` },
        })
      ).status,
      200,
    );

    // Drop off first passenger -> still IN_PROGRESS
    const drop1 = await fetch(`${h.baseUrl}/driver/assignments/${offer.id}/dropoff`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${drv.token}` },
      body: JSON.stringify({ bookingMemberId: m1.id }),
    });
    assert.equal(drop1.status, 200);
    assert.equal(((await drop1.json()) as { assignment: DriverAssignmentDto }).assignment.bookingStatus, "IN_PROGRESS");

    // Drop off second passenger -> auto-completes, payout SCHEDULED (not SETTLED), driver back ONLINE
    const drop2 = await fetch(`${h.baseUrl}/driver/assignments/${offer.id}/dropoff`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${drv.token}` },
      body: JSON.stringify({ bookingMemberId: m2.id }),
    });
    assert.equal(drop2.status, 200);
    const drop2Body = (await drop2.json()) as { assignment: DriverAssignmentDto };
    assert.equal(drop2Body.assignment.status, "COMPLETED");
    assert.equal(drop2Body.assignment.bookingStatus, "COMPLETED");
    assert.equal(drop2Body.assignment.payoutStatus, "SCHEDULED");

    // Verify driver console earnings & history
    const consoleRes = await fetch(`${h.baseUrl}/driver/console`, {
      headers: { Authorization: `Bearer ${drv.token}` },
    });
    assert.equal(consoleRes.status, 200);
    const consoleDto = (await consoleRes.json()) as DriverDispatchConsoleDto;
    assert.equal(consoleDto.availabilityStatus, "ONLINE");
    assert.equal(consoleDto.activeAssignment, null);
    assert.equal(consoleDto.tripHistory.length, 1);
    assert.equal(consoleDto.earnings.completedTrips, 1);
    assert.equal(consoleDto.earnings.scheduledPayoutPaise, booking.driverPayoutPaise);
    assert.equal(consoleDto.earnings.settledPayoutPaise, 0);
  });
});
