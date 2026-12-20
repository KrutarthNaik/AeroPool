import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, it } from "node:test";
import type {
  FlightLookupResultDto,
  GeocodeResultDto,
  PassengerTripDto,
  PlaceAutocompleteResponseDto,
  RouteEstimateDto,
} from "@aeropool/shared";
import { createApp } from "../../app.js";
import { loadEnv } from "../../config/env.js";
import { InMemoryAuthRepository } from "../auth/auth.repository.js";
import { MockClerkIdentityResolver } from "../auth/clerk-verifier.js";
import {
  LiveFlightAwareAdapter,
  MockFlightAwareAdapter,
} from "../flights/flightaware.adapter.js";
import { MockGoogleMapsAdapter } from "../routing/maps.adapter.js";
import { InMemoryTripsRepository } from "./trips.repository.js";

describe("@aeropool/api passenger trips, flights & maps integration", () => {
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

  async function startServer() {
    const env = loadEnv({
      NODE_ENV: "test",
      AUTH_PROVIDER_MODE: "mock",
      FLIGHT_PROVIDER_MODE: "mock",
      MAPS_PROVIDER_MODE: "mock",
    });
    const authRepo = new InMemoryAuthRepository();
    const tripsRepo = new InMemoryTripsRepository();
    const flightProvider = new MockFlightAwareAdapter();
    const mapsProvider = new MockGoogleMapsAdapter();

    const app = createApp(env, {
      authRepository: authRepo,
      identityResolver: new MockClerkIdentityResolver(),
      tripsRepository: tripsRepo,
      flightProvider,
      mapsProvider,
    });
    const server = createServer(app);
    servers.push(server);

    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => resolve());
    });
    const address = server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${address.port}/api/v1`;

    // Register a test passenger and map profileId in tripsRepo
    const passengerToken = "mock-clerk:user_trip_p1:trip@example.com";
    const user = await authRepo.createPassengerUser({
      clerkUserId: "mock:user_trip_p1",
      email: "trip@example.com",
      fullName: "Trip Passenger",
      documentType: "PASSPORT",
      documentReference: "P1234567",
    });
    const profile = [...authRepo.passengers.values()][0]!;
    tripsRepo.profileByUserId.set(user.id, profile.id);

    // Register a driver to verify RBAC blocks non-passengers
    const driverToken = "mock-clerk:user_trip_d1:driver@example.com";
    await authRepo.createDriverUser({
      clerkUserId: "mock:user_trip_d1",
      email: "driver@example.com",
      fullName: "Trip Driver",
      vehicleMakeModel: "Toyota Innova",
      vehiclePlateNumber: "MH02TR1234",
      seatCapacity: 4,
      luggageCapacity: 4,
      licenseNumber: "DL-TRIP-12345",
      licenseExpiryDate: new Date("2030-01-01"),
      rcNumber: "RC-TRIP-12345",
    });

    return { baseUrl, passengerToken, driverToken, flightProvider, tripsRepo, authRepo };
  }

  it("caches FlightAware lookup responses and returns graceful fallback on upstream errors", async () => {
    const env = loadEnv({
      NODE_ENV: "test",
      FLIGHT_PROVIDER_MODE: "live",
      FLIGHTAWARE_API_KEY: "test-key",
    });
    let calls = 0;
    const failingAdapter = new LiveFlightAwareAdapter(env, async () => {
      calls += 1;
      return new Response("Upstream down", { status: 503 });
    });

    const failed = await failingAdapter.lookupFlight({
      airportCode: "BOM",
      flightNumber: "AI101",
      arrivalDate: "2026-12-22",
    });
    assert.equal(failed.available, false);
    assert.equal(calls, 1);

    const mock = new MockFlightAwareAdapter();
    const first = await mock.lookupFlight({
      airportCode: "BOM",
      flightNumber: "6E501",
      arrivalDate: "2026-12-22",
    });
    assert.equal(first.available, true);
    assert.equal(first.cached, false);
    assert.equal(first.terminalCode, "T1");

    const second = await mock.lookupFlight({
      airportCode: "BOM",
      flightNumber: "6E501",
      arrivalDate: "2026-12-22",
    });
    assert.equal(second.cached, true);
  });

  it("handles places autocomplete, geocoding, route estimation, and Mumbai bounds", async () => {
    const { baseUrl, passengerToken } = await startServer();

    const acRes = await fetch(`${baseUrl}/maps/autocomplete?query=Bandra`, {
      headers: { Authorization: `Bearer ${passengerToken}` },
    });
    assert.equal(acRes.status, 200);
    const ac = (await acRes.json()) as PlaceAutocompleteResponseDto;
    assert.ok(ac.suggestions.length >= 1);
    assert.equal(ac.providerMode, "mock");

    const geoRes = await fetch(
      `${baseUrl}/maps/geocode?placeId=${ac.suggestions[0]!.placeId}`,
      { headers: { Authorization: `Bearer ${passengerToken}` } },
    );
    assert.equal(geoRes.status, 200);
    const geo = (await geoRes.json()) as GeocodeResultDto;
    assert.equal(geo.withinServiceArea, true);

    const routeRes = await fetch(`${baseUrl}/maps/route`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${passengerToken}`,
      },
      body: JSON.stringify({
        airportCode: "BOM",
        terminalCode: "T2",
        destinationLatitude: geo.latitude,
        destinationLongitude: geo.longitude,
      }),
    });
    assert.equal(routeRes.status, 200);
    const route = (await routeRes.json()) as RouteEstimateDto;
    assert.ok(route.distanceMeters > 1000);
    assert.ok(route.durationSeconds >= 300);

    // Out-of-bounds destination rejected
    const badRoute = await fetch(`${baseUrl}/maps/route`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${passengerToken}`,
      },
      body: JSON.stringify({
        airportCode: "BOM",
        terminalCode: "T2",
        destinationLatitude: 28.6139,
        destinationLongitude: 77.209,
      }),
    });
    assert.equal(badRoute.status, 400);
  });

  it("registers trips, falls back to manual arrival, hashes boarding pass consent, and recalculates pickup window on delay", async () => {
    const { baseUrl, passengerToken, driverToken, flightProvider, tripsRepo, authRepo } =
      await startServer();

    // RBAC: driver cannot create passenger trips
    const driverForbidden = await fetch(`${baseUrl}/passenger/trips`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${driverToken}`,
      },
      body: JSON.stringify({}),
    });
    assert.equal(driverForbidden.status, 403);

    // Flight XX000 unavailable -> 422 unless manualArrivalTime supplied
    const unavailableRes = await fetch(`${baseUrl}/passenger/trips`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${passengerToken}`,
      },
      body: JSON.stringify({
        terminalCode: "T2",
        flightNumber: "XX000",
        arrivalDate: "2026-12-22",
        arrivalTimeSource: "FLIGHTAWARE",
        destinationAddress: "Bandra West, Mumbai",
        destinationLatitude: 19.0596,
        destinationLongitude: 72.8295,
      }),
    });
    assert.equal(unavailableRes.status, 422);

    // Register with FlightAware lookup + boarding-pass consent (distinct from identity verification!)
    const createRes = await fetch(`${baseUrl}/passenger/trips`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${passengerToken}`,
      },
      body: JSON.stringify({
        terminalCode: "T2",
        flightNumber: "AI101",
        arrivalDate: "2026-12-22",
        arrivalTimeSource: "FLIGHTAWARE",
        destinationPlaceId: "mock_bandra_west",
        destinationAddress: "Bandra West, Mumbai",
        destinationLatitude: 19.0596,
        destinationLongitude: 72.8295,
        seatCount: 2,
        luggageCount: 2,
        luggageSize: "LARGE",
        pickupReadinessMinutes: 30,
        maxWaitingMinutes: 45,
        maxAdditionalTravelMinutes: 25,
        matchingPreference: "SAME_OR_DIFFERENT_FLIGHT",
        boardingPassConsent: true,
        boardingPassRef: "SENSITIVE-PNR-9988",
      }),
    });
    assert.equal(createRes.status, 201);
    const { trip } = (await createRes.json()) as { trip: PassengerTripDto };
    assert.equal(trip.status, "UNMATCHED");
    assert.equal(trip.travelProofStatus, "CONSENT_RECORDED");
    assert.equal(JSON.stringify(trip).includes("SENSITIVE-PNR-9988"), false);

    // Raw PNR is NOT stored in repository either — only SHA-256 hash
    const rawStored = tripsRepo.trips.get(trip.id)!;
    assert.equal(rawStored.travelProofFlightHash?.length, 64);
    assert.notEqual(rawStored.travelProofFlightHash, "SENSITIVE-PNR-9988");

    // Identity verification status remains strictly PENDING (unchanged by boarding pass!)
    const passengerProfile = [...authRepo.passengers.values()][0]!;
    assert.equal(passengerProfile.verification.status, "PENDING");

    // Simulate a 60-minute delay on AI101 and refresh flight
    const originalPickupStart = new Date(trip.pickupWindowStart).getTime();
    flightProvider.setMockDelay("AI101", 60);

    const refreshRes = await fetch(`${baseUrl}/passenger/trips/${trip.id}/refresh-flight`, {
      method: "POST",
      headers: { Authorization: `Bearer ${passengerToken}` },
    });
    assert.equal(refreshRes.status, 200);
    const refreshed = (await refreshRes.json()) as {
      updated: boolean;
      delayChanged: boolean;
      trip: PassengerTripDto;
    };
    assert.equal(refreshed.updated, true);
    assert.equal(refreshed.delayChanged, true);
    assert.equal(refreshed.trip.flightStatus, "DELAYED");
    assert.equal(refreshed.trip.delayMinutes, 60);
    assert.equal(
      new Date(refreshed.trip.pickupWindowStart).getTime() - originalPickupStart,
      60 * 60_000,
    );

    // Edit UNMATCHED trip
    const editRes = await fetch(`${baseUrl}/passenger/trips/${trip.id}`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${passengerToken}`,
      },
      body: JSON.stringify({
        seatCount: 3,
        matchingPreference: "SAME_FLIGHT_ONLY",
      }),
    });
    assert.equal(editRes.status, 200);
    const edited = (await editRes.json()) as { trip: PassengerTripDto };
    assert.equal(edited.trip.seatCount, 3);
    assert.equal(edited.trip.matchingPreference, "SAME_FLIGHT_ONLY");

    // Cancel UNMATCHED trip, then verify further edits are blocked (409)
    const cancelRes = await fetch(`${baseUrl}/passenger/trips/${trip.id}/cancel`, {
      method: "POST",
      headers: { Authorization: `Bearer ${passengerToken}` },
    });
    assert.equal(cancelRes.status, 200);
    const cancelled = (await cancelRes.json()) as { trip: PassengerTripDto };
    assert.equal(cancelled.trip.status, "CANCELLED");

    const editAfterCancel = await fetch(`${baseUrl}/passenger/trips/${trip.id}`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${passengerToken}`,
      },
      body: JSON.stringify({ seatCount: 1 }),
    });
    assert.equal(editAfterCancel.status, 409);
  });

  it("exposes GET /api/v1/flights/lookup for authenticated passengers", async () => {
    const { baseUrl, passengerToken } = await startServer();
    const res = await fetch(
      `${baseUrl}/flights/lookup?flightNumber=AI999D&arrivalDate=2026-12-22`,
      { headers: { Authorization: `Bearer ${passengerToken}` } },
    );
    assert.equal(res.status, 200);
    const body = (await res.json()) as { flight: FlightLookupResultDto };
    assert.equal(body.flight.flightStatus, "DELAYED");
    assert.equal(body.flight.delayMinutes, 45);
  });
});
