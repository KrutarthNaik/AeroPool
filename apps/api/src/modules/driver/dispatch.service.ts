import type {
  DriverAssignmentDto,
  DriverCandidateRankDto,
  VehicleCategory,
} from "@aeropool/shared";
import { AppError } from "../../shared/errors/app-error.js";
import {
  getVehicleTierRank,
  type DriverDispatchRepository,
  type EligibleOnlineDriver,
} from "./dispatch.repository.js";

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(1, v));
}

function estimatePickupEtaMinutes(distanceMeters: number): number {
  // Average Mumbai airport access road speed ~24 km/h
  return Math.max(2, Math.round((distanceMeters / 1000 / 24) * 60));
}

/**
 * Deterministic driver ranking:
 * - 55% Pickup ETA proximity to airport terminal
 * - 30% Vehicle suitability (exact category match preferred over oversized tiers)
 * - 15% Availability & terminal readiness
 */
export function rankDriverCandidates(
  candidates: EligibleOnlineDriver[],
  requiredCategory: VehicleCategory,
  terminalCode: "T1" | "T2",
): DriverCandidateRankDto[] {
  const requiredRank = getVehicleTierRank(requiredCategory);
  return candidates
    .map((c) => {
      const eta = estimatePickupEtaMinutes(c.distanceToTerminalMeters);
      const etaScore = clamp01(1 - eta / 35);
      const tierDiff = Math.max(0, getVehicleTierRank(c.vehicleCategory) - requiredRank);
      const suitabilityScore = tierDiff === 0 ? 1 : tierDiff === 1 ? 0.75 : 0.5;
      const terminalReadinessScore = c.preferredTerminal === terminalCode ? 1 : 0.7;
      const totalScore =
        Math.round((etaScore * 0.55 + suitabilityScore * 0.3 + terminalReadinessScore * 0.15) * 10000) /
        100;

      return {
        driverProfileId: c.driverProfileId,
        vehicleCategory: c.vehicleCategory,
        pickupEtaMinutes: eta,
        distanceToTerminalMeters: c.distanceToTerminalMeters,
        suitabilityScore: Math.round(suitabilityScore * 100),
        terminalReadinessScore: Math.round(terminalReadinessScore * 100),
        totalScore,
      };
    })
    .sort((a, b) => {
      if (b.totalScore !== a.totalScore) return b.totalScore - a.totalScore;
      if (a.pickupEtaMinutes !== b.pickupEtaMinutes) return a.pickupEtaMinutes - b.pickupEtaMinutes;
      return a.driverProfileId.localeCompare(b.driverProfileId);
    });
}

export interface DispatchConfig {
  radiusMeters: number;
  offerTtlSeconds: number;
}

export interface DispatchResult {
  assigned: boolean;
  reason?: string;
  offer?: DriverAssignmentDto;
  rankedCount: number;
}

export class DriverDispatchService {
  constructor(
    private readonly repository: DriverDispatchRepository,
    private readonly config: DispatchConfig,
    private readonly nowFn: () => Date = () => new Date(),
  ) {}

  public async dispatchBooking(bookingId: string): Promise<DispatchResult> {
    const now = this.nowFn();
    await this.repository.expireTimedOutOffers(now);

    const booking = await this.repository.getBookingForDispatch(bookingId);
    if (!booking) {
      throw new AppError("Ride booking not found.", 404, "BOOKING_NOT_FOUND");
    }
    if (booking.status !== "CONFIRMED") {
      throw new AppError(
        `Only CONFIRMED bookings can be dispatched (current status: ${booking.status}).`,
        409,
        "INVALID_STATE_TRANSITION",
      );
    }
    if (booking.assignedDriverProfileId) {
      return { assigned: false, reason: "ALREADY_ASSIGNED", rankedCount: 0 };
    }
    if (booking.hasActiveOffer) {
      return { assigned: false, reason: "OFFER_ALREADY_PENDING", rankedCount: 0 };
    }

    const candidates = await this.repository.findEligibleOnlineDrivers({
      terminalCode: booking.pickupTerminal,
      requiredCategory: booking.vehicleCategory,
      requiredSeats: booking.totalSeatsUsed,
      requiredLuggageUnits: booking.totalLuggageUnits,
      excludeDriverProfileIds: booking.excludedDriverProfileIds,
      maxRadiusMeters: this.config.radiusMeters,
      womanDriverRequired: booking.womanDriverRequired,
      passengerUserIds: booking.passengerUserIds,
      now,
    });
    if (candidates.length === 0) {
      return {
        assigned: false,
        reason: booking.womanDriverRequired
          ? "NO_ELIGIBLE_WOMAN_DRIVERS"
          : "NO_ELIGIBLE_DRIVERS",
        rankedCount: 0,
      };
    }

    const ranked = rankDriverCandidates(candidates, booking.vehicleCategory, booking.pickupTerminal);
    const best = ranked[0]!;
    const offerExpiresAt = new Date(now.getTime() + this.config.offerTtlSeconds * 1000);
    const offer = await this.repository.createAssignmentOffer({
      rideBookingId: booking.id,
      driverProfileId: best.driverProfileId,
      estimatedPickupEtaMinutes: best.pickupEtaMinutes,
      dispatchScore: best.totalScore,
      guaranteedPayoutPaise: booking.driverPayoutPaise,
      offerExpiresAt,
    });

    return { assigned: true, offer, rankedCount: ranked.length };
  }

  public async reassignTimedOutOffers(): Promise<{
    expiredBookings: number;
    reassignedOffers: DriverAssignmentDto[];
  }> {
    const expiredBookingIds = await this.repository.expireTimedOutOffers(this.nowFn());
    const reassignedOffers: DriverAssignmentDto[] = [];
    for (const id of expiredBookingIds) {
      const res = await this.dispatchBooking(id).catch(() => null);
      if (res?.assigned && res.offer) {
        reassignedOffers.push(res.offer);
      }
    }
    return { expiredBookings: expiredBookingIds.length, reassignedOffers };
  }

  public async respondToAssignment(
    assignmentId: string,
    driverProfileId: string,
    action: "ACCEPT" | "DECLINE",
    reason?: string,
  ): Promise<{ assignment: DriverAssignmentDto; reassignment?: DispatchResult }> {
    if (action === "ACCEPT") {
      const assignment = await this.repository.acceptAssignment(
        assignmentId,
        driverProfileId,
        this.nowFn(),
      );
      return { assignment };
    }

    const { assignment, rideBookingId } = await this.repository.declineAssignment(
      assignmentId,
      driverProfileId,
      reason,
      this.nowFn(),
    );
    const reassignment = await this.dispatchBooking(rideBookingId).catch(() => undefined);
    return { assignment, reassignment };
  }

  public async cancelAcceptedAssignment(
    assignmentId: string,
    driverProfileId: string,
    reason: string,
  ): Promise<{ assignment: DriverAssignmentDto; reassignment?: DispatchResult }> {
    const { assignment, rideBookingId } = await this.repository.cancelAcceptedAssignment(
      assignmentId,
      driverProfileId,
      reason,
      this.nowFn(),
    );
    const reassignment = await this.dispatchBooking(rideBookingId).catch(() => undefined);
    return { assignment, reassignment };
  }
}
