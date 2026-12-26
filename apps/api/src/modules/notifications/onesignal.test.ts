import assert from "node:assert/strict";
import crypto from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, it } from "node:test";
import type {
  OneSignalIdentityDto,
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
import { InMemoryPaymentsRepository } from "../payments/payments.repository.js";
import { MockPaymentGateway } from "../payments/razorpay.adapter.js";
import { InMemoryRideBookingsRepository } from "../rides/bookings.repository.js";
import { MockMapsAdapter, type CoordinatePoint } from "../routing/maps.adapter.js";
import { InMemorySafetyRepository } from "../safety/safety.repository.js";
import { InMemoryTripsRepository } from "../trips/trips.repository.js";
import {
  createPushProvider,
  deriveUuidFromKey,
  InMemoryNotificationsRepository,
  NotificationsService,
  OneSignalPushProvider,
  signOneSignalIdentityJwt,
  type PushDeliveryResult,
  type PushProvider,
} from "./notifications.service.js";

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

const FUTURE_DATE = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);

class DelayedFlightAdapter extends MockFlightAdapter {
  public override async lookupFlight(params: {
    airportCode: "BOM";
    flightNumber: string;
    arrivalDate: string;
    forceRefresh?: boolean;
  }) {
    const base = await super.lookupFlight(params);
    return {
      ...base,
      available: true,
      flightStatus: "DELAYED" as const,
      delayMinutes: 45,
      estimatedArrivalAt: new Date(`${FUTURE_DATE}T11:45:00.000Z`).toISOString(),
    };
  }
}

class RecordingLivePushProvider implements PushProvider {
  public readonly mode = "live" as const;
  public readonly providerName = "ONESIGNAL" as const;
  public readonly calls: Array<{
    externalUserIds: string[];
    title: string;
    body: string;
    data?: Record<string, string>;
    url?: string;
    idempotencyKey?: string;
  }> = [];

  public async sendToTokens(): Promise<PushDeliveryResult> {
    return { delivered: false, status: "NO_TOKENS" };
  }

  public async sendToExternalUsers(params: {
    externalUserIds: string[];
    title: string;
    body: string;
    data?: Record<string, string>;
    url?: string;
    idempotencyKey?: string;
  }): Promise<PushDeliveryResult> {
    this.calls.push(params);
    return { delivered: true, status: "SENT", providerMessageId: `msg_${this.calls.length}` };
  }
}

function makeEnv(overrides: Record<string, string | undefined> = {}) {
  return loadEnv({
    NODE_ENV: "test",
    AUTH_PROVIDER_MODE: "mock",
    MAPS_PROVIDER_MODE: "mock",
    FLIGHT_PROVIDER_MODE: "mock",
    PAYMENT_PROVIDER_MODE: "mock",
    RAZORPAY_KEY_ID: "rzp_test_mock",
    RAZORPAY_KEY_SECRET: "test_key_secret_123456",
    RAZORPAY_WEBHOOK_SECRET: "test_webhook_secret_123456",
    PROVISIONED_ADMIN_EMAILS: "admin-os@example.com",
    ...overrides,
  });
}

describe("OneSignal Web Push Integration", () => {
  const servers: Server[] = [];

  afterEach(async () => {
    while (servers.length > 0) {
      const s = servers.pop()!;
      await new Promise<void>((resolve) => s.close(() => resolve()));
    }
  });

  async function startServer(envOverrides: Record<string, string | undefined> = {}) {
    const env = makeEnv(envOverrides);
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
    const notificationsRepo = new InMemoryNotificationsRepository();
    const pushProvider = new RecordingLivePushProvider();
    const resolver = new CustomTokenResolver();
    const paymentGateway = new MockPaymentGateway();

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
      pushProvider,
      realtimeHub: new RealtimeHub(),
      flightProvider: new DelayedFlightAdapter(),
      mapsProvider: new CorridorMapsAdapter(),
      apiUsageBudgetStore: new InMemoryApiUsageBudgetStore(),
      dbHealthCheck: async () => ({ connected: true, postgisVersion: "3.6" }),
    });

    const server = createServer(app);
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as AddressInfo).port;
    const baseUrl = `http://127.0.0.1:${port}/api/v1`;

    return {
      env,
      baseUrl,
      authRepo,
      tripsRepo,
      matchingRepo,
      bookingsRepo,
      notificationsRepo,
      pushProvider,
      resolver,
      paymentGateway,
    };
  }

  async function req(
    baseUrl: string,
    path: string,
    options: { method?: string; token?: string; body?: unknown } = {},
  ) {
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
  }

  it("sends official OneSignal REST payload with Key auth, external_id aliases, UUID idempotency_key, and no broadcast", async () => {
    let capturedUrl = "";
    let capturedInit: RequestInit | undefined;

    const fakeFetch = (async (input: string | URL | Request, init?: RequestInit) => {
      capturedUrl = String(input);
      capturedInit = init;
      return new Response(JSON.stringify({ id: "os-notif-1" }), { status: 200 });
    }) as typeof fetch;

    const provider = new OneSignalPushProvider("app-uuid-123", "os_v2_rest_secret", fakeFetch);
    const idempotencyKey = deriveUuidFromKey("payment_verified:pay_1:user_1");
    assert.match(
      idempotencyKey,
      /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );

    const result = await provider.sendToExternalUsers({
      externalUserIds: ["user_1", "user_1"],
      title: "Payment verified",
      body: "Your fare is verified.",
      url: "/passenger",
      data: { eventType: "PAYMENT_VERIFIED" },
      idempotencyKey,
    });

    assert.equal(result.delivered, true);
    assert.equal(result.status, "SENT");
    assert.equal(capturedUrl, "https://api.onesignal.com/notifications");
    const headers = capturedInit?.headers as Record<string, string>;
    assert.equal(headers.Authorization, "Key os_v2_rest_secret");

    const parsedBody = JSON.parse(String(capturedInit?.body)) as Record<string, unknown>;
    assert.equal(parsedBody.app_id, "app-uuid-123");
    assert.deepEqual(parsedBody.include_aliases, { external_id: ["user_1"] });
    assert.equal(parsedBody.target_channel, "push");
    assert.equal(parsedBody.idempotency_key, idempotencyKey);
    assert.equal(parsedBody.included_segments, undefined);
    assert.equal(parsedBody.url, "/passenger");
  });

  it("returns NO_RECIPIENTS without making any network call when recipient list is empty", async () => {
    let called = false;
    const provider = new OneSignalPushProvider("app-uuid-123", "secret", (async () => {
      called = true;
      return new Response("{}", { status: 200 });
    }) as typeof fetch);

    const result = await provider.sendToExternalUsers({
      externalUserIds: ["   ", ""],
      title: "Test",
      body: "Test",
    });

    assert.equal(called, false);
    assert.equal(result.delivered, false);
    assert.equal(result.status, "NO_RECIPIENTS");
  });

  it("deduplicates repeated notifications and handles HTTP 500 failures without crashing", async () => {
    const repo = new InMemoryNotificationsRepository();
    const push = new RecordingLivePushProvider();
    const service = new NotificationsService(repo, push, new RealtimeHub());

    const first = await service.notifyUsers({
      userIds: ["u_1"],
      eventType: "PAYMENT_VERIFIED",
      title: "Payment verified",
      body: "Captured",
      dedupeKey: "payment_verified:pay_42",
    });
    const second = await service.notifyUsers({
      userIds: ["u_1"],
      eventType: "PAYMENT_VERIFIED",
      title: "Payment verified",
      body: "Captured",
      dedupeKey: "payment_verified:pay_42",
    });

    assert.equal(first.length, 1);
    assert.equal(second.length, 0);
    assert.equal(push.calls.length, 1);

    const failingProvider = new OneSignalPushProvider(
      "app-uuid-123",
      "secret",
      (async () => new Response("server error", { status: 500 })) as typeof fetch,
    );
    const failService = new NotificationsService(repo, failingProvider, new RealtimeHub());
    const logs = await failService.notifyUsers({
      userIds: ["u_2"],
      eventType: "RIDE_REMINDER",
      title: "Reminder",
      body: "Head to T2",
      dedupeKey: "reminder:b_1",
    });

    assert.equal(logs.length, 1);
    assert.equal(logs[0]!.deliveryStatus, "DELIVERY_FAILED");
  });

  it("does not crash when OneSignal keys are missing and degrades to SKIPPED_UNCONFIGURED", async () => {
    const env = makeEnv({ NOTIFICATIONS_PROVIDER_MODE: "live" });
    assert.equal(env.NOTIFICATIONS_PROVIDER_MODE, "live");

    const provider = createPushProvider(env);
    assert.equal(provider.mode, "mock");
    const res = await provider.sendToTokens({ tokens: [], title: "T", body: "B" });
    assert.equal(res.delivered, false);
    assert.equal(res.status, "SKIPPED_UNCONFIGURED");

    const { baseUrl, resolver, authRepo } = await startServer();
    resolver.register("tok_unconf", {
      supabaseUserId: "clk_unconf",
      email: "unconf@example.com",
      phone: "+919820000101",
      fullName: "Unconf User",
      isMock: false,
    });
    await authRepo.createPassengerUser({
      supabaseUserId: "clk_unconf",
      email: "unconf@example.com",
      phone: "+919820000101",
      fullName: "Unconf User",
      documentType: "PASSPORT",
      documentReference: "OS-UNCONF-1",
    });

    const unauth = await req(baseUrl, "/notifications/onesignal/identity");
    assert.equal(unauth.status, 401);

    const identityRes = await req(baseUrl, "/notifications/onesignal/identity", {
      token: "tok_unconf",
    });
    assert.equal(identityRes.status, 200);
    const identity = identityRes.json as unknown as OneSignalIdentityDto;
    assert.equal(identity.enabled, false);
    assert.equal(identity.appId, null);
    assert.equal(identity.identityJwt, null);
  });

  it("returns verifiable HS256 Identity Verification JWT when enabled", async () => {
    const secret = "onesignal_identity_test_secret_123456";
    const { baseUrl, resolver, authRepo } = await startServer({
      ONESIGNAL_APP_ID: "11111111-2222-3333-4444-555555555555",
      ONESIGNAL_REST_API_KEY: "rest_test_key_123456",
      ONESIGNAL_IDENTITY_VERIFICATION_ENABLED: "true",
      ONESIGNAL_JWT_SECRET: secret,
    });
    resolver.register("tok_jwt", {
      supabaseUserId: "clk_jwt",
      email: "jwt@example.com",
      phone: "+919820000102",
      fullName: "JWT User",
      isMock: false,
    });
    const createdUser = await authRepo.createPassengerUser({
      supabaseUserId: "clk_jwt",
      email: "jwt@example.com",
      phone: "+919820000102",
      fullName: "JWT User",
      documentType: "PASSPORT",
      documentReference: "OS-JWT-2",
    });

    const res = await req(baseUrl, "/notifications/onesignal/identity", { token: "tok_jwt" });
    assert.equal(res.status, 200);
    const identity = res.json as unknown as OneSignalIdentityDto;
    assert.equal(identity.enabled, true);
    assert.equal(identity.externalId, createdUser.id);
    assert.equal(identity.identityVerificationEnabled, true);
    assert.ok(identity.identityJwt);

    const parts = identity.identityJwt!.split(".");
    assert.equal(parts.length, 3);
    const expectedSig = crypto
      .createHmac("sha256", secret)
      .update(`${parts[0]}.${parts[1]}`)
      .digest("base64url");
    assert.equal(parts[2], expectedSig);

    const payload = JSON.parse(Buffer.from(parts[1]!, "base64url").toString("utf8")) as {
      app_id: string;
      identity: { external_id: string };
    };
    assert.equal(payload.app_id, "11111111-2222-3333-4444-555555555555");
    assert.equal(payload.identity.external_id, createdUser.id);

    const directJwt = signOneSignalIdentityJwt(payload.app_id, createdUser.id, secret);
    assert.equal(directJwt.split(".").length, 3);
  });

  it("targets only authorized recipients for match, flight delay, payment verified, and admin ride reminder events", async () => {
    const ctx = await startServer({
      ONESIGNAL_APP_ID: "11111111-2222-3333-4444-555555555555",
      ONESIGNAL_REST_API_KEY: "rest_test_key_123456",
    });

    await ctx.authRepo.createAdminUser({
      supabaseUserId: "clk_admin_os",
      email: "admin-os@example.com",
      phone: "+919820000999",
      fullName: "Ops Admin",
    });
    ctx.resolver.register("tok_admin", {
      supabaseUserId: "clk_admin_os",
      email: "admin-os@example.com",
      phone: "+919820000999",
      fullName: "Ops Admin",
      isMock: false,
    });

    const createPassenger = async (suffix: string, token: string, phone: string) => {
      ctx.resolver.register(token, {
        supabaseUserId: `clk_p_${suffix}`,
        email: `p_${suffix}@example.com`,
        phone,
        fullName: `Passenger ${suffix}`,
        isMock: false,
      });
      const user = await ctx.authRepo.createPassengerUser({
        supabaseUserId: `clk_p_${suffix}`,
        email: `p_${suffix}@example.com`,
        phone,
        fullName: `Passenger ${suffix}`,
        documentType: "PASSPORT",
        documentReference: `OS-P-${suffix}`,
      });
      const prof = [...ctx.authRepo.passengers.values()].find((p) => p.userId === user.id)!;
      prof.verification.status = "VERIFIED";
      prof.verification.reviewedAt = new Date();
      ctx.tripsRepo.profileByUserId.set(user.id, prof.id);
      ctx.notificationsRepo.passengerUserIds.set(prof.id, user.id);
      return { userId: user.id, profileId: prof.id, token };
    };

    const p1 = await createPassenger("1", "tok_p1", "+919820001001");
    const p2 = await createPassenger("2", "tok_p2", "+919820001002");

    const createTrip = async (token: string, dest: string, lat: number, lng: number, flight: string) => {
      const res = await req(ctx.baseUrl, "/passenger/trips", {
        method: "POST",
        token,
        body: {
          airportCode: "BOM",
          terminalCode: "T2",
          flightNumber: flight,
          arrivalDate: FUTURE_DATE,
          arrivalTimeSource: "MANUAL",
          manualArrivalTime: `${FUTURE_DATE}T11:00:00.000Z`,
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
      assert.equal(res.status, 201);
      return (res.json.trip as { id: string }).id;
    };

    const t1 = await createTrip(p1.token, "Bandra West, Mumbai", 19.06, 72.83, "AI101");
    const t2 = await createTrip(p2.token, "Worli Sea Face, Mumbai", 19.018, 72.816, "AI101");

    // 1. Flight delay refresh targets ONLY p1 (trip owner)
    const flightRes = await req(ctx.baseUrl, `/passenger/trips/${t1}/refresh-flight`, {
      method: "POST",
      token: p1.token,
    });
    assert.equal(flightRes.status, 200);
    await new Promise((r) => setTimeout(r, 30));
    const flightLogs = ctx.notificationsRepo.logs.filter((l) => l.eventType === "FLIGHT_DELAY");
    assert.equal(flightLogs.length, 1);
    assert.equal(flightLogs[0]!.userId, p1.userId);

    // 2. Match confirmation targets BOTH p1 and p2 (never admin)
    const matchRes = await req(ctx.baseUrl, "/passenger/matches/confirm", {
      method: "POST",
      token: p1.token,
      body: { tripId: t1, candidateTripIds: [t2] },
    });
    assert.equal(matchRes.status, 201);
    await new Promise((r) => setTimeout(r, 30));
    const matchLogs = ctx.notificationsRepo.logs.filter((l) => l.eventType === "MATCH_FOUND");
    assert.deepEqual(
      new Set(matchLogs.map((l) => l.userId)),
      new Set([p1.userId, p2.userId]),
    );

    // Cancel match group so booking can reserve the same trips
    const matchGroupId = (matchRes.json.matchGroup as { id: string }).id;
    await req(ctx.baseUrl, `/passenger/matches/${matchGroupId}/cancel`, {
      method: "POST",
      token: p1.token,
    });

    // 3. Create shared booking, accept both, verify payment -> PAYMENT_VERIFIED targets ONLY payer
    const bookingRes = await req(ctx.baseUrl, "/passenger/bookings", {
      method: "POST",
      token: p1.token,
      body: { tripId: t1, candidateTripIds: [t2], departureMode: "DEPART_IMMEDIATELY" },
    });
    assert.equal(bookingRes.status, 201);
    const booking = bookingRes.json.booking as { id: string; quoteVersion: number };
    await req(ctx.baseUrl, `/passenger/bookings/${booking.id}/respond`, {
      method: "POST",
      token: p1.token,
      body: { action: "ACCEPT", expectedQuoteVersion: booking.quoteVersion },
    });
    await req(ctx.baseUrl, `/passenger/bookings/${booking.id}/respond`, {
      method: "POST",
      token: p2.token,
      body: { action: "ACCEPT", expectedQuoteVersion: booking.quoteVersion },
    });
    // Mark passenger dropped off on COMPLETED ride so post-ride UPI payment is eligible
    const bRow = ctx.bookingsRepo.bookings.get(booking.id)!;
    bRow.status = "COMPLETED";
    bRow.members[0]!.droppedOffAt = new Date();
    bRow.members[0]!.paymentStatus = "AWAITING_PAYMENT";

    const orderRes = await req(ctx.baseUrl, "/payments/orders", {
      method: "POST",
      token: p1.token,
      body: { bookingId: booking.id },
    });
    assert.equal(orderRes.status, 201);
    const orderId = (orderRes.json.payment as { razorpayOrderId: string }).razorpayOrderId;
    const payId = `pay_${crypto.randomBytes(4).toString("hex")}`;
    const orderAmount = (orderRes.json.payment as { amountPaise: number }).amountPaise;
    ctx.paymentGateway.seedPayment({
      paymentId: payId,
      orderId,
      amountPaise: orderAmount,
      currency: "INR",
      status: "captured",
      method: "upi",
      methodHint: "te***@okaxis",
      errorCode: null,
      errorDescription: null,
    });
    const sig = crypto
      .createHmac("sha256", "test_key_secret_123456")
      .update(`${orderId}|${payId}`)
      .digest("hex");

    const verifyRes = await req(ctx.baseUrl, "/payments/verify", {
      method: "POST",
      token: p1.token,
      body: { razorpayOrderId: orderId, razorpayPaymentId: payId, razorpaySignature: sig },
    });
    assert.equal(verifyRes.status, 200);
    await new Promise((r) => setTimeout(r, 40));

    const paymentLogs = ctx.notificationsRepo.logs.filter((l) => l.eventType === "PAYMENT_VERIFIED");
    assert.equal(paymentLogs.length, 1);
    assert.equal(paymentLogs[0]!.userId, p1.userId);

    // 4. Admin ride reminder targets booking participants only
    const reminderRes = await req(ctx.baseUrl, `/admin/notifications/ride-reminders/${booking.id}`, {
      method: "POST",
      token: "tok_admin",
    });
    assert.equal(reminderRes.status, 200);
    const reminderLogs = ctx.notificationsRepo.logs.filter((l) => l.eventType === "RIDE_REMINDER");
    assert.deepEqual(
      new Set(reminderLogs.map((l) => l.userId)),
      new Set([p1.userId, p2.userId]),
    );
  });
});
