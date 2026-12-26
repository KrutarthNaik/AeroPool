import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, it } from "node:test";
import {
  AEROSHIELD_CODE_OF_CONDUCT_VERSION,
  type AdminPaymentReconciliationDto,
  type CreatePaymentOrderResponseDto,
  type DriverAssignmentDto,
  type DriverDispatchConsoleDto,
  type PaymentReceiptDto,
  type RideBookingDto,
  type RouteMatrixResponseDto,
} from "@aeropool/shared";
import { createApp } from "../../app.js";
import { loadEnv } from "../../config/env.js";
import { InMemoryAeroShieldRepository } from "../aeroshield/aeroshield.repository.js";
import { InMemoryAuthRepository } from "../auth/auth.repository.js";
import { MockAuthIdentityResolver } from "../auth/supabase-verifier.js";
import { InMemoryDriverDispatchRepository } from "../driver/dispatch.repository.js";
import { MockFlightAdapter } from "../flights/aviationstack.adapter.js";
import { InMemoryApiUsageBudgetStore } from "../flights/usage-budget.js";
import { InMemoryMatchingRepository } from "../matching/matching.repository.js";
import { InMemoryRideBookingsRepository } from "../rides/bookings.repository.js";
import { MockMapsAdapter, type CoordinatePoint } from "../routing/maps.adapter.js";
import { InMemorySafetyRepository } from "../safety/safety.repository.js";
import { InMemoryTripsRepository } from "../trips/trips.repository.js";
import { InMemoryPaymentsRepository } from "./payments.repository.js";
import {
  computeRazorpayCheckoutSignature,
  MockPaymentGateway,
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

const KEY_SECRET = "postride_rzp_secret_123456";
const WEBHOOK_SECRET = "postride_rzp_webhook_654321";

describe("@aeropool/api post-ride UPI & Cash payments, commission ledger & safety invariants", () => {
  const servers: Server[] = [];

  afterEach(async () => {
    while (servers.length > 0) {
      const s = servers.pop();
      if (s) await new Promise<void>((r) => s.close(() => r()));
    }
  });

  async function setup(commissionBps = 2000) {
    const env = loadEnv({
      NODE_ENV: "test",
      AUTH_PROVIDER_MODE: "mock",
      MAPS_PROVIDER_MODE: "mock",
      FLIGHT_PROVIDER_MODE: "mock",
      PAYMENT_PROVIDER_MODE: "mock",
      PLATFORM_COMMISSION_BPS: String(commissionBps),
      RAZORPAY_KEY_SECRET: KEY_SECRET,
      RAZORPAY_WEBHOOK_SECRET: WEBHOOK_SECRET,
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
    const aeroShieldRepo = new InMemoryAeroShieldRepository(
      authRepo,
      tripsRepo,
      bookingsRepo,
      dispatchRepo,
    );
    const paymentGateway = new MockPaymentGateway();

    const app = createApp(env, {
      authRepository: authRepo,
      identityResolver: new MockAuthIdentityResolver(),
      tripsRepository: tripsRepo,
      matchingRepository: matchingRepo,
      bookingsRepository: bookingsRepo,
      dispatchRepository: dispatchRepo,
      paymentsRepository: paymentsRepo,
      paymentGateway,
      safetyRepository: safetyRepo,
      aeroShieldRepository: aeroShieldRepo,
      flightProvider: new MockFlightAdapter(),
      mapsProvider: new CorridorMapsAdapter(),
      apiUsageBudgetStore: new InMemoryApiUsageBudgetStore(),
    });
    const server = createServer(app);
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;

    const admin = await authRepo.createAdminUser({
      supabaseUserId: "mock:pr_admin",
      email: "admin@postride.test",
      fullName: "Admin Tester",
    });
    const adminToken = "mock-auth:pr_admin:admin@postride.test";

    const mkPassenger = async (id: string) => {
      const email = `${id}@postride.test`;
      const phone = `+9198${Math.floor(10000000 + Math.random() * 89999999)}`;
      const u = await authRepo.createPassengerUser({
        supabaseUserId: `mock:${id}`,
        email,
        phone,
        fullName: `Passenger ${id}`,
        documentType: "PASSPORT",
        documentReference: `PR-${id}`,
      });
      u.codeOfConductVersion = AEROSHIELD_CODE_OF_CONDUCT_VERSION;
      const prof = [...authRepo.passengers.values()].find((p) => p.userId === u.id)!;
      prof.verification.status = "VERIFIED";
      prof.verification.reviewedAt = new Date();
      tripsRepo.profileByUserId.set(u.id, prof.id);
      return { user: u, profileId: prof.id, token: `mock-auth:${id}:${email}` };
    };

    const mkDriver = async (id: string) => {
      const email = `${id}@postride.test`;
      const phone = `+9197${Math.floor(10000000 + Math.random() * 89999999)}`;
      const u = await authRepo.createDriverUser({
        supabaseUserId: `mock:${id}`,
        email,
        phone,
        fullName: `Driver ${id}`,
        vehicleCategory: "SEDAN",
        vehicleMakeModel: "Honda City",
        vehiclePlateNumber: `MH02PR${Math.floor(1000 + Math.random() * 8999)}`,
        seatCapacity: 3,
        luggageCapacity: 4,
        licenseNumber: `DL-${id}`,
        licenseExpiryDate: new Date(Date.now() + 365 * 86_400_000),
        rcNumber: `RC-${id}`,
      });
      u.codeOfConductVersion = AEROSHIELD_CODE_OF_CONDUCT_VERSION;
      const d = [...authRepo.drivers.values()].find((x) => x.userId === u.id)!;
      d.verification.status = "VERIFIED";
      d.verification.reviewedAt = new Date();
      d.availabilityStatus = "ONLINE";
      d.preferredTerminal = "T2";
      d.currentLatitude = 19.0974;
      d.currentLongitude = 72.8745;
      d.lastLocationAt = new Date();
      return { user: u, profileId: d.id, token: `mock-auth:${id}:${email}` };
    };

    const makeTrip = (profileId: string, addr: string, lat: number, lng: number, dist: number) => {
      const start = new Date(Date.now() + 10 * 60_000);
      return tripsRepo.createTrip(profileId, {
        airportCode: "BOM",
        terminalCode: "T2",
        flightNumber: "AI701",
        arrivalDate: "2026-12-26",
        flightStatus: "SCHEDULED",
        flightProviderMode: "mock",
        arrivalTimeSource: "MANUAL",
        scheduledArrivalAt: new Date(start.getTime() - 30 * 60_000),
        estimatedArrivalAt: new Date(start.getTime() - 30 * 60_000),
        delayMinutes: 0,
        destinationPlaceId: null,
        destinationAddress: addr,
        destinationLatitude: lat,
        destinationLongitude: lng,
        routeDistanceMeters: dist,
        routeDurationSeconds: Math.round(dist / 7),
        routeSummary: addr,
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
    };

    const createAndStartRide = async (p1: { profileId: string; token: string }, p2: { profileId: string; token: string }, drv: { token: string }) => {
      const t1 = await makeTrip(p1.profileId, "Bandra West, Mumbai", 19.06, 72.83, 8500);
      const t2 = await makeTrip(p2.profileId, "Worli, Mumbai", 19.018, 72.816, 13500);

      const createRes = await fetch(`${baseUrl}/passenger/bookings`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${p1.token}` },
        body: JSON.stringify({
          tripId: t1.id,
          candidateTripIds: [t2.id],
          departureMode: "DEPART_IMMEDIATELY",
          preferredPaymentMethod: "UPI",
        }),
      });
      assert.equal(createRes.status, 201);
      const { booking } = (await createRes.json()) as { booking: RideBookingDto };
      assert.equal(booking.platformCommissionBps, commissionBps);

      // Both confirm booking WITHOUT advance payment -> directly CONFIRMED
      const r1 = await fetch(`${baseUrl}/passenger/bookings/${booking.id}/respond`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${p1.token}` },
        body: JSON.stringify({ action: "ACCEPT", expectedQuoteVersion: 1, preferredPaymentMethod: "UPI" }),
      });
      assert.equal(r1.status, 200);
      assert.equal(((await r1.json()) as { booking: RideBookingDto }).booking.status, "AWAITING_ACCEPTANCE");

      const r2 = await fetch(`${baseUrl}/passenger/bookings/${booking.id}/respond`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${p2.token}` },
        body: JSON.stringify({ action: "ACCEPT", expectedQuoteVersion: 1, preferredPaymentMethod: "CASH" }),
      });
      assert.equal(r2.status, 200);
      const confirmed = ((await r2.json()) as { booking: RideBookingDto }).booking;
      assert.equal(confirmed.status, "CONFIRMED");

      // Dispatch + accept + pickup + boarding OTP verification + start WITHOUT advance payment
      const disp = await fetch(`${baseUrl}/admin/dispatch/${booking.id}`, {
        method: "POST",
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      const { offer } = (await disp.json()) as { offer: DriverAssignmentDto };
      assert.ok(offer);

      await fetch(`${baseUrl}/driver/assignments/${offer.id}/respond`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${drv.token}` },
        body: JSON.stringify({ action: "ACCEPT" }),
      });
      await fetch(`${baseUrl}/driver/assignments/${offer.id}/pickup`, {
        method: "POST",
        headers: { Authorization: `Bearer ${drv.token}` },
      });

      const bRow = bookingsRepo.bookings.get(booking.id)!;
      for (const m of bRow.members) {
        const otpRes = await fetch(`${baseUrl}/driver/assignments/${offer.id}/verify-otp`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${drv.token}` },
          body: JSON.stringify({ bookingMemberId: m.id, otp: m.boardingOtpCode }),
        });
        assert.equal(otpRes.status, 200);
      }

      const startRes = await fetch(`${baseUrl}/driver/assignments/${offer.id}/start`, {
        method: "POST",
        headers: { Authorization: `Bearer ${drv.token}` },
      });
      assert.equal(startRes.status, 200);

      return { booking: bRow, offerId: offer.id };
    };

    return {
      baseUrl,
      admin,
      adminToken,
      authRepo,
      bookingsRepo,
      paymentsRepo,
      paymentGateway,
      mkPassenger,
      mkDriver,
      makeTrip,
      createAndStartRide,
    };
  }

  it("unlocks individual UPI payment immediately on drop-off, mixes UPI + Cash, verifies configurable 20% commission ledger, and blocks double payment", async () => {
    const h = await setup(2000); // Non-15% configurable rate: 20%
    const p1 = await h.mkPassenger("pr_p1");
    const p2 = await h.mkPassenger("pr_p2");
    const drv = await h.mkDriver("pr_d1");

    const { booking, offerId } = await h.createAndStartRide(p1, p2, drv);
    const m1 = booking.members.find((m) => m.passengerProfileId === p1.profileId)!;
    const m2 = booking.members.find((m) => m.passengerProfileId === p2.profileId)!;

    // 1. Before drop-off, UPI order & cash mark-paid MUST be rejected with 409 PAYMENT_NOT_YET_DUE
    const earlyUpi = await fetch(`${h.baseUrl}/payments/orders`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${p1.token}` },
      body: JSON.stringify({ bookingId: booking.id }),
    });
    assert.equal(earlyUpi.status, 409);
    assert.equal(((await earlyUpi.json()) as { error: { code: string } }).error.code, "PAYMENT_NOT_YET_DUE");

    const earlyCash = await fetch(`${h.baseUrl}/payments/bookings/${booking.id}/cash/mark-paid`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${p2.token}` },
      body: JSON.stringify({}),
    });
    assert.equal(earlyCash.status, 409);

    // 2. Drop off P1 while P2 is still IN_PROGRESS -> P1 payment opens immediately!
    const drop1 = await fetch(`${h.baseUrl}/driver/assignments/${offerId}/dropoff`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${drv.token}` },
      body: JSON.stringify({ bookingMemberId: m1.id }),
    });
    assert.equal(drop1.status, 200);
    assert.equal(booking.status, "IN_PROGRESS");
    assert.equal(m1.paymentStatus, "AWAITING_PAYMENT");
    assert.equal(m2.paymentStatus, "NOT_YET_DUE");

    // 3. AeroShield SOS MUST remain completely unrestricted even while P1 has unpaid post-ride fare
    const sosRes = await fetch(`${h.baseUrl}/safety/sos`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${p1.token}` },
      body: JSON.stringify({
        rideBookingId: booking.id,
        notes: "Safety check while unpaid fare due",
        trustedContactShared: false,
      }),
    });
    assert.equal(sosRes.status, 201);

    // 4. P1 tests safe method switching (UPI -> Cash -> UPI) before payment settles
    const swCash = await fetch(`${h.baseUrl}/passenger/bookings/${booking.id}/payment-preference`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${p1.token}` },
      body: JSON.stringify({ preferredPaymentMethod: "CASH" }),
    });
    assert.equal(swCash.status, 200);
    assert.equal(m1.preferredPaymentMethod, "CASH");

    // P1 creates UPI order (switches back to UPI), fails first, then retries & succeeds
    const oFailRes = await fetch(`${h.baseUrl}/payments/orders`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${p1.token}` },
      body: JSON.stringify({ bookingId: booking.id }),
    });
    assert.equal(oFailRes.status, 201);
    const oFail = (await oFailRes.json()) as CreatePaymentOrderResponseDto;
    assert.equal(m1.paymentStatus, "UPI_PENDING");

    h.paymentGateway.seedPayment({
      paymentId: "pay_pr_fail",
      orderId: oFail.payment.razorpayOrderId,
      amountPaise: oFail.payment.amountPaise,
      currency: "INR",
      status: "failed",
      method: "upi",
      methodHint: "p1***@okaxis",
      errorCode: "BAD_REQUEST_ERROR",
      errorDescription: "Insufficient funds",
      createdAtUnix: Math.floor(Date.now() / 1000),
    });
    const verifyFail = await fetch(`${h.baseUrl}/payments/verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${p1.token}` },
      body: JSON.stringify({
        razorpayOrderId: oFail.payment.razorpayOrderId,
        razorpayPaymentId: "pay_pr_fail",
        razorpaySignature: computeRazorpayCheckoutSignature(oFail.payment.razorpayOrderId, "pay_pr_fail", KEY_SECRET),
      }),
    });
    assert.equal(verifyFail.status, 402);
    assert.equal(m1.paymentStatus, "FAILED");

    // Retry UPI -> succeeds & marks PAID_UPI
    const oOkRes = await fetch(`${h.baseUrl}/payments/orders`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${p1.token}` },
      body: JSON.stringify({ bookingId: booking.id }),
    });
    const oOk = (await oOkRes.json()) as CreatePaymentOrderResponseDto;
    h.paymentGateway.seedPayment({
      paymentId: "pay_pr_ok",
      orderId: oOk.payment.razorpayOrderId,
      amountPaise: oOk.payment.amountPaise,
      currency: "INR",
      status: "captured",
      method: "upi",
      methodHint: "p1***@okaxis",
      errorCode: null,
      errorDescription: null,
      createdAtUnix: Math.floor(Date.now() / 1000),
    });
    const verifyOk = await fetch(`${h.baseUrl}/payments/verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${p1.token}` },
      body: JSON.stringify({
        razorpayOrderId: oOk.payment.razorpayOrderId,
        razorpayPaymentId: "pay_pr_ok",
        razorpaySignature: computeRazorpayCheckoutSignature(oOk.payment.razorpayOrderId, "pay_pr_ok", KEY_SECRET),
      }),
    });
    assert.equal(verifyOk.status, 200);
    assert.equal(m1.paymentStatus, "PAID_UPI");

    // Double-payment guard: driver cannot confirm cash on already PAID_UPI member
    const dupCash = await fetch(`${h.baseUrl}/driver/assignments/${offerId}/confirm-cash`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${drv.token}` },
      body: JSON.stringify({ bookingMemberId: m1.id }),
    });
    assert.equal(dupCash.status, 409);

    // 5. Drop off P2 -> ride COMPLETED (even while P2 payment is still AWAITING_PAYMENT)
    const drop2 = await fetch(`${h.baseUrl}/driver/assignments/${offerId}/dropoff`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${drv.token}` },
      body: JSON.stringify({ bookingMemberId: m2.id }),
    });
    assert.equal(drop2.status, 200);
    assert.equal(booking.status, "COMPLETED");
    assert.equal(m2.paymentStatus, "AWAITING_PAYMENT");

    // P2 marks cash paid -> stays AWAITING_CASH_CONFIRMATION (never self-confirms!)
    const claimCash = await fetch(`${h.baseUrl}/payments/bookings/${booking.id}/cash/mark-paid`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${p2.token}` },
      body: JSON.stringify({}),
    });
    assert.equal(claimCash.status, 200);
    assert.equal(m2.paymentStatus, "AWAITING_CASH_CONFIRMATION");

    // Driver confirms exact locked fare cash receipt -> PAID_CASH + digital receipt AP-CASH-*
    const confCash = await fetch(`${h.baseUrl}/driver/assignments/${offerId}/confirm-cash`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${drv.token}` },
      body: JSON.stringify({ bookingMemberId: m2.id }),
    });
    assert.equal(confCash.status, 200);
    const cashBody = (await confCash.json()) as { receipt: PaymentReceiptDto };
    assert.equal(m2.paymentStatus, "PAID_CASH");
    assert.match(cashBody.receipt.receiptNumber, /^AP-CASH-/);
    assert.equal(cashBody.receipt.fareBreakdown.totalPaidPaise, m2.totalFarePaise);

    // Double-payment guard: P2 cannot initiate UPI order after PAID_CASH
    const dupUpi = await fetch(`${h.baseUrl}/payments/orders`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${p2.token}` },
      body: JSON.stringify({ bookingId: booking.id }),
    });
    assert.equal(dupUpi.status, 409);

    // 6. Verify Driver Console & Admin Reconciliation exact 20% commission math
    const consoleRes = await fetch(`${h.baseUrl}/driver/console`, {
      headers: { Authorization: `Bearer ${drv.token}` },
    });
    const drvConsole = (await consoleRes.json()) as DriverDispatchConsoleDto;
    assert.equal(drvConsole.earnings.totalUpiCollectedPaise, m1.totalFarePaise);
    assert.equal(drvConsole.earnings.totalCashCollectedPaise, m2.totalFarePaise);
    assert.equal(drvConsole.earnings.totalPlatformCommissionPaise, booking.platformCommissionPaise);
    assert.equal(
      drvConsole.earnings.totalPlatformCommissionPaise + drvConsole.earnings.totalDriverNetEarningsPaise,
      booking.quotedGroupFarePaise,
    );

    const reconRes = await fetch(`${h.baseUrl}/admin/payments/reconciliation`, {
      headers: { Authorization: `Bearer ${h.adminToken}` },
    });
    const recon = (await reconRes.json()) as AdminPaymentReconciliationDto;
    assert.equal(recon.summary.totalUpiCapturedPaise, m1.totalFarePaise);
    assert.equal(recon.summary.totalCashConfirmedPaise, m2.totalFarePaise);
    assert.equal(recon.summary.discrepancyCount, 0);
    assert.equal(recon.summary.unpaidCompletedMemberCount, 0);
  });

  it("supports passenger/driver disputes, unpaid booking fair review, and pickup no-show handling", async () => {
    const h = await setup(1800);
    const p1 = await h.mkPassenger("pr_d_p1");
    const p2 = await h.mkPassenger("pr_d_p2");
    const drv = await h.mkDriver("pr_d_drv");

    const { booking, offerId } = await h.createAndStartRide(p1, p2, drv);
    const m1 = booking.members.find((m) => m.passengerProfileId === p1.profileId)!;

    await fetch(`${h.baseUrl}/driver/assignments/${offerId}/dropoff`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${drv.token}` },
      body: JSON.stringify({ bookingMemberId: m1.id }),
    });

    // Driver disputes unpaid dropped-off passenger -> DISPUTED
    const disputeRes = await fetch(`${h.baseUrl}/driver/assignments/${offerId}/dispute-payment`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${drv.token}` },
      body: JSON.stringify({ bookingMemberId: m1.id, reason: "Passenger exited before completing payment." }),
    });
    assert.equal(disputeRes.status, 201);
    assert.equal(m1.paymentStatus, "DISPUTED");

    // Admin fair unpaid review -> WAIVED
    const reviewRes = await fetch(`${h.baseUrl}/admin/payments/members/${m1.id}/unpaid-review`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${h.adminToken}` },
      body: JSON.stringify({ status: "WAIVED", notes: "Waived after human review." }),
    });
    assert.equal(reviewRes.status, 200);
    assert.equal(m1.paymentStatus, "WAIVED");

    // Separate ride: verify no-show handling during PICKUP (unboarded passenger)
    const p3 = await h.mkPassenger("pr_ns_p1");
    const p4 = await h.mkPassenger("pr_ns_p2");
    const drv2 = await h.mkDriver("pr_ns_drv");
    const t3 = await h.makeTrip(p3.profileId, "Bandra West, Mumbai", 19.06, 72.83, 8500);
    const t4 = await h.makeTrip(p4.profileId, "Worli, Mumbai", 19.018, 72.816, 13500);
    const cb = await fetch(`${h.baseUrl}/passenger/bookings`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${p3.token}` },
      body: JSON.stringify({ tripId: t3.id, candidateTripIds: [t4.id], departureMode: "DEPART_IMMEDIATELY" }),
    });
    const { booking: b2 } = (await cb.json()) as { booking: RideBookingDto };
    await fetch(`${h.baseUrl}/passenger/bookings/${b2.id}/respond`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${p3.token}` },
      body: JSON.stringify({ action: "ACCEPT", expectedQuoteVersion: 1 }),
    });
    await fetch(`${h.baseUrl}/passenger/bookings/${b2.id}/respond`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${p4.token}` },
      body: JSON.stringify({ action: "ACCEPT", expectedQuoteVersion: 1 }),
    });
    const disp2 = await fetch(`${h.baseUrl}/admin/dispatch/${b2.id}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${h.adminToken}` },
    });
    const { offer: offer2 } = (await disp2.json()) as { offer: DriverAssignmentDto };
    await fetch(`${h.baseUrl}/driver/assignments/${offer2.id}/respond`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${drv2.token}` },
      body: JSON.stringify({ action: "ACCEPT" }),
    });
    await fetch(`${h.baseUrl}/driver/assignments/${offer2.id}/pickup`, {
      method: "POST",
      headers: { Authorization: `Bearer ${drv2.token}` },
    });
    const b2Row = h.bookingsRepo.bookings.get(b2.id)!;
    const nsMember = b2Row.members.find((m) => m.passengerProfileId === p3.profileId)!;
    const nsRes = await fetch(`${h.baseUrl}/driver/assignments/${offer2.id}/no-show`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${drv2.token}` },
      body: JSON.stringify({ bookingMemberId: nsMember.id, reason: "Did not show up at T2 pickup bay." }),
    });
    assert.equal(nsRes.status, 200);
    assert.equal(nsMember.paymentStatus, "WAIVED");
    assert.equal(nsMember.status, "CANCELLED");
    assert.ok(nsMember.noShowAt);
  });
});
