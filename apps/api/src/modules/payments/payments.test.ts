import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, it } from "node:test";
import type {
  AdminPaymentReconciliationDto,
  CreatePaymentOrderResponseDto,
  DriverAssignmentDto,
  DriverSettlementDto,
  PassengerPaymentDto,
  PaymentReceiptDto,
  PaymentRefundDto,
  RideBookingDto,
  RouteMatrixResponseDto,
} from "@aeropool/shared";
import type { Request } from "express";
import { createApp } from "../../app.js";
import { loadEnv } from "../../config/env.js";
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
import { InMemoryRideBookingsRepository } from "../rides/bookings.repository.js";
import { MockMapsAdapter, type CoordinatePoint } from "../routing/maps.adapter.js";
import { InMemoryTripsRepository } from "../trips/trips.repository.js";
import { InMemoryPaymentsRepository } from "./payments.repository.js";
import {
  PaymentsService,
  allocateMemberFinancialSplit,
  calculateCancellationRefundPaise,
} from "./payments.service.js";
import {
  computeRazorpayCheckoutSignature,
  computeRazorpayWebhookSignature,
  MockPaymentGateway,
  RazorpayHttpGateway,
} from "./razorpay.adapter.js";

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

const TEST_KEY_SECRET = "test_rzp_key_secret_123456";
const TEST_WEBHOOK_SECRET = "test_rzp_webhook_secret_654321";

describe("@aeropool/api Razorpay payments, webhooks, refunds & Route settlements", () => {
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

  async function setupHarness(opts?: {
    routeEnabled?: boolean;
    allowMockRouteSettlement?: boolean;
  }) {
    const env = loadEnv({
      NODE_ENV: "test",
      AUTH_PROVIDER_MODE: "mock",
      MAPS_PROVIDER_MODE: "mock",
      FLIGHT_PROVIDER_MODE: "mock",
      PAYMENT_PROVIDER_MODE: "mock",
      RAZORPAY_KEY_SECRET: TEST_KEY_SECRET,
      RAZORPAY_WEBHOOK_SECRET: TEST_WEBHOOK_SECRET,
      RAZORPAY_ROUTE_ENABLED: opts?.routeEnabled ? "true" : "false",
      WEBHOOK_REPLAY_TOLERANCE_SECONDS: "900",
      PAYMENT_ORDER_TTL_MINUTES: "15",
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
    const gateway = new MockPaymentGateway();
    const resolver = new CustomTokenResolver();

    const app = createApp(env, {
      authRepository: authRepo,
      identityResolver: resolver,
      tripsRepository: tripsRepo,
      matchingRepository: matchingRepo,
      bookingsRepository: bookingsRepo,
      dispatchRepository: dispatchRepo,
      paymentsRepository: paymentsRepo,
      paymentGateway: gateway,
      allowMockRouteSettlement: opts?.allowMockRouteSettlement,
      flightProvider: new MockFlightAdapter(),
      mapsProvider: new CorridorMapsAdapter(),
      apiUsageBudgetStore: new InMemoryApiUsageBudgetStore(),
    });
    const server = createServer(app);
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;

    const admin = await authRepo.createAdminUser({
      supabaseUserId: "user_admin_pay",
      email: "admin-pay@aeropool.test",
      phone: "+919800001111",
      fullName: "Payments Admin",
    });
    const adminToken = "tok-admin-pay";
    resolver.register(adminToken, {
      supabaseUserId: admin.supabaseUserId!,
      email: admin.email!,
      phone: admin.phone,
      fullName: admin.fullName,
      isMock: false,
    });

    async function makePassenger(id: string) {
      const email = `${id}@pay.test`;
      const phone = `+9197${Math.floor(10000000 + Math.random() * 89999999)}`;
      const user = await authRepo.createPassengerUser({
        supabaseUserId: `mock:${id}`,
        email,
        phone,
        fullName: `Pay Rider ${id}`,
        documentType: "PASSPORT",
        documentReference: `PR-${id}`,
      });
      const profile = [...authRepo.passengers.values()].find((p) => p.userId === user.id)!;
      profile.verification.status = "VERIFIED";
      profile.verification.reviewedAt = new Date();
      tripsRepo.profileByUserId.set(user.id, profile.id);
      return { token: `mock-auth:${id}:${email}`, profileId: profile.id, userId: user.id };
    }

    async function makeDriver(id: string, routeApproved = false) {
      const email = `${id}@drv.test`;
      const phone = `+9196${Math.floor(10000000 + Math.random() * 89999999)}`;
      const user = await authRepo.createDriverUser({
        supabaseUserId: `mock:${id}`,
        email,
        phone,
        fullName: `Driver ${id}`,
        vehicleMakeModel: "Maruti Dzire",
        vehiclePlateNumber: `MH02P${Math.floor(1000 + Math.random() * 8999)}`,
        seatCapacity: 4,
        luggageCapacity: 4,
        licenseNumber: `DL${id}`,
        licenseExpiryDate: new Date(Date.now() + 365 * 86_400_000),
        rcNumber: `RC${id}`,
      });
      const profile = [...authRepo.drivers.values()].find((d) => d.userId === user.id)!;
      profile.verification.status = "VERIFIED";
      profile.verification.reviewedAt = new Date();
      profile.availabilityStatus = "ONLINE";
      profile.currentLatitude = 19.097;
      profile.currentLongitude = 72.874;
      profile.razorpayAccountId = routeApproved ? `acc_${id.replace(/[^a-zA-Z0-9]/g, "")}1234` : null;
      profile.razorpayAccountApproved = routeApproved;
      return { token: `mock-auth:${id}:${email}`, profileId: profile.id };
    }

    async function makeAcceptedAwaitingPaymentBooking() {
      const tag = `${Date.now()}_${Math.floor(Math.random() * 10000)}`;
      const p1 = await makePassenger(`p1_${tag}`);
      const p2 = await makePassenger(`p2_${tag}`);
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
        allowCrossTerminal: false,
        maxCoPassengers: 3,
        travelProofStatus: "NOT_SUBMITTED",
        travelProofConsentAt: null,
        travelProofMethod: null,
        travelProofFlightHash: null,
      });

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

      await fetch(`${baseUrl}/passenger/bookings/${booking.id}/respond`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${p1.token}` },
        body: JSON.stringify({ action: "ACCEPT", expectedQuoteVersion: 1 }),
      });
      const accept2 = await fetch(`${baseUrl}/passenger/bookings/${booking.id}/respond`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${p2.token}` },
        body: JSON.stringify({ action: "ACCEPT", expectedQuoteVersion: 1 }),
      });
      const updated = ((await accept2.json()) as { booking: RideBookingDto }).booking;
      assert.equal(updated.status, "CONFIRMED");
      // Simulate legacy AWAITING_PAYMENT state for backward-compat pre-ride webhook/timeout test coverage
      const raw = bookingsRepo.bookings.get(booking.id)!;
      raw.status = "AWAITING_PAYMENT";
      return { booking: { ...updated, status: "AWAITING_PAYMENT" as const }, p1, p2 };
    }

    async function payAndVerify(
      token: string,
      bookingId: string,
      gatewayPaymentId: string,
      status: "captured" | "failed" = "captured",
    ) {
      const orderRes = await fetch(`${baseUrl}/payments/orders`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ bookingId }),
      });
      assert.ok(orderRes.status === 200 || orderRes.status === 201);
      const orderBody = (await orderRes.json()) as CreatePaymentOrderResponseDto;

      gateway.seedPayment({
        paymentId: gatewayPaymentId,
        orderId: orderBody.payment.razorpayOrderId,
        amountPaise: orderBody.payment.amountPaise,
        currency: "INR",
        status,
        method: "upi",
        methodHint: "ro***@okaxis",
        errorCode: status === "failed" ? "BAD_REQUEST_ERROR" : null,
        errorDescription: status === "failed" ? "UPI collect request declined." : null,
        createdAtUnix: Math.floor(Date.now() / 1000),
      });

      const signature = computeRazorpayCheckoutSignature(
        orderBody.payment.razorpayOrderId,
        gatewayPaymentId,
        TEST_KEY_SECRET,
      );
      const verifyRes = await fetch(`${baseUrl}/payments/verify`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          razorpayOrderId: orderBody.payment.razorpayOrderId,
          razorpayPaymentId: gatewayPaymentId,
          razorpaySignature: signature,
        }),
      });
      return { orderBody, verifyRes };
    }

    return {
      baseUrl,
      adminToken,
      authRepo,
      bookingsRepo,
      dispatchRepo,
      paymentsRepo,
      gateway,
      makeDriver,
      makeAcceptedAwaitingPaymentBooking,
      payAndVerify,
    };
  }

  it("enforces Razorpay env key prefixes, exact paise splits, and cancellation refund math", () => {
    assert.throws(
      () =>
        loadEnv({
          NODE_ENV: "test",
          PAYMENT_PROVIDER_MODE: "sandbox",
          RAZORPAY_KEY_ID: "rzp_live_wrong",
          RAZORPAY_KEY_SECRET: "sec",
          RAZORPAY_WEBHOOK_SECRET: "wh",
        }),
      /rzp_test_/,
    );
    assert.throws(
      () =>
        loadEnv({
          NODE_ENV: "test",
          PAYMENT_PROVIDER_MODE: "live",
          RAZORPAY_KEY_ID: "rzp_test_wrong",
          RAZORPAY_KEY_SECRET: "sec",
          RAZORPAY_WEBHOOK_SECRET: "wh",
        }),
      /rzp_live_/,
    );
    assert.throws(
      () =>
        loadEnv({
          NODE_ENV: "test",
          PAYMENT_PROVIDER_MODE: "live",
          RAZORPAY_KEY_ID: "rzp_live_valid",
          RAZORPAY_KEY_SECRET: "sec",
        }),
      /RAZORPAY_WEBHOOK_SECRET/,
    );
    assert.throws(
      () =>
        loadEnv({
          NODE_ENV: "production",
          DATABASE_URL: "postgresql://user:pass@db.example.com:5432/aeropool?sslmode=require",
          SUPABASE_URL: "https://demo.supabase.co",
          SUPABASE_SECRET_KEY: "sb_secret_live_valid",
          CORS_ORIGIN: "https://app.aeropool.example",
          PAYMENT_PROVIDER_MODE: "sandbox",
          RAZORPAY_KEY_ID: "rzp_test_valid",
          RAZORPAY_KEY_SECRET: "sec",
        }),
      /RAZORPAY_WEBHOOK_SECRET/,
    );

    const splits = allocateMemberFinancialSplit(
      [
        { id: "m1", totalFarePaise: 33333 },
        { id: "m2", totalFarePaise: 33333 },
        { id: "m3", totalFarePaise: 33334 },
      ],
      15001,
      84999,
    );
    assert.equal(splits.reduce((s, x) => s + x.platformCommissionPaise, 0), 15001);
    assert.equal(splits.reduce((s, x) => s + x.driverPayoutSharePaise, 0), 84999);
    for (const s of splits) {
      assert.equal(s.platformCommissionPaise + s.driverPayoutSharePaise, s.amountPaise);
    }

    assert.deepEqual(calculateCancellationRefundPaise(50000, "CONFIRMED", "PASSENGER"), {
      refundAmountPaise: 50000,
      cancellationFeePaise: 0,
    });
    assert.deepEqual(calculateCancellationRefundPaise(50000, "DRIVER_ASSIGNED", "PASSENGER"), {
      refundAmountPaise: 45000,
      cancellationFeePaise: 5000,
    });
    assert.throws(() => calculateCancellationRefundPaise(50000, "IN_PROGRESS", "PASSENGER"));
  });

  it("handles UPI-first order reuse, partial group payment gating, receipts, and privacy", async () => {
    const h = await setupHarness();
    const { booking, p1, p2 } = await h.makeAcceptedAwaitingPaymentBooking();

    // Reject client-supplied amountPaise
    const badOrder = await fetch(`${h.baseUrl}/payments/orders`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${p1.token}` },
      body: JSON.stringify({ bookingId: booking.id, amountPaise: 100 }),
    });
    assert.equal(badOrder.status, 400);

    // Order creation returns UPI-first checkout config and reuses existing unexpired order
    const firstOrder = await fetch(`${h.baseUrl}/payments/orders`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${p1.token}` },
      body: JSON.stringify({ bookingId: booking.id }),
    });
    assert.equal(firstOrder.status, 201);
    const o1 = (await firstOrder.json()) as CreatePaymentOrderResponseDto;
    assert.equal(o1.checkoutConfig.methodPreference, "upi");
    assert.deepEqual(o1.checkoutConfig.enabledMethods, ["upi", "card", "netbanking"]);
    assert.deepEqual(o1.checkoutConfig.method, {
      upi: true,
      card: true,
      netbanking: true,
      wallet: false,
    });
    assert.deepEqual(o1.checkoutConfig.config.display.sequence, [
      "block.upi",
      "block.card",
      "block.netbanking",
    ]);
    assert.equal(o1.reusedExistingOrder, false);

    const secondOrder = await fetch(`${h.baseUrl}/payments/orders`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${p1.token}` },
      body: JSON.stringify({ bookingId: booking.id }),
    });
    assert.equal(secondOrder.status, 200);
    const o2 = (await secondOrder.json()) as CreatePaymentOrderResponseDto;
    assert.equal(o2.payment.razorpayOrderId, o1.payment.razorpayOrderId);
    assert.equal(o2.reusedExistingOrder, true);

    // Tampered checkout signature rejected
    const badSig = await fetch(`${h.baseUrl}/payments/verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${p1.token}` },
      body: JSON.stringify({
        razorpayOrderId: o1.payment.razorpayOrderId,
        razorpayPaymentId: "pay_tampered",
        razorpaySignature: "deadbeef",
      }),
    });
    assert.equal(badSig.status, 400);

    // P1 captures -> booking MUST stay AWAITING_PAYMENT in legacy pre-ride mode
    const p1Pay = await h.payAndVerify(p1.token, booking.id, "pay_p1_ok");
    assert.equal(p1Pay.verifyRes.status, 200);
    const p1Verified = (await p1Pay.verifyRes.json()) as { bookingConfirmed: boolean };
    assert.equal(p1Verified.bookingConfirmed, false);

    // P2 payment failure recorded cleanly without confirming
    const p2Fail = await h.payAndVerify(p2.token, booking.id, "pay_p2_fail", "failed");
    assert.equal(p2Fail.verifyRes.status, 402);
    assert.equal(h.bookingsRepo.bookings.get(booking.id)?.status, "AWAITING_PAYMENT");

    // P2 retry succeeds -> booking atomically CONFIRMED
    const p2Ok = await h.payAndVerify(p2.token, booking.id, "pay_p2_ok", "captured");
    assert.equal(p2Ok.verifyRes.status, 200);
    const p2Verified = (await p2Ok.verifyRes.json()) as { bookingConfirmed: boolean };
    assert.equal(p2Verified.bookingConfirmed, true);
    assert.equal(h.bookingsRepo.bookings.get(booking.id)?.status, "CONFIRMED");

    // Individual receipt shows gross commission and driver earnings separately; co-passenger blocked
    const r1Res = await fetch(`${h.baseUrl}/payments/${o1.payment.id}/receipt`, {
      headers: { Authorization: `Bearer ${p1.token}` },
    });
    assert.equal(r1Res.status, 200);
    const { receipt } = (await r1Res.json()) as { receipt: PaymentReceiptDto };
    assert.ok(receipt.receiptNumber.startsWith("AP-BOM-"));
    assert.equal(
      receipt.marketplaceSplit.platformGrossCommissionPaise +
        receipt.marketplaceSplit.driverEarningsSharePaise,
      receipt.fareBreakdown.totalPaidPaise,
    );

    const crossReceipt = await fetch(`${h.baseUrl}/payments/${o1.payment.id}/receipt`, {
      headers: { Authorization: `Bearer ${p2.token}` },
    });
    assert.equal(crossReceipt.status, 403);
  });

  it("enforces webhook signatures, replay tolerance, idempotency, and partial-payment timeout auto-refunds", async () => {
    const h = await setupHarness();
    const { booking, p1, p2 } = await h.makeAcceptedAwaitingPaymentBooking();

    const p2OrderRes = await fetch(`${h.baseUrl}/payments/orders`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${p2.token}` },
      body: JSON.stringify({ bookingId: booking.id }),
    });
    const p2Order = (await p2OrderRes.json()) as CreatePaymentOrderResponseDto;

    // P1 pays & captures
    await h.payAndVerify(p1.token, booking.id, "pay_timeout_p1");

    // Invalid webhook signature -> 401
    const rawFailed = JSON.stringify({
      event: "payment.failed",
      created_at: Math.floor(Date.now() / 1000),
      payload: {
        payment: {
          entity: {
            id: "pay_wh_fail",
            order_id: p2Order.payment.razorpayOrderId,
            error_code: "BAD_REQUEST",
            error_description: "Insufficient balance",
          },
        },
      },
    });
    const badWh = await fetch(`${h.baseUrl}/payments/webhooks/razorpay`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-razorpay-signature": "invalid" },
      body: rawFailed,
    });
    assert.equal(badWh.status, 401);

    // Stale replay timestamp -> 400
    const staleBody = JSON.stringify({
      event: "payment.failed",
      created_at: Math.floor(Date.now() / 1000) - 7200,
      payload: {},
    });
    const staleRes = await fetch(`${h.baseUrl}/payments/webhooks/razorpay`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-razorpay-signature": computeRazorpayWebhookSignature(staleBody, TEST_WEBHOOK_SECRET),
        "x-razorpay-event-id": "evt_stale_1",
      },
      body: staleBody,
    });
    assert.equal(staleRes.status, 400);

    // Valid webhook processed once, duplicate event ignored idempotently
    const validSig = computeRazorpayWebhookSignature(rawFailed, TEST_WEBHOOK_SECRET);
    const wh1 = await fetch(`${h.baseUrl}/payments/webhooks/razorpay`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-razorpay-signature": validSig,
        "x-razorpay-event-id": "evt_fail_001",
      },
      body: rawFailed,
    });
    assert.equal(wh1.status, 200);
    assert.equal(((await wh1.json()) as { duplicate?: boolean }).duplicate, undefined);

    const whDup = await fetch(`${h.baseUrl}/payments/webhooks/razorpay`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-razorpay-signature": validSig,
        "x-razorpay-event-id": "evt_fail_001",
      },
      body: rawFailed,
    });
    assert.equal(whDup.status, 200);
    assert.equal(((await whDup.json()) as { duplicate?: boolean }).duplicate, true);

    // Expire booking -> P1 automatically refunded 100%
    h.bookingsRepo.bookings.get(booking.id)!.reservationExpiresAt = new Date(Date.now() - 60_000);
    const expRes = await fetch(`${h.baseUrl}/admin/payments/expire-timeouts`, {
      method: "POST",
      headers: { Authorization: `Bearer ${h.adminToken}` },
    });
    assert.equal(expRes.status, 200);
    const expBody = (await expRes.json()) as {
      expiredCapturedPayments: number;
      refunds: PaymentRefundDto[];
    };
    assert.equal(expBody.expiredCapturedPayments, 1);
    assert.equal(expBody.refunds[0]?.status, "PROCESSED");
    assert.equal(h.bookingsRepo.bookings.get(booking.id)?.status, "EXPIRED");
  });

  it("handles group-collapse cancellation refunds, gateway refund failures, deferred payouts, Route failures/retry & reconciliation", async () => {
    // 1. Cancellation with collapse refunds both passengers 100%
    const hCancel = await setupHarness();
    const cBooking = await hCancel.makeAcceptedAwaitingPaymentBooking();
    await hCancel.payAndVerify(cBooking.p1.token, cBooking.booking.id, "pay_c1");
    await hCancel.payAndVerify(cBooking.p2.token, cBooking.booking.id, "pay_c2");

    const cancelRes = await fetch(
      `${hCancel.baseUrl}/payments/bookings/${cBooking.booking.id}/cancel-with-refund`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${cBooking.p1.token}` },
        body: JSON.stringify({ reason: "Flight rescheduled" }),
      },
    );
    assert.equal(cancelRes.status, 200);
    const cancelBody = (await cancelRes.json()) as {
      booking: RideBookingDto;
      refunds: PaymentRefundDto[];
      coPassengerRefundsInitiated: number;
    };
    assert.equal(cancelBody.booking.status, "CANCELLED");
    // Passenger isolation: cancelling passenger receives ONLY their own refund record (not co-passenger's).
    assert.equal(cancelBody.refunds.length, 1);
    assert.equal(cancelBody.coPassengerRefundsInitiated, 1);
    assert.equal(cancelBody.refunds[0]?.status, "PROCESSED");
    const p2PaymentsRes = await fetch(`${hCancel.baseUrl}/payments/my`, {
      headers: { Authorization: `Bearer ${cBooking.p2.token}` },
    });
    const p2Payments = (await p2PaymentsRes.json()) as { payments: PassengerPaymentDto[] };
    assert.equal(p2Payments.payments[0]?.refunds.length, 1);
    assert.equal(p2Payments.payments[0]?.refunds[0]?.status, "PROCESSED");
    assert.notEqual(
      p2Payments.payments[0]?.refunds[0]?.id,
      cancelBody.refunds[0]?.id,
    );

    // Repeating cancellation on an already-cancelled booking fails with 409 without duplicate refunds.
    const repeatCancel = await fetch(
      `${hCancel.baseUrl}/payments/bookings/${cBooking.booking.id}/cancel-with-refund`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${cBooking.p1.token}` },
        body: JSON.stringify({ reason: "Duplicate click" }),
      },
    );
    assert.equal(repeatCancel.status, 409);
    assert.equal(hCancel.paymentsRepo.refunds.size, 2);

    // Cancelling an UNPAID booking initiates 0 refunds.
    const hUnpaid = await setupHarness();
    const uBooking = await hUnpaid.makeAcceptedAwaitingPaymentBooking();
    const unpaidCancelRes = await fetch(
      `${hUnpaid.baseUrl}/payments/bookings/${uBooking.booking.id}/cancel-with-refund`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${uBooking.p1.token}` },
        body: JSON.stringify({ reason: "Changed plans before paying" }),
      },
    );
    assert.equal(unpaidCancelRes.status, 200);
    const unpaidCancelBody = (await unpaidCancelRes.json()) as {
      booking: RideBookingDto;
      refunds: PaymentRefundDto[];
      coPassengerRefundsInitiated: number;
    };
    assert.equal(unpaidCancelBody.booking.status, "CANCELLED");
    assert.equal(unpaidCancelBody.refunds.length, 0);
    assert.equal(unpaidCancelBody.coPassengerRefundsInitiated, 0);
    assert.equal(hUnpaid.paymentsRepo.refunds.size, 0);

    // Duplicate/concurrent initiateRefund calls with the same idempotencyKey hit gateway only once.
    const hIdem = await setupHarness();
    const iBooking = await hIdem.makeAcceptedAwaitingPaymentBooking();
    const ip1 = await hIdem.payAndVerify(iBooking.p1.token, iBooking.booking.id, "pay_idem_1");
    let gatewayRefundCalls = 0;
    const origCreateRefund = hIdem.gateway.createRefund.bind(hIdem.gateway);
    hIdem.gateway.createRefund = async (args) => {
      gatewayRefundCalls += 1;
      return origCreateRefund(args);
    };
    const idemService = new PaymentsService(hIdem.paymentsRepo, hIdem.gateway, {
      keySecret: TEST_KEY_SECRET,
      webhookSecret: TEST_WEBHOOK_SECRET,
      orderTtlMinutes: 15,
      webhookReplayToleranceSeconds: 900,
      routeEnabled: false,
    });
    const [rfA, rfB] = await Promise.all([
      idemService.initiateRefund({
        paymentId: ip1.orderBody.payment.id,
        initiatedByUserId: iBooking.p1.userId,
        amountPaise: ip1.orderBody.payment.amountPaise,
        reason: "Idempotent refund check",
        idempotencyKey: "idem_key_test_1",
      }),
      idemService.initiateRefund({
        paymentId: ip1.orderBody.payment.id,
        initiatedByUserId: iBooking.p1.userId,
        amountPaise: ip1.orderBody.payment.amountPaise,
        reason: "Idempotent refund check",
        idempotencyKey: "idem_key_test_1",
      }),
    ]);
    const rfRepeat = await idemService.initiateRefund({
      paymentId: ip1.orderBody.payment.id,
      initiatedByUserId: iBooking.p1.userId,
      amountPaise: ip1.orderBody.payment.amountPaise,
      reason: "Idempotent refund check",
      idempotencyKey: "idem_key_test_1",
    });
    assert.equal(rfA.id, rfB.id);
    assert.equal(rfA.id, rfRepeat.id);
    assert.equal(gatewayRefundCalls, 1);
    assert.equal(hIdem.paymentsRepo.refunds.size, 1);

    // 2. Gateway refund failure recorded without marking payment REFUNDED
    const hFail = await setupHarness();
    const fBooking = await hFail.makeAcceptedAwaitingPaymentBooking();
    const f1 = await hFail.payAndVerify(fBooking.p1.token, fBooking.booking.id, "pay_rf_1");
    hFail.gateway.nextRefundFailure = "Razorpay bank timeout";
    const rfFailRes = await fetch(
      `${hFail.baseUrl}/admin/payments/${f1.orderBody.payment.id}/refund`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${hFail.adminToken}` },
        body: JSON.stringify({ reason: "Manual refund test" }),
      },
    );
    assert.equal(rfFailRes.status, 502);
    assert.equal(hFail.paymentsRepo.payments.get(f1.orderBody.payment.id)?.status, "CAPTURED");
    assert.equal([...hFail.paymentsRepo.refunds.values()][0]?.status, "FAILED");

    // 3. Deferred payout when Route disabled; then Route enabled with failure -> retry -> SETTLED
    const hSettle = await setupHarness({ routeEnabled: false });
    const sBooking = await hSettle.makeAcceptedAwaitingPaymentBooking();
    await hSettle.payAndVerify(sBooking.p1.token, sBooking.booking.id, "pay_s1");
    await hSettle.payAndVerify(sBooking.p2.token, sBooking.booking.id, "pay_s2");
    const drv = await hSettle.makeDriver("route1", false);

    const disp = await fetch(`${hSettle.baseUrl}/admin/dispatch/${sBooking.booking.id}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${hSettle.adminToken}` },
    });
    const { offer } = (await disp.json()) as { offer: DriverAssignmentDto };

    // Before trip COMPLETED -> 409
    const earlySettle = await fetch(
      `${hSettle.baseUrl}/admin/payments/settlements/${offer.id}/settle`,
      { method: "POST", headers: { Authorization: `Bearer ${hSettle.adminToken}` } },
    );
    assert.equal(earlySettle.status, 409);

    // Complete trip directly in repo
    hSettle.bookingsRepo.bookings.get(sBooking.booking.id)!.status = "COMPLETED";
    hSettle.dispatchRepo.assignments.get(offer.id)!.status = "COMPLETED";
    hSettle.dispatchRepo.assignments.get(offer.id)!.payoutStatus = "SCHEDULED";

    const deferredRes = await fetch(
      `${hSettle.baseUrl}/admin/payments/settlements/${offer.id}/settle`,
      { method: "POST", headers: { Authorization: `Bearer ${hSettle.adminToken}` } },
    );
    assert.equal(deferredRes.status, 200);
    const { settlement: deferred } = (await deferredRes.json()) as {
      settlement: DriverSettlementDto;
    };
    assert.equal(deferred.status, "DEFERRED");
    assert.equal(hSettle.dispatchRepo.assignments.get(offer.id)?.payoutStatus, "SCHEDULED");

    // Non-admin blocked from reconciliation
    const forbidRecon = await fetch(`${hSettle.baseUrl}/admin/payments/reconciliation`, {
      headers: { Authorization: `Bearer ${sBooking.p1.token}` },
    });
    assert.equal(forbidRecon.status, 403);

    // Route enabled with approved linked account: gateway failure -> FAILED, retry -> SETTLED
    const hRoute = await setupHarness({ routeEnabled: true, allowMockRouteSettlement: true });
    const rBooking = await hRoute.makeAcceptedAwaitingPaymentBooking();
    await hRoute.payAndVerify(rBooking.p1.token, rBooking.booking.id, "pay_rt1");
    await hRoute.payAndVerify(rBooking.p2.token, rBooking.booking.id, "pay_rt2");
    await hRoute.makeDriver("rtok", true);
    const rDisp = await fetch(`${hRoute.baseUrl}/admin/dispatch/${rBooking.booking.id}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${hRoute.adminToken}` },
    });
    const { offer: rOffer } = (await rDisp.json()) as { offer: DriverAssignmentDto };
    hRoute.bookingsRepo.bookings.get(rBooking.booking.id)!.status = "COMPLETED";
    hRoute.dispatchRepo.assignments.get(rOffer.id)!.status = "COMPLETED";
    hRoute.dispatchRepo.assignments.get(rOffer.id)!.payoutStatus = "SCHEDULED";

    hRoute.gateway.nextTransferFailure = "Linked account temporarily frozen";
    const failSettleRes = await fetch(
      `${hRoute.baseUrl}/admin/payments/settlements/${rOffer.id}/settle`,
      { method: "POST", headers: { Authorization: `Bearer ${hRoute.adminToken}` } },
    );
    assert.equal(failSettleRes.status, 200);
    assert.equal(
      ((await failSettleRes.json()) as { settlement: DriverSettlementDto }).settlement.status,
      "FAILED",
    );
    assert.equal(hRoute.dispatchRepo.assignments.get(rOffer.id)?.payoutStatus, "SCHEDULED");

    const okSettleRes = await fetch(
      `${hRoute.baseUrl}/admin/payments/settlements/${rOffer.id}/settle`,
      { method: "POST", headers: { Authorization: `Bearer ${hRoute.adminToken}` } },
    );
    assert.equal(okSettleRes.status, 200);
    const { settlement: settled } = (await okSettleRes.json()) as {
      settlement: DriverSettlementDto;
    };
    assert.equal(settled.status, "SETTLED");
    assert.ok(settled.razorpayTransferId);
    assert.equal(hRoute.dispatchRepo.assignments.get(rOffer.id)?.payoutStatus, "SETTLED");

    const reconRes = await fetch(`${hRoute.baseUrl}/admin/payments/reconciliation`, {
      headers: { Authorization: `Bearer ${hRoute.adminToken}` },
    });
    assert.equal(reconRes.status, 200);
    const recon = (await reconRes.json()) as AdminPaymentReconciliationDto;
    assert.equal(recon.summary.capturedPaymentCount, 2);
    assert.equal(
      recon.summary.totalPlatformCommissionPaise + recon.summary.totalDriverEarningsPaise,
      recon.summary.totalGrossCapturedPaise,
    );
    assert.equal(recon.summary.totalSettledDriverPayoutsPaise, settled.driverPayoutPaise);
    assert.equal(recon.summary.discrepancyCount, 0);
    // Avoid unused warning
    assert.ok(drv.profileId);
  });

  it("runs complete Razorpay Standard Checkout Test Mode (sandbox) lifecycle via RazorpayHttpGateway", async () => {
    const testKeyId = "rzp_test_SandboxKey001";
    const testSecret = "sandbox_key_secret_test_only";
    const testWebhookSecret = "sandbox_webhook_secret_test_only";

    const env = loadEnv({
      NODE_ENV: "test",
      AUTH_PROVIDER_MODE: "mock",
      MAPS_PROVIDER_MODE: "mock",
      FLIGHT_PROVIDER_MODE: "mock",
      PAYMENT_PROVIDER_MODE: "sandbox",
      RAZORPAY_KEY_ID: testKeyId,
      RAZORPAY_KEY_SECRET: testSecret,
      RAZORPAY_WEBHOOK_SECRET: testWebhookSecret,
      WEBHOOK_REPLAY_TOLERANCE_SECONDS: "900",
    });

    const recordedCalls: Array<{ url: string; method: string; auth: string; body?: unknown }> = [];
    const gwOrders = new Map<string, { id: string; amount: number; currency: string; status: string }>();
    const gwPayments = new Map<
      string,
      {
        id: string;
        order_id: string;
        amount: number;
        currency: string;
        status: string;
        method: string;
        vpa?: string;
        bank?: string;
        card?: { network: string; last4: string };
        error_code?: string;
        error_description?: string;
        created_at: number;
      }
    >();
    let orderSeq = 0;

    const fakeFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const method = init?.method ?? "GET";
      const headers = new Headers(init?.headers);
      const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
      recordedCalls.push({ url, method, auth: headers.get("authorization") ?? "", body });

      if (url === "https://api.razorpay.com/v1/orders" && method === "POST") {
        orderSeq += 1;
        const id = `order_test_00${orderSeq}`;
        const order = { id, amount: body.amount, currency: body.currency, status: "created" };
        gwOrders.set(id, order);
        return new Response(JSON.stringify(order), { status: 200 });
      }
      const orderPaymentsMatch = url.match(/\/v1\/orders\/([^/]+)\/payments$/);
      if (orderPaymentsMatch && method === "GET") {
        const oid = decodeURIComponent(orderPaymentsMatch[1]!);
        const items = [...gwPayments.values()].filter((p) => p.order_id === oid);
        return new Response(JSON.stringify({ items }), { status: 200 });
      }
      const paymentMatch = url.match(/\/v1\/payments\/([^/]+)$/);
      if (paymentMatch && method === "GET") {
        const pid = decodeURIComponent(paymentMatch[1]!);
        const p = gwPayments.get(pid);
        if (!p) return new Response(JSON.stringify({ error: { description: "Not found" } }), { status: 404 });
        return new Response(JSON.stringify(p), { status: 200 });
      }
      return new Response(JSON.stringify({ error: { description: "Unexpected route" } }), { status: 500 });
    };

    const gateway = new RazorpayHttpGateway({
      mode: "sandbox",
      keyId: testKeyId,
      keySecret: testSecret,
      fetchImpl: fakeFetch,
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

    const app = createApp(env, {
      authRepository: authRepo,
      identityResolver: new MockAuthIdentityResolver(),
      tripsRepository: tripsRepo,
      matchingRepository: matchingRepo,
      bookingsRepository: bookingsRepo,
      dispatchRepository: dispatchRepo,
      paymentsRepository: paymentsRepo,
      paymentGateway: gateway,
      flightProvider: new MockFlightAdapter(),
      mapsProvider: new CorridorMapsAdapter(),
      apiUsageBudgetStore: new InMemoryApiUsageBudgetStore(),
    });
    const server = createServer(app);
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;

    const mkUser = async (id: string) => {
      const email = `${id}@sandbox.test`;
      const phone = `+9195${Math.floor(10000000 + Math.random() * 89999999)}`;
      const u = await authRepo.createPassengerUser({
        supabaseUserId: `mock:${id}`,
        email,
        phone,
        fullName: `Sandbox ${id}`,
        documentType: "PASSPORT",
        documentReference: `SB-${id}`,
      });
      const prof = [...authRepo.passengers.values()].find((p) => p.userId === u.id)!;
      prof.verification.status = "VERIFIED";
      prof.verification.reviewedAt = new Date();
      tripsRepo.profileByUserId.set(u.id, prof.id);
      return { token: `mock-auth:${id}:${email}`, profileId: prof.id };
    };

    const p1 = await mkUser("sb1");
    const p2 = await mkUser("sb2");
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
      allowCrossTerminal: false,
      maxCoPassengers: 3,
      travelProofStatus: "NOT_SUBMITTED",
      travelProofConsentAt: null,
      travelProofMethod: null,
      travelProofFlightHash: null,
    });

    const createBooking = await fetch(`${baseUrl}/passenger/bookings`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${p1.token}` },
      body: JSON.stringify({ tripId: t1.id, candidateTripIds: [t2.id], departureMode: "DEPART_IMMEDIATELY" }),
    });
    const { booking } = (await createBooking.json()) as { booking: RideBookingDto };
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
    bookingsRepo.bookings.get(booking.id)!.status = "AWAITING_PAYMENT";

    // 1. Create order -> calls api.razorpay.com/v1/orders with Basic Auth and exposes UPI/Card/NetBanking
    const o1Res = await fetch(`${baseUrl}/payments/orders`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${p1.token}` },
      body: JSON.stringify({ bookingId: booking.id }),
    });
    assert.equal(o1Res.status, 201);
    const o1 = (await o1Res.json()) as CreatePaymentOrderResponseDto;
    assert.equal(o1.checkoutConfig.providerMode, "sandbox");
    assert.equal(o1.checkoutConfig.keyId, testKeyId);
    assert.deepEqual(o1.checkoutConfig.enabledMethods, ["upi", "card", "netbanking"]);
    assert.ok(recordedCalls[0]!.auth.startsWith("Basic "));
    assert.equal((recordedCalls[0]!.body as { currency: string }).currency, "INR");

    // 2. Dismiss/cancel checkout -> marks CANCELLED, then retry creates a fresh order
    const cancelRes = await fetch(`${baseUrl}/payments/orders/${o1.payment.razorpayOrderId}/cancel`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${p1.token}` },
      body: JSON.stringify({ reason: "User dismissed checkout modal" }),
    });
    assert.equal(cancelRes.status, 200);
    assert.equal(((await cancelRes.json()) as { payment: { status: string } }).payment.status, "CANCELLED");

    const retryOrderRes = await fetch(`${baseUrl}/payments/orders`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${p1.token}` },
      body: JSON.stringify({ bookingId: booking.id }),
    });
    assert.equal(retryOrderRes.status, 201);
    const retryOrder = (await retryOrderRes.json()) as CreatePaymentOrderResponseDto;
    assert.notEqual(retryOrder.payment.razorpayOrderId, o1.payment.razorpayOrderId);

    // 3. Pending (authorized) card payment -> sync sees AUTHORIZED with masked card hint -> captured via sync
    gwPayments.set("pay_sb_card_1", {
      id: "pay_sb_card_1",
      order_id: retryOrder.payment.razorpayOrderId,
      amount: retryOrder.payment.amountPaise,
      currency: "INR",
      status: "authorized",
      method: "card",
      card: { network: "Visa", last4: "1111" },
      created_at: Math.floor(Date.now() / 1000),
    });
    const authSig = computeRazorpayCheckoutSignature(
      retryOrder.payment.razorpayOrderId,
      "pay_sb_card_1",
      testSecret,
    );
    const verifyAuth = await fetch(`${baseUrl}/payments/verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${p1.token}` },
      body: JSON.stringify({
        razorpayOrderId: retryOrder.payment.razorpayOrderId,
        razorpayPaymentId: "pay_sb_card_1",
        razorpaySignature: authSig,
      }),
    });
    assert.equal(verifyAuth.status, 200);
    const authBody = (await verifyAuth.json()) as {
      payment: { status: string; paymentMethodHint: string };
      bookingConfirmed: boolean;
    };
    assert.equal(authBody.payment.status, "AUTHORIZED");
    assert.equal(authBody.payment.paymentMethodHint, "Visa •••• 1111");
    assert.equal(authBody.bookingConfirmed, false);

    gwPayments.get("pay_sb_card_1")!.status = "captured";
    const syncCap = await fetch(`${baseUrl}/payments/${retryOrder.payment.id}/sync`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${p1.token}` },
      body: JSON.stringify({}),
    });
    assert.equal(syncCap.status, 200);
    assert.equal(((await syncCap.json()) as { payment: { status: string } }).payment.status, "CAPTURED");

    // 4. P2 fails first via sync, then netbanking payment captures via signed webhook -> CONFIRMED
    const p2OrderRes = await fetch(`${baseUrl}/payments/orders`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${p2.token}` },
      body: JSON.stringify({ bookingId: booking.id }),
    });
    const p2Order = (await p2OrderRes.json()) as CreatePaymentOrderResponseDto;

    gwPayments.set("pay_sb_nb_fail", {
      id: "pay_sb_nb_fail",
      order_id: p2Order.payment.razorpayOrderId,
      amount: p2Order.payment.amountPaise,
      currency: "INR",
      status: "failed",
      method: "netbanking",
      bank: "HDFC",
      error_code: "BAD_REQUEST_ERROR",
      error_description: "Bank authentication timed out",
      created_at: Math.floor(Date.now() / 1000),
    });
    const syncFail = await fetch(`${baseUrl}/payments/${p2Order.payment.id}/sync`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${p2.token}` },
      body: JSON.stringify({ razorpayPaymentId: "pay_sb_nb_fail" }),
    });
    assert.equal(syncFail.status, 200);
    const syncFailBody = (await syncFail.json()) as {
      payment: { status: string; failureCode: string };
    };
    assert.equal(syncFailBody.payment.status, "FAILED");
    assert.equal(bookingsRepo.bookings.get(booking.id)?.status, "AWAITING_PAYMENT");

    // Successful Net Banking capture arrives via signed webhook
    gwPayments.set("pay_sb_nb_ok", {
      id: "pay_sb_nb_ok",
      order_id: p2Order.payment.razorpayOrderId,
      amount: p2Order.payment.amountPaise,
      currency: "INR",
      status: "captured",
      method: "netbanking",
      bank: "HDFC",
      created_at: Math.floor(Date.now() / 1000),
    });
    const whBody = JSON.stringify({
      event: "payment.captured",
      created_at: Math.floor(Date.now() / 1000),
      payload: {
        payment: {
          entity: {
            id: "pay_sb_nb_ok",
            order_id: p2Order.payment.razorpayOrderId,
          },
        },
      },
    });
    const whSig = computeRazorpayWebhookSignature(whBody, testWebhookSecret);
    const whRes = await fetch(`${baseUrl}/payments/webhooks/razorpay`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-razorpay-signature": whSig,
        "x-razorpay-event-id": "evt_sb_cap_001",
      },
      body: whBody,
    });
    assert.equal(whRes.status, 200);
    assert.equal(bookingsRepo.bookings.get(booking.id)?.status, "CONFIRMED");
    assert.equal(paymentsRepo.payments.get(p2Order.payment.id)?.paymentMethodHint, "HDFC");

    // Duplicate webhook event rejected idempotently
    const whDup = await fetch(`${baseUrl}/payments/webhooks/razorpay`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-razorpay-signature": whSig,
        "x-razorpay-event-id": "evt_sb_cap_001",
      },
      body: whBody,
    });
    assert.equal(whDup.status, 200);
    assert.equal(((await whDup.json()) as { duplicate?: boolean }).duplicate, true);
  });

  it("cancels stale mock orders instead of reusing them in sandbox mode and surfaces 401 as PAYMENT_CONFIGURATION_ERROR", async () => {
    const testKeyId = "rzp_test_SandboxGuard01";
    const testSecret = "sandbox_guard_secret_only";
    const env = loadEnv({
      NODE_ENV: "test",
      AUTH_PROVIDER_MODE: "mock",
      MAPS_PROVIDER_MODE: "mock",
      FLIGHT_PROVIDER_MODE: "mock",
      PAYMENT_PROVIDER_MODE: "sandbox",
      RAZORPAY_KEY_ID: testKeyId,
      RAZORPAY_KEY_SECRET: testSecret,
    });

    // 1. Gateway maps HTTP 401 to 503 PAYMENT_CONFIGURATION_ERROR without leaking auth headers
    const unauthorizedGateway = new RazorpayHttpGateway({
      mode: "sandbox",
      keyId: testKeyId,
      keySecret: testSecret,
      fetchImpl: async () =>
        new Response(JSON.stringify({ error: { description: "Authentication failed" } }), {
          status: 401,
        }),
    });
    await assert.rejects(
      () =>
        unauthorizedGateway.createOrder({
          amountPaise: 58000,
          receipt: "rcpt_401",
          notes: {},
        }),
      (err: unknown) =>
        typeof err === "object" &&
        err !== null &&
        (err as { statusCode?: number }).statusCode === 503 &&
        (err as { code?: string }).code === "PAYMENT_CONFIGURATION_ERROR" &&
        !(err as { message?: string }).message?.includes(testSecret),
    );

    // 2. Stale mock CREATED order is superseded & never reused or verified in sandbox mode
    const sandboxGateway = new RazorpayHttpGateway({
      mode: "sandbox",
      keyId: testKeyId,
      keySecret: testSecret,
      fetchImpl: async (_input, init) => {
        const body = typeof init?.body === "string" ? JSON.parse(init.body) : {};
        return new Response(
          JSON.stringify({
            id: "order_test_fresh_01",
            amount: body.amount,
            currency: "INR",
            status: "created",
          }),
          { status: 200 },
        );
      },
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

    const app = createApp(env, {
      authRepository: authRepo,
      identityResolver: new MockAuthIdentityResolver(),
      tripsRepository: tripsRepo,
      matchingRepository: matchingRepo,
      bookingsRepository: bookingsRepo,
      dispatchRepository: dispatchRepo,
      paymentsRepository: paymentsRepo,
      paymentGateway: sandboxGateway,
      flightProvider: new MockFlightAdapter(),
      mapsProvider: new CorridorMapsAdapter(),
      apiUsageBudgetStore: new InMemoryApiUsageBudgetStore(),
    });
    const server = createServer(app);
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;

    const mkUser = async (id: string) => {
      const email = `${id}@modeguard.test`;
      const phone = `+9196${Math.floor(10000000 + Math.random() * 89999999)}`;
      const u = await authRepo.createPassengerUser({
        supabaseUserId: `mock:${id}`,
        email,
        phone,
        fullName: `Guard ${id}`,
        documentType: "PASSPORT",
        documentReference: `MG-${id}`,
      });
      const prof = [...authRepo.passengers.values()].find((p) => p.userId === u.id)!;
      prof.verification.status = "VERIFIED";
      prof.verification.reviewedAt = new Date();
      tripsRepo.profileByUserId.set(u.id, prof.id);
      return { token: `mock-auth:${id}:${email}`, profileId: prof.id };
    };

    const p1 = await mkUser("mg1");
    const p2 = await mkUser("mg2");
    const start = new Date(Date.now() + 10 * 60_000);
    const t1 = await tripsRepo.createTrip(p1.profileId, {
      airportCode: "BOM",
      terminalCode: "T2",
      flightNumber: "AI301",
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
      flightNumber: "6E302",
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
      allowCrossTerminal: false,
      maxCoPassengers: 3,
      travelProofStatus: "NOT_SUBMITTED",
      travelProofConsentAt: null,
      travelProofMethod: null,
      travelProofFlightHash: null,
    });

    const createBooking = await fetch(`${baseUrl}/passenger/bookings`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${p1.token}` },
      body: JSON.stringify({ tripId: t1.id, candidateTripIds: [t2.id], departureMode: "DEPART_IMMEDIATELY" }),
    });
    const { booking } = (await createBooking.json()) as { booking: RideBookingDto };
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

    const bookingRow = bookingsRepo.bookings.get(booking.id)!;
    const p1Member = bookingRow.members.find((m) => m.passengerProfileId === p1.profileId)!;

    // Seed stale mock CREATED order for p1
    const staleMockPayment = await paymentsRepo.createPassengerPayment({
      rideBookingId: booking.id,
      bookingMemberId: p1Member.id,
      passengerProfileId: p1.profileId,
      quoteVersion: 1,
      providerMode: "mock",
      amountPaise: p1Member.totalFarePaise,
      platformCommissionPaise: 1000,
      driverPayoutSharePaise: p1Member.totalFarePaise - 1000,
      razorpayOrderId: "order_mock_stale_001",
      expiresAt: new Date(Date.now() + 10 * 60_000),
    });

    // Attempting to verify the stale mock order in sandbox mode fails with 409 PAYMENT_MODE_MISMATCH
    bookingRow.status = "AWAITING_PAYMENT";
    const badVerify = await fetch(`${baseUrl}/payments/verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${p1.token}` },
      body: JSON.stringify({
        razorpayOrderId: "order_mock_stale_001",
        razorpayPaymentId: "pay_fake_001",
        razorpaySignature: computeRazorpayCheckoutSignature("order_mock_stale_001", "pay_fake_001", testSecret),
      }),
    });
    assert.equal(badVerify.status, 409);
    assert.equal(((await badVerify.json()) as { error: { code: string } }).error.code, "PAYMENT_MODE_MISMATCH");

    // Requesting an order cancels the stale mock order and creates a fresh sandbox order
    const freshOrderRes = await fetch(`${baseUrl}/payments/orders`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${p1.token}` },
      body: JSON.stringify({ bookingId: booking.id }),
    });
    assert.equal(freshOrderRes.status, 201);
    const freshOrder = (await freshOrderRes.json()) as CreatePaymentOrderResponseDto;
    assert.equal(freshOrder.reusedExistingOrder, false);
    assert.equal(freshOrder.checkoutConfig.providerMode, "sandbox");
    assert.equal(freshOrder.payment.razorpayOrderId, "order_test_fresh_01");
    assert.equal(paymentsRepo.payments.get(staleMockPayment.id)?.status, "CANCELLED");
  });
});
