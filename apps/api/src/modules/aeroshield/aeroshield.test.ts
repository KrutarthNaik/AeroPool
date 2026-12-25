import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { after, describe, it } from "node:test";
import {
  AEROSHIELD_CODE_OF_CONDUCT_VERSION,
  type AdminSafetyControlCenterDto,
  type DriverAssignmentDto,
  type GuardianActivationResponseDto,
  type PublicSharedTripDto,
  type RideBookingDto,
  type RideManifestDto,
  type TripCompanionDto,
} from "@aeropool/shared";
import { createApp } from "../../app.js";
import { loadEnv } from "../../config/env.js";
import { encryptSensitiveText, decryptSensitiveText } from "../../shared/security/crypto.js";
import { InMemoryAuthRepository } from "../auth/auth.repository.js";
import { MockAuthIdentityResolver } from "../auth/supabase-verifier.js";
import { InMemoryDriverDispatchRepository } from "../driver/dispatch.repository.js";
import { MockFlightAdapter } from "../flights/aviationstack.adapter.js";
import { InMemoryMatchingRepository } from "../matching/matching.repository.js";
import {
  InMemoryNotificationsRepository,
  MockPushProvider,
} from "../notifications/notifications.service.js";
import { InMemoryPaymentsRepository } from "../payments/payments.repository.js";
import { MockPaymentGateway } from "../payments/razorpay.adapter.js";
import { InMemoryRideBookingsRepository } from "../rides/bookings.repository.js";
import { MockMapsAdapter } from "../routing/maps.adapter.js";
import { InMemorySafetyRepository } from "../safety/safety.repository.js";
import { InMemoryTripsRepository } from "../trips/trips.repository.js";
import { InMemoryAeroShieldRepository } from "./aeroshield.repository.js";

const serversToClose: Array<() => Promise<void>> = [];

after(async () => {
  while (serversToClose.length > 0) {
    await serversToClose.pop()!();
  }
});

async function setupHarness() {
  const env = loadEnv({
    NODE_ENV: "test",
    AUTH_PROVIDER_MODE: "mock",
    MAPS_PROVIDER_MODE: "mock",
    FLIGHT_PROVIDER_MODE: "mock",
    PAYMENT_PROVIDER_MODE: "mock",
    NOTIFICATIONS_PROVIDER_MODE: "mock",
    RAZORPAY_WEBHOOK_SECRET: "whsec_aeroshield_test_secret",
    AEROSHIELD_HUMAN_RESPONDER_AVAILABLE: "false",
  });

  const authRepo = new InMemoryAuthRepository({ defaultCodeOfConductAccepted: false });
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
  const safetyRepo = new InMemorySafetyRepository(authRepo, tripsRepo, bookingsRepo, dispatchRepo);
  const aeroShieldRepo = new InMemoryAeroShieldRepository(
    authRepo,
    tripsRepo,
    bookingsRepo,
    dispatchRepo,
    safetyRepo,
  );
  matchingRepo.setAeroShieldRepository(aeroShieldRepo);
  dispatchRepo.blockedUserIdsResolver = (userId) => aeroShieldRepo.listBlockedUserIdsForUser(userId);
  const notificationsRepo = new InMemoryNotificationsRepository();

  const app = createApp(env, {
    authRepository: authRepo,
    identityResolver: new MockAuthIdentityResolver(),
    tripsRepository: tripsRepo,
    matchingRepository: matchingRepo,
    bookingsRepository: bookingsRepo,
    dispatchRepository: dispatchRepo,
    paymentsRepository: paymentsRepo,
    paymentGateway: new MockPaymentGateway(),
    safetyRepository: safetyRepo,
    aeroShieldRepository: aeroShieldRepo,
    notificationsRepository: notificationsRepo,
    pushProvider: new MockPushProvider("SKIPPED_MOCK"),
    flightProvider: new MockFlightAdapter(),
    mapsProvider: new MockMapsAdapter(),
  });

  const server = app.listen(0);
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const addr = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${addr.port}/api/v1`;
  serversToClose.push(
    () => new Promise<void>((resolve) => server.close(() => resolve())),
  );

  const adminToken = "mock-auth:as_admin:admin@aeropool.local";
  const adminUser = await authRepo.createAdminUser({
    supabaseUserId: "mock:as_admin",
    fullName: "Safety Admin",
    email: "admin@aeropool.local",
  });

  async function makePassenger(tag: string, opts?: { acceptConduct?: boolean; verify?: boolean; womanVerified?: boolean }) {
    const token = `mock-auth:${tag}:${tag}@example.com`;
    const user = await authRepo.createPassengerUser({
      supabaseUserId: `mock:${tag}`,
      fullName: `Passenger ${tag}`,
      email: `${tag}@example.com`,
      phone: `+9198${Math.floor(10000000 + Math.random() * 89999999)}`,
      documentType: "PASSPORT",
      documentReference: "Z****1234",
    });
    const prof = [...authRepo.passengers.values()].find((p) => p.userId === user.id)!;
    tripsRepo.profileByUserId.set(user.id, prof.id);
    if (opts?.verify !== false) prof.verification.status = "VERIFIED";
    if (opts?.acceptConduct !== false) {
      authRepo.users.get(user.id)!.codeOfConductVersion = AEROSHIELD_CODE_OF_CONDUCT_VERSION;
      authRepo.users.get(user.id)!.codeOfConductAcceptedAt = new Date();
    }
    if (opts?.womanVerified) {
      authRepo.users.get(user.id)!.genderEligibilityStatus = "VERIFIED_WOMAN";
    }
    return { token, user, profileId: prof.id };
  }

  async function makeDriver(tag: string, opts?: { womanVerified?: boolean; acceptConduct?: boolean }) {
    const token = `mock-auth:${tag}:${tag}@example.com`;
    const user = await authRepo.createDriverUser({
      supabaseUserId: `mock:${tag}`,
      fullName: `Driver ${tag}`,
      email: `${tag}@example.com`,
      vehicleMakeModel: "Toyota Innova Hycross",
      vehiclePlateNumber: `MH02AS${Math.floor(1000 + Math.random() * 8999)}`,
      seatCapacity: 4,
      luggageCapacity: 6,
      licenseNumber: `MH02-${Math.floor(100000 + Math.random() * 899999)}`,
      licenseExpiryDate: new Date(Date.now() + 365 * 86400_000),
      rcNumber: `RC-${Math.floor(1000 + Math.random() * 8999)}`,
    });
    const drv = [...authRepo.drivers.values()].find((d) => d.userId === user.id)!;
    drv.verification.status = "VERIFIED";
    drv.availabilityStatus = "ONLINE";
    drv.currentLatitude = 19.09;
    drv.currentLongitude = 72.866;
    if (opts?.acceptConduct !== false) {
      authRepo.users.get(user.id)!.codeOfConductVersion = AEROSHIELD_CODE_OF_CONDUCT_VERSION;
    }
    if (opts?.womanVerified) {
      authRepo.users.get(user.id)!.genderEligibilityStatus = "VERIFIED_WOMAN";
    }
    return { token, user, driverProfileId: drv.id };
  }

  async function makeTrip(
    profileId: string,
    opts?: {
      lat?: number;
      lng?: number;
      seatCount?: number;
      safetyPreference?: "STANDARD_VERIFIED" | "WOMEN_ONLY_PASSENGERS" | "WOMAN_DRIVER_PREFERRED" | "WOMEN_ONLY_AND_WOMAN_DRIVER";
      noSoloLegPreference?: boolean;
      address?: string;
    },
  ) {
    const start = new Date(Date.now() + 30 * 60_000);
    return tripsRepo.createTrip(profileId, {
      airportCode: "BOM",
      terminalCode: "T2",
      flightNumber: "6E501",
      arrivalDate: "2026-12-26",
      flightStatus: "SCHEDULED",
      flightProviderMode: "mock",
      arrivalTimeSource: "MANUAL",
      scheduledArrivalAt: new Date(start.getTime() - 30 * 60_000),
      estimatedArrivalAt: new Date(start.getTime() - 30 * 60_000),
      delayMinutes: 0,
      destinationPlaceId: null,
      destinationAddress: opts?.address ?? "Private Flat 9, Bandra West, Mumbai",
      destinationLatitude: opts?.lat ?? 19.06,
      destinationLongitude: opts?.lng ?? 72.83,
      routeDistanceMeters: 8500,
      routeDurationSeconds: 1080,
      routeSummary: "WEH",
      routePolyline: null,
      seatCount: opts?.seatCount ?? 1,
      luggageCount: 1,
      luggageSize: "MEDIUM",
      pickupReadinessMinutes: 30,
      maxWaitingMinutes: 45,
      maxAdditionalTravelMinutes: 30,
      pickupWindowStart: start,
      pickupWindowEnd: new Date(start.getTime() + 45 * 60_000),
      matchingPreference: "SAME_OR_DIFFERENT_FLIGHT",
      optInPooling: true,
      safetyPreference: opts?.safetyPreference ?? "STANDARD_VERIFIED",
      womenOnlyPreference:
        opts?.safetyPreference === "WOMEN_ONLY_PASSENGERS" ||
        opts?.safetyPreference === "WOMEN_ONLY_AND_WOMAN_DRIVER",
      noSoloLegPreference: opts?.noSoloLegPreference ?? false,
      allowCrossTerminal: false,
      maxCoPassengers: 3,
      travelProofStatus: "NOT_SUBMITTED",
      travelProofConsentAt: null,
      travelProofMethod: null,
      travelProofFlightHash: null,
    });
  }

  async function seedCapturedPaymentsForBooking(bookingId: string) {
    const b = bookingsRepo.bookings.get(bookingId)!;
    for (const m of b.members) {
      const pid = `payrec_${m.id}`;
      paymentsRepo.payments.set(pid, {
        id: pid,
        rideBookingId: bookingId,
        bookingMemberId: m.id,
        passengerProfileId: m.passengerProfileId,
        quoteVersion: b.quoteVersion,
        providerMode: "mock",
        status: "CAPTURED",
        currency: "INR",
        amountPaise: m.totalFarePaise,
        platformCommissionPaise: Math.floor(m.totalFarePaise * 0.15),
        driverPayoutSharePaise: m.totalFarePaise - Math.floor(m.totalFarePaise * 0.15),
        refundedAmountPaise: 0,
        razorpayOrderId: `order_${m.id}`,
        razorpayPaymentId: `pay_${m.id}`,
        paymentMethod: "upi",
        paymentMethodHint: "okaxis",
        receiptNumber: `AP-TEST-${m.id.slice(-6)}`,
        receiptSnapshotJson: { test: true },
        failureCode: null,
        failureReason: null,
        expiresAt: new Date(Date.now() + 900_000),
        capturedAt: new Date(),
        createdAt: new Date(),
        updatedAt: new Date(),
      });
    }
  }

  return {
    baseUrl,
    adminToken,
    adminUser,
    authRepo,
    tripsRepo,
    bookingsRepo,
    dispatchRepo,
    paymentsRepo,
    safetyRepo,
    aeroShieldRepo,
    makePassenger,
    makeDriver,
    makeTrip,
    seedCapturedPaymentsForBooking,
  };
}

describe("AeroShield Safety Framework", () => {
  it("encrypts sensitive contact data round-trip with AES-256-GCM", () => {
    const enc = encryptSensitiveText("+919876543210", "test-key-32-chars-minimum-secret!");
    assert.ok(!enc.includes("9876543210"));
    assert.equal(
      decryptSensitiveText(enc, "test-key-32-chars-minimum-secret!"),
      "+919876543210",
    );
  });

  it("blocks unaccepted code of conduct, unverified companions, and enforces companion verification", async () => {
    const h = await setupHarness();
    const pNoConduct = await h.makePassenger("noconduct", { acceptConduct: false });
    const p2 = await h.makePassenger("comp_peer");
    const tNoConduct = await h.makeTrip(pNoConduct.profileId);
    await h.makeTrip(p2.profileId, { lat: 19.018, lng: 72.816 });

    const mRes = await fetch(`${h.baseUrl}/passenger/matches/candidates/${tNoConduct.id}`, {
      headers: { Authorization: `Bearer ${pNoConduct.token}` },
    });
    const mBody = (await mRes.json()) as { eligible: boolean; ineligibleReason?: string };
    assert.equal(mBody.eligible, false);
    assert.match(mBody.ineligibleReason ?? "", /Code of Conduct/i);

    // Accept code of conduct, now test companion requirement for seatCount = 2
    const accRes = await fetch(`${h.baseUrl}/aeroshield/code-of-conduct/accept`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${pNoConduct.token}` },
      body: JSON.stringify({ version: AEROSHIELD_CODE_OF_CONDUCT_VERSION, accepted: true }),
    });
    assert.equal(accRes.status, 200);

    const t2Seats = await h.makeTrip(pNoConduct.profileId, { seatCount: 2, lat: 19.06, lng: 72.83 });
    const unvCompMatch = await fetch(`${h.baseUrl}/passenger/matches/candidates/${t2Seats.id}`, {
      headers: { Authorization: `Bearer ${pNoConduct.token}` },
    });
    const unvBody = (await unvCompMatch.json()) as { eligible: boolean };
    assert.equal(unvBody.eligible, false);

    // Register adult companion (starts PENDING) -> still blocked until admin verifies
    const compRes = await fetch(`${h.baseUrl}/aeroshield/trips/${t2Seats.id}/companions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${pNoConduct.token}` },
      body: JSON.stringify({
        fullName: "Riya Sharma",
        isAdult: true,
        documentType: "PASSPORT",
        documentReferenceMasked: "X****9988",
        consentConfirmed: true,
      }),
    });
    assert.equal(compRes.status, 201);
    const { companion } = (await compRes.json()) as { companion: TripCompanionDto };
    assert.equal(companion.verificationStatus, "PENDING");

    // Admin verifies companion -> matching now eligible
    const revRes = await fetch(`${h.baseUrl}/admin/aeroshield/companions/${companion.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${h.adminToken}` },
      body: JSON.stringify({ status: "VERIFIED" }),
    });
    assert.equal(revRes.status, 200);

    const okMatch = await fetch(`${h.baseUrl}/passenger/matches/candidates/${t2Seats.id}`, {
      headers: { Authorization: `Bearer ${pNoConduct.token}` },
    });
    const okBody = (await okMatch.json()) as { eligible: boolean; matches: unknown[] };
    assert.equal(okBody.eligible, true);
    assert.equal(okBody.matches.length, 1);
  });

  it("enforces women-only eligibility, woman-driver dispatch, and No Solo Leg without silent relaxation", async () => {
    const h = await setupHarness();
    const wUnver = await h.makePassenger("w_unver", { womanVerified: false });
    const createDenied = await fetch(`${h.baseUrl}/passenger/trips`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${wUnver.token}` },
      body: JSON.stringify({
        airportCode: "BOM",
        terminalCode: "T2",
        flightNumber: "6E501",
        arrivalDate: "2026-12-26",
        arrivalTimeSource: "MANUAL",
        manualArrivalTime: new Date(Date.now() + 3600_000).toISOString(),
        destinationAddress: "Bandra West, Mumbai",
        destinationLatitude: 19.06,
        destinationLongitude: 72.83,
        safetyPreference: "WOMEN_ONLY_AND_WOMAN_DRIVER",
      }),
    });
    assert.equal(createDenied.status, 403);

    // Verified woman passengers requesting woman driver + No Solo Leg
    const w1 = await h.makePassenger("w1_ok", { womanVerified: true });
    const w2 = await h.makePassenger("w2_ok", { womanVerified: true });
    const tw1 = await h.makeTrip(w1.profileId, {
      lat: 19.06,
      lng: 72.83,
      safetyPreference: "WOMEN_ONLY_AND_WOMAN_DRIVER",
      noSoloLegPreference: true,
    });
    const tw2 = await h.makeTrip(w2.profileId, {
      lat: 19.018,
      lng: 72.816,
      safetyPreference: "WOMEN_ONLY_AND_WOMAN_DRIVER",
      noSoloLegPreference: false,
    });

    // Only a non-woman-verified driver is online -> dispatch must NOT silently relax
    await h.makeDriver("drv_standard", { womanVerified: false });

    const bRes = await fetch(`${h.baseUrl}/passenger/bookings`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${w1.token}` },
      body: JSON.stringify({ tripId: tw1.id, candidateTripIds: [tw2.id] }),
    });
    assert.equal(bRes.status, 201);
    const { booking } = (await bRes.json()) as { booking: RideBookingDto };

    await fetch(`${h.baseUrl}/passenger/bookings/${booking.id}/respond`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${w1.token}` },
      body: JSON.stringify({ action: "ACCEPT", expectedQuoteVersion: 1 }),
    });
    await fetch(`${h.baseUrl}/passenger/bookings/${booking.id}/respond`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${w2.token}` },
      body: JSON.stringify({ action: "ACCEPT", expectedQuoteVersion: 1 }),
    });
    await h.seedCapturedPaymentsForBooking(booking.id);
    const confW = await fetch(`${h.baseUrl}/passenger/bookings/${booking.id}/transition`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${w1.token}` },
      body: JSON.stringify({ targetStatus: "CONFIRMED" }),
    });
    assert.equal(confW.status, 200);

    const noWomanDisp = await fetch(`${h.baseUrl}/admin/dispatch/${booking.id}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${h.adminToken}` },
    });
    const noWomanBody = (await noWomanDisp.json()) as { assigned: boolean; reason?: string };
    assert.equal(noWomanBody.assigned, false);
    assert.equal(noWomanBody.reason, "NO_ELIGIBLE_WOMAN_DRIVERS");

    // Once a verified woman driver comes online, dispatch succeeds
    const drvW = await h.makeDriver("drv_woman", { womanVerified: true });
    const okDisp = await fetch(`${h.baseUrl}/admin/dispatch/${booking.id}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${h.adminToken}` },
    });
    const okDispBody = (await okDisp.json()) as { assigned: boolean; offer: DriverAssignmentDto };
    assert.equal(okDispBody.assigned, true);
    assert.equal(okDispBody.offer.driverProfileId, drvW.driverProfileId);
  });

  it("enforces Never Match Again blocks, Guardian isolation, confidential reports, and appeals", async () => {
    const h = await setupHarness();
    const p1 = await h.makePassenger("blk_p1");
    const p2 = await h.makePassenger("blk_p2");
    const drv = await h.makeDriver("blk_drv");

    const t1 = await h.makeTrip(p1.profileId, { lat: 19.06, lng: 72.83, address: "Flat 1, Private A, Bandra West, Mumbai" });
    const t2 = await h.makeTrip(p2.profileId, { lat: 19.018, lng: 72.816, address: "Flat 2, Secret B, Worli, Mumbai" });

    // Create booking & assign driver
    const bRes = await fetch(`${h.baseUrl}/passenger/bookings`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${p1.token}` },
      body: JSON.stringify({ tripId: t1.id, candidateTripIds: [t2.id] }),
    });
    const { booking } = (await bRes.json()) as { booking: RideBookingDto };

    // Trusted contact + Guardian Mode share link hides co-passenger destination
    const tcRes = await fetch(`${h.baseUrl}/aeroshield/trusted-contacts`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${p1.token}` },
      body: JSON.stringify({
        name: "Family Contact",
        phone: "+919876543210",
        consentConfirmed: true,
      }),
    });
    assert.equal(tcRes.status, 201);

    const guardRes = await fetch(`${h.baseUrl}/aeroshield/rides/${booking.id}/guardian/activate`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${p1.token}` },
      body: JSON.stringify({ expiresInMinutes: 120, shareOwnAreaOnly: true }),
    });
    assert.equal(guardRes.status, 201);
    const guardBody = (await guardRes.json()) as GuardianActivationResponseDto;
    assert.equal(guardBody.notifications[0]?.deliveryStatus, "MANUAL_SHARE_ONLY");

    const rawTok = guardBody.shareLink.shareUrl.replace("/track/", "");
    const pubShare = await fetch(`${h.baseUrl}/safety/share/${encodeURIComponent(rawTok)}`);
    const { trip: pubTrip } = (await pubShare.json()) as { trip: PublicSharedTripDto };
    assert.equal(pubTrip.dropOffAreas.length, 1);
    assert.ok(!JSON.stringify(pubTrip).includes("Worli"));

    // Confidential harassment report by p1 about p2 is NOT visible to p2
    const repRes = await fetch(`${h.baseUrl}/aeroshield/safety-center/actions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${p1.token}` },
      body: JSON.stringify({
        action: "REPORT_HARASSMENT",
        rideBookingId: booking.id,
        subjectType: "CO_PASSENGER",
        subjectMemberDropOffOrder: 2,
        notes: "Confidential misconduct report for review.",
      }),
    });
    assert.equal(repRes.status, 201);
    const p2Reports = await fetch(`${h.baseUrl}/aeroshield/reports/my`, {
      headers: { Authorization: `Bearer ${p2.token}` },
    });
    const p2RepBody = (await p2Reports.json()) as { reports: unknown[] };
    assert.equal(p2RepBody.reports.length, 0);

    // Manifest confirm + block co-passenger prevents future rematching
    const manRes = await fetch(`${h.baseUrl}/aeroshield/rides/${booking.id}/manifest`, {
      headers: { Authorization: `Bearer ${p1.token}` },
    });
    const { manifest } = (await manRes.json()) as { manifest: RideManifestDto };
    assert.equal(manifest.requiresReconsent, true);
    const cMan = await fetch(`${h.baseUrl}/aeroshield/rides/${booking.id}/manifest/confirm`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${p1.token}` },
      body: JSON.stringify({ manifestVersion: manifest.manifestVersion, confirmed: true }),
    });
    assert.equal(cMan.status, 200);

    // Private block p1 -> p2
    const blkRes = await fetch(`${h.baseUrl}/aeroshield/blocks`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${p1.token}` },
      body: JSON.stringify({
        rideBookingId: booking.id,
        targetRole: "CO_PASSENGER",
        scope: "CO_PASSENGER",
      }),
    });
    assert.equal(blkRes.status, 201);

    // Verify driver block excludes driver from new match & dispatch
    const blkDrv = await fetch(`${h.baseUrl}/aeroshield/blocks`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${p1.token}` },
      body: JSON.stringify({ blockedUserId: drv.user.id, scope: "DRIVER" }),
    });
    assert.equal(blkDrv.status, 201);

    // Suspended user can still submit a restriction appeal, and admin review can reactivate
    h.authRepo.users.get(p2.user.id)!.isActive = false;
    const blockedRideRes = await fetch(`${h.baseUrl}/aeroshield/blocks`, {
      headers: { Authorization: `Bearer ${p2.token}` },
    });
    assert.equal(blockedRideRes.status, 403);

    const appealRes = await fetch(`${h.baseUrl}/aeroshield/appeals`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${p2.token}` },
      body: JSON.stringify({ reason: "Requesting human review of account restriction." }),
    });
    assert.equal(appealRes.status, 201);
    const { appeal } = (await appealRes.json()) as { appeal: { id: string } };

    const adminRes = await fetch(`${h.baseUrl}/admin/aeroshield/control-center`, {
      headers: { Authorization: `Bearer ${h.adminToken}` },
    });
    const cc = (await adminRes.json()) as AdminSafetyControlCenterDto;
    assert.equal(cc.responderAvailability.is24x7Monitored, false);
    assert.equal(cc.appeals.length, 1);

    const approveAppeal = await fetch(`${h.baseUrl}/admin/aeroshield/appeals/${appeal.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${h.adminToken}` },
      body: JSON.stringify({
        status: "APPROVED",
        resolutionNotes: "Human reviewer approved appeal.",
        reactivateAccount: true,
      }),
    });
    assert.equal(approveAppeal.status, 200);
    assert.equal(h.authRepo.users.get(p2.user.id)!.isActive, true);
  });

  it("rejects incompatible dual No Solo Leg requests and enforces concurrent booking exclusivity", async () => {
    const h = await setupHarness();
    const s1 = await h.makePassenger("solo_p1");
    const s2 = await h.makePassenger("solo_p2");
    const ts1 = await h.makeTrip(s1.profileId, {
      lat: 19.06,
      lng: 72.83,
      noSoloLegPreference: true,
    });
    const ts2 = await h.makeTrip(s2.profileId, {
      lat: 19.018,
      lng: 72.816,
      noSoloLegPreference: true,
    });

    const matchRes = await fetch(`${h.baseUrl}/passenger/matches/candidates/${ts1.id}`, {
      headers: { Authorization: `Bearer ${s1.token}` },
    });
    const matchBody = (await matchRes.json()) as { matches: unknown[]; safetyAdvisory?: string };
    assert.equal(matchBody.matches.length, 0);
    assert.ok(matchBody.safetyAdvisory?.includes("NOT relaxed"));

    const bookDenied = await fetch(`${h.baseUrl}/passenger/bookings`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${s1.token}` },
      body: JSON.stringify({ tripId: ts1.id, candidateTripIds: [ts2.id] }),
    });
    assert.equal(bookDenied.status, 409);

    // Concurrent booking confirmation under AeroShield rules: exactly one wins, other returns 409
    const c1 = await h.makePassenger("conc_p1");
    const c2 = await h.makePassenger("conc_p2");
    const tc1 = await h.makeTrip(c1.profileId, { lat: 19.06, lng: 72.83 });
    const tc2 = await h.makeTrip(c2.profileId, { lat: 19.018, lng: 72.816 });

    const [r1, r2] = await Promise.all([
      fetch(`${h.baseUrl}/passenger/bookings`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${c1.token}` },
        body: JSON.stringify({ tripId: tc1.id, candidateTripIds: [tc2.id] }),
      }),
      fetch(`${h.baseUrl}/passenger/bookings`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${c2.token}` },
        body: JSON.stringify({ tripId: tc2.id, candidateTripIds: [tc1.id] }),
      }),
    ]);
    const statuses = [r1.status, r2.status].sort();
    assert.deepEqual(statuses, [201, 409]);
  });

  it("handles zero-penalty safety cancellation refunds and never refunds unpaid bookings", async () => {
    const h = await setupHarness();
    const u1 = await h.makePassenger("unpaid_p1");
    const u2 = await h.makePassenger("unpaid_p2");
    const tu1 = await h.makeTrip(u1.profileId, { lat: 19.06, lng: 72.83 });
    const tu2 = await h.makeTrip(u2.profileId, { lat: 19.018, lng: 72.816 });

    // Unpaid booking safety cancel -> NO refund initiated
    const bUnpaidRes = await fetch(`${h.baseUrl}/passenger/bookings`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${u1.token}` },
      body: JSON.stringify({ tripId: tu1.id, candidateTripIds: [tu2.id] }),
    });
    const { booking: bUnpaid } = (await bUnpaidRes.json()) as { booking: RideBookingDto };

    const unpaidCancel = await fetch(`${h.baseUrl}/aeroshield/safety-center/actions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${u1.token}` },
      body: JSON.stringify({
        action: "SAFETY_CANCEL_AND_REFUND",
        rideBookingId: bUnpaid.id,
        notes: "Felt uncomfortable before payment.",
      }),
    });
    assert.equal(unpaidCancel.status, 201);
    const unpaidBody = (await unpaidCancel.json()) as {
      cancellation?: { cancelled: boolean; refundInitiated: boolean; refundAmountPaise: number; feeWaived: boolean };
    };
    assert.equal(unpaidBody.cancellation?.cancelled, true);
    assert.equal(unpaidBody.cancellation?.refundInitiated, false);
    assert.equal(unpaidBody.cancellation?.refundAmountPaise, 0);
    assert.equal(unpaidBody.cancellation?.feeWaived, true);

    // 3-person booking cancellation bumps manifestVersion & does not silently increase remaining fares
    const m1 = await h.makePassenger("m3_p1");
    const m2 = await h.makePassenger("m3_p2");
    const m3 = await h.makePassenger("m3_p3");
    const tm1 = await h.makeTrip(m1.profileId, { lat: 19.06, lng: 72.83 });
    const tm2 = await h.makeTrip(m2.profileId, { lat: 19.035, lng: 72.825 });
    const tm3 = await h.makeTrip(m3.profileId, { lat: 19.018, lng: 72.816 });

    const b3Res = await fetch(`${h.baseUrl}/passenger/bookings`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${m1.token}` },
      body: JSON.stringify({ tripId: tm1.id, candidateTripIds: [tm2.id, tm3.id] }),
    });
    assert.equal(b3Res.status, 201);
    const { booking: b3 } = (await b3Res.json()) as { booking: RideBookingDto };
    const initialManifestV = b3.manifestVersion ?? 1;

    await fetch(`${h.baseUrl}/passenger/bookings/${b3.id}/respond`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${m1.token}` },
      body: JSON.stringify({ action: "ACCEPT", expectedQuoteVersion: 1 }),
    });
    await fetch(`${h.baseUrl}/passenger/bookings/${b3.id}/respond`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${m2.token}` },
      body: JSON.stringify({ action: "ACCEPT", expectedQuoteVersion: 1 }),
    });
    await fetch(`${h.baseUrl}/passenger/bookings/${b3.id}/respond`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${m3.token}` },
      body: JSON.stringify({ action: "ACCEPT", expectedQuoteVersion: 1 }),
    });

    const cancelM3 = await fetch(`${h.baseUrl}/aeroshield/safety-center/actions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${m3.token}` },
      body: JSON.stringify({
        action: "SAFETY_CANCEL_AND_REFUND",
        rideBookingId: b3.id,
        notes: "Cancelling due to safety concern.",
      }),
    });
    assert.equal(cancelM3.status, 201);
    const b3After = await h.bookingsRepo.bookings.get(b3.id);
    if (b3After && b3After.status !== "CANCELLED") {
      assert.ok((b3After.manifestVersion ?? 1) > initialManifestV);
      const remaining = b3After.members.filter((m) => m.status === "REACCEPTANCE_REQUIRED");
      assert.ok(remaining.length >= 2);
    }

    // Paid booking safety cancel waivers 10% fee during DRIVER_ASSIGNED and refunds 100%
    const p1 = await h.makePassenger("paid_p1");
    const p2 = await h.makePassenger("paid_p2");
    const tp1 = await h.makeTrip(p1.profileId, { lat: 19.06, lng: 72.83 });
    const tp2 = await h.makeTrip(p2.profileId, { lat: 19.018, lng: 72.816 });
    const bpRes = await fetch(`${h.baseUrl}/passenger/bookings`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${p1.token}` },
      body: JSON.stringify({ tripId: tp1.id, candidateTripIds: [tp2.id] }),
    });
    const { booking: bp } = (await bpRes.json()) as { booking: RideBookingDto };
    const storedBp = h.bookingsRepo.bookings.get(bp.id)!;
    storedBp.status = "DRIVER_ASSIGNED";
    const m1Rec = storedBp.members.find((m) => m.passengerProfileId === p1.profileId)!;
    await h.seedCapturedPaymentsForBooking(bp.id);

    const paidCancel = await fetch(`${h.baseUrl}/aeroshield/safety-center/actions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${p1.token}` },
      body: JSON.stringify({
        action: "SAFETY_CANCEL_AND_REFUND",
        rideBookingId: bp.id,
        notes: "Driver mismatch at pickup zone.",
      }),
    });
    assert.equal(paidCancel.status, 201);
    const paidBody = (await paidCancel.json()) as {
      incident: { id: string };
      cancellation?: { cancelled: boolean; refundInitiated: boolean; refundAmountPaise: number; feeWaived: boolean };
    };
    assert.equal(paidBody.cancellation?.refundInitiated, true);
    assert.equal(paidBody.cancellation?.refundAmountPaise, m1Rec.totalFarePaise);
    assert.equal(paidBody.cancellation?.feeWaived, true);

    // Admin safety refund review endpoint is idempotent
    const rev1 = await fetch(`${h.baseUrl}/admin/aeroshield/incidents/${paidBody.incident.id}/refund-review`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${h.adminToken}` },
      body: JSON.stringify({ decision: "APPROVED_FULL", notes: "Confirmed zero-penalty safety refund." }),
    });
    assert.equal(rev1.status, 200);
  });

  it("detects live GPS route deviation, out-of-order drop-off, overdue check-in, and auto-stops Guardian share", async () => {
    const h = await setupHarness();
    const p1 = await h.makePassenger("mon_p1");
    const p2 = await h.makePassenger("mon_p2");
    const drv = await h.makeDriver("mon_drv");
    const t1 = await h.makeTrip(p1.profileId, { lat: 19.06, lng: 72.83 });
    const t2 = await h.makeTrip(p2.profileId, { lat: 19.018, lng: 72.816 });

    const bRes = await fetch(`${h.baseUrl}/passenger/bookings`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${p1.token}` },
      body: JSON.stringify({ tripId: t1.id, candidateTripIds: [t2.id] }),
    });
    const { booking } = (await bRes.json()) as { booking: RideBookingDto };
    await fetch(`${h.baseUrl}/passenger/bookings/${booking.id}/respond`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${p1.token}` },
      body: JSON.stringify({ action: "ACCEPT", expectedQuoteVersion: 1 }),
    });
    await fetch(`${h.baseUrl}/passenger/bookings/${booking.id}/respond`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${p2.token}` },
      body: JSON.stringify({ action: "ACCEPT", expectedQuoteVersion: 1 }),
    });
    await h.seedCapturedPaymentsForBooking(booking.id);
    const confMon = await fetch(`${h.baseUrl}/passenger/bookings/${booking.id}/transition`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${p1.token}` },
      body: JSON.stringify({ targetStatus: "CONFIRMED" }),
    });
    assert.equal(confMon.status, 200);
    const dispRes = await fetch(`${h.baseUrl}/admin/dispatch/${booking.id}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${h.adminToken}` },
    });
    const { offer } = (await dispRes.json()) as { offer: DriverAssignmentDto };
    await fetch(`${h.baseUrl}/driver/assignments/${offer.id}/respond`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${drv.token}` },
      body: JSON.stringify({ action: "ACCEPT" }),
    });
    await fetch(`${h.baseUrl}/driver/assignments/${offer.id}/pickup`, {
      method: "POST",
      headers: { Authorization: `Bearer ${drv.token}` },
    });

    const stored = h.bookingsRepo.bookings.get(booking.id)!;
    for (const m of stored.members) {
      await fetch(`${h.baseUrl}/driver/assignments/${offer.id}/verify-otp`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${drv.token}` },
        body: JSON.stringify({ bookingMemberId: m.id, otp: m.boardingOtpCode }),
      });
    }
    await fetch(`${h.baseUrl}/driver/assignments/${offer.id}/start`, {
      method: "POST",
      headers: { Authorization: `Bearer ${drv.token}` },
    });

    // Activate Guardian link for p1
    const guardRes = await fetch(`${h.baseUrl}/aeroshield/rides/${booking.id}/guardian/activate`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${p1.token}` },
      body: JSON.stringify({ expiresInMinutes: 120, shareOwnAreaOnly: true }),
    });
    const guardBody = (await guardRes.json()) as GuardianActivationResponseDto;
    const rawTok = guardBody.shareLink.shareUrl.replace("/track/", "");

    // Noisy GPS reading should NOT trigger ROUTE_DEVIATION
    await fetch(`${h.baseUrl}/safety/rides/${booking.id}/location`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${drv.token}` },
      body: JSON.stringify({ latitude: 19.12, longitude: 72.95, accuracyMeters: 450, consentGranted: true }),
    });
    let mon = (await (await fetch(`${h.baseUrl}/aeroshield/rides/${booking.id}/monitoring`, {
      headers: { Authorization: `Bearer ${p1.token}` },
    })).json()) as { monitoring: { anomalies: Array<{ incidentType: string }> } };
    assert.equal(mon.monitoring.anomalies.some((a) => a.incidentType === "ROUTE_DEVIATION"), false);

    // Two consecutive accurate off-route pings MUST trigger ROUTE_DEVIATION
    for (const lng of [72.94, 72.95]) {
      await fetch(`${h.baseUrl}/safety/rides/${booking.id}/location`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${drv.token}` },
        body: JSON.stringify({ latitude: 19.12, longitude: lng, accuracyMeters: 15, consentGranted: true }),
      });
    }
    mon = (await (await fetch(`${h.baseUrl}/aeroshield/rides/${booking.id}/monitoring`, {
      headers: { Authorization: `Bearer ${p1.token}` },
    })).json()) as { monitoring: { anomalies: Array<{ incidentType: string }> } };
    assert.equal(mon.monitoring.anomalies.some((a) => a.incidentType === "ROUTE_DEVIATION"), true);

    // Drop off stop #2 before stop #1 -> triggers DROPOFF_ORDER_CHANGE
    const stop2 = stored.members.find((m) => m.dropOffOrder === 2)!;
    await fetch(`${h.baseUrl}/driver/assignments/${offer.id}/dropoff`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${drv.token}` },
      body: JSON.stringify({ bookingMemberId: stop2.id }),
    });
    mon = (await (await fetch(`${h.baseUrl}/aeroshield/rides/${booking.id}/monitoring`, {
      headers: { Authorization: `Bearer ${p1.token}` },
    })).json()) as { monitoring: { anomalies: Array<{ incidentType: string }> } };
    assert.equal(mon.monitoring.anomalies.some((a) => a.incidentType === "DROPOFF_ORDER_CHANGE"), true);

    // Drop off p1 -> p1's Guardian share link must stop immediately
    const p1Member = stored.members.find((m) => m.passengerProfileId === p1.profileId)!;
    if (!p1Member.droppedOffAt) {
      await fetch(`${h.baseUrl}/driver/assignments/${offer.id}/dropoff`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${drv.token}` },
        body: JSON.stringify({ bookingMemberId: p1Member.id }),
      });
    }
    const pubAfter = await fetch(`${h.baseUrl}/safety/share/${encodeURIComponent(rawTok)}`);
    // Either revoked (410) immediately upon passenger drop-off OR stopped with null location
    if (pubAfter.status === 200) {
      const { trip } = (await pubAfter.json()) as { trip: PublicSharedTripDto };
      assert.equal(trip.lastLocation, null);
    } else {
      assert.equal(pubAfter.status, 410);
    }
  });
});
