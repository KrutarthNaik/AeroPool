import assert from "node:assert/strict";
import crypto from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, it } from "node:test";
import type {
  AdminAirportZoneDto,
  AdminAuditLogDto,
  AdminBusinessAnalyticsDto,
  AdminIncidentItemDto,
  AdminPaymentDisputeDto,
  AdminPricingRuleDto,
  AdminRideMonitorDto,
  AdminVehicleRecordDto,
  AdminVerificationRecordDto,
  PaginatedResultDto,
  RouteMatrixResponseDto,
} from "@aeropool/shared";
import type { Request } from "express";
import { createApp } from "../../app.js";
import { loadEnv } from "../../config/env.js";
import { RealtimeHub } from "../../realtime/socket.js";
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
import { InMemoryNotificationsRepository } from "../notifications/notifications.service.js";
import { InMemoryPaymentsRepository } from "../payments/payments.repository.js";
import { MockPaymentGateway } from "../payments/razorpay.adapter.js";
import { InMemoryRideBookingsRepository } from "../rides/bookings.repository.js";
import { MockMapsAdapter, type CoordinatePoint } from "../routing/maps.adapter.js";
import { InMemorySafetyRepository } from "../safety/safety.repository.js";
import { InMemoryTripsRepository } from "../trips/trips.repository.js";
import { InMemoryAdminOperationsRepository } from "./admin.repository.js";

const FUTURE_DATE = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);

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

describe("@aeropool/api admin operations, RBAC, analytics & audit logs", () => {
  const servers: Server[] = [];

  afterEach(async () => {
    while (servers.length > 0) {
      const s = servers.pop()!;
      await new Promise<void>((resolve) => s.close(() => resolve()));
    }
  });

  async function setup() {
    const env = loadEnv({
      NODE_ENV: "test",
      AUTH_PROVIDER_MODE: "mock",
      MAPS_PROVIDER_MODE: "mock",
      FLIGHT_PROVIDER_MODE: "mock",
      PAYMENT_PROVIDER_MODE: "mock",
      RAZORPAY_KEY_ID: "rzp_test_admin",
      RAZORPAY_KEY_SECRET: "admin_test_key_secret_123",
      RAZORPAY_WEBHOOK_SECRET: "admin_test_wh_secret_123",
      PROVISIONED_ADMIN_EMAILS: "admin-ops@aeropool.test",
    });

    const authRepo = new InMemoryAuthRepository();
    const tripsRepo = new InMemoryTripsRepository();
    const matchingRepo = new InMemoryMatchingRepository(tripsRepo, authRepo);
    const bookingsRepo = new InMemoryRideBookingsRepository(tripsRepo, authRepo);
    const dispatchRepo = new InMemoryDriverDispatchRepository(authRepo, bookingsRepo, tripsRepo);
    const paymentsRepo = new InMemoryPaymentsRepository(
      authRepo,
      tripsRepo,
      bookingsRepo,
      dispatchRepo,
    );
    const safetyRepo = new InMemorySafetyRepository(
      authRepo,
      tripsRepo,
      bookingsRepo,
      dispatchRepo,
    );
    const adminOpsRepo = new InMemoryAdminOperationsRepository(
      authRepo,
      tripsRepo,
      bookingsRepo,
      dispatchRepo,
      paymentsRepo,
      safetyRepo,
    );
    const notificationsRepo = new InMemoryNotificationsRepository();
    const paymentGateway = new MockPaymentGateway();
    const resolver = new CustomTokenResolver();

    const app = createApp(env, {
      authRepository: authRepo,
      identityResolver: resolver,
      tripsRepository: tripsRepo,
      matchingRepository: matchingRepo,
      bookingsRepository: bookingsRepo,
      dispatchRepository: dispatchRepo,
      paymentsRepository: paymentsRepo,
      paymentGateway,
      safetyRepository: safetyRepo,
      notificationsRepository: notificationsRepo,
      adminOperationsRepository: adminOpsRepo,
      realtimeHub: new RealtimeHub(),
      flightProvider: new MockFlightAdapter(),
      mapsProvider: new CorridorMapsAdapter(),
      apiUsageBudgetStore: new InMemoryApiUsageBudgetStore(),
      dbHealthCheck: async () => ({ connected: true, postgisVersion: "3.6" }),
    });

    const server = createServer(app);
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as AddressInfo).port;
    const baseUrl = `http://127.0.0.1:${port}/api/v1`;

    const admin = await authRepo.createAdminUser({
      supabaseUserId: "clk_admin_ops",
      email: "admin-ops@aeropool.test",
      phone: "+919800000001",
      fullName: "Ops Admin",
    });
    resolver.register("tok_admin", {
      supabaseUserId: admin.supabaseUserId!,
      email: admin.email!,
      phone: admin.phone,
      fullName: admin.fullName,
      isMock: false,
    });

    const makePassenger = async (
      key: string,
      opts: { verified?: boolean; mock?: boolean; phone?: string } = {},
    ) => {
      const email = `${key}@pax.test`;
      const phone = opts.phone ?? `+9198100${String(Math.floor(10000 + Math.random() * 89999))}`;
      const supabaseUserId = opts.mock ? `mock:${key}` : `supa_${key}`;
      const user = await authRepo.createPassengerUser({
        supabaseUserId,
        email,
        phone,
        fullName: `Pax ${key}`,
        documentType: "PASSPORT",
        documentReference: `PASS9876${key.toUpperCase()}`,
      });
      const prof = [...authRepo.passengers.values()].find((p) => p.userId === user.id)!;
      if (opts.verified) {
        prof.verification.status = "VERIFIED";
        prof.verification.reviewedAt = new Date();
      }
      tripsRepo.profileByUserId.set(user.id, prof.id);
      notificationsRepo.passengerUserIds.set(prof.id, user.id);
      resolver.register(`tok_${key}`, {
        supabaseUserId,
        email,
        emailVerified: true,
        phone,
        fullName: user.fullName,
        isMock: Boolean(opts.mock),
      });
      return { user, profile: prof, token: `tok_${key}` };
    };

    const makeDriver = async (
      key: string,
      opts: { expired?: boolean; verified?: boolean } = {},
    ) => {
      const email = `${key}@drv.test`;
      const phone = `+9198200${String(Math.floor(10000 + Math.random() * 89999))}`;
      const supabaseUserId = `supa_${key}`;
      const user = await authRepo.createDriverUser({
        supabaseUserId,
        email,
        phone,
        fullName: `Drv ${key}`,
        vehicleMakeModel: "Toyota Innova Crysta",
        vehiclePlateNumber: `MH02A${key.toUpperCase().slice(0, 4)}`,
        seatCapacity: 4,
        luggageCapacity: 4,
        licenseNumber: `DL012026${key.toUpperCase()}`,
        licenseExpiryDate: new Date(
          Date.now() + (opts.expired ? -10 : 365) * 86_400_000,
        ),
        rcNumber: `RC998877${key.toUpperCase()}`,
      });
      const prof = [...authRepo.drivers.values()].find((d) => d.userId === user.id)!;
      if (opts.verified) {
        prof.verification.status = "VERIFIED";
        prof.verification.reviewedAt = new Date();
      }
      prof.availabilityStatus = "ONLINE";
      resolver.register(`tok_${key}`, {
        supabaseUserId,
        email,
        emailVerified: true,
        phone,
        fullName: user.fullName,
        isMock: false,
      });
      return { user, profile: prof, token: `tok_${key}` };
    };

    const req = async (
      path: string,
      options: { method?: string; token?: string; body?: unknown } = {},
    ) => {
      const res = await fetch(`${baseUrl}${path}`, {
        method: options.method ?? "GET",
        headers: {
          "Content-Type": "application/json",
          ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
        },
        body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      });
      const json = (await res.json()) as Record<string, unknown>;
      return { status: res.status, json };
    };

    return {
      admin,
      authRepo,
      tripsRepo,
      bookingsRepo,
      dispatchRepo,
      paymentsRepo,
      safetyRepo,
      adminOpsRepo,
      paymentGateway,
      makePassenger,
      makeDriver,
      req,
    };
  }

  it("enforces strict ADMIN authorization and blocks suspended users", async () => {
    const h = await setup();
    const p1 = await h.makePassenger("rbac1");
    const d1 = await h.makeDriver("rbacdrv1");

    assert.equal((await h.req("/admin/analytics")).status, 401);
    assert.equal((await h.req("/admin/analytics", { token: p1.token })).status, 403);
    assert.equal((await h.req("/admin/analytics", { token: d1.token })).status, 403);
    assert.equal((await h.req("/admin/verifications?kind=passenger", { token: p1.token })).status, 403);
    assert.equal((await h.req("/admin/audit-logs", { token: d1.token })).status, 403);
    assert.equal((await h.req("/admin/analytics", { token: "tok_admin" })).status, 200);

    // Self-suspension is blocked
    const selfSus = await h.req(`/admin/users/${h.admin.id}/suspension`, {
      method: "PATCH",
      token: "tok_admin",
      body: { suspended: true, reason: "Testing self suspension guard" },
    });
    assert.equal(selfSus.status, 400);

    // Suspend passenger -> blocks subsequent authenticated requests
    const susPax = await h.req(`/admin/users/${p1.user.id}/suspension`, {
      method: "PATCH",
      token: "tok_admin",
      body: { suspended: true, reason: "Policy breach" },
    });
    assert.equal(susPax.status, 200);
    assert.equal(susPax.json.isActive, false);
    assert.equal((await h.req("/passenger/trips", { token: p1.token })).status, 403);

    // Suspend driver -> forces availability OFFLINE
    assert.equal(d1.profile.availabilityStatus, "ONLINE");
    const susDrv = await h.req(`/admin/users/${d1.user.id}/suspension`, {
      method: "PATCH",
      token: "tok_admin",
      body: { suspended: true, reason: "Document audit hold" },
    });
    assert.equal(susDrv.status, 200);
    assert.equal(d1.profile.availabilityStatus, "OFFLINE");
  });

  it("masks PII/documents, enforces mock/expiry guards, manages vehicles & airport zones", async () => {
    const h = await setup();
    const realPax = await h.makePassenger("real1", { phone: "+919876543210" });
    const mockPax = await h.makePassenger("mock1", { mock: true });
    const expiredDrv = await h.makeDriver("exp1", { expired: true });

    // Masked phone & doc suffix
    const verRes = await h.req("/admin/verifications?kind=passenger&search=real1", {
      token: "tok_admin",
    });
    assert.equal(verRes.status, 200);
    const verPage = verRes.json as unknown as PaginatedResultDto<AdminVerificationRecordDto>;
    assert.equal(verPage.total, 1);
    assert.ok(verPage.items[0]!.phoneMasked?.includes("*"));
    assert.ok(!verPage.items[0]!.phoneMasked?.includes("987654"));
    assert.ok(verPage.items[0]!.documentReferenceMasked.startsWith("••••"));

    // Approve real passenger succeeds; approving mock passenger blocked
    assert.equal(
      (
        await h.req(`/admin/verifications/passenger/${realPax.profile.id}`, {
          method: "PATCH",
          token: "tok_admin",
          body: { status: "VERIFIED" },
        })
      ).status,
      200,
    );
    assert.equal(
      (
        await h.req(`/admin/verifications/passenger/${mockPax.profile.id}`, {
          method: "PATCH",
          token: "tok_admin",
          body: { status: "VERIFIED" },
        })
      ).status,
      400,
    );

    // Vehicle update blocks approving expired license, allows capacity edit & valid renewal approval
    const badApprove = await h.req(`/admin/vehicles/${expiredDrv.profile.id}`, {
      method: "PATCH",
      token: "tok_admin",
      body: {
        verificationStatus: "VERIFIED",
        reason: "Attempt approve expired DL",
      },
    });
    assert.equal(badApprove.status, 400);

    const goodVeh = await h.req(`/admin/vehicles/${expiredDrv.profile.id}`, {
      method: "PATCH",
      token: "tok_admin",
      body: {
        vehicleCategory: "SUV",
        seatCapacity: 6,
        luggageCapacity: 6,
        licenseExpiryDate: new Date(Date.now() + 365 * 86_400_000).toISOString(),
        verificationStatus: "VERIFIED",
        reason: "Verified renewed commercial license and SUV capacity",
      },
    });
    assert.equal(goodVeh.status, 200);
    const updatedVeh = goodVeh.json.vehicle as AdminVehicleRecordDto;
    assert.equal(updatedVeh.vehicleCategory, "SUV");
    assert.equal(updatedVeh.seatCapacity, 6);
    assert.equal(updatedVeh.verificationStatus, "VERIFIED");

    // Airport zone create + duplicate conflict + update
    const z1 = await h.req("/admin/airports/zones", {
      method: "POST",
      token: "tok_admin",
      body: {
        airportCode: "PNQ",
        terminalCode: "T1",
        name: "Pune Airport Terminal 1",
        terminalType: "DOMESTIC",
        pickupZoneLabel: "PNQ Rideshare Bay A",
        latitude: 18.5821,
        longitude: 73.9197,
        isActive: true,
      },
    });
    assert.equal(z1.status, 201);
    const zone = z1.json.zone as AdminAirportZoneDto;
    assert.equal(zone.airportCode, "PNQ");

    const dup = await h.req("/admin/airports/zones", {
      method: "POST",
      token: "tok_admin",
      body: {
        airportCode: "PNQ",
        terminalCode: "T1",
        name: "Duplicate",
        terminalType: "DOMESTIC",
        pickupZoneLabel: "Dup Bay",
        latitude: 18.5821,
        longitude: 73.9197,
        isActive: true,
      },
    });
    assert.equal(dup.status, 409);

    const toggled = await h.req(`/admin/airports/zones/${zone.id}`, {
      method: "PATCH",
      token: "tok_admin",
      body: { isActive: false },
    });
    assert.equal(toggled.status, 200);
    assert.equal((toggled.json.zone as AdminAirportZoneDto).isActive, false);
  });

  it("computes accurate DB-derived analytics, handles live pricing, cancel+refund, disputes, incidents & audit logs", async () => {
    const h = await setup();
    const p1 = await h.makePassenger("an1", { verified: true });
    const p2 = await h.makePassenger("an2", { verified: true });
    const d1 = await h.makeDriver("and1", { verified: true });
    assert.ok(d1.profile.id);

    // Update live pricing rule for SEDAN -> 2000 bps (20% commission) & higher base fare
    const prRes = await h.req("/admin/pricing-rules/SEDAN", {
      method: "PATCH",
      token: "tok_admin",
      body: {
        baseFarePaise: 20000,
        perKmPaise: 1800,
        perMinutePaise: 250,
        airportPickupChargePaise: 10000,
        tollEstimatePaise: 0,
        platformCommissionBps: 2000,
        minSavingsBps: 500,
        reservationTtlMinutes: 15,
        reason: "Updated BOM Sedan rate card",
      },
    });
    assert.equal(prRes.status, 200);
    const updatedRule = prRes.json.rule as AdminPricingRuleDto;
    assert.equal(updatedRule.platformCommissionBps, 2000);

    const createTrip = async (token: string, dest: string, lat: number, lng: number) => {
      const r = await h.req("/passenger/trips", {
        method: "POST",
        token,
        body: {
          airportCode: "BOM",
          terminalCode: "T2",
          flightNumber: "AI101",
          arrivalDate: FUTURE_DATE,
          arrivalTimeSource: "MANUAL",
          manualArrivalTime: `${FUTURE_DATE}T10:00:00.000Z`,
          destinationAddress: dest,
          destinationLatitude: lat,
          destinationLongitude: lng,
          seatCount: 1,
          luggageCount: 1,
          luggageSize: "MEDIUM",
          pickupReadinessMinutes: 20,
          maxWaitingMinutes: 45,
          maxAdditionalTravelMinutes: 25,
          optInPooling: true,
          allowCrossTerminal: false,
          maxCoPassengers: 3,
        },
      });
      assert.equal(r.status, 201);
      return (r.json.trip as { id: string }).id;
    };

    const t1 = await createTrip(p1.token, "12 Hill Road, Bandra West, Mumbai", 19.06, 72.83);
    const t2 = await createTrip(p2.token, "45 Sea Face, Worli, Mumbai", 19.018, 72.816);

    const bRes = await h.req("/passenger/bookings", {
      method: "POST",
      token: p1.token,
      body: { tripId: t1, candidateTripIds: [t2], departureMode: "DEPART_IMMEDIATELY" },
    });
    assert.equal(bRes.status, 201);
    const booking = bRes.json.booking as {
      id: string;
      quoteVersion: number;
      platformCommissionBps: number;
      quotedGroupFarePaise: number;
      platformCommissionPaise: number;
    };
    assert.equal(booking.platformCommissionBps, 2000);

    // Accept both & capture p1 payment
    await h.req(`/passenger/bookings/${booking.id}/respond`, {
      method: "POST",
      token: p1.token,
      body: { action: "ACCEPT", expectedQuoteVersion: booking.quoteVersion },
    });
    await h.req(`/passenger/bookings/${booking.id}/respond`, {
      method: "POST",
      token: p2.token,
      body: { action: "ACCEPT", expectedQuoteVersion: booking.quoteVersion },
    });
    // Simulate legacy AWAITING_PAYMENT state for pre-ride analytics/dispute test path
    const bRow = h.bookingsRepo.bookings.get(booking.id)!;
    bRow.status = "AWAITING_PAYMENT";

    const ordRes = await h.req("/payments/orders", {
      method: "POST",
      token: p1.token,
      body: { bookingId: booking.id },
    });
    assert.equal(ordRes.status, 201);
    const payment = ordRes.json.payment as { id: string; razorpayOrderId: string; amountPaise: number };
    const payId = `pay_${crypto.randomBytes(4).toString("hex")}`;
    h.paymentGateway.seedPayment({
      paymentId: payId,
      orderId: payment.razorpayOrderId,
      amountPaise: payment.amountPaise,
      currency: "INR",
      status: "captured",
      method: "upi",
      methodHint: "an***@okaxis",
      errorCode: null,
      errorDescription: null,
    });
    const sig = crypto
      .createHmac("sha256", "admin_test_key_secret_123")
      .update(`${payment.razorpayOrderId}|${payId}`)
      .digest("hex");
    assert.equal(
      (
        await h.req("/payments/verify", {
          method: "POST",
          token: p1.token,
          body: { razorpayOrderId: payment.razorpayOrderId, razorpayPaymentId: payId, razorpaySignature: sig },
        })
      ).status,
      200,
    );

    // Open & resolve a payment dispute with refund
    const dispOpen = await h.req("/admin/disputes", {
      method: "POST",
      token: "tok_admin",
      body: { paymentId: payment.id, reason: "Passenger disputed extra detour charge" },
    });
    assert.equal(dispOpen.status, 201);
    const dispute = dispOpen.json.dispute as AdminPaymentDisputeDto;

    const dispRes = await h.req(`/admin/disputes/${dispute.id}`, {
      method: "PATCH",
      token: "tok_admin",
      body: {
        status: "RESOLVED_REFUNDED",
        resolutionNotes: "Approved partial goodwill refund",
        issueRefundAmountPaise: 5000,
      },
    });
    assert.equal(dispRes.status, 200);
    assert.equal((dispRes.json.dispute as AdminPaymentDisputeDto).status, "RESOLVED_REFUNDED");

    // Seed an SOS alert & complaint feedback
    await h.safetyRepo.createSosAlert({
      rideBookingId: booking.id,
      reporterUserId: p1.user.id,
      reporterRole: "PASSENGER",
      latitude: 19.06,
      longitude: 72.83,
      notes: "Driver delayed near pickup bay",
      trustedContactShared: true,
    });
    await h.safetyRepo.upsertRideFeedback({
      rideBookingId: booking.id,
      raterUserId: p2.user.id,
      targetUserId: d1.user.id,
      rating: 2,
      safetyCategory: "UNSAFE_DRIVING",
      comment: "Hard braking near Bandra",
    });

    const incRes = await h.req("/admin/incidents?type=all", { token: "tok_admin" });
    assert.equal(incRes.status, 200);
    const incPage = incRes.json as unknown as PaginatedResultDto<AdminIncidentItemDto>;
    assert.equal(incPage.total, 2);

    // Monitor active ride & cancel with automatic remaining refund
    const ridesRes = await h.req("/admin/rides?activeOnly=true", { token: "tok_admin" });
    assert.equal(ridesRes.status, 200);
    const ridesPage = (ridesRes.json.rides as PaginatedResultDto<AdminRideMonitorDto>);
    assert.equal(ridesPage.total, 1);
    assert.equal(ridesPage.items[0]!.bookingId, booking.id);

    const cancelRes = await h.req(`/admin/rides/${booking.id}/cancel`, {
      method: "POST",
      token: "tok_admin",
      body: { reason: "Weather disruption at BOM" },
    });
    assert.equal(cancelRes.status, 200);
    assert.equal(cancelRes.json.status, "CANCELLED");
    assert.equal((cancelRes.json.refunds as unknown[]).length, 1);

    // Verify exact DB-derived analytics
    const anRes = await h.req("/admin/analytics", { token: "tok_admin" });
    assert.equal(anRes.status, 200);
    const an = anRes.json as unknown as AdminBusinessAnalyticsDto;
    assert.equal(an.totalPassengers, 2);
    assert.equal(an.totalDrivers, 1);
    assert.equal(an.verifiedDrivers, 1);
    assert.equal(an.cancelledRides, 1);
    assert.equal(an.completedRides, 0);
    assert.equal(an.grossBookingValuePaise, payment.amountPaise);
    assert.equal(an.refundedTotalPaise, payment.amountPaise);
    assert.ok(an.topDemandRoutes.length >= 2);

    // Verify audit logs captured sensitive actions and support filtering & pagination
    const logsRes = await h.req("/admin/audit-logs?page=1&pageSize=3", { token: "tok_admin" });
    assert.equal(logsRes.status, 200);
    const logsPage = logsRes.json as unknown as PaginatedResultDto<AdminAuditLogDto>;
    assert.ok(logsPage.total >= 4);
    assert.equal(logsPage.items.length, 3);
    const cancelAudit = await h.req(
      "/admin/audit-logs?action=RIDE_CANCELLED_BY_ADMIN",
      { token: "tok_admin" },
    );
    assert.equal(
      (cancelAudit.json as unknown as PaginatedResultDto<AdminAuditLogDto>).total,
      1,
    );
  });
});
