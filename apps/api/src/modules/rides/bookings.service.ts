import {
  computeLuggageUnits,
  extractGeneralDestinationArea,
  hasSoloLegInDropoffSequence,
  MUMBAI_AIRPORT,
  normalizeSafetyPreference,
  requiresWomanDriver,
  requiresWomenOnlyPool,
  type AdminPricingRuleDto,
  type DepartureMode,
  type PreferredPaymentMethod,
  type RideBookingDto,
  type RideBookingStatus,
} from "@aeropool/shared";
import type { BookingPricingConfig } from "../../config/env.js";
import { AppError } from "../../shared/errors/app-error.js";
import { calculateSegmentBasedGroupFare } from "../fares/fare-calculator.js";
import { selectSmallestVehicle } from "../matching/matching.engine.js";
import type {
  EligibleMatchingTrip,
  MatchingRepository,
} from "../matching/matching.repository.js";
import type { CoordinatePoint, MapsProvider } from "../routing/maps.adapter.js";
import type {
  BookingMemberQuoteInput,
  BookingQuoteInput,
  RideBookingsRepository,
} from "./bookings.repository.js";

const CROSS_TERMINAL_BUFFER_MINUTES = 12;
const STOP_DWELL_SECONDS = 120;

function getTerminalCoords(terminalCode: "T1" | "T2"): CoordinatePoint {
  const terminal =
    MUMBAI_AIRPORT.terminals.find((t) => t.code === terminalCode) ?? MUMBAI_AIRPORT.terminals[0]!;
  return { latitude: terminal.latitude, longitude: terminal.longitude };
}

function permutations<T>(items: T[]): T[][] {
  if (items.length <= 1) return [items];
  const out: T[][] = [];
  for (let i = 0; i < items.length; i++) {
    const head = items[i]!;
    const rest = [...items.slice(0, i), ...items.slice(i + 1)];
    for (const tail of permutations(rest)) {
      out.push([head, ...tail]);
    }
  }
  return out;
}

/**
 * Orchestrates shared ride booking creation, time-limited seat reservations,
 * smart waiting (DEPART_IMMEDIATELY / WAIT_FOR_MORE), integer-paise route-segment
 * fare splitting, quote locking, mandatory re-acceptance, and lifecycle transitions.
 */
export class RideBookingsService {
  constructor(
    private readonly bookingsRepo: RideBookingsRepository,
    private readonly matchingRepo: MatchingRepository,
    private readonly mapsProvider: MapsProvider,
    private readonly config: BookingPricingConfig,
    private readonly nowFn: () => Date = () => new Date(),
  ) {}

  public applyPricingRule(rule: AdminPricingRuleDto): void {
    const existing = this.config.rateCards[rule.vehicleCategory];
    this.config.rateCards[rule.vehicleCategory] = {
      ...existing,
      baseFarePaise: rule.baseFarePaise,
      perKmPaise: rule.perKmPaise,
      perMinPaise: rule.perMinutePaise,
      airportPickupChargePaise: rule.airportPickupChargePaise,
      tollEstimatePaise: rule.tollEstimatePaise,
    };
    this.config.platformCommissionBps = rule.platformCommissionBps;
    this.config.minSavingsBps = rule.minSavingsBps;
    this.config.reservationTtlMinutes = rule.reservationTtlMinutes;
  }

  public async buildQuoteForTrips(
    trips: EligibleMatchingTrip[],
    options: { tollPaiseOverride?: number; enforceMinSavings?: boolean; now?: Date } = {},
  ): Promise<BookingQuoteInput> {
    const now = options.now ?? this.nowFn();
    if (trips.length < 2 || trips.length > 4) {
      throw new AppError(
        "Shared ride bookings require between 2 and 4 compatible trips.",
        400,
        "INVALID_GROUP_SIZE",
      );
    }

    const requester = trips[0]!;
    const terminals = new Set(trips.map((t) => t.terminalCode));
    const crossTerminal = terminals.size > 1;
    const distinctFlights = new Set(
      trips.map((t) => `${t.flightNumber.toUpperCase()}:${t.arrivalDate}`),
    );

    for (const t of trips) {
      if (!t.userIsActive) {
        throw new AppError("Inactive accounts cannot join a shared booking.", 403, "MATCH_INELIGIBLE");
      }
      if (t.verificationStatus !== "VERIFIED") {
        throw new AppError(
          "All passengers must have VERIFIED identity status before booking.",
          403,
          "PASSENGER_NOT_VERIFIED",
        );
      }
      if (t.codeOfConductAccepted === false) {
        throw new AppError(
          "All passengers must accept the AeroShield Code of Conduct before booking.",
          403,
          "CODE_OF_CONDUCT_REQUIRED",
        );
      }
      const reqComp = Math.max(0, t.seatCount - 1);
      if (
        reqComp > 0 &&
        t.verifiedAdultCompanionCount !== undefined &&
        t.verifiedAdultCompanionCount < reqComp
      ) {
        throw new AppError(
          "All accompanying adult travellers must be individually verified before booking.",
          403,
          "UNVERIFIED_COMPANIONS",
        );
      }
      if (!t.optInPooling) {
        throw new AppError("All passengers must opt in to shared ride pooling.", 409, "MATCH_INELIGIBLE");
      }
      if (t.airportCode !== requester.airportCode) {
        throw new AppError("All passengers must arrive at the same airport.", 400, "MATCH_INELIGIBLE");
      }
      if (crossTerminal && !t.allowCrossTerminal) {
        throw new AppError(
          "Cross-terminal bookings require opt-in from every passenger.",
          409,
          "MATCH_INELIGIBLE",
        );
      }
      if (t.matchingPreference === "SAME_FLIGHT_ONLY" && distinctFlights.size > 1) {
        throw new AppError(
          "One or more passengers only allow same-flight matching.",
          409,
          "MATCH_INELIGIBLE",
        );
      }
      if (trips.length - 1 > t.maxCoPassengers) {
        throw new AppError(
          "Group exceeds a passenger's maximum co-passenger preference.",
          409,
          "MATCH_INELIGIBLE",
        );
      }
    }

    // AeroShield women-only eligibility & private Never-Match-Again enforcement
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
          "Women-only pooling requests cannot be mixed with standard pooling requests.",
          409,
          "WOMEN_ONLY_PREFERENCE_MISMATCH",
        );
      }
      if (
        trips.some(
          (t) =>
            t.genderEligibilityStatus !== undefined &&
            t.genderEligibilityStatus !== "VERIFIED_WOMAN",
        )
      ) {
        throw new AppError(
          "All passengers in a women-only pool must have consent-based verified eligibility.",
          403,
          "WOMEN_ONLY_ELIGIBILITY_REQUIRED",
        );
      }
    }
    if (this.matchingRepo.listBlockedUserIdsForUser) {
      for (const t of trips) {
        if (!t.userId) continue;
        const blocked = await this.matchingRepo.listBlockedUserIdsForUser(t.userId);
        if (trips.some((o) => o.id !== t.id && o.userId && blocked.has(o.userId))) {
          throw new AppError(
            "Selected passengers cannot be paired due to a private safety preference.",
            409,
            "BLOCKED_CO_PASSENGER",
          );
        }
      }
    }

    const totalSeatsUsed = trips.reduce((sum, t) => sum + t.seatCount, 0);
    const totalLuggageUnits = Number(
      trips
        .reduce((sum, t) => sum + computeLuggageUnits(t.luggageCount, t.luggageSize), 0)
        .toFixed(2),
    );
    const vehicleCategory = selectSmallestVehicle(totalSeatsUsed, totalLuggageUnits);
    if (!vehicleCategory) {
      throw new AppError(
        "Group exceeds maximum verified vehicle seat or luggage capacity.",
        409,
        "CAPACITY_EXCEEDED",
      );
    }

    const fleetCap = await this.bookingsRepo.getMaxVerifiedVehicleCapacity();
    if (
      fleetCap &&
      (totalSeatsUsed > fleetCap.maxSeatCapacity ||
        totalLuggageUnits > fleetCap.maxLuggageCapacity)
    ) {
      throw new AppError(
        "No verified vehicle in the active fleet can accommodate this seat/luggage load.",
        409,
        "CAPACITY_EXCEEDED",
      );
    }

    const transferBufferMs = crossTerminal ? CROSS_TERMINAL_BUFFER_MINUTES * 60_000 : 0;
    const latestReadyMs =
      Math.max(...trips.map((t) => t.pickupWindowStart.getTime())) + transferBufferMs;
    const earliestExpiryMs = Math.min(...trips.map((t) => t.pickupWindowEnd.getTime()));
    if (latestReadyMs > earliestExpiryMs) {
      throw new AppError(
        "Passengers do not have an overlapping pickup window.",
        409,
        "TIMING_INCOMPATIBLE",
      );
    }

    for (const t of trips) {
      const waitMins = Math.max(0, Math.round((latestReadyMs - t.pickupWindowStart.getTime()) / 60_000));
      if (waitMins > t.maxWaitingMinutes) {
        throw new AppError(
          "Planned pickup exceeds a passenger's maximum waiting time.",
          409,
          "WAIT_LIMIT_EXCEEDED",
        );
      }
    }

    const origin = getTerminalCoords(requester.terminalCode);
    const points: CoordinatePoint[] = [
      origin,
      ...trips.map((t) => ({
        latitude: t.destinationLatitude,
        longitude: t.destinationLongitude,
      })),
    ];
    const matrix = await this.mapsProvider.computeRouteMatrix({
      sources: points,
      targets: points,
    });
    const cellMap = new Map<string, { distanceMeters: number; durationSeconds: number }>();
    for (const c of matrix.cells) {
      cellMap.set(`${c.sourceIndex}:${c.targetIndex}`, {
        distanceMeters: c.distanceMeters,
        durationSeconds: c.durationSeconds,
      });
    }
    const indexById = new Map<string, number>();
    trips.forEach((t, idx) => indexById.set(t.id, idx + 1));

    const directMap = new Map<string, { distanceMeters: number; durationSeconds: number }>();
    for (const t of trips) {
      const d = cellMap.get(`0:${indexById.get(t.id)!}`);
      if (!d) {
        throw new AppError("Route estimate unavailable for selected destinations.", 502, "ROUTE_NOT_FOUND");
      }
      directMap.set(t.id, d);
    }

    // Optimize drop-off order over all permutations obeying every passenger's detour limit
    let bestOrder: EligibleMatchingTrip[] | null = null;
    let bestDuration = Infinity;
    let bestDistance = Infinity;
    let bestLegs: Array<{ distanceMeters: number; durationSeconds: number }> = [];
    let bestAdditionalMin = new Map<string, number>();

    for (const order of permutations(trips)) {
      let valid = true;
      let prevIdx = 0;
      let cumDuration = 0;
      let cumDistance = 0;
      const legs: Array<{ distanceMeters: number; durationSeconds: number }> = [];
      const addMap = new Map<string, number>();

      for (let i = 0; i < order.length; i++) {
        const stop = order[i]!;
        const idx = indexById.get(stop.id)!;
        const leg = cellMap.get(`${prevIdx}:${idx}`);
        if (!leg) {
          valid = false;
          break;
        }
        const dwell = i > 0 ? STOP_DWELL_SECONDS : 0;
        cumDuration += leg.durationSeconds + dwell;
        cumDistance += leg.distanceMeters;
        const direct = directMap.get(stop.id)!;
        const addMin = Math.max(0, Math.round((cumDuration - direct.durationSeconds) / 60));
        if (addMin > stop.maxAdditionalTravelMinutes) {
          valid = false;
          break;
        }
        legs.push({ distanceMeters: leg.distanceMeters, durationSeconds: leg.durationSeconds + dwell });
        addMap.set(stop.id, addMin);
        prevIdx = idx;
      }

      if (!valid) continue;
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
      if (cumDuration < bestDuration || (cumDuration === bestDuration && cumDistance < bestDistance)) {
        bestOrder = order;
        bestDuration = cumDuration;
        bestDistance = cumDistance;
        bestLegs = legs;
        bestAdditionalMin = addMap;
      }
    }

    if (!bestOrder) {
      throw new AppError(
        "No drop-off sequence satisfies every passenger's maximum detour limit.",
        409,
        "DETOUR_LIMIT_EXCEEDED",
      );
    }

    const fareResult = calculateSegmentBasedGroupFare({
      vehicleCategory,
      rateCards: this.config.rateCards,
      platformCommissionBps: this.config.platformCommissionBps,
      minSavingsBps: this.config.minSavingsBps,
      tollPaiseOverride: options.tollPaiseOverride,
      enforceMinSavings: options.enforceMinSavings ?? true,
      orderedStops: bestOrder.map((stop, idx) => {
        const direct = directMap.get(stop.id)!;
        const leg = bestLegs[idx]!;
        return {
          tripRequestId: stop.id,
          generalArea: extractGeneralDestinationArea(stop.destinationAddress),
          seatCount: stop.seatCount,
          luggageCount: stop.luggageCount,
          luggageSize: stop.luggageSize,
          directDistanceMeters: direct.distanceMeters,
          directDurationSeconds: direct.durationSeconds,
          legDistanceMeters: leg.distanceMeters,
          legDurationSeconds: leg.durationSeconds,
        };
      }),
    });

    if (!fareResult.valid) {
      throw new AppError(fareResult.reason, 409, "INSUFFICIENT_SAVINGS");
    }

    const rateCard = this.config.rateCards[vehicleCategory];
    const reservationExpiresAt = new Date(
      Math.min(earliestExpiryMs, now.getTime() + this.config.reservationTtlMinutes * 60_000),
    );
    const waitDeadlineAt = new Date(Math.min(earliestExpiryMs, reservationExpiresAt.getTime()));

    const members: BookingMemberQuoteInput[] = bestOrder.map((stop, idx) => ({
      tripRequestId: stop.id,
      passengerProfileId: stop.passengerProfileId,
      dropOffOrder: idx + 1,
      generalArea: extractGeneralDestinationArea(stop.destinationAddress),
      estimatedWaitingMinutes: Math.max(
        0,
        Math.round((latestReadyMs - stop.pickupWindowStart.getTime()) / 60_000),
      ),
      additionalTravelMinutes: bestAdditionalMin.get(stop.id) ?? 0,
      fareBreakdown: fareResult.memberBreakdowns.get(stop.id)!,
    }));

    return {
      pickupTerminal: requester.terminalCode,
      crossTerminal,
      vehicleCategory,
      plannedPickupAt: new Date(latestReadyMs),
      waitDeadlineAt,
      reservationExpiresAt,
      totalSeatsUsed,
      maxSeats: rateCard.maxSeats,
      totalLuggageUnits,
      maxLuggageUnits: rateCard.maxLuggageUnits,
      totalDistanceMeters: fareResult.totalDistanceMeters,
      totalDurationSeconds: fareResult.totalDurationSeconds,
      quotedGroupFarePaise: fareResult.quotedGroupFarePaise,
      baseFarePaise: fareResult.baseFarePaise,
      pickupChargePaise: fareResult.pickupChargePaise,
      tollPaise: fareResult.tollPaise,
      distanceChargePaise: fareResult.distanceChargePaise,
      timeChargePaise: fareResult.timeChargePaise,
      platformCommissionBps: fareResult.platformCommissionBps,
      platformCommissionPaise: fareResult.platformCommissionPaise,
      driverPayoutPaise: fareResult.driverPayoutPaise,
      safetyPreferences: {
        womenOnlyPassengers: anyWomenOnly,
        womanDriverRequired: trips.some((t) =>
          requiresWomanDriver(normalizeSafetyPreference(t.safetyPreference, t.womenOnlyPreference)),
        ),
        noSoloLegRequired: trips.some((t) => Boolean(t.noSoloLegPreference)),
      },
      plannedDropoffSequence: bestOrder.map((s) => s.id),
      members,
    };
  }

  public async createSharedBooking(params: {
    tripId: string;
    passengerProfileId: string;
    candidateTripIds: string[];
    departureMode: DepartureMode;
    preferredPaymentMethod?: PreferredPaymentMethod;
    tollPaiseOverride?: number;
  }): Promise<RideBookingDto> {
    const now = this.nowFn();
    await this.bookingsRepo.expireStaleBookings(now);

    const uniqueCandidateIds = [...new Set(params.candidateTripIds)].filter(
      (id) => id !== params.tripId,
    );
    if (uniqueCandidateIds.length === 0) {
      throw new AppError("At least one co-passenger trip is required.", 400, "VALIDATION_ERROR");
    }
    const allIds = [params.tripId, ...uniqueCandidateIds];
    const trips = await this.matchingRepo.findTripsByIdsWithVerification(allIds);
    const requester = trips.find(
      (t) => t.id === params.tripId && t.passengerProfileId === params.passengerProfileId,
    );
    if (!requester) {
      throw new AppError("Trip request not found.", 404, "TRIP_NOT_FOUND");
    }
    if (trips.length !== allIds.length) {
      throw new AppError("One or more trips could not be found.", 404, "TRIP_NOT_FOUND");
    }
    const uniqueProfiles = new Set(trips.map((t) => t.passengerProfileId));
    if (uniqueProfiles.size !== trips.length) {
      throw new AppError(
        "A passenger cannot hold duplicate memberships in the same booking.",
        400,
        "DUPLICATE_MEMBER",
      );
    }
    for (const t of trips) {
      if (t.status !== "UNMATCHED") {
        throw new AppError(
          `One or more trips are no longer UNMATCHED (found ${t.status}).`,
          409,
          "TRIP_ALREADY_BOOKED",
        );
      }
    }

    const orderedTrips = [requester, ...trips.filter((t) => t.id !== requester.id)];
    const quote = await this.buildQuoteForTrips(orderedTrips, {
      tollPaiseOverride: params.tollPaiseOverride,
      enforceMinSavings: true,
      now,
    });

    // If the vehicle is already at seat or luggage capacity, no additional riders can join.
    const vehicleFull =
      quote.totalSeatsUsed >= quote.maxSeats ||
      quote.totalLuggageUnits >= quote.maxLuggageUnits;
    const effectiveDepartureMode: DepartureMode = vehicleFull
      ? "DEPART_IMMEDIATELY"
      : params.departureMode;

    return this.bookingsRepo.createBooking({
      airportCode: "BOM",
      departureMode: effectiveDepartureMode,
      requestingPassengerProfileId: params.passengerProfileId,
      preferredPaymentMethod: params.preferredPaymentMethod,
      ...quote,
    });
  }

  public async joinWaitingBooking(params: {
    bookingId: string;
    tripId: string;
    passengerProfileId: string;
  }): Promise<RideBookingDto> {
    const now = this.nowFn();
    await this.bookingsRepo.expireStaleBookings(now);

    const snapshot = await this.bookingsRepo.findBookingSnapshot(params.bookingId);
    if (!snapshot) {
      throw new AppError("Booking not found.", 404, "BOOKING_NOT_FOUND");
    }
    if (
      snapshot.departureMode !== "WAIT_FOR_MORE" ||
      (snapshot.status !== "AWAITING_ACCEPTANCE" && snapshot.status !== "AWAITING_PAYMENT")
    ) {
      throw new AppError("Booking is not accepting additional passengers.", 409, "BOOKING_NOT_OPEN");
    }
    if (snapshot.activeMemberProfileIds.includes(params.passengerProfileId)) {
      throw new AppError("You are already a member of this booking.", 409, "DUPLICATE_MEMBER");
    }

    const allIds = [...snapshot.activeMemberTripIds, params.tripId];
    const trips = await this.matchingRepo.findTripsByIdsWithVerification(allIds);
    const joiningTrip = trips.find(
      (t) => t.id === params.tripId && t.passengerProfileId === params.passengerProfileId,
    );
    if (!joiningTrip) {
      throw new AppError("Trip request not found.", 404, "TRIP_NOT_FOUND");
    }
    if (joiningTrip.status !== "UNMATCHED") {
      throw new AppError("Trip is not available to join a booking.", 409, "TRIP_ALREADY_BOOKED");
    }
    if (trips.length !== allIds.length) {
      throw new AppError("Existing booking trip records are unavailable.", 409, "BOOKING_NOT_OPEN");
    }

    const updatedQuote = await this.buildQuoteForTrips(trips, {
      tollPaiseOverride: snapshot.tollPaise,
      enforceMinSavings: true,
      now,
    });

    return this.bookingsRepo.addMemberToWaitingBooking({
      bookingId: params.bookingId,
      requestingPassengerProfileId: params.passengerProfileId,
      newTripId: params.tripId,
      updatedQuote,
      now,
    });
  }

  private async recomputeRemainingQuote(
    remainingTripIds: string[],
    tollPaise: number,
  ): Promise<BookingQuoteInput | null> {
    if (remainingTripIds.length < 2) return null;
    try {
      const remainingTrips = await this.matchingRepo.findTripsByIdsWithVerification(remainingTripIds);
      if (remainingTrips.length !== remainingTripIds.length) return null;
      return await this.buildQuoteForTrips(remainingTrips, {
        tollPaiseOverride: tollPaise,
        enforceMinSavings: true,
        now: this.nowFn(),
      });
    } catch {
      // Incomplete or non-saving remaining group falls back to clean cancellation + release.
      return null;
    }
  }

  public async respondToBooking(params: {
    bookingId: string;
    passengerProfileId: string;
    action: "ACCEPT" | "DECLINE";
    expectedQuoteVersion: number;
    preferredPaymentMethod?: PreferredPaymentMethod;
  }): Promise<RideBookingDto> {
    const now = this.nowFn();
    await this.bookingsRepo.expireStaleBookings(now);
    return this.bookingsRepo.respondToBooking({
      ...params,
      recomputeOnDecline: (ids, toll) => this.recomputeRemainingQuote(ids, toll),
      now,
    });
  }

  public async updatePaymentPreference(params: {
    bookingId: string;
    passengerProfileId: string;
    preferredPaymentMethod: PreferredPaymentMethod;
  }): Promise<RideBookingDto> {
    return this.bookingsRepo.updateMemberPaymentPreference({
      ...params,
      now: this.nowFn(),
    });
  }

  public async cancelBookingMember(params: {
    bookingId: string;
    passengerProfileId: string;
    reason?: string;
  }): Promise<RideBookingDto> {
    const now = this.nowFn();
    await this.bookingsRepo.expireStaleBookings(now);
    return this.bookingsRepo.cancelMember({
      ...params,
      recomputeRemaining: (ids, toll) => this.recomputeRemainingQuote(ids, toll),
      now,
    });
  }

  public async updateDepartureMode(params: {
    bookingId: string;
    passengerProfileId: string;
    departureMode: DepartureMode;
  }): Promise<RideBookingDto> {
    const now = this.nowFn();
    await this.bookingsRepo.expireStaleBookings(now);
    return this.bookingsRepo.updateDepartureMode({ ...params, now });
  }

  public async transitionState(params: {
    bookingId: string;
    passengerProfileId: string;
    targetStatus: RideBookingStatus;
    reason?: string;
  }): Promise<RideBookingDto> {
    const now = this.nowFn();
    await this.bookingsRepo.expireStaleBookings(now);
    return this.bookingsRepo.transitionState({ ...params, now });
  }

  public async listBookings(passengerProfileId: string): Promise<RideBookingDto[]> {
    await this.bookingsRepo.expireStaleBookings(this.nowFn());
    return this.bookingsRepo.listBookingsForPassenger(passengerProfileId);
  }

  public async listOpenWaitingBookings(
    terminalCode: "T1" | "T2",
    allowCrossTerminal: boolean,
  ): Promise<RideBookingDto[]> {
    const now = this.nowFn();
    await this.bookingsRepo.expireStaleBookings(now);
    return this.bookingsRepo.listOpenWaitingBookings("BOM", terminalCode, allowCrossTerminal, now);
  }
}
