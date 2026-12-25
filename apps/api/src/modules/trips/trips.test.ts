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
  RouteMatrixResponseDto,
} from "@aeropool/shared";
import { createApp } from "../../app.js";
import { loadEnv } from "../../config/env.js";
import { InMemoryAuthRepository } from "../auth/auth.repository.js";
import { MockAuthIdentityResolver } from "../auth/supabase-verifier.js";
import {
  AviationstackFlightAdapter,
  MockFlightAdapter,
} from "../flights/aviationstack.adapter.js";
import { InMemoryApiUsageBudgetStore } from "../flights/usage-budget.js";
import { InMemoryMatchingRepository } from "../matching/matching.repository.js";
import { GeoapifyMapsAdapter, MockMapsAdapter } from "../routing/maps.adapter.js";
import { InMemoryTripsRepository } from "./trips.repository.js";

describe("@aeropool/api passenger trips, Aviationstack & Geoapify integration", () => {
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

  async function startServer(envOverrides: Record<string, string | undefined> = {}) {
    const env = loadEnv({
      NODE_ENV: "test",
      AUTH_PROVIDER_MODE: "mock",
      FLIGHT_PROVIDER_MODE: "mock",
      MAPS_PROVIDER_MODE: "mock",
      ...envOverrides,
    });
    const authRepo = new InMemoryAuthRepository();
    const tripsRepo = new InMemoryTripsRepository();
    const matchingRepo = new InMemoryMatchingRepository(tripsRepo, authRepo);
    const flightProvider = new MockFlightAdapter();
    const mapsProvider = new MockMapsAdapter();

    const app = createApp(env, {
      authRepository: authRepo,
      identityResolver: new MockAuthIdentityResolver(),
      tripsRepository: tripsRepo,
      matchingRepository: matchingRepo,
      flightProvider,
      mapsProvider,
      apiUsageBudgetStore: new InMemoryApiUsageBudgetStore(),
    });
    const server = createServer(app);
    servers.push(server);

    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => resolve());
    });
    const address = server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${address.port}/api/v1`;

    // Register a test passenger and map profileId in tripsRepo
    const passengerToken = "mock-auth:user_trip_p1:trip@example.com";
    const user = await authRepo.createPassengerUser({
      supabaseUserId: "mock:user_trip_p1",
      email: "trip@example.com",
      fullName: "Trip Passenger",
      documentType: "PASSPORT",
      documentReference: "P1234567",
    });
    const profile = [...authRepo.passengers.values()][0]!;
    tripsRepo.profileByUserId.set(user.id, profile.id);

    // Register a driver to verify RBAC blocks non-passengers
    const driverToken = "mock-auth:user_trip_d1:driver@example.com";
    await authRepo.createDriverUser({
      supabaseUserId: "mock:user_trip_d1",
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

  it("validates Geoapify coordinate ordering, unit conversion, geocode cache reuse, reverse geocode & route matrix", async () => {
    const env = loadEnv({
      NODE_ENV: "test",
      MAPS_PROVIDER_MODE: "live",
      GEOAPIFY_API_KEY: "test-geoapify-key",
    });

    const seenUrls: string[] = [];
    const seenBodies: Array<Record<string, unknown>> = [];
    const adapter = new GeoapifyMapsAdapter(env, async (input, init) => {
      const url = String(input);
      seenUrls.push(url);
      if (init?.body) {
        seenBodies.push(JSON.parse(String(init.body)) as Record<string, unknown>);
      }

      if (url.includes("/v1/geocode/autocomplete")) {
        assert.ok(url.includes("bias=proximity%3A72.8656%2C19.0896"));
        return new Response(
          JSON.stringify({
            features: [
              {
                properties: {
                  place_id: "geo_bandra_1",
                  address_line1: "Bandra West",
                  address_line2: "Mumbai, Maharashtra, India",
                  formatted: "Bandra West, Mumbai, Maharashtra, India",
                },
                geometry: {
                  type: "Point",
                  // GeoJSON ordering is [lon, lat]
                  coordinates: [72.8295, 19.0596],
                },
              },
            ],
          }),
          { status: 200 },
        );
      }

      if (url.includes("/v1/geocode/reverse")) {
        return new Response(
          JSON.stringify({
            features: [
              {
                properties: {
                  place_id: "geo_rev_1",
                  formatted: "Pali Hill, Bandra West, Mumbai",
                  lat: 19.0604,
                  lon: 72.8266,
                },
              },
            ],
          }),
          { status: 200 },
        );
      }

      if (url.includes("/v1/routing")) {
        // Routing waypoints must use lat,lon|lat,lon (BOM T2 = 19.0968, 72.8744)
        assert.ok(url.includes("waypoints=19.0968%2C72.8744%7C19.0596%2C72.8295"));
        return new Response(
          JSON.stringify({
            features: [
              {
                properties: {
                  distance: 8.4,
                  distance_units: "kilometers",
                  time: 1450,
                },
                geometry: {
                  type: "MultiLineString",
                  coordinates: [
                    [
                      [72.8744, 19.0968],
                      [72.845, 19.075],
                      [72.8295, 19.0596],
                    ],
                  ],
                },
              },
            ],
          }),
          { status: 200 },
        );
      }

      if (url.includes("/v1/routematrix")) {
        return new Response(
          JSON.stringify({
            units: "metric",
            sources_to_targets: [
              [{ source_index: 0, target_index: 0, distance: 8420, time: 1460 }],
            ],
          }),
          { status: 200 },
        );
      }

      return new Response("Unexpected", { status: 404 });
    });

    const ac = await adapter.autocompletePlaces("Bandra");
    assert.equal(ac.suggestions[0]?.placeId, "geo_bandra_1");

    // Geocode should hit cache pre-populated by autocomplete (no extra HTTP call)
    const beforeGeoCalls = seenUrls.length;
    const geo = await adapter.geocodePlace({ placeId: "geo_bandra_1" });
    assert.equal(seenUrls.length, beforeGeoCalls);
    assert.equal(geo.cached, true);
    assert.equal(geo.latitude, 19.0596);
    assert.equal(geo.longitude, 72.8295);
    assert.equal(geo.withinServiceArea, true);

    const rev = await adapter.reverseGeocode({ latitude: 19.0596, longitude: 72.8295 });
    assert.equal(rev.formattedAddress, "Pali Hill, Bandra West, Mumbai");
    assert.equal(rev.latitude, 19.0596);
    assert.equal(rev.longitude, 72.8295);
    assert.equal(rev.withinServiceArea, true);

    const route = await adapter.estimateRoute({
      terminalCode: "T2",
      destinationLatitude: 19.0596,
      destinationLongitude: 72.8295,
    });
    // 8.4 kilometers converted to 8400 meters; MultiLineString [lon,lat] converted to Leaflet [lat,lng]
    assert.equal(route.distanceMeters, 8400);
    assert.equal(route.durationSeconds, 1450);
    assert.deepEqual(route.coordinates?.[0], [19.0968, 72.8744]);
    assert.deepEqual(route.coordinates?.[2], [19.0596, 72.8295]);
    assert.ok(route.attribution.includes("Geoapify"));
    assert.ok(route.attribution.includes("OpenStreetMap"));

    const matrix = await adapter.computeRouteMatrix({
      sources: [{ latitude: 19.0896, longitude: 72.8656 }],
      targets: [{ latitude: 19.0596, longitude: 72.8295 }],
    });
    assert.deepEqual(seenBodies[0]?.sources, [{ location: [72.8656, 19.0896] }]);
    assert.deepEqual(seenBodies[0]?.targets, [{ location: [72.8295, 19.0596] }]);
    assert.equal(matrix.cells[0]?.distanceMeters, 8420);
    assert.equal(matrix.cells[0]?.durationSeconds, 1460);

    // Rate limit 429 mapped cleanly without leaking key
    const quotaAdapter = new GeoapifyMapsAdapter(
      env,
      async () => new Response("Too Many Requests", { status: 429 }),
    );
    await assert.rejects(
      () => quotaAdapter.reverseGeocode({ latitude: 19.06, longitude: 72.83 }),
      (err: unknown) =>
        err instanceof Error &&
        err.message.includes("quota") &&
        !err.message.includes("test-geoapify-key"),
    );

    // Missing Geoapify key -> 503 MAPS_PROVIDER_NOT_CONFIGURED
    const noKeyEnv = loadEnv({
      NODE_ENV: "test",
      MAPS_PROVIDER_MODE: "mock",
      GEOAPIFY_API_KEY: "",
    });
    const noKeyAdapter = new GeoapifyMapsAdapter(noKeyEnv);
    await assert.rejects(
      () => noKeyAdapter.autocompletePlaces("Bandra"),
      (err: unknown) =>
        err instanceof Error &&
        (err as { code?: string }).code === "MAPS_PROVIDER_NOT_CONFIGURED",
    );

    // Empty upstream geocode -> 404 DESTINATION_NOT_FOUND
    const emptyGeoAdapter = new GeoapifyMapsAdapter(
      env,
      async () => new Response(JSON.stringify({ features: [] }), { status: 200 }),
    );
    await assert.rejects(
      () => emptyGeoAdapter.geocodePlace({ address: "Nonexistent Place XYZ" }),
      (err: unknown) =>
        err instanceof Error && (err as { code?: string }).code === "DESTINATION_NOT_FOUND",
    );

    // Network error -> 502 MAPS_PROVIDER_ERROR without leaking API key
    const netErrAdapter = new GeoapifyMapsAdapter(env, async () => {
      throw new Error("ECONNREFUSED test-geoapify-key");
    });
    await assert.rejects(
      () => netErrAdapter.autocompletePlaces("Powai"),
      (err: unknown) =>
        err instanceof Error &&
        (err as { code?: string }).code === "MAPS_PROVIDER_ERROR" &&
        !err.message.includes("test-geoapify-key"),
    );
  });

  it("enforces Aviationstack HTTPS, minute delay units, cache, deduplication, future-date guard & monthly quota budget", async () => {
    const fixedNow = new Date("2026-12-20T06:00:00.000Z");
    const budget = new InMemoryApiUsageBudgetStore();
    const env = loadEnv({
      NODE_ENV: "test",
      FLIGHT_PROVIDER_MODE: "live",
      AVIATIONSTACK_API_KEY: "test-as-key",
      AVIATIONSTACK_MONTHLY_LIMIT: "2",
    });

    let fetchCount = 0;
    const adapter = new AviationstackFlightAdapter(
      env,
      budget,
      async (input) => {
        fetchCount += 1;
        const url = String(input);
        assert.ok(url.startsWith("https://api.aviationstack.com/v1/flights?"));
        assert.ok(url.includes("arr_iata=BOM"));
        return new Response(
          JSON.stringify({
            data: [
              {
                flight_date: "2026-12-20",
                flight_status: "active",
                airline: { name: "IndiGo" },
                departure: { iata: "DEL", scheduled: "2026-12-20T08:00:00+05:30" },
                arrival: {
                  iata: "BOM",
                  terminal: "1",
                  scheduled: "2026-12-20T10:15:00+05:30",
                  estimated: "2026-12-20T10:40:00+05:30",
                  delay: 25,
                },
              },
            ],
          }),
          { status: 200 },
        );
      },
      () => fixedNow,
    );

    // Future flight beyond +1 day does not burn quota
    const future = await adapter.lookupFlight({
      airportCode: "BOM",
      flightNumber: "6E501",
      arrivalDate: "2026-12-25",
    });
    assert.equal(future.available, false);
    assert.equal(future.fallbackReason, "FUTURE_FLIGHT");
    assert.equal(fetchCount, 0);

    // Concurrent calls deduplicate to 1 upstream fetch and 1 budget credit
    const [resA, resB] = await Promise.all([
      adapter.lookupFlight({
        airportCode: "BOM",
        flightNumber: "6E501",
        arrivalDate: "2026-12-20",
      }),
      adapter.lookupFlight({
        airportCode: "BOM",
        flightNumber: "6E501",
        arrivalDate: "2026-12-20",
      }),
    ]);
    assert.equal(fetchCount, 1);
    assert.equal(resA.available, true);
    assert.equal(resA.delayMinutes, 25);
    assert.equal(resA.flightStatus, "DELAYED");
    assert.equal(resA.terminalCode, "T1");
    assert.equal(resA.quotaRemaining, 1);
    assert.equal(resB.cached, true);

    // Second distinct flight consumes the final credit (2/2)
    const second = await adapter.lookupFlight({
      airportCode: "BOM",
      flightNumber: "AI101",
      arrivalDate: "2026-12-20",
    });
    assert.equal(second.quotaRemaining, 0);
    assert.equal(fetchCount, 2);

    // Third lookup blocked by monthly quota budget
    const exhausted = await adapter.lookupFlight({
      airportCode: "BOM",
      flightNumber: "UK945",
      arrivalDate: "2026-12-20",
    });
    assert.equal(exhausted.available, false);
    assert.equal(exhausted.fallbackReason, "QUOTA_EXCEEDED");
    assert.equal(fetchCount, 2);

    // Missing key fallback
    const missingKeyEnv = loadEnv({
      NODE_ENV: "test",
      FLIGHT_PROVIDER_MODE: "mock",
      AVIATIONSTACK_API_KEY: "",
    });
    const missingKeyAdapter = new AviationstackFlightAdapter(
      missingKeyEnv,
      new InMemoryApiUsageBudgetStore(),
      async () => new Response("nope", { status: 500 }),
      () => fixedNow,
    );
    const missingRes = await missingKeyAdapter.lookupFlight({
      airportCode: "BOM",
      flightNumber: "AI101",
      arrivalDate: "2026-12-20",
    });
    assert.equal(missingRes.available, false);
    assert.equal(missingRes.fallbackReason, "MISSING_KEY");

    // Upstream API error returns honest fallback without fabricated data
    const errAdapter = new AviationstackFlightAdapter(
      env,
      new InMemoryApiUsageBudgetStore(),
      async () => new Response("Down", { status: 503 }),
      () => fixedNow,
    );
    const errRes = await errAdapter.lookupFlight({
      airportCode: "BOM",
      flightNumber: "AI101",
      arrivalDate: "2026-12-20",
    });
    assert.equal(errRes.available, false);
    assert.equal(errRes.fallbackReason, "API_ERROR");

    // Empty data: [] is negatively cached so repeated lookups consume 0 extra quota
    let emptyCalls = 0;
    const emptyBudget = new InMemoryApiUsageBudgetStore();
    const emptyAdapter = new AviationstackFlightAdapter(
      env,
      emptyBudget,
      async () => {
        emptyCalls += 1;
        return new Response(JSON.stringify({ data: [] }), { status: 200 });
      },
      () => fixedNow,
    );
    const empty1 = await emptyAdapter.lookupFlight({
      airportCode: "BOM",
      flightNumber: "QP999",
      arrivalDate: "2026-12-20",
    });
    const empty2 = await emptyAdapter.lookupFlight({
      airportCode: "BOM",
      flightNumber: "QP999",
      arrivalDate: "2026-12-20",
    });
    assert.equal(empty1.available, false);
    assert.equal(empty1.fallbackReason, "UNAVAILABLE");
    assert.equal(empty2.cached, true);
    assert.equal(emptyCalls, 1);
    assert.equal(empty2.quotaRemaining, 1);

    // Upstream HTTP 429 and JSON usage_limit_reached both map to QUOTA_EXCEEDED
    const http429Adapter = new AviationstackFlightAdapter(
      env,
      new InMemoryApiUsageBudgetStore(),
      async () => new Response("Too Many Requests", { status: 429 }),
      () => fixedNow,
    );
    const http429Res = await http429Adapter.lookupFlight({
      airportCode: "BOM",
      flightNumber: "AI101",
      arrivalDate: "2026-12-20",
    });
    assert.equal(http429Res.fallbackReason, "QUOTA_EXCEEDED");

    const jsonQuotaAdapter = new AviationstackFlightAdapter(
      env,
      new InMemoryApiUsageBudgetStore(),
      async () =>
        new Response(
          JSON.stringify({ error: { code: "usage_limit_reached", message: "Quota hit" } }),
          { status: 200 },
        ),
      () => fixedNow,
    );
    const jsonQuotaRes = await jsonQuotaAdapter.lookupFlight({
      airportCode: "BOM",
      flightNumber: "AI101",
      arrivalDate: "2026-12-20",
    });
    assert.equal(jsonQuotaRes.fallbackReason, "QUOTA_EXCEEDED");

    const invalidKeyAdapter = new AviationstackFlightAdapter(
      env,
      new InMemoryApiUsageBudgetStore(),
      async () =>
        new Response(
          JSON.stringify({ error: { code: "invalid_access_key", message: "Invalid key test-as-key" } }),
          { status: 200 },
        ),
      () => fixedNow,
    );
    const invalidKeyRes = await invalidKeyAdapter.lookupFlight({
      airportCode: "BOM",
      flightNumber: "AI101",
      arrivalDate: "2026-12-20",
    });
    assert.equal(invalidKeyRes.fallbackReason, "API_ERROR");
    assert.match(invalidKeyRes.message, /API key was rejected/i);
    assert.equal(invalidKeyRes.message.includes("test-as-key"), false);

    const httpsRestrictedAdapter = new AviationstackFlightAdapter(
      env,
      new InMemoryApiUsageBudgetStore(),
      async () =>
        new Response(
          JSON.stringify({ error: { code: "https_access_restricted", message: "HTTPS restricted" } }),
          { status: 200 },
        ),
      () => fixedNow,
    );
    const httpsRestrictedRes = await httpsRestrictedAdapter.lookupFlight({
      airportCode: "BOM",
      flightNumber: "AI101",
      arrivalDate: "2026-12-20",
    });
    assert.equal(httpsRestrictedRes.fallbackReason, "API_ERROR");
    assert.match(httpsRestrictedRes.message, /restricts this HTTPS endpoint/i);

    // Network throw returns API_ERROR without leaking access_key
    const netErrFlightAdapter = new AviationstackFlightAdapter(
      env,
      new InMemoryApiUsageBudgetStore(),
      async () => {
        throw new Error("socket hang up test-as-key");
      },
      () => fixedNow,
    );
    const netErrFlight = await netErrFlightAdapter.lookupFlight({
      airportCode: "BOM",
      flightNumber: "AI101",
      arrivalDate: "2026-12-20",
    });
    assert.equal(netErrFlight.available, false);
    assert.equal(netErrFlight.fallbackReason, "API_ERROR");
    assert.equal(netErrFlight.message.includes("test-as-key"), false);
  });

  it("handles autocomplete, geocoding, reverse geocoding, route & route matrix endpoints including intercity destinations", async () => {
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

    const revRes = await fetch(
      `${baseUrl}/maps/reverse-geocode?latitude=19.0596&longitude=72.8295`,
      { headers: { Authorization: `Bearer ${passengerToken}` } },
    );
    assert.equal(revRes.status, 200);
    const rev = (await revRes.json()) as GeocodeResultDto;
    assert.equal(rev.withinServiceArea, true);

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
    assert.ok(route.attribution.includes("OpenStreetMap"));
    assert.ok(route.estimationNote.length > 0);
    assert.equal(route.coordinates?.length, 2);

    const matrixRes = await fetch(`${baseUrl}/maps/route-matrix`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${passengerToken}`,
      },
      body: JSON.stringify({
        airportCode: "BOM",
        sources: [{ latitude: 19.0896, longitude: 72.8656 }],
        targets: [{ latitude: geo.latitude, longitude: geo.longitude }],
      }),
    });
    assert.equal(matrixRes.status, 200);
    const matrix = (await matrixRes.json()) as RouteMatrixResponseDto;
    assert.equal(matrix.units, "metric");
    assert.equal(matrix.cells.length, 1);
    assert.ok(matrix.cells[0]!.distanceMeters > 1000);

    // Intercity route and exact manually selected pin accepted in explicit mock mode.
    const outside = await fetch(`${baseUrl}/maps/reverse-geocode?latitude=18.5204&longitude=73.8567`, {
      headers: { Authorization: `Bearer ${passengerToken}` },
    });
    assert.equal(outside.status, 200);
    const outsidePin = (await outside.json()) as GeocodeResultDto;
    assert.equal(outsidePin.latitude, 18.5204);
    assert.equal(outsidePin.longitude, 73.8567);
    assert.equal(outsidePin.withinServiceArea, true);
    const intercityRoute = await fetch(`${baseUrl}/maps/route`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${passengerToken}` },
      body: JSON.stringify({ terminalCode: "T2", destinationLatitude: 18.5204, destinationLongitude: 73.8567 }),
    });
    assert.equal(intercityRoute.status, 200);
    const intercity = (await intercityRoute.json()) as RouteEstimateDto;
    assert.ok(intercity.distanceMeters > route.distanceMeters);
    assert.equal(intercity.providerMode, "mock");
    // Invalid coordinates rejected
    const badRoute = await fetch(`${baseUrl}/maps/route`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${passengerToken}`,
      },
      body: JSON.stringify({
        airportCode: "BOM",
        terminalCode: "T2",
        destinationLatitude: 91,
        destinationLongitude: 77.209,
      }),
    });
    assert.equal(badRoute.status, 400);

    // Invalid autocomplete query (<2 chars) and invalid reverse-geocode coords rejected
    const badAc = await fetch(`${baseUrl}/maps/autocomplete?query=B`, {
      headers: { Authorization: `Bearer ${passengerToken}` },
    });
    assert.equal(badAc.status, 400);

    const badRev = await fetch(
      `${baseUrl}/maps/reverse-geocode?latitude=999&longitude=72.8295`,
      { headers: { Authorization: `Bearer ${passengerToken}` } },
    );
    assert.equal(badRev.status, 400);
  });

  it("registers trips, hashes boarding pass consent, recalculates UNMATCHED delays, and protects MATCHED bookings", async () => {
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
        arrivalTimeSource: "AVIATIONSTACK",
        destinationAddress: "Bandra West, Mumbai",
        destinationLatitude: 19.0596,
        destinationLongitude: 72.8295,
      }),
    });
    assert.equal(unavailableRes.status, 422);

    // Register with Aviationstack lookup + boarding-pass consent (distinct from identity KYC)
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
        arrivalTimeSource: "AVIATIONSTACK",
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
    assert.equal(trip.arrivalTimeSource, "AVIATIONSTACK");
    assert.equal(trip.travelProofStatus, "CONSENT_RECORDED");
    assert.equal(JSON.stringify(trip).includes("SENSITIVE-PNR-9988"), false);

    // Raw PNR is NOT stored in repository — only SHA-256 hash
    const rawStored = tripsRepo.trips.get(trip.id)!;
    assert.equal(rawStored.travelProofFlightHash?.length, 64);
    assert.notEqual(rawStored.travelProofFlightHash, "SENSITIVE-PNR-9988");

    // Identity verification status remains strictly PENDING
    const passengerProfile = [...authRepo.passengers.values()][0]!;
    assert.equal(passengerProfile.verification.status, "PENDING");

    // Simulate a 60-minute delay on AI101 and refresh UNMATCHED trip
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

    // Confirm (MATCHED) trip: refresh-flight must NOT auto-modify confirmed pickup window
    tripsRepo.trips.set(trip.id, { ...tripsRepo.trips.get(trip.id)!, status: "MATCHED" });
    const confirmedWindowBefore = refreshed.trip.pickupWindowStart;
    flightProvider.setMockDelay("AI101", 120);

    const advisoryRes = await fetch(`${baseUrl}/passenger/trips/${trip.id}/refresh-flight`, {
      method: "POST",
      headers: { Authorization: `Bearer ${passengerToken}` },
    });
    assert.equal(advisoryRes.status, 200);
    const advisory = (await advisoryRes.json()) as {
      updated: boolean;
      autoChangedConfirmedBooking: boolean;
      recommendedPickupWindowStart: string;
      trip: PassengerTripDto;
    };
    assert.equal(advisory.updated, false);
    assert.equal(advisory.autoChangedConfirmedBooking, false);
    assert.equal(advisory.trip.pickupWindowStart, confirmedWindowBefore);
    assert.equal(
      new Date(advisory.recommendedPickupWindowStart).getTime() - originalPickupStart,
      120 * 60_000,
    );

    // Revert to UNMATCHED to test edit + cancel flow
    tripsRepo.trips.set(trip.id, { ...tripsRepo.trips.get(trip.id)!, status: "UNMATCHED" });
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

  it("validates flight numbers and enforces rate limiting on GET /api/v1/flights/lookup", async () => {
    const { baseUrl, passengerToken } = await startServer({
      FLIGHT_RATE_LIMIT_MAX_ATTEMPTS: "2",
      FLIGHT_RATE_LIMIT_WINDOW_MS: "60000",
    });

    const invalid = await fetch(
      `${baseUrl}/flights/lookup?flightNumber=INVALID!!!&arrivalDate=2026-12-22`,
      { headers: { Authorization: `Bearer ${passengerToken}` } },
    );
    assert.equal(invalid.status, 400);

    const valid = await fetch(
      `${baseUrl}/flights/lookup?flightNumber=AI999D&arrivalDate=2026-12-22`,
      { headers: { Authorization: `Bearer ${passengerToken}` } },
    );
    assert.equal(valid.status, 200);
    const body = (await valid.json()) as { flight: FlightLookupResultDto };
    assert.equal(body.flight.flightStatus, "DELAYED");
    assert.equal(body.flight.delayMinutes, 45);

    const limited = await fetch(
      `${baseUrl}/flights/lookup?flightNumber=AI999D&arrivalDate=2026-12-22`,
      { headers: { Authorization: `Bearer ${passengerToken}` } },
    );
    assert.equal(limited.status, 429);
  });
});
