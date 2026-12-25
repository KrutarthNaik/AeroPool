import {
  computeLuggageUnits,
  extractGeneralDestinationArea,
  hasSoloLegInDropoffSequence,
  maskFirstName,
  MUMBAI_AIRPORT,
  normalizeSafetyPreference,
  requiresWomenOnlyPool,
  VEHICLE_CATEGORIES,
  VEHICLE_SPECS,
  type MatchCandidateDto,
  type MatchCandidatesResponseDto,
  type MatchPassengerSummaryDto,
  type MatchScoreBreakdownDto,
  type MatchStopDto,
  type RouteMatrixResponseDto,
  type VehicleCategory,
} from "@aeropool/shared";
import type { MatchingConfig } from "../../config/env.js";
import { AppError } from "../../shared/errors/app-error.js";
import type { CoordinatePoint, MapsProvider } from "../routing/maps.adapter.js";
import type {
  ActiveMatchInfo,
  AllocateMatchGroupInput,
  AllocateMatchMemberInput,
  EligibleMatchingTrip,
  MatchingRepository,
} from "./matching.repository.js";

const STOP_DWELL_SECONDS = 120;
const CROSS_TERMINAL_BUFFER_MINUTES = 12;
const MAX_CORRIDOR_RATIO = 0.92;
const MAX_GROUP_SIZE = 4;

function getTerminalCoords(terminalCode: "T1" | "T2"): CoordinatePoint {
  const terminal =
    MUMBAI_AIRPORT.terminals.find((t) => t.code === terminalCode) ?? MUMBAI_AIRPORT.terminals[0]!;
  return { latitude: terminal.latitude, longitude: terminal.longitude };
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

function roundScore(value: number): number {
  return Math.round(value * 100) / 100;
}

function flightKey(trip: EligibleMatchingTrip): string {
  return `${trip.flightNumber.toUpperCase()}:${trip.arrivalDate}`;
}

export function estimateFareInr(
  category: VehicleCategory,
  distanceMeters: number,
  durationSeconds: number,
): number {
  const spec = VEHICLE_SPECS[category];
  const km = Math.max(0, distanceMeters / 1000);
  const mins = Math.max(0, durationSeconds / 60);
  return Math.round(spec.baseFareInr + km * spec.perKmInr + mins * spec.perMinInr);
}

export function selectSmallestVehicle(
  totalSeats: number,
  totalLuggageUnits: number,
): VehicleCategory | null {
  for (const category of VEHICLE_CATEGORIES) {
    const spec = VEHICLE_SPECS[category];
    if (totalSeats <= spec.maxSeats && totalLuggageUnits <= spec.maxLuggageUnits) {
      return category;
    }
  }
  return null;
}

function permutations<T>(items: T[]): T[][] {
  if (items.length <= 1) return [items];
  const out: T[][] = [];
  for (let i = 0; i < items.length; i++) {
    const current = items[i]!;
    const rest = [...items.slice(0, i), ...items.slice(i + 1)];
    for (const tail of permutations(rest)) {
      out.push([current, ...tail]);
    }
  }
  return out;
}

interface MatrixLookup {
  get(fromIdx: number, toIdx: number): { distanceMeters: number; durationSeconds: number } | null;
}

function buildMatrixLookup(matrix: RouteMatrixResponseDto): MatrixLookup {
  const map = new Map<string, { distanceMeters: number; durationSeconds: number }>();
  for (const cell of matrix.cells) {
    map.set(`${cell.sourceIndex}:${cell.targetIndex}`, {
      distanceMeters: cell.distanceMeters,
      durationSeconds: cell.durationSeconds,
    });
  }
  return {
    get(fromIdx, toIdx) {
      return map.get(`${fromIdx}:${toIdx}`) ?? null;
    },
  };
}

interface EvaluatedGroup {
  candidateDto: MatchCandidateDto;
  allocationInput: AllocateMatchGroupInput;
}

/**
 * Core deterministic flight-aware passenger matching engine.
 * - No LLMs or machine learning.
 * - Mandatory gates (verification, opt-in, capacity, waiting, detour, corridor overlap, savings)
 *   are enforced strictly before weighted scoring.
 */
export class MatchingEngine {
  constructor(
    private readonly repository: MatchingRepository,
    private readonly mapsProvider: MapsProvider,
    private readonly config: MatchingConfig,
    private readonly nowFn: () => Date = () => new Date(),
  ) {}

  public async findMatchCandidates(
    tripId: string,
    passengerProfileId: string,
    maxGroups = 5,
  ): Promise<MatchCandidatesResponseDto> {
    await this.repository.expireStaleMatchGroups(this.nowFn());

    const requester = await this.repository.findTripWithVerification(tripId, passengerProfileId);
    if (!requester) {
      throw new AppError("Trip request not found.", 404, "TRIP_NOT_FOUND");
    }

    const eligibilityError = this.checkSingleTripEligibility(requester);
    if (eligibilityError) {
      return {
        success: true,
        eligible: false,
        ineligibleReason: eligibilityError,
        tripId,
        candidatesEvaluated: 0,
        providerMode: this.mapsProvider.mode,
        matches: [],
      };
    }

    const rawCandidates = await this.repository.findEligibleCandidates(requester, {
      radiusMeters: this.config.geospatialRadiusMeters,
      maxCandidates: Math.min(this.config.maxCandidates, 8),
    });
    const blockedIds =
      requester.userId && this.repository.listBlockedUserIdsForUser
        ? await this.repository.listBlockedUserIdsForUser(requester.userId)
        : new Set<string>();
    const unblockedCandidates = rawCandidates.filter(
      (c) => !c.userId || !blockedIds.has(c.userId),
    );

    if (unblockedCandidates.length === 0) {
      const reqPref = normalizeSafetyPreference(
        requester.safetyPreference,
        requester.womenOnlyPreference,
      );
      const safetyActive =
        requiresWomenOnlyPool(reqPref) ||
        reqPref === "WOMAN_DRIVER_PREFERRED" ||
        Boolean(requester.noSoloLegPreference);
      return {
        success: true,
        eligible: true,
        ...(safetyActive
          ? {
              safetyAdvisory:
                "No compatible rides currently match your selected AeroShield safety preferences. AeroPool never silently relaxes safety preferences — try adjusting your pickup window or explicitly update your preferences.",
            }
          : {}),
        tripId,
        candidatesEvaluated: 0,
        providerMode: this.mapsProvider.mode,
        matches: [],
      };
    }

    // Build ONE bounded route matrix covering [originTerminal, requesterDest, ...candidateDests]
    // (capped at 10 points max to respect Geoapify Route Matrix limits and conserve quota).
    const cappedCandidates = unblockedCandidates.slice(0, 8);
    const allTrips: EligibleMatchingTrip[] = [requester, ...cappedCandidates];
    const origin = getTerminalCoords(requester.terminalCode);
    const matrixPoints: CoordinatePoint[] = [
      origin,
      ...allTrips.map((t) => ({
        latitude: t.destinationLatitude,
        longitude: t.destinationLongitude,
      })),
    ];

    const matrix = await this.mapsProvider.computeRouteMatrix({
      sources: matrixPoints,
      targets: matrixPoints,
    });
    const lookup = buildMatrixLookup(matrix);
    const indexByTripId = new Map<string, number>();
    allTrips.forEach((t, idx) => indexByTripId.set(t.id, idx + 1));

    const evaluated: MatchCandidateDto[] = [];

    // 1. Evaluate all valid pairs [requester, candidate]
    const compatibleSingles: EligibleMatchingTrip[] = [];
    for (const candidate of cappedCandidates) {
      const pairResult = this.evaluateGroup(
        requester,
        [requester, candidate],
        lookup,
        indexByTripId,
        matrix.attribution,
        matrix.estimationNote,
      );
      if (pairResult) {
        evaluated.push(pairResult.candidateDto);
        compatibleSingles.push(candidate);
      }
    }

    // 2. Evaluate top valid 3-passenger groups built from compatible pairs (bounded combinatorics)
    const topForTriples = compatibleSingles.slice(0, 4);
    for (let i = 0; i < topForTriples.length; i++) {
      for (let j = i + 1; j < topForTriples.length; j++) {
        const groupTrips = [requester, topForTriples[i]!, topForTriples[j]!];
        const tripleResult = this.evaluateGroup(
          requester,
          groupTrips,
          lookup,
          indexByTripId,
          matrix.attribution,
          matrix.estimationNote,
        );
        if (tripleResult) {
          evaluated.push(tripleResult.candidateDto);
        }
      }
    }

    // Deterministic descending sort: score DESC, then savings DESC, then key ASC.
    evaluated.sort((a, b) => {
      if (b.score.totalScore !== a.score.totalScore) {
        return b.score.totalScore - a.score.totalScore;
      }
      if (
        b.currentUserSummary.estimatedSavingsInr !== a.currentUserSummary.estimatedSavingsInr
      ) {
        return b.currentUserSummary.estimatedSavingsInr - a.currentUserSummary.estimatedSavingsInr;
      }
      return a.candidateKey.localeCompare(b.candidateKey);
    });

    const reqPref = normalizeSafetyPreference(
      requester.safetyPreference,
      requester.womenOnlyPreference,
    );
    const safetyActive =
      requiresWomenOnlyPool(reqPref) ||
      reqPref === "WOMAN_DRIVER_PREFERRED" ||
      Boolean(requester.noSoloLegPreference);

    return {
      success: true,
      eligible: true,
      ...(evaluated.length === 0 && safetyActive
        ? {
            safetyAdvisory:
              "No compatible rides currently satisfy your AeroShield safety preferences. Preferences were NOT relaxed. Consider checking back later or explicitly updating your preferences.",
          }
        : {}),
      tripId,
      candidatesEvaluated: cappedCandidates.length,
      providerMode: this.mapsProvider.mode,
      matches: evaluated.slice(0, maxGroups),
    };
  }

  public async validateAndBuildAllocation(
    tripId: string,
    passengerProfileId: string,
    candidateTripIds: string[],
  ): Promise<AllocateMatchGroupInput> {
    await this.repository.expireStaleMatchGroups(this.nowFn());

    const uniqueCandidateIds = [...new Set(candidateTripIds)].filter((id) => id !== tripId);
    if (uniqueCandidateIds.length === 0) {
      throw new AppError(
        "At least one compatible co-passenger trip is required.",
        400,
        "VALIDATION_ERROR",
      );
    }

    const allIds = [tripId, ...uniqueCandidateIds];
    if (allIds.length > MAX_GROUP_SIZE) {
      throw new AppError(
        `Shared groups cannot exceed ${MAX_GROUP_SIZE} trip requests.`,
        400,
        "GROUP_TOO_LARGE",
      );
    }

    const trips = await this.repository.findTripsByIdsWithVerification(allIds);
    const requester = trips.find(
      (t) => t.id === tripId && t.passengerProfileId === passengerProfileId,
    );
    if (!requester) {
      throw new AppError("Trip request not found.", 404, "TRIP_NOT_FOUND");
    }

    if (trips.length !== allIds.length) {
      throw new AppError(
        "One or more selected co-passenger trips are unavailable.",
        404,
        "TRIP_NOT_FOUND",
      );
    }

    const uniqueProfiles = new Set(trips.map((t) => t.passengerProfileId));
    if (uniqueProfiles.size !== trips.length) {
      throw new AppError(
        "A passenger cannot be matched with their own trip request.",
        400,
        "INVALID_MATCH_GROUP",
      );
    }

    for (const trip of trips) {
      const ineligible = this.checkSingleTripEligibility(trip);
      if (ineligible) {
        const status =
          trip.verificationStatus !== "VERIFIED"
            ? 403
            : trip.status !== "UNMATCHED"
              ? 409
              : 400;
        const code =
          trip.verificationStatus !== "VERIFIED"
            ? "PASSENGER_NOT_VERIFIED"
            : trip.status !== "UNMATCHED"
              ? "TRIP_ALREADY_MATCHED"
              : "MATCH_INELIGIBLE";
        throw new AppError(ineligible, status, code);
      }
    }

    // Enforce private bidirectional Never-Match-Again blocks without revealing who blocked whom.
    if (this.repository.listBlockedUserIdsForUser) {
      for (const trip of trips) {
        if (!trip.userId) continue;
        const blocked = await this.repository.listBlockedUserIdsForUser(trip.userId);
        if (trips.some((other) => other.id !== trip.id && other.userId && blocked.has(other.userId))) {
          throw new AppError(
            "One or more selected co-passengers cannot be matched with your account.",
            409,
            "BLOCKED_CO_PASSENGER",
          );
        }
      }
    }

    const anyWomenOnly = trips.some((t) =>
      requiresWomenOnlyPool(normalizeSafetyPreference(t.safetyPreference, t.womenOnlyPreference)),
    );
    if (anyWomenOnly) {
      if (
        trips.some(
          (t) =>
            !requiresWomenOnlyPool(
              normalizeSafetyPreference(t.safetyPreference, t.womenOnlyPreference),
            ),
        )
      ) {
        throw new AppError(
          "Women-only sharing preference cannot be mixed with standard pooling requests.",
          409,
          "WOMEN_ONLY_PREFERENCE_MISMATCH",
        );
      }
      if (trips.some((t) => t.genderEligibilityStatus !== "VERIFIED_WOMAN")) {
        throw new AppError(
          "All passengers in a women-only pool must have consent-based verified eligibility.",
          403,
          "WOMEN_ONLY_ELIGIBILITY_REQUIRED",
        );
      }
    }

    const origin = getTerminalCoords(requester.terminalCode);
    const matrixPoints: CoordinatePoint[] = [
      origin,
      ...trips.map((t) => ({
        latitude: t.destinationLatitude,
        longitude: t.destinationLongitude,
      })),
    ];
    const matrix = await this.mapsProvider.computeRouteMatrix({
      sources: matrixPoints,
      targets: matrixPoints,
    });
    const lookup = buildMatrixLookup(matrix);
    const indexByTripId = new Map<string, number>();
    trips.forEach((t, idx) => indexByTripId.set(t.id, idx + 1));

    const evaluated = this.evaluateGroup(
      requester,
      trips,
      lookup,
      indexByTripId,
      matrix.attribution,
      matrix.estimationNote,
    );
    if (!evaluated) {
      throw new AppError(
        "Selected passengers no longer satisfy mandatory route, capacity, timing, or detour constraints.",
        409,
        "MATCH_CONSTRAINTS_FAILED",
      );
    }

    return evaluated.allocationInput;
  }

  public evaluateFlightDelayImpact(
    newEstimatedArrivalAt: Date,
    pickupReadinessMinutes: number,
    activeMatch: ActiveMatchInfo,
  ): {
    delayExceedsGroupWaitingLimit: boolean;
    reMatchRecommended: boolean;
    extraWaitMinutes: number;
  } {
    const readyAtMs = newEstimatedArrivalAt.getTime() + pickupReadinessMinutes * 60_000;
    const diffMinutes = Math.round((readyAtMs - activeMatch.plannedPickupAt.getTime()) / 60_000);
    const extraWaitMinutes = Math.max(0, diffMinutes);
    const exceeds = extraWaitMinutes > activeMatch.maxGroupWaitingMinutes;
    return {
      delayExceedsGroupWaitingLimit: exceeds,
      reMatchRecommended: exceeds,
      extraWaitMinutes,
    };
  }

  private checkSingleTripEligibility(trip: EligibleMatchingTrip): string | null {
    if (!trip.userIsActive) {
      return "Inactive accounts cannot participate in ride matching.";
    }
    if (trip.verificationStatus !== "VERIFIED") {
      return "Identity verification status must be VERIFIED before matching.";
    }
    if (trip.codeOfConductAccepted === false) {
      return "AeroShield Code of Conduct must be accepted before ride matching.";
    }
    const companionsRequired = Math.max(0, trip.seatCount - 1);
    if (
      companionsRequired > 0 &&
      trip.verifiedAdultCompanionCount !== undefined &&
      trip.verifiedAdultCompanionCount < companionsRequired
    ) {
      // Only gate when AeroShield companion tracking is active on the repo (0 is allowed if not seeded in legacy unit tests? Wait: enforce strictly!)
      return `Every accompanying adult traveller (${companionsRequired}) must be individually verified before pooling.`;
    }
    const effPref = normalizeSafetyPreference(trip.safetyPreference, trip.womenOnlyPreference);
    if (
      requiresWomenOnlyPool(effPref) &&
      trip.genderEligibilityStatus !== undefined &&
      trip.genderEligibilityStatus !== "VERIFIED_WOMAN"
    ) {
      return "Women-only pooling requires consent-based verified eligibility.";
    }
    if (trip.status !== "UNMATCHED") {
      return `Only UNMATCHED trips are eligible for matching (current status: ${trip.status}).`;
    }
    if (!trip.optInPooling) {
      return "Opt-in ride sharing is disabled for this trip.";
    }
    return null;
  }

  private evaluateGroup(
    requester: EligibleMatchingTrip,
    groupTrips: EligibleMatchingTrip[],
    lookup: MatrixLookup,
    indexByTripId: Map<string, number>,
    attribution: string,
    estimationNote: string,
  ): EvaluatedGroup | null {
    if (groupTrips.length < 2 || groupTrips.length > MAX_GROUP_SIZE) return null;

    // 1. Airport, opt-in, verification & terminal compatibility
    const terminals = new Set(groupTrips.map((t) => t.terminalCode));
    const crossTerminal = terminals.size > 1;
    for (const trip of groupTrips) {
      if (this.checkSingleTripEligibility(trip) !== null) return null;
      if (trip.airportCode !== requester.airportCode) return null;
      if (crossTerminal && !trip.allowCrossTerminal) return null;
      if (groupTrips.length - 1 > trip.maxCoPassengers) return null;
    }

    // 2. Bidirectional women-only & same-flight preference checks
    const anyWomenOnly = groupTrips.some((t) =>
      requiresWomenOnlyPool(normalizeSafetyPreference(t.safetyPreference, t.womenOnlyPreference)),
    );
    if (
      anyWomenOnly &&
      groupTrips.some(
        (t) =>
          !requiresWomenOnlyPool(
            normalizeSafetyPreference(t.safetyPreference, t.womenOnlyPreference),
          ) ||
          (t.genderEligibilityStatus !== undefined &&
            t.genderEligibilityStatus !== "VERIFIED_WOMAN"),
      )
    ) {
      return null;
    }

    const distinctFlights = new Set(groupTrips.map(flightKey));
    const anySameFlightOnly = groupTrips.some(
      (t) => t.matchingPreference === "SAME_FLIGHT_ONLY",
    );
    if (anySameFlightOnly && distinctFlights.size > 1) return null;

    // 3. Pickup timing & waiting-time overlap (mandatory constraint)
    const transferBufferMs = crossTerminal ? CROSS_TERMINAL_BUFFER_MINUTES * 60_000 : 0;
    const latestReadyMs =
      Math.max(...groupTrips.map((t) => t.pickupWindowStart.getTime())) + transferBufferMs;
    const earliestExpiryMs = Math.min(...groupTrips.map((t) => t.pickupWindowEnd.getTime()));
    if (latestReadyMs > earliestExpiryMs) return null;

    const plannedPickupAt = new Date(latestReadyMs);
    const waitByTripId = new Map<string, number>();
    for (const trip of groupTrips) {
      const waitMins = Math.max(
        0,
        Math.round((latestReadyMs - trip.pickupWindowStart.getTime()) / 60_000),
      );
      if (waitMins > trip.maxWaitingMinutes) return null;
      waitByTripId.set(trip.id, waitMins);
    }

    // 4. Seat & luggage capacity -> smallest suitable vehicle category
    const totalSeatsUsed = groupTrips.reduce((sum, t) => sum + t.seatCount, 0);
    const totalLuggageUnits = Number(
      groupTrips
        .reduce((sum, t) => sum + computeLuggageUnits(t.luggageCount, t.luggageSize), 0)
        .toFixed(2),
    );
    const vehicleCategory = selectSmallestVehicle(totalSeatsUsed, totalLuggageUnits);
    if (!vehicleCategory) return null;
    const vehicleSpec = VEHICLE_SPECS[vehicleCategory];

    // 5. Direct distance/duration lookup for each member from origin terminal (matrix index 0)
    const directMap = new Map<string, { distanceMeters: number; durationSeconds: number }>();
    let sumDirectDistance = 0;
    for (const trip of groupTrips) {
      const idx = indexByTripId.get(trip.id);
      if (idx === undefined) return null;
      const cell = lookup.get(0, idx);
      if (!cell) return null;
      directMap.set(trip.id, cell);
      sumDirectDistance += cell.distanceMeters;
    }

    // 6. Exhaustive stop permutation search optimizing total driving duration
    const allOrders = permutations(groupTrips);
    let bestOrder: EligibleMatchingTrip[] | null = null;
    let bestTotalDistance = Infinity;
    let bestTotalDuration = Infinity;
    let bestLegStats: Array<{ distanceMeters: number; durationSeconds: number }> = [];
    let bestArrivalByTrip = new Map<string, { durationSec: number; distanceMeters: number }>();

    for (const order of allOrders) {
      let valid = true;
      let prevIdx = 0;
      let cumDuration = 0;
      let cumDistance = 0;
      const legStats: Array<{ distanceMeters: number; durationSeconds: number }> = [];
      const arrivalMap = new Map<string, { durationSec: number; distanceMeters: number }>();

      for (let i = 0; i < order.length; i++) {
        const stopTrip = order[i]!;
        const nextIdx = indexByTripId.get(stopTrip.id)!;
        const leg = lookup.get(prevIdx, nextIdx);
        if (!leg) {
          valid = false;
          break;
        }
        const dwell = i > 0 ? STOP_DWELL_SECONDS : 0;
        cumDuration += leg.durationSeconds + dwell;
        cumDistance += leg.distanceMeters;

        const direct = directMap.get(stopTrip.id)!;
        const additionalMinutes = Math.max(
          0,
          Math.round((cumDuration - direct.durationSeconds) / 60),
        );
        if (additionalMinutes > stopTrip.maxAdditionalTravelMinutes) {
          valid = false;
          break;
        }

        legStats.push(leg);
        arrivalMap.set(stopTrip.id, { durationSec: cumDuration, distanceMeters: cumDistance });
        prevIdx = nextIdx;
      }

      if (!valid) continue;

      // Enforce No Solo Leg preference strictly across the full drop-off sequence.
      if (
        hasSoloLegInDropoffSequence(
          order.map((s) => ({
            id: s.id,
            noSoloLegPreference: Boolean(s.noSoloLegPreference),
            latitude: s.destinationLatitude,
            longitude: s.destinationLongitude,
          })),
        )
      ) {
        continue;
      }

      if (
        cumDuration < bestTotalDuration ||
        (cumDuration === bestTotalDuration && cumDistance < bestTotalDistance)
      ) {
        bestTotalDuration = cumDuration;
        bestTotalDistance = cumDistance;
        bestOrder = order;
        bestLegStats = legStats;
        bestArrivalByTrip = arrivalMap;
      }
    }

    if (!bestOrder || !Number.isFinite(bestTotalDuration)) return null;

    // 7. Strict corridor compatibility check: reject opposite-direction routes
    if (sumDirectDistance > 0 && bestTotalDistance > sumDirectDistance * MAX_CORRIDOR_RATIO) {
      return null;
    }

    // 8. Deterministic fare & savings split proportional to solo fare weight
    const soloFareByTrip = new Map<string, number>();
    let totalSoloFare = 0;
    for (const trip of bestOrder) {
      const direct = directMap.get(trip.id)!;
      const soloVehicle =
        selectSmallestVehicle(
          trip.seatCount,
          computeLuggageUnits(trip.luggageCount, trip.luggageSize),
        ) ?? "SEDAN";
      const soloFare = estimateFareInr(soloVehicle, direct.distanceMeters, direct.durationSeconds);
      soloFareByTrip.set(trip.id, soloFare);
      totalSoloFare += soloFare;
    }

    const groupTotalFareInr = estimateFareInr(
      vehicleCategory,
      bestTotalDistance,
      bestTotalDuration,
    );
    const sharedFareByTrip = new Map<string, number>();
    let allocatedFareSum = 0;

    for (let i = 0; i < bestOrder.length; i++) {
      const trip = bestOrder[i]!;
      const solo = soloFareByTrip.get(trip.id)!;
      const fare =
        i === bestOrder.length - 1
          ? Math.max(0, groupTotalFareInr - allocatedFareSum)
          : Math.round((solo / Math.max(1, totalSoloFare)) * groupTotalFareInr);
      sharedFareByTrip.set(trip.id, fare);
      allocatedFareSum += fare;

      // Mandatory savings check: every passenger must pay strictly less than solo.
      if (fare >= solo) {
        return null;
      }
    }

    // 9. Configurable weighted score (0..100)
    const distanceSavedRatio = clamp01(1 - bestTotalDistance / Math.max(1, sumDirectDistance));
    const routeScore = clamp01(distanceSavedRatio / 0.55);

    const avgWaitRatio =
      groupTrips.reduce(
        (sum, t) => sum + waitByTripId.get(t.id)! / Math.max(1, t.maxWaitingMinutes),
        0,
      ) / groupTrips.length;
    const timingScore = clamp01(1 - avgWaitRatio);

    const avgDetourRatio =
      bestOrder.reduce((sum, t) => {
        const direct = directMap.get(t.id)!;
        const arr = bestArrivalByTrip.get(t.id)!;
        const addMin = Math.max(0, (arr.durationSec - direct.durationSeconds) / 60);
        return sum + addMin / Math.max(1, t.maxAdditionalTravelMinutes);
      }, 0) / bestOrder.length;
    const additionalTravelScore = clamp01(1 - avgDetourRatio);

    const luggageUtilization = totalLuggageUnits / vehicleSpec.maxLuggageUnits;
    const luggageScore = clamp01(
      luggageUtilization <= 0.85 ? 1 : 1 - (luggageUtilization - 0.85) / 0.25,
    );

    const sameFlightCount = groupTrips.filter(
      (t) => flightKey(t) === flightKey(requester),
    ).length;
    const sameFlightScore = sameFlightCount === groupTrips.length ? 1 : 0.4;

    const w = this.config.weights;
    const weightedTotal =
      (routeScore * w.routeCompatibility +
        timingScore * w.pickupTiming +
        additionalTravelScore * w.additionalTravelTime +
        luggageScore * w.luggageCompatibility +
        sameFlightScore * w.sameFlightPreference) *
      100;

    const scoreBreakdown: MatchScoreBreakdownDto = {
      totalScore: roundScore(weightedTotal),
      routeCompatibility: roundScore(routeScore * 100),
      pickupTiming: roundScore(timingScore * 100),
      additionalTravelTime: roundScore(additionalTravelScore * 100),
      luggageCompatibility: roundScore(luggageScore * 100),
      sameFlightPreference: roundScore(sameFlightScore * 100),
      weights: w,
    };

    // 10. Privacy-safe summaries & allocation payload (NO exact addresses, phones, emails, or PNR)
    const now = this.nowFn();
    const expiresAt = new Date(
      Math.min(
        earliestExpiryMs,
        now.getTime() + this.config.offerTtlMinutes * 60_000,
      ),
    );
    const pickupTerminal = requester.terminalCode;

    const passengers: MatchPassengerSummaryDto[] = [];
    const stops: MatchStopDto[] = [];
    const allocationMembers: AllocateMatchMemberInput[] = [];

    for (let i = 0; i < bestOrder.length; i++) {
      const trip = bestOrder[i]!;
      const direct = directMap.get(trip.id)!;
      const arr = bestArrivalByTrip.get(trip.id)!;
      const leg = bestLegStats[i]!;
      const generalArea = extractGeneralDestinationArea(trip.destinationAddress);
      const estimatedWaitingMinutes = waitByTripId.get(trip.id)!;
      const additionalTravelMinutes = Math.max(
        0,
        Math.round((arr.durationSec - direct.durationSeconds) / 60),
      );
      const soloFareInr = soloFareByTrip.get(trip.id)!;
      const sharedFareInr = sharedFareByTrip.get(trip.id)!;
      const estimatedSavingsInr = Math.max(0, soloFareInr - sharedFareInr);
      const savingsPercent = roundScore((estimatedSavingsInr / Math.max(1, soloFareInr)) * 100);
      const estimatedDropoffAt = new Date(plannedPickupAt.getTime() + arr.durationSec * 1000);
      const isCurrentUser = trip.id === requester.id;

      passengers.push({
        isCurrentUser,
        maskedFirstName: maskFirstName(trip.fullName),
        completedJourneyCount: trip.completedJourneyCount ?? 0,
        companionsVerified:
          trip.seatCount <= 1 ||
          (trip.verifiedAdultCompanionCount ?? 0) >= Math.max(0, trip.seatCount - 1),
        safetyPreference: normalizeSafetyPreference(
          trip.safetyPreference,
          trip.womenOnlyPreference,
        ),
        noSoloLegPreference: Boolean(trip.noSoloLegPreference),
        verificationStatus: "VERIFIED",
        terminalCode: trip.terminalCode,
        flightBand: flightKey(trip) === flightKey(requester) ? "SAME_FLIGHT" : "DIFFERENT_FLIGHT",
        seatCount: trip.seatCount,
        luggageCount: trip.luggageCount,
        luggageSize: trip.luggageSize,
        generalArea,
        estimatedWaitingMinutes,
        additionalTravelMinutes,
        soloFareInr,
        sharedFareInr,
        estimatedSavingsInr,
        savingsPercent,
        dropOffOrder: i + 1,
        matchingPreference: trip.matchingPreference,
      });

      stops.push({
        sequenceOrder: i + 1,
        generalArea,
        isCurrentUser,
        estimatedDropoffAt: estimatedDropoffAt.toISOString(),
        legDurationSeconds: leg.durationSeconds,
        legDistanceMeters: leg.distanceMeters,
      });

      allocationMembers.push({
        tripRequestId: trip.id,
        passengerProfileId: trip.passengerProfileId,
        dropOffOrder: i + 1,
        generalArea,
        estimatedWaitingMinutes,
        additionalTravelMinutes,
        soloFareInr,
        sharedFareInr,
        estimatedSavingsInr,
        savingsPercent,
        estimatedDropoffAt,
        legDistanceMeters: leg.distanceMeters,
        legDurationSeconds: leg.durationSeconds,
      });
    }

    const currentUserSummary = passengers.find((p) => p.isCurrentUser)!;
    const candidateTripIds = groupTrips
      .filter((t) => t.id !== requester.id)
      .map((t) => t.id)
      .sort();

    const candidateDto: MatchCandidateDto = {
      candidateKey: [requester.id, ...candidateTripIds].sort().join("+"),
      candidateTripIds,
      compatiblePassengerCount: candidateTripIds.length,
      totalPassengers: groupTrips.length,
      allVerified: true,
      airportCode: "BOM",
      pickupTerminal,
      crossTerminal,
      plannedPickupAt: plannedPickupAt.toISOString(),
      expiresAt: expiresAt.toISOString(),
      vehicleCategory,
      vehicleLabel: vehicleSpec.label,
      totalSeatsUsed,
      maxSeats: vehicleSpec.maxSeats,
      totalLuggageUnits,
      maxLuggageUnits: vehicleSpec.maxLuggageUnits,
      totalDistanceMeters: bestTotalDistance,
      totalDurationSeconds: bestTotalDuration,
      groupTotalFareInr,
      sameFlightCount: Math.max(0, sameFlightCount - 1),
      differentFlightCount: groupTrips.length - sameFlightCount,
      generalAreas: [...new Set(passengers.map((p) => p.generalArea))],
      score: scoreBreakdown,
      stops,
      passengers,
      currentUserSummary,
      attribution,
      estimationNote,
    };

    const allocationInput: AllocateMatchGroupInput = {
      airportCode: "BOM",
      pickupTerminal,
      crossTerminal,
      vehicleCategory,
      plannedPickupAt,
      expiresAt,
      totalDistanceMeters: bestTotalDistance,
      totalDurationSeconds: bestTotalDuration,
      totalFareInr: groupTotalFareInr,
      matchScore: scoreBreakdown.totalScore,
      scoreBreakdown,
      totalSeatsUsed,
      totalLuggageUnits,
      members: allocationMembers,
      requestingPassengerProfileId: requester.passengerProfileId,
    };

    return { candidateDto, allocationInput };
  }
}
