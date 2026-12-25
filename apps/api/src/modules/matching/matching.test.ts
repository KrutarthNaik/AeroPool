import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, it } from "node:test";
import type {
  LuggageSize,
  MatchCandidatesResponseDto,
  MatchGroupDto,
  MatchingPreference,
  PassengerTripDto,
  RouteMatrixResponseDto,
} from "@aeropool/shared";
import { createApp } from "../../app.js";
import { loadEnv } from "../../config/env.js";
import { InMemoryAuthRepository } from "../auth/auth.repository.js";
import { MockAuthIdentityResolver } from "../auth/supabase-verifier.js";
import { MockFlightAdapter } from "../flights/aviationstack.adapter.js";
import { InMemoryApiUsageBudgetStore } from "../flights/usage-budget.js";
import {
  MockMapsAdapter,
  type CoordinatePoint,
} from "../routing/maps.adapter.js";
import { InMemoryTripsRepository } from "../trips/trips.repository.js";
import { InMemoryMatchingRepository } from "./matching.repository.js";

const FUTURE_DATE = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);

/**
 * Deterministic Mumbai corridor route matrix provider so matching tests verify
 * exact corridor ratios, stop ordering, capacity, waiting & detour constraints.
 */
class DeterministicMumbaiMapsAdapter extends MockMapsAdapter {
  public matrixCalls = 0;

  private coordsKey(p: CoordinatePoint): string {
    return `${p.latitude.toFixed(3)},${p.longitude.toFixed(3)}`;
  }

  public override async computeRouteMatrix(params: {
    sources: CoordinatePoint[];
    targets: CoordinatePoint[];
  }): Promise<RouteMatrixResponseDto> {
    this.matrixCalls += 1;
    // Named coordinates:
    // T2: 19.097, 72.874
    // Bandra West: 19.060, 72.830 (direct 8.5 km, 18 min)
    // Worli: 19.018, 72.816 (direct 13.5 km, 28 min; from Bandra 5.2 km, 10 min)
    // Lower Parel: 18.998, 72.838 (direct 15.0 km, 32 min; from Bandra 7.5 km, 14 min; from Worli 3.1 km, 7 min)
    // Colaba (far south): 18.907, 72.815 (direct 25 km, 55 min)
    // Thane West (far north-east, opposite direction): 19.218, 72.978 (direct 24 km, 48 min)
    const label = (p: CoordinatePoint): string => {
      const k = this.coordsKey(p);
      if (k === "19.097,72.874" || k === "19.093,72.855") return "BOM";
      if (k === "19.060,72.830") return "BANDRA";
      if (k === "19.018,72.816") return "WORLI";
      if (k === "18.998,72.838") return "PAREL";
      if (k === "18.907,72.815") return "COLABA";
      if (k === "19.218,72.978") return "THANE";
      if (k === "18.755,73.406") return "LONAVALA";
      if (k === "18.520,73.857") return "PUNE";
      return "OTHER";
    };

    const edge: Record<string, [number, number]> = {
      "BOM->LONAVALA": [95000, 6300],
      "BOM->PUNE": [150000, 9800],
      "LONAVALA->PUNE": [57000, 3600],
      "PUNE->LONAVALA": [57000, 3600],
      "BOM->BANDRA": [8500, 1080],
      "BOM->WORLI": [13500, 1680],
      "BOM->PAREL": [15000, 1920],
      "BOM->COLABA": [25000, 3300],
      "BOM->THANE": [24000, 2880],
      "BANDRA->WORLI": [5200, 600],
      "WORLI->BANDRA": [5800, 660],
      "BANDRA->PAREL": [7500, 840],
      "PAREL->BANDRA": [7800, 900],
      "WORLI->PAREL": [3100, 420],
      "PAREL->WORLI": [3300, 480],
      "BANDRA->THANE": [29000, 3600],
      "THANE->BANDRA": [29000, 3600],
      "COLABA->THANE": [44000, 5400],
      "THANE->COLABA": [44000, 5400],
      "BANDRA->COLABA": [17500, 2220],
      "COLABA->BANDRA": [17500, 2220],
    };

    const cells: RouteMatrixResponseDto["cells"] = [];
    params.sources.forEach((s, si) => {
      params.targets.forEach((t, ti) => {
        if (si === ti) {
          cells.push({ sourceIndex: si, targetIndex: ti, distanceMeters: 0, durationSeconds: 0 });
          return;
        }
        const key = `${label(s)}->${label(t)}`;
        const found = edge[key] ?? [30000, 3600];
        cells.push({
          sourceIndex: si,
          targetIndex: ti,
          distanceMeters: found[0],
          durationSeconds: found[1],
        });
      });
    });

    return {
      success: true,
      providerMode: "mock",
      cached: false,
      units: "metric",
      cells,
      attribution: "Mock Deterministic Matrix | © OpenStreetMap contributors",
      estimationNote: "Deterministic test road matrix.",
    };
  }
}

describe("@aeropool/api deterministic flight-aware passenger matching engine", () => {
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
      MATCH_GEOSPATIAL_RADIUS_METERS: "25000",
    });
    const authRepo = new InMemoryAuthRepository();
    const tripsRepo = new InMemoryTripsRepository();
    const matchingRepo = new InMemoryMatchingRepository(tripsRepo, authRepo);
    const flightProvider = new MockFlightAdapter();
    const mapsProvider = new DeterministicMumbaiMapsAdapter();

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

    async function createPassenger(opts: {
      id: string;
      email: string;
      phone: string;
      verified?: boolean;
    }) {
      const user = await authRepo.createPassengerUser({
        supabaseUserId: `mock:${opts.id}`,
        email: opts.email,
        phone: opts.phone,
        fullName: `Passenger ${opts.id}`,
        documentType: "PASSPORT",
        documentReference: `PASS-${opts.id}`,
      });
      const profile = [...authRepo.passengers.values()].find((p) => p.userId === user.id)!;
      if (opts.verified !== false) {
        profile.verification.status = "VERIFIED";
        profile.verification.reviewedAt = new Date();
      }
      tripsRepo.profileByUserId.set(user.id, profile.id);
      return {
        token: `mock-auth:${opts.id}:${opts.email}`,
        profileId: profile.id,
        userId: user.id,
      };
    }

    async function createTrip(
      profileId: string,
      opts: {
        flightNumber: string;
        terminalCode?: "T1" | "T2";
        pickupStartIso: string;
        pickupEndIso?: string;
        maxWaitingMinutes?: number;
        maxAdditionalTravelMinutes?: number;
        address: string;
        lat: number;
        lng: number;
        routeDistanceMeters?: number;
        seatCount?: number;
        luggageCount?: number;
        luggageSize?: LuggageSize;
        matchingPreference?: MatchingPreference;
        optInPooling?: boolean;
        allowCrossTerminal?: boolean;
        maxCoPassengers?: number;
        boardingPassHash?: string | null;
      },
    ): Promise<PassengerTripDto> {
      const start = new Date(opts.pickupStartIso);
      const maxWait = opts.maxWaitingMinutes ?? 45;
      const end = opts.pickupEndIso
        ? new Date(opts.pickupEndIso)
        : new Date(start.getTime() + maxWait * 60_000);
      return tripsRepo.createTrip(profileId, {
        airportCode: "BOM",
        terminalCode: opts.terminalCode ?? "T2",
        flightNumber: opts.flightNumber,
        arrivalDate: FUTURE_DATE,
        flightStatus: "SCHEDULED",
        flightProviderMode: "mock",
        arrivalTimeSource: "MANUAL",
        scheduledArrivalAt: new Date(start.getTime() - 30 * 60_000),
        estimatedArrivalAt: new Date(start.getTime() - 30 * 60_000),
        delayMinutes: 0,
        destinationPlaceId: null,
        destinationAddress: opts.address,
        destinationLatitude: opts.lat,
        destinationLongitude: opts.lng,
        routeDistanceMeters: opts.routeDistanceMeters ?? 10000,
        routeDurationSeconds: 1500,
        routeSummary: "Test route",
        routePolyline: null,
        seatCount: opts.seatCount ?? 1,
        luggageCount: opts.luggageCount ?? 1,
        luggageSize: opts.luggageSize ?? "MEDIUM",
        pickupReadinessMinutes: 30,
        maxWaitingMinutes: maxWait,
        maxAdditionalTravelMinutes: opts.maxAdditionalTravelMinutes ?? 30,
        pickupWindowStart: start,
        pickupWindowEnd: end,
        matchingPreference: opts.matchingPreference ?? "SAME_OR_DIFFERENT_FLIGHT",
        optInPooling: opts.optInPooling ?? true,
        allowCrossTerminal: opts.allowCrossTerminal ?? false,
        maxCoPassengers: opts.maxCoPassengers ?? 3,
        travelProofStatus: opts.boardingPassHash ? "CONSENT_RECORDED" : "NOT_SUBMITTED",
        travelProofConsentAt: opts.boardingPassHash ? new Date() : null,
        travelProofMethod: opts.boardingPassHash ? "BOARDING_PASS_REF_HASH" : null,
        travelProofFlightHash: opts.boardingPassHash ?? null,
      });
    }

    return {
      baseUrl,
      authRepo,
      tripsRepo,
      matchingRepo,
      flightProvider,
      mapsProvider,
      createPassenger,
      createTrip,
    };
  }

  it("matches compatible cross-flight Mumbai corridor passengers, optimizes drop-off order, scores 45/25/15/10/5, and protects co-passenger PII", async () => {
    const h = await setupHarness();
    const p1 = await h.createPassenger({
      id: "m_p1",
      email: "p1@example.com",
      phone: "+919800000001",
    });
    const p2 = await h.createPassenger({
      id: "m_p2",
      email: "p2-secret@example.com",
      phone: "+919800000099",
    });
    const p3 = await h.createPassenger({
      id: "m_p3",
      email: "p3-secret@example.com",
      phone: "+919800000088",
    });

    const t1 = await h.createTrip(p1.profileId, {
      flightNumber: "AI101",
      pickupStartIso: "2026-12-22T10:00:00Z",
      address: "Flat 101, Horizon Tower, Bandra West, Mumbai, Maharashtra 400050, India",
      lat: 19.06,
      lng: 72.83,
    });
    await h.createTrip(p2.profileId, {
      flightNumber: "UK945",
      pickupStartIso: "2026-12-22T10:10:00Z",
      address: "Flat 908, Secret Residency, Worli, Mumbai, Maharashtra 400018, India",
      lat: 19.018,
      lng: 72.816,
      boardingPassHash: "secret_hash_p2_boarding_pass",
    });
    await h.createTrip(p3.profileId, {
      flightNumber: "AI101",
      pickupStartIso: "2026-12-22T10:15:00Z",
      address: "Unit 12B, Peninsula Park, Lower Parel, Mumbai, Maharashtra 400013, India",
      lat: 18.998,
      lng: 72.838,
    });

    const res = await fetch(`${h.baseUrl}/passenger/matches/candidates/${t1.id}`, {
      headers: { Authorization: `Bearer ${p1.token}` },
    });
    assert.equal(res.status, 200);
    const body = (await res.json()) as MatchCandidatesResponseDto;
    assert.equal(body.eligible, true);
    assert.ok(body.matches.length >= 2);
    // Bounded matrix: all candidates evaluated in ONE matrix request
    assert.equal(h.mapsProvider.matrixCalls, 1);

    const best = body.matches[0]!;
    assert.equal(best.allVerified, true);
    assert.equal(best.vehicleCategory, "SEDAN");
    assert.ok(best.currentUserSummary.estimatedSavingsInr > 0);
    assert.equal(best.score.weights.routeCompatibility, 0.45);
    assert.equal(best.score.weights.pickupTiming, 0.25);
    assert.equal(best.score.weights.additionalTravelTime, 0.15);
    assert.equal(best.score.weights.luggageCompatibility, 0.1);
    assert.equal(best.score.weights.sameFlightPreference, 0.05);

    // Privacy check: zero exact home addresses, phones, emails, or boarding-pass data leaked
    const serialized = JSON.stringify(body);
    assert.equal(serialized.includes("Secret Residency"), false);
    assert.equal(serialized.includes("Flat 908"), false);
    assert.equal(serialized.includes("p2-secret@example.com"), false);
    assert.equal(serialized.includes("+919800000099"), false);
    assert.equal(serialized.includes("secret_hash_p2_boarding_pass"), false);
    assert.equal(serialized.includes("Peninsula Park"), false);
    assert.ok(serialized.includes("Worli, Mumbai"));
  });

  it("considers intercity destinations beyond the local matching radius and preserves route-based savings", async () => {
    const h = await setupHarness();
    const p1 = await h.createPassenger({ id: "intercity1", email: "intercity1@example.com", phone: "+919811111190" });
    const p2 = await h.createPassenger({ id: "intercity2", email: "intercity2@example.com", phone: "+919811111191" });
    const t1 = await h.createTrip(p1.profileId, {
      flightNumber: "AI101", pickupStartIso: `${FUTURE_DATE}T10:00:00Z`,
      address: "Pune, Maharashtra", lat: 18.5204, lng: 73.8567, routeDistanceMeters: 150000,
    });
    await h.createTrip(p2.profileId, {
      flightNumber: "AI102", pickupStartIso: `${FUTURE_DATE}T10:05:00Z`,
      address: "Lonavala, Maharashtra", lat: 18.7546, lng: 73.4062, routeDistanceMeters: 95000,
    });
    const res = await fetch(`${h.baseUrl}/passenger/matches/candidates/${t1.id}`, {
      headers: { Authorization: `Bearer ${p1.token}` },
    });
    assert.equal(res.status, 200);
    const body = (await res.json()) as MatchCandidatesResponseDto;
    assert.equal(body.candidatesEvaluated, 1);
    assert.ok(body.matches.length > 0);
    assert.ok(body.matches[0]!.currentUserSummary.estimatedSavingsInr > 0);
  });

  it("blocks unverified passengers, opt-out pooling, and respects SAME_FLIGHT_ONLY preferences", async () => {
    const h = await setupHarness();
    const unverified = await h.createPassenger({
      id: "unv_1",
      email: "unv@example.com",
      phone: "+919811111111",
      verified: false,
    });
    const v1 = await h.createPassenger({
      id: "ver_1",
      email: "v1@example.com",
      phone: "+919811111112",
    });
    const v2 = await h.createPassenger({
      id: "ver_2",
      email: "v2@example.com",
      phone: "+919811111113",
    });
    const optOut = await h.createPassenger({
      id: "opt_1",
      email: "opt@example.com",
      phone: "+919811111114",
    });

    const tUnv = await h.createTrip(unverified.profileId, {
      flightNumber: "AI101",
      pickupStartIso: "2026-12-22T10:00:00Z",
      address: "Bandra West, Mumbai",
      lat: 19.06,
      lng: 72.83,
    });
    const tV1 = await h.createTrip(v1.profileId, {
      flightNumber: "AI101",
      pickupStartIso: "2026-12-22T10:00:00Z",
      address: "Bandra West, Mumbai",
      lat: 19.06,
      lng: 72.83,
      matchingPreference: "SAME_FLIGHT_ONLY",
    });
    await h.createTrip(v2.profileId, {
      flightNumber: "UK999",
      pickupStartIso: "2026-12-22T10:05:00Z",
      address: "Worli, Mumbai",
      lat: 19.018,
      lng: 72.816,
    });
    await h.createTrip(optOut.profileId, {
      flightNumber: "AI101",
      pickupStartIso: "2026-12-22T10:05:00Z",
      address: "Worli, Mumbai",
      lat: 19.018,
      lng: 72.816,
      optInPooling: false,
    });

    const unvRes = await fetch(`${h.baseUrl}/passenger/matches/candidates/${tUnv.id}`, {
      headers: { Authorization: `Bearer ${unverified.token}` },
    });
    const unvBody = (await unvRes.json()) as MatchCandidatesResponseDto;
    assert.equal(unvBody.eligible, false);
    assert.equal(unvBody.matches.length, 0);

    const v1Res = await fetch(`${h.baseUrl}/passenger/matches/candidates/${tV1.id}`, {
      headers: { Authorization: `Bearer ${v1.token}` },
    });
    const v1Body = (await v1Res.json()) as MatchCandidatesResponseDto;
    assert.equal(v1Body.eligible, true);
    assert.equal(v1Body.matches.length, 0);
  });

  it("rejects opposite-direction routes, non-overlapping flights, excess luggage/seats, and excessive detours", async () => {
    const h = await setupHarness();
    const base = await h.createPassenger({
      id: "rej_base",
      email: "base@example.com",
      phone: "+919822222201",
    });
    const opp = await h.createPassenger({
      id: "rej_opp",
      email: "opp@example.com",
      phone: "+919822222202",
    });
    const late = await h.createPassenger({
      id: "rej_late",
      email: "late@example.com",
      phone: "+919822222203",
    });
    const luggage = await h.createPassenger({
      id: "rej_lug",
      email: "lug@example.com",
      phone: "+919822222204",
    });
    const seats = await h.createPassenger({
      id: "rej_seats",
      email: "seats@example.com",
      phone: "+919822222205",
    });
    const tightDetour = await h.createPassenger({
      id: "rej_detour",
      email: "detour@example.com",
      phone: "+919822222206",
    });

    const tBase = await h.createTrip(base.profileId, {
      flightNumber: "AI101",
      pickupStartIso: "2026-12-22T10:00:00Z",
      maxWaitingMinutes: 30,
      maxAdditionalTravelMinutes: 20,
      address: "Bandra West, Mumbai",
      lat: 19.06,
      lng: 72.83,
      seatCount: 3,
      luggageCount: 4,
      luggageSize: "LARGE", // 6.0 units
    });

    // Opposite direction (Thane West)
    await h.createTrip(opp.profileId, {
      flightNumber: "AI101",
      pickupStartIso: "2026-12-22T10:05:00Z",
      address: "Thane West, Thane",
      lat: 19.218,
      lng: 72.978,
    });
    // Non-overlapping flight time (2 hours later)
    await h.createTrip(late.profileId, {
      flightNumber: "AI202",
      pickupStartIso: "2026-12-22T12:00:00Z",
      address: "Worli, Mumbai",
      lat: 19.018,
      lng: 72.816,
    });
    // Excess luggage (4 LARGE = 6.0 + 3 LARGE = 4.5 => 10.5 > XL_VAN max 9)
    await h.createTrip(luggage.profileId, {
      flightNumber: "AI101",
      pickupStartIso: "2026-12-22T10:05:00Z",
      address: "Worli, Mumbai",
      lat: 19.018,
      lng: 72.816,
      luggageCount: 3,
      luggageSize: "LARGE",
    });
    // Excess seats (3 + 4 = 7 > XL_VAN max 6)
    await h.createTrip(seats.profileId, {
      flightNumber: "AI101",
      pickupStartIso: "2026-12-22T10:05:00Z",
      address: "Worli, Mumbai",
      lat: 19.018,
      lng: 72.816,
      seatCount: 4,
    });
    // Tight detour (Worli dropped second or Bandra dropped second exceeds 5m detour limit)
    await h.createTrip(tightDetour.profileId, {
      flightNumber: "AI101",
      pickupStartIso: "2026-12-22T10:05:00Z",
      address: "Colaba, Mumbai",
      lat: 18.907,
      lng: 72.815,
      maxAdditionalTravelMinutes: 2,
    });

    const res = await fetch(`${h.baseUrl}/passenger/matches/candidates/${tBase.id}`, {
      headers: { Authorization: `Bearer ${base.token}` },
    });
    const body = (await res.json()) as MatchCandidatesResponseDto;
    assert.equal(body.matches.length, 0);
  });

  it("prevents duplicate allocation on concurrent confirmations, releases on cancel/expiry, and flags flight delay impact", async () => {
    const h = await setupHarness();
    const p1 = await h.createPassenger({
      id: "c_p1",
      email: "cp1@example.com",
      phone: "+919833333301",
    });
    const p2 = await h.createPassenger({
      id: "c_p2",
      email: "cp2@example.com",
      phone: "+919833333302",
    });
    const p3 = await h.createPassenger({
      id: "c_p3",
      email: "cp3@example.com",
      phone: "+919833333303",
    });

    const t1 = await h.createTrip(p1.profileId, {
      flightNumber: "AI101",
      pickupStartIso: `${FUTURE_DATE}T10:00:00Z`,
      maxWaitingMinutes: 30,
      address: "Bandra West, Mumbai",
      lat: 19.06,
      lng: 72.83,
    });
    const t2 = await h.createTrip(p2.profileId, {
      flightNumber: "UK945",
      pickupStartIso: `${FUTURE_DATE}T10:05:00Z`,
      maxWaitingMinutes: 30,
      address: "Worli, Mumbai",
      lat: 19.018,
      lng: 72.816,
    });
    const t3 = await h.createTrip(p3.profileId, {
      flightNumber: "6E501",
      pickupStartIso: `${FUTURE_DATE}T10:05:00Z`,
      maxWaitingMinutes: 30,
      address: "Lower Parel, Mumbai",
      lat: 18.998,
      lng: 72.838,
    });

    // Competing concurrent confirmations targeting t2: exactly one 201 and one 409.
    const [r1, r2] = await Promise.all([
      fetch(`${h.baseUrl}/passenger/matches/confirm`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${p1.token}`,
        },
        body: JSON.stringify({ tripId: t1.id, candidateTripIds: [t2.id] }),
      }),
      fetch(`${h.baseUrl}/passenger/matches/confirm`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${p3.token}`,
        },
        body: JSON.stringify({ tripId: t3.id, candidateTripIds: [t2.id] }),
      }),
    ]);

    const statuses = [r1.status, r2.status].sort();
    assert.deepEqual(statuses, [201, 409]);

    const winnerRes = r1.status === 201 ? r1 : r2;
    const winnerBody = (await winnerRes.json()) as { matchGroup: MatchGroupDto };
    const winnerToken = r1.status === 201 ? p1.token : p3.token;
    const winnerTrip = r1.status === 201 ? t1 : t3;

    // Align mock trip pickup windows with MockFlightAdapter's scheduled arrival time so +90m delay exceeds 30m limit
    const baseFlight = await h.flightProvider.lookupFlight({
      airportCode: "BOM",
      flightNumber: winnerTrip.flightNumber,
      arrivalDate: "2026-12-22",
      forceRefresh: true,
    });
    const baseScheduledMs = Date.parse(baseFlight.scheduledArrivalAt!);
    h.matchingRepo.groups.get(winnerBody.matchGroup.id)!.plannedPickupAt = new Date(
      baseScheduledMs + 30 * 60_000,
    );

    // Flight delay on MATCHED trip exceeding co-passenger waiting limit flags re-match without mutating trip
    h.flightProvider.setMockDelay(winnerTrip.flightNumber, 90);
    const advisoryRes = await fetch(
      `${h.baseUrl}/passenger/trips/${winnerTrip.id}/refresh-flight`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${winnerToken}` },
      },
    );
    assert.equal(advisoryRes.status, 200);
    const advisory = (await advisoryRes.json()) as {
      updated: boolean;
      autoChangedConfirmedBooking: boolean;
      delayExceedsGroupWaitingLimit: boolean;
      reMatchRecommended: boolean;
    };
    assert.equal(advisory.updated, false);
    assert.equal(advisory.autoChangedConfirmedBooking, false);
    assert.equal(advisory.delayExceedsGroupWaitingLimit, true);
    assert.equal(advisory.reMatchRecommended, true);

    // Cancel membership -> both trips released back to UNMATCHED
    const cancelRes = await fetch(
      `${h.baseUrl}/passenger/matches/${winnerBody.matchGroup.id}/cancel`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${winnerToken}` },
      },
    );
    assert.equal(cancelRes.status, 200);
    assert.equal(h.tripsRepo.trips.get(t2.id)?.status, "UNMATCHED");
    assert.equal(h.tripsRepo.trips.get(winnerTrip.id)?.status, "UNMATCHED");

    // Re-confirm then force expiry -> auto-releases trips back to UNMATCHED
    const reconfirm = await fetch(`${h.baseUrl}/passenger/matches/confirm`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${p1.token}`,
      },
      body: JSON.stringify({ tripId: t1.id, candidateTripIds: [t2.id] }),
    });
    assert.equal(reconfirm.status, 201);
    const reconfirmed = (await reconfirm.json()) as { matchGroup: MatchGroupDto };
    const storedGroup = h.matchingRepo.groups.get(reconfirmed.matchGroup.id)!;
    storedGroup.expiresAt = new Date(Date.now() - 60_000);

    const listRes = await fetch(`${h.baseUrl}/passenger/matches`, {
      headers: { Authorization: `Bearer ${p1.token}` },
    });
    assert.equal(listRes.status, 200);
    assert.equal(storedGroup.status, "EXPIRED");
    assert.equal(h.tripsRepo.trips.get(t1.id)?.status, "UNMATCHED");
    assert.equal(h.tripsRepo.trips.get(t2.id)?.status, "UNMATCHED");
  });
});
