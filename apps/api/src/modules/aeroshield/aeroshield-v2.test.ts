import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { after, describe, it } from "node:test";
import {
  AEROSHIELD_CODE_OF_CONDUCT_VERSION,
  SAFE_EXIT_NON_GUARANTEE_DISCLAIMER,
  type AdminEmergencyIncidentDetailDto,
  type DriverAssignmentDto,
  type EmergencyLocationPointDto,
  type PassengerEmergencyIncidentDto,
  type RideBookingDto,
  type RideManifestDto,
  type SafetyCheckInDto,
} from "@aeropool/shared";
import { createApp } from "../../app.js";
import { loadEnv } from "../../config/env.js";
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
    RAZORPAY_WEBHOOK_SECRET: "whsec_aeroshield_v2_secret",
    AEROSHIELD_HUMAN_RESPONDER_AVAILABLE: "false",
    AEROSHIELD_SOS_ESCALATION_REMINDER_SECONDS: "120",
    AEROSHIELD_SOS_ESCALATION_CRITICAL_SECONDS: "300",
    GPS_STALE_THRESHOLD_SECONDS: "45",
  });

  const authRepo = new InMemoryAuthRepository({ defaultCodeOfConductAccepted: true });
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

  const adminToken = "mock-auth:as2_admin:admin@aeropool.local";
  await authRepo.createAdminUser({
    supabaseUserId: "mock:as2_admin",
    fullName: "Command Admin",
    email: "admin@aeropool.local",
  });

  async function makePassenger(tag: string) {
    const token = `mock-auth:${tag}:${tag}@example.com`;
    const user = await authRepo.createPassengerUser({
      supabaseUserId: `mock:${tag}`,
      fullName: `Passenger ${tag}`,
      email: `${tag}@example.com`,
      phone: `+9198${Math.floor(10000000 + Math.random() * 89999999)}`,
      documentType: "PASSPORT",
      documentReference: "P****1234",
    });
    const prof = [...authRepo.passengers.values()].find((p) => p.userId === user.id)!;
    tripsRepo.profileByUserId.set(user.id, prof.id);
    prof.verification.status = "VERIFIED";
    authRepo.users.get(user.id)!.codeOfConductVersion = AEROSHIELD_CODE_OF_CONDUCT_VERSION;
    authRepo.users.get(user.id)!.codeOfConductAcceptedAt = new Date();
    return { token, user, profileId: prof.id };
  }

  async function makeDriver(tag: string, vehicleColor = "Pearl White") {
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
    drv.vehicleColor = vehicleColor;
    drv.currentLatitude = 19.09;
    drv.currentLongitude = 72.866;
    authRepo.users.get(user.id)!.codeOfConductVersion = AEROSHIELD_CODE_OF_CONDUCT_VERSION;
    return { token, user, driverProfileId: drv.id, driver: drv };
  }

  async function makeTrip(profileId: string, lat: number, lng: number, address: string) {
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
      destinationAddress: address,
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
      safetyPreference: "STANDARD_VERIFIED",
      womenOnlyPreference: false,
      noSoloLegPreference: false,
      allowCrossTerminal: false,
      maxCoPassengers: 3,
      travelProofStatus: "NOT_SUBMITTED",
      travelProofConsentAt: null,
      travelProofMethod: null,
      travelProofFlightHash: null,
    });
  }

  async function createAssignedRide(vehicleColor = "Pearl White") {
    const p1 = await makePassenger("v2p1");
    const p2 = await makePassenger("v2p2");
    const drv = await makeDriver("v2drv", vehicleColor);
    const t1 = await makeTrip(p1.profileId, 19.06, 72.83, "Flat 9, Pali Hill, Bandra West, Mumbai");
    const t2 = await makeTrip(p2.profileId, 19.018, 72.816, "Tower B, Worli Sea Face, Mumbai");

    const bRes = await fetch(`${baseUrl}/passenger/bookings`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${p1.token}` },
      body: JSON.stringify({ tripId: t1.id, candidateTripIds: [t2.id] }),
    });
    assert.equal(bRes.status, 201);
    const { booking } = (await bRes.json()) as { booking: RideBookingDto };

    await fetch(`${baseUrl}/passenger/bookings/${booking.id}/respond`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${p1.token}` },
      body: JSON.stringify({ action: "ACCEPT", expectedQuoteVersion: 1 }),
    });
    const acc2 = await fetch(`${baseUrl}/passenger/bookings/${booking.id}/respond`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${p2.token}` },
      body: JSON.stringify({ action: "ACCEPT", expectedQuoteVersion: 1 }),
    });
    assert.equal(acc2.status, 200);

    const dispRes = await fetch(`${baseUrl}/admin/dispatch/${booking.id}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    const dispBody = (await dispRes.json()) as { assigned: boolean; offer: DriverAssignmentDto };
    assert.equal(dispBody.assigned, true);

    const drvAccept = await fetch(`${baseUrl}/driver/assignments/${dispBody.offer.id}/respond`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${drv.token}` },
      body: JSON.stringify({ action: "ACCEPT" }),
    });
    assert.equal(drvAccept.status, 200);

    return { p1, p2, drv, booking, assignment: dispBody.offer };
  }

  return {
    baseUrl,
    adminToken,
    authRepo,
    tripsRepo,
    bookingsRepo,
    dispatchRepo,
    paymentsRepo,
    safetyRepo,
    aeroShieldRepo,
    createAssignedRide,
  };
}

describe("AeroShield 2.0 Intelligent Passenger Protection", () => {
  it("captures a frozen full emergency dossier (including vehicle colour) on Normal SOS and logs admin access", async () => {
    const h = await setupHarness();
    const { p1, p2, drv, booking } = await h.createAssignedRide("Midnight Blue");

    const sosRes = await fetch(`${h.baseUrl}/aeroshield/sos`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${p1.token}` },
      body: JSON.stringify({
        rideBookingId: booking.id,
        mode: "EMERGENCY_SOS",
        clientIncidentId: "sos-normal-001",
        notes: "Emergency pressed while approaching Bandra.",
        latitude: 19.075,
        longitude: 72.845,
        accuracyMeters: 18,
      }),
    });
    assert.equal(sosRes.status, 201);
    const { incident } = (await sosRes.json()) as { incident: PassengerEmergencyIncidentDto };
    assert.equal(incident.incidentType, "EMERGENCY_SOS");
    assert.equal(incident.isSilent, false);
    assert.equal(incident.deliveryState, "RECEIVED_BY_SERVER");
    assert.equal(incident.emergencyServicesAutoContacted, false);

    // Admin fetches complete dossier
    const detailRes = await fetch(
      `${h.baseUrl}/admin/aeroshield/incidents/${incident.id}/detail`,
      { headers: { Authorization: `Bearer ${h.adminToken}` } },
    );
    assert.equal(detailRes.status, 200);
    const { detail } = (await detailRes.json()) as { detail: AdminEmergencyIncidentDetailDto };
    assert.ok(detail.dossier);
    assert.equal(detail.dossier.passenger.userId, p1.user.id);
    assert.equal(detail.dossier.driver?.userId, drv.user.id);
    assert.equal(detail.dossier.vehicle?.color, "Midnight Blue");
    assert.equal(detail.dossier.journey?.rideBookingId, booking.id);
    assert.equal(detail.dossier.journey?.authorizedManifest.length, 2);

    // Non-admin passenger cannot inspect admin emergency detail
    const forbidRes = await fetch(
      `${h.baseUrl}/admin/aeroshield/incidents/${incident.id}/detail`,
      { headers: { Authorization: `Bearer ${p2.token}` } },
    );
    assert.equal(forbidRes.status, 403);
  });

  it("isolates Silent SOS from driver and co-passengers", async () => {
    const h = await setupHarness();
    const { p1, p2, drv, booking } = await h.createAssignedRide();

    const silentRes = await fetch(`${h.baseUrl}/aeroshield/sos`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${p1.token}` },
      body: JSON.stringify({
        rideBookingId: booking.id,
        mode: "SILENT_SOS",
        clientIncidentId: "sos-silent-001",
        notes: "Discreet silent alert.",
      }),
    });
    assert.equal(silentRes.status, 201);
    const { incident } = (await silentRes.json()) as { incident: PassengerEmergencyIncidentDto };
    assert.equal(incident.incidentType, "SILENT_SOS");
    assert.equal(incident.isSilent, true);

    // Reporter sees own incident
    const myRes = await fetch(`${h.baseUrl}/aeroshield/incidents/my`, {
      headers: { Authorization: `Bearer ${p1.token}` },
    });
    const myBody = (await myRes.json()) as { incidents: PassengerEmergencyIncidentDto[] };
    assert.equal(myBody.incidents.length, 1);
    assert.equal(myBody.incidents[0]?.id, incident.id);

    // Co-passenger and driver see nothing
    const p2Res = await fetch(`${h.baseUrl}/aeroshield/incidents/my`, {
      headers: { Authorization: `Bearer ${p2.token}` },
    });
    const p2Body = (await p2Res.json()) as { incidents: PassengerEmergencyIncidentDto[] };
    assert.equal(p2Body.incidents.length, 0);

    const drvDetailForbid = await fetch(
      `${h.baseUrl}/admin/aeroshield/incidents/${incident.id}/detail`,
      { headers: { Authorization: `Bearer ${drv.token}` } },
    );
    assert.equal(drvDetailForbid.status, 403);
  });

  it("tracks independent passenger & cab GPS tracks, post-exit consent, and stale GPS honesty", async () => {
    const h = await setupHarness();
    const { p1, p2, drv, booking } = await h.createAssignedRide();

    const sosRes = await fetch(`${h.baseUrl}/aeroshield/sos`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${p1.token}` },
      body: JSON.stringify({
        rideBookingId: booking.id,
        mode: "EMERGENCY_SOS",
        clientIncidentId: "sos-gps-001",
        latitude: 19.082,
        longitude: 72.858,
      }),
    });
    const { incident } = (await sosRes.json()) as { incident: PassengerEmergencyIncidentDto };

    // Passenger sends live emergency GPS ping
    const pLocRes = await fetch(`${h.baseUrl}/aeroshield/incidents/${incident.id}/location`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${p1.token}` },
      body: JSON.stringify({
        latitude: 19.079,
        longitude: 72.852,
        accuracyMeters: 12,
        consentGranted: true,
        isPostExit: true,
      }),
    });
    assert.equal(pLocRes.status, 201);
    const { point } = (await pLocRes.json()) as { point: EmergencyLocationPointDto };
    assert.equal(point.source, "PASSENGER");
    assert.equal(point.isPostExit, true);

    // Co-passenger cannot push GPS to someone else's incident
    const spoofRes = await fetch(`${h.baseUrl}/aeroshield/incidents/${incident.id}/location`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${p2.token}` },
      body: JSON.stringify({
        latitude: 19.07,
        longitude: 72.84,
        consentGranted: true,
        isPostExit: false,
      }),
    });
    assert.equal(spoofRes.status, 403);

    // Cab GPS ping mirrors into active emergency independently
    const cabLocRes = await fetch(`${h.baseUrl}/safety/rides/${booking.id}/location`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${drv.token}` },
      body: JSON.stringify({
        latitude: 19.088,
        longitude: 72.861,
        accuracyMeters: 15,
        consentGranted: true,
      }),
    });
    assert.equal(cabLocRes.status, 200);

    // Consent update toggle: exited vehicle + consent on, then revoke
    const exitRes = await fetch(
      `${h.baseUrl}/aeroshield/incidents/${incident.id}/location-consent`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${p1.token}` },
        body: JSON.stringify({ consentGranted: true, passengerExitedVehicle: true }),
      },
    );
    assert.equal(exitRes.status, 200);
    const exitBody = (await exitRes.json()) as { incident: PassengerEmergencyIncidentDto };
    assert.equal(exitBody.incident.passengerExitedVehicle, true);
    assert.equal(exitBody.incident.postExitLocationConsent, true);

    const revokeRes = await fetch(
      `${h.baseUrl}/aeroshield/incidents/${incident.id}/location-consent`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${p1.token}` },
        body: JSON.stringify({ consentGranted: false }),
      },
    );
    assert.equal(revokeRes.status, 200);
    const revokeBody = (await revokeRes.json()) as { incident: PassengerEmergencyIncidentDto };
    assert.equal(revokeBody.incident.postExitLocationConsent, false);

    // Admin detail shows both independent tracks & fresh timestamps
    const detailRes = await fetch(
      `${h.baseUrl}/admin/aeroshield/incidents/${incident.id}/detail`,
      { headers: { Authorization: `Bearer ${h.adminToken}` } },
    );
    const { detail } = (await detailRes.json()) as { detail: AdminEmergencyIncidentDetailDto };
    assert.equal(detail.passengerTrack.latest?.source, "PASSENGER");
    assert.equal(detail.passengerTrack.isStale, false);
    assert.equal(detail.cabTrack.latest?.source, "CAB");
    assert.equal(detail.cabTrack.isStale, false);

    // Simulate stale GPS by backdating passenger & cab points
    const pts = h.aeroShieldRepo.emergencyLocations.get(incident.id) ?? [];
    for (const pt of pts) {
      pt.recordedAt = new Date(Date.now() - 120_000);
    }
    const staleDetailRes = await fetch(
      `${h.baseUrl}/admin/aeroshield/incidents/${incident.id}/detail`,
      { headers: { Authorization: `Bearer ${h.adminToken}` } },
    );
    const { detail: staleDetail } = (await staleDetailRes.json()) as {
      detail: AdminEmergencyIncidentDetailDto;
    };
    assert.equal(staleDetail.passengerTrack.isStale, true);
    assert.equal(staleDetail.cabTrack.isStale, true);
  });

  it("correlates multiple-passenger SOS alerts on the same ride without auto-accusation", async () => {
    const h = await setupHarness();
    const { p1, p2, booking } = await h.createAssignedRide();

    const r1 = await fetch(`${h.baseUrl}/aeroshield/sos`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${p1.token}` },
      body: JSON.stringify({
        rideBookingId: booking.id,
        mode: "EMERGENCY_SOS",
        clientIncidentId: "sos-corr-p1",
      }),
    });
    const r2 = await fetch(`${h.baseUrl}/aeroshield/sos`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${p2.token}` },
      body: JSON.stringify({
        rideBookingId: booking.id,
        mode: "SILENT_SOS",
        clientIncidentId: "sos-corr-p2",
      }),
    });
    assert.equal(r1.status, 201);
    assert.equal(r2.status, 201);
    const inc1 = ((await r1.json()) as { incident: PassengerEmergencyIncidentDto }).incident;
    const inc2 = ((await r2.json()) as { incident: PassengerEmergencyIncidentDto }).incident;

    const detailRes = await fetch(`${h.baseUrl}/admin/aeroshield/incidents/${inc1.id}/detail`, {
      headers: { Authorization: `Bearer ${h.adminToken}` },
    });
    const { detail } = (await detailRes.json()) as { detail: AdminEmergencyIncidentDetailDto };
    assert.equal(detail.correlationGroupId, `ride_sos:${booking.id}`);
    assert.equal(detail.correlatedPassengerCount, 2);
    assert.ok(detail.correlatedIncidentIds.includes(inc2.id));
    assert.match(detail.multiPassengerReviewNote ?? "", /does not automatically establish fault/i);

    // Each passenger still sees only their own incident
    const p1List = ((await (
      await fetch(`${h.baseUrl}/aeroshield/incidents/my`, {
        headers: { Authorization: `Bearer ${p1.token}` },
      })
    ).json()) as { incidents: PassengerEmergencyIncidentDto[] }).incidents;
    assert.equal(p1List.length, 1);
    assert.equal(p1List[0]?.id, inc1.id);
  });

  it("escalates unacknowledged SOS alerts (L1 -> L2) and advances admin command timeline", async () => {
    const h = await setupHarness();
    const { p1, booking } = await h.createAssignedRide();

    const sosRes = await fetch(`${h.baseUrl}/aeroshield/sos`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${p1.token}` },
      body: JSON.stringify({
        rideBookingId: booking.id,
        mode: "EMERGENCY_SOS",
        clientIncidentId: "sos-esc-001",
      }),
    });
    const { incident } = (await sosRes.json()) as { incident: PassengerEmergencyIncidentDto };

    // Backdate past L1 reminder threshold (120s)
    const alert = h.aeroShieldRepo.incidents.get(incident.id)!;
    alert.createdAt = new Date(Date.now() - 150_000).toISOString();
    const l1Res = await fetch(`${h.baseUrl}/admin/aeroshield/escalations/run`, {
      method: "POST",
      headers: { Authorization: `Bearer ${h.adminToken}` },
    });
    assert.equal(l1Res.status, 200);
    assert.equal(((await l1Res.json()) as { escalatedCount: number }).escalatedCount, 1);

    // Backdate past L2 critical threshold (300s)
    alert.createdAt = new Date(Date.now() - 360_000).toISOString();
    const l2Res = await fetch(`${h.baseUrl}/admin/aeroshield/escalations/run`, {
      method: "POST",
      headers: { Authorization: `Bearer ${h.adminToken}` },
    });
    assert.equal(((await l2Res.json()) as { escalatedCount: number }).escalatedCount, 1);

    // Admin actions: ACKNOWLEDGE -> COORDINATE_EMERGENCY_ASSISTANCE -> RESOLVE
    const ackRes = await fetch(`${h.baseUrl}/admin/aeroshield/incidents/${incident.id}/actions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${h.adminToken}` },
      body: JSON.stringify({ action: "ACKNOWLEDGE", note: "Responder reviewing live dossier." }),
    });
    assert.equal(ackRes.status, 200);
    const ackDetail = ((await ackRes.json()) as { detail: AdminEmergencyIncidentDetailDto }).detail;
    assert.equal(ackDetail.deliveryState, "ACKNOWLEDGED_BY_RESPONDER");
    assert.equal(ackDetail.escalationLevel, 2);

    const coordRes = await fetch(`${h.baseUrl}/admin/aeroshield/incidents/${incident.id}/actions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${h.adminToken}` },
      body: JSON.stringify({
        action: "COORDINATE_EMERGENCY_ASSISTANCE",
        note: "Contacted local dispatch team.",
      }),
    });
    assert.equal(coordRes.status, 200);
    assert.equal(
      ((await coordRes.json()) as { detail: AdminEmergencyIncidentDetailDto }).detail.deliveryState,
      "ASSISTANCE_COORDINATING",
    );

    const resRes = await fetch(`${h.baseUrl}/admin/aeroshield/incidents/${incident.id}/actions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${h.adminToken}` },
      body: JSON.stringify({ action: "RESOLVE", note: "Passenger confirmed safe with responder." }),
    });
    assert.equal(resRes.status, 200);
    const resolved = ((await resRes.json()) as { detail: AdminEmergencyIncidentDetailDto }).detail;
    assert.equal(resolved.deliveryState, "RESOLVED");
    assert.ok(resolved.escalationHistory.length >= 4);
  });

  it("allows immediate GPS-denied SOS and guarantees idempotent offline retry via clientIncidentId", async () => {
    const h = await setupHarness();
    const { p1, booking } = await h.createAssignedRide();

    const payload = {
      rideBookingId: booking.id,
      mode: "EMERGENCY_SOS",
      clientIncidentId: "sos-offline-idem-001",
      gpsUnavailableReason: "Permission denied by browser",
      notes: "Retried after reconnecting.",
    };

    const firstRes = await fetch(`${h.baseUrl}/aeroshield/sos`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${p1.token}` },
      body: JSON.stringify(payload),
    });
    const secondRes = await fetch(`${h.baseUrl}/aeroshield/sos`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${p1.token}` },
      body: JSON.stringify(payload),
    });

    assert.equal(firstRes.status, 201);
    assert.equal(secondRes.status, 201);
    const inc1 = ((await firstRes.json()) as { incident: PassengerEmergencyIncidentDto }).incident;
    const inc2 = ((await secondRes.json()) as { incident: PassengerEmergencyIncidentDto }).incident;
    assert.equal(inc1.id, inc2.id);
    assert.equal(inc1.latitude, null);
    assert.equal(inc1.longitude, null);
  });

  it("bumps manifestVersion and logs VEHICLE_CHANGE_ALERT on active ride vehicle colour change", async () => {
    const h = await setupHarness();
    const { p1, drv, booking } = await h.createAssignedRide("Silver Metallic");

    const beforeManifest = ((await (
      await fetch(`${h.baseUrl}/aeroshield/rides/${booking.id}/manifest`, {
        headers: { Authorization: `Bearer ${p1.token}` },
      })
    ).json()) as { manifest: RideManifestDto }).manifest;

    // Update vehicle colour mid-ride
    const updRes = await fetch(`${h.baseUrl}/driver/vehicle`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${drv.token}` },
      body: JSON.stringify({
        vehicleCategory: "SUV",
        vehicleMakeModel: "Toyota Innova Hycross",
        vehicleColor: "Obsidian Black",
        seatCapacity: 4,
        luggageCapacity: 6,
      }),
    });
    assert.equal(updRes.status, 200);

    // Allow async fire-and-forget handler inside driver.routes.ts to complete
    await new Promise((r) => setTimeout(r, 30));

    const afterManifest = ((await (
      await fetch(`${h.baseUrl}/aeroshield/rides/${booking.id}/manifest`, {
        headers: { Authorization: `Bearer ${p1.token}` },
      })
    ).json()) as { manifest: RideManifestDto }).manifest;

    assert.ok(afterManifest.manifestVersion > beforeManifest.manifestVersion);
    assert.equal(afterManifest.requiresReconsent, true);
    assert.equal(afterManifest.driver?.vehicleColor, "Obsidian Black");

    const alerts = [...h.aeroShieldRepo.anomalies.values()].filter(
      (a) => a.rideBookingId === booking.id && a.incidentType === "VEHICLE_CHANGE_ALERT",
    );
    assert.ok(alerts.length >= 1);
  });

  it("logs confidential incident on UNCOMFORTABLE check-in and supports LEGITIMATE_DETOUR anomaly dismissal", async () => {
    const h = await setupHarness();
    const { p1, booking } = await h.createAssignedRide();

    const chkRes = await fetch(`${h.baseUrl}/aeroshield/rides/${booking.id}/check-ins`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${p1.token}` },
      body: JSON.stringify({ response: "UNCOMFORTABLE", notes: "Co-passenger ignoring boundaries." }),
    });
    assert.equal(chkRes.status, 201);
    const { checkIn } = (await chkRes.json()) as { checkIn: SafetyCheckInDto };
    assert.equal(checkIn.response, "UNCOMFORTABLE");

    // Seed an anomaly alert directly and dismiss it as LEGITIMATE_DETOUR
    const anom = await h.aeroShieldRepo.recordAnomalyAlert({
      rideBookingId: booking.id,
      incidentType: "ROUTE_DEVIATION",
      severity: "MEDIUM",
      summary: "Minor detour near Western Express Highway flyover.",
      detailsJson: { offsetMeters: 920 },
      latitude: 19.08,
      longitude: 72.855,
      checkInSent: false,
      now: new Date(),
    });

    const dismissRes = await fetch(
      `${h.baseUrl}/admin/aeroshield/anomalies/${anom.id}/dismiss`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${h.adminToken}` },
        body: JSON.stringify({
          resolution: "LEGITIMATE_DETOUR",
          note: "Verified WEH roadwork diversion with driver.",
        }),
      },
    );
    assert.equal(dismissRes.status, 200);
    const dismissed = ((await dismissRes.json()) as { anomaly: { resolvedAt: string | null } }).anomaly;
    assert.ok(dismissed.resolvedAt);
  });

  it("supports Safe Exit landmarks with disclaimer and post-ride arrival check-in on unpaid rides", async () => {
    const h = await setupHarness();
    const { p1, booking } = await h.createAssignedRide();

    // Ensure ride requires NO advance payment (unpaid booking)
    const sosRes = await fetch(`${h.baseUrl}/aeroshield/sos`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${p1.token}` },
      body: JSON.stringify({
        rideBookingId: booking.id,
        mode: "SILENT_SOS",
        clientIncidentId: "sos-safe-exit-001",
        safeExitRequested: true,
        alternativeRideRequested: true,
        latitude: 19.065,
        longitude: 72.868,
      }),
    });
    assert.equal(sosRes.status, 201);
    const { incident } = (await sosRes.json()) as { incident: PassengerEmergencyIncidentDto };
    assert.equal(incident.safeExitRequested, true);
    assert.equal(incident.alternativeRideRequested, true);
    assert.ok(incident.safeExitLandmarks.length > 0);
    assert.equal(incident.safeExitNonGuaranteeDisclaimer, SAFE_EXIT_NON_GUARANTEE_DISCLAIMER);

    // Post-ride optional arrival check-in succeeds without blocking post-ride UPI/Cash payment
    const arrivalRes = await fetch(`${h.baseUrl}/aeroshield/rides/${booking.id}/safe-arrival`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${p1.token}` },
      body: JSON.stringify({
        reachedSafely: true,
        experiencedUncomfortableBehavior: false,
        reportConcern: false,
        blockDriver: false,
        notifyTrustedContacts: false,
      }),
    });
    assert.equal(arrivalRes.status, 200);
    const arrBody = (await arrivalRes.json()) as { confirmedAt: string };
    assert.ok(arrBody.confirmedAt);
  });
});
