import crypto from "node:crypto";
import {
  AEROSHIELD_CODE_OF_CONDUCT_VERSION,
  MUMBAI_AIRPORT,
  VEHICLE_SPECS,
  type DriverAssignmentDto,
  type DriverAssignmentStatus,
  type DriverAvailabilityStatus,
  type DriverDispatchConsoleDto,
  type DriverEarningsSummaryDto,
  type DriverPayoutStatus,
  type DriverSettlementDto,
  type DriverStopNavigationDto,
  type MemberPaymentStatus,
  type PaymentProviderMode,
  type PreferredPaymentMethod,
  type RideBookingStatus,
  type SettlementStatus,
  type VehicleCategory,
  type VerificationStatus,
} from "@aeropool/shared";
import type { PrismaClient } from "@prisma/client";
import { AppError } from "../../shared/errors/app-error.js";
import type { InMemoryAuthRepository } from "../auth/auth.repository.js";
import type { InMemoryRideBookingsRepository } from "../rides/bookings.repository.js";
import type { InMemoryTripsRepository } from "../trips/trips.repository.js";

const SYSTEM_SUPERSEDED_REASON = "Accepted by another driver";

const VEHICLE_TIER_RANK: Readonly<Record<VehicleCategory, number>> = {
  SEDAN: 1,
  SUV: 2,
  XL_VAN: 3,
};

export function getVehicleTierRank(category: VehicleCategory): number {
  return VEHICLE_TIER_RANK[category];
}

export function haversineMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  const R = 6371_000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function buildTerminalPickupInstructions(terminalCode: "T1" | "T2"): string {
  const terminal =
    MUMBAI_AIRPORT.terminals.find((t) => t.code === terminalCode) ?? MUMBAI_AIRPORT.terminals[0]!;
  return `Proceed to ${terminal.name} — ${terminal.pickupZoneLabel}. Verify each passenger's 4-digit boarding OTP before starting the trip.`;
}

function generateFourDigitOtp(): string {
  return String(crypto.randomInt(1000, 10000));
}

function timingSafeOtpMatch(provided: string, expected: string): boolean {
  const a = Buffer.from(provided.trim());
  const b = Buffer.from(expected.trim());
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export interface ComplianceCheckResult {
  compliant: boolean;
  reasons: string[];
}

export function evaluateDriverCompliance(
  input: {
    userIsActive: boolean;
    verificationStatus: VerificationStatus | null;
    licenseExpiryDate: Date | null;
    insuranceExpiryDate?: Date | null;
    permitExpiryDate?: Date | null;
    codeOfConductAccepted?: boolean;
  },
  now: Date = new Date(),
): ComplianceCheckResult {
  const reasons: string[] = [];
  if (!input.userIsActive) {
    reasons.push("Driver account is inactive.");
  }
  if (input.verificationStatus !== "VERIFIED") {
    reasons.push(`Driver compliance verification is ${input.verificationStatus ?? "PENDING"}.`);
  }
  if (input.codeOfConductAccepted === false) {
    reasons.push("AeroShield Code of Conduct must be accepted before going ONLINE or accepting rides.");
  }
  if (!input.licenseExpiryDate || input.licenseExpiryDate <= now) {
    reasons.push("Driving license is expired.");
  }
  if (input.insuranceExpiryDate && input.insuranceExpiryDate <= now) {
    reasons.push("Vehicle insurance certificate is expired.");
  }
  if (input.permitExpiryDate && input.permitExpiryDate <= now) {
    reasons.push("Commercial taxi permit is expired.");
  }
  return { compliant: reasons.length === 0, reasons };
}

export interface EligibleOnlineDriver {
  driverProfileId: string;
  userId: string;
  vehicleCategory: VehicleCategory;
  seatCapacity: number;
  luggageCapacity: number;
  preferredTerminal: "T1" | "T2";
  currentLatitude: number;
  currentLongitude: number;
  distanceToTerminalMeters: number;
}

export interface DispatchBookingSnapshot {
  id: string;
  status: RideBookingStatus;
  pickupTerminal: "T1" | "T2";
  vehicleCategory: VehicleCategory;
  totalSeatsUsed: number;
  totalLuggageUnits: number;
  driverPayoutPaise: number;
  assignedDriverProfileId: string | null;
  excludedDriverProfileIds: string[];
  hasActiveOffer: boolean;
  womanDriverRequired?: boolean;
  passengerUserIds?: string[];
}

export interface UpdateVehicleInput {
  partnerOperatorName?: string;
  vehicleCategory: VehicleCategory;
  vehicleMakeModel: string;
  vehicleColor?: string;
  seatCapacity: number;
  luggageCapacity: number;
}

export interface UpdateAvailabilityInput {
  availabilityStatus: "ONLINE" | "OFFLINE";
  preferredTerminal?: "T1" | "T2";
  currentLatitude?: number;
  currentLongitude?: number;
}

export interface DriverDispatchRepository {
  getDriverProfileIdByUserId(userId: string): Promise<string | null>;
  getDriverConsole(userId: string, now?: Date): Promise<DriverDispatchConsoleDto | null>;
  updateVehicleProfile(userId: string, input: UpdateVehicleInput): Promise<void>;
  updateAvailability(userId: string, input: UpdateAvailabilityInput, now?: Date): Promise<void>;
  getBookingForDispatch(bookingId: string): Promise<DispatchBookingSnapshot | null>;
  findEligibleOnlineDrivers(params: {
    terminalCode: "T1" | "T2";
    requiredCategory: VehicleCategory;
    requiredSeats: number;
    requiredLuggageUnits: number;
    excludeDriverProfileIds: string[];
    maxRadiusMeters: number;
    womanDriverRequired?: boolean;
    passengerUserIds?: string[];
    now?: Date;
  }): Promise<EligibleOnlineDriver[]>;
  createAssignmentOffer(input: {
    rideBookingId: string;
    driverProfileId: string;
    estimatedPickupEtaMinutes: number;
    dispatchScore: number;
    guaranteedPayoutPaise: number;
    offerExpiresAt: Date;
  }): Promise<DriverAssignmentDto>;
  expireTimedOutOffers(now?: Date): Promise<string[]>;
  acceptAssignment(
    assignmentId: string,
    driverProfileId: string,
    now?: Date,
  ): Promise<DriverAssignmentDto>;
  declineAssignment(
    assignmentId: string,
    driverProfileId: string,
    reason?: string,
    now?: Date,
  ): Promise<{ assignment: DriverAssignmentDto; rideBookingId: string }>;
  cancelAcceptedAssignment(
    assignmentId: string,
    driverProfileId: string,
    reason: string,
    now?: Date,
  ): Promise<{ assignment: DriverAssignmentDto; rideBookingId: string }>;
  startPickup(
    assignmentId: string,
    driverProfileId: string,
    now?: Date,
  ): Promise<DriverAssignmentDto>;
  verifyBoardingOtp(
    assignmentId: string,
    driverProfileId: string,
    bookingMemberId: string,
    otp: string,
    now?: Date,
  ): Promise<DriverAssignmentDto>;
  startTrip(
    assignmentId: string,
    driverProfileId: string,
    now?: Date,
  ): Promise<DriverAssignmentDto>;
  markPassengerDropoff(
    assignmentId: string,
    driverProfileId: string,
    bookingMemberId: string,
    now?: Date,
  ): Promise<DriverAssignmentDto>;
  markPassengerNoShow(
    assignmentId: string,
    driverProfileId: string,
    bookingMemberId: string,
    driverUserId: string,
    reason?: string,
    now?: Date,
  ): Promise<DriverAssignmentDto>;
  getPassengerUserIdForMember(bookingMemberId: string): Promise<string | null>;
}

function isUniqueConstraintError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: string }).code === "P2002"
  );
}

interface RawAssignmentRow {
  id: string;
  rideBookingId: string;
  driverProfileId: string;
  status: string;
  estimatedPickupEtaMinutes: number;
  dispatchScore: number;
  guaranteedPayoutPaise: number;
  payoutStatus: string;
  offerExpiresAt: Date;
  acceptedAt: Date | null;
  completedAt: Date | null;
  cancellationReason: string | null;
  createdAt: Date;
  updatedAt: Date;
  rideBooking: {
    status: string;
    pickupTerminal: string;
    vehicleCategory: string;
    totalSeatsUsed: number;
    totalLuggageUnits: number;
    totalDistanceMeters: number;
    totalDurationSeconds: number;
    plannedPickupAt: Date;
    quotedGroupFarePaise?: number;
    platformCommissionPaise?: number;
    driverPayoutPaise?: number;
    members: Array<{
      id: string;
      status: string;
      dropOffOrder: number;
      generalArea: string;
      additionalTravelMinutes: number;
      boardedAt: Date | null;
      droppedOffAt: Date | null;
      totalFarePaise?: number;
      preferredPaymentMethod?: string;
      paymentStatus?: string;
      paymentDueAt?: Date | null;
      paidAt?: Date | null;
      cashMarkedPaidByPassengerAt?: Date | null;
      cashConfirmedByDriverAt?: Date | null;
      cashReceiptNumber?: string | null;
      noShowAt?: Date | null;
      tripRequest: {
        seatCount: number;
        luggageCount: number;
      };
    }>;
  };
}

function allocateStopCommissionPaise(
  members: Array<{ id: string; totalFarePaise: number }>,
  totalCommissionPaise: number,
  totalDriverPayoutPaise: number,
): Map<string, { platformCommissionPaise: number; driverNetSharePaise: number }> {
  const out = new Map<string, { platformCommissionPaise: number; driverNetSharePaise: number }>();
  const totalFare = members.reduce((s, m) => s + m.totalFarePaise, 0);
  if (totalFare <= 0 || totalCommissionPaise + totalDriverPayoutPaise !== totalFare) {
    for (const m of members) {
      out.set(m.id, { platformCommissionPaise: 0, driverNetSharePaise: m.totalFarePaise });
    }
    return out;
  }
  const shares = members.map((m) => {
    const exact = (totalCommissionPaise * m.totalFarePaise) / totalFare;
    const floor = Math.min(Math.floor(exact), m.totalFarePaise);
    return { id: m.id, fare: m.totalFarePaise, comm: floor, rem: exact - floor };
  });
  let left = totalCommissionPaise - shares.reduce((s, x) => s + x.comm, 0);
  const byRem = [...shares].sort((a, b) => (b.rem !== a.rem ? b.rem - a.rem : a.id.localeCompare(b.id)));
  for (const s of byRem) {
    if (left <= 0) break;
    if (s.comm < s.fare) {
      s.comm += 1;
      left -= 1;
    }
  }
  for (const s of shares) {
    out.set(s.id, { platformCommissionPaise: s.comm, driverNetSharePaise: s.fare - s.comm });
  }
  return out;
}

function mapAssignmentDto(row: RawAssignmentRow): DriverAssignmentDto {
  const activeMembers = row.rideBooking.members
    .filter((m) => m.status === "ACCEPTED" || m.status === "RESERVED" || m.status === "REACCEPTANCE_REQUIRED")
    .sort((a, b) => a.dropOffOrder - b.dropOffOrder);
  const shownMembers = activeMembers.length > 0 ? activeMembers : row.rideBooking.members;
  const terminal = row.rideBooking.pickupTerminal as "T1" | "T2";
  const category = row.rideBooking.vehicleCategory as VehicleCategory;
  const totalComm = row.rideBooking.platformCommissionPaise ?? 0;
  const totalPayout = row.rideBooking.driverPayoutPaise ?? row.guaranteedPayoutPaise;
  const splitMap = allocateStopCommissionPaise(
    shownMembers.map((m) => ({ id: m.id, totalFarePaise: m.totalFarePaise ?? 0 })),
    totalComm,
    totalPayout,
  );

  const stops: DriverStopNavigationDto[] = shownMembers.map((m) => {
    const split = splitMap.get(m.id) ?? {
      platformCommissionPaise: 0,
      driverNetSharePaise: m.totalFarePaise ?? 0,
    };
    return {
      bookingMemberId: m.id,
      dropOffOrder: m.dropOffOrder,
      generalArea: m.generalArea,
      seatCount: m.tripRequest.seatCount,
      luggageCount: m.tripRequest.luggageCount,
      boardedAt: m.boardedAt ? m.boardedAt.toISOString() : null,
      droppedOffAt: m.droppedOffAt ? m.droppedOffAt.toISOString() : null,
      estimatedAdditionalMinutes: m.additionalTravelMinutes,
      lockedFarePaise: m.totalFarePaise ?? 0,
      preferredPaymentMethod: ((m.preferredPaymentMethod as PreferredPaymentMethod | undefined) ?? "UPI"),
      paymentStatus: ((m.paymentStatus as MemberPaymentStatus | undefined) ?? "NOT_YET_DUE"),
      paymentDueAt: m.paymentDueAt ? m.paymentDueAt.toISOString() : null,
      paidAt: m.paidAt ? m.paidAt.toISOString() : null,
      cashMarkedPaidByPassengerAt: m.cashMarkedPaidByPassengerAt
        ? m.cashMarkedPaidByPassengerAt.toISOString()
        : null,
      cashConfirmedByDriverAt: m.cashConfirmedByDriverAt
        ? m.cashConfirmedByDriverAt.toISOString()
        : null,
      cashReceiptNumber: m.cashReceiptNumber ?? null,
      platformCommissionPaise: split.platformCommissionPaise,
      driverNetSharePaise: split.driverNetSharePaise,
      noShowAt: m.noShowAt ? m.noShowAt.toISOString() : null,
    };
  });

  return {
    id: row.id,
    rideBookingId: row.rideBookingId,
    driverProfileId: row.driverProfileId,
    bookingStatus: row.rideBooking.status as RideBookingStatus,
    status: row.status as DriverAssignmentStatus,
    pickupTerminal: terminal,
    pickupInstructions: buildTerminalPickupInstructions(terminal),
    vehicleCategory: category,
    vehicleLabel: VEHICLE_SPECS[category].label,
    passengerCount: shownMembers.length,
    totalSeatsUsed: row.rideBooking.totalSeatsUsed,
    totalLuggageUnits: row.rideBooking.totalLuggageUnits,
    totalDistanceMeters: row.rideBooking.totalDistanceMeters,
    totalDurationSeconds: row.rideBooking.totalDurationSeconds,
    estimatedPickupEtaMinutes: row.estimatedPickupEtaMinutes,
    dispatchScore: row.dispatchScore,
    guaranteedPayoutPaise: row.guaranteedPayoutPaise,
    payoutStatus: row.payoutStatus as DriverPayoutStatus,
    offerExpiresAt: row.offerExpiresAt.toISOString(),
    acceptedAt: row.acceptedAt ? row.acceptedAt.toISOString() : null,
    completedAt: row.completedAt ? row.completedAt.toISOString() : null,
    cancellationReason: row.cancellationReason,
    plannedPickupAt: row.rideBooking.plannedPickupAt.toISOString(),
    consolidatedAreas: [...new Set(shownMembers.map((m) => m.generalArea))],
    stops,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function istDateKey(date: Date): string {
  return date.toLocaleDateString("en-CA", { timeZone: MUMBAI_AIRPORT.timezone });
}

function summarizeEarnings(
  assignments: DriverAssignmentDto[],
  settlements: DriverSettlementDto[] = [],
  now: Date = new Date(),
): DriverEarningsSummaryDto {
  const todayKey = istDateKey(now);
  const monthKey = todayKey.slice(0, 7);

  let completedTrips = 0;
  let totalEarnedPaise = 0;
  let dailyEarnedPaise = 0;
  let monthlyEarnedPaise = 0;
  let totalGrossFarePaise = 0;
  let totalPlatformCommissionPaise = 0;
  let totalDriverNetEarningsPaise = 0;
  let totalUpiCollectedPaise = 0;
  let totalCashCollectedPaise = 0;
  let outstandingCommissionPayablePaise = 0;
  let outstandingDriverPayoutReceivablePaise = 0;
  let unpaidPassengerCount = 0;
  let unpaidPassengerBalancePaise = 0;
  let pendingPayoutPaise = 0;
  let scheduledPayoutPaise = 0;
  let settledPayoutPaise = 0;

  for (const a of assignments) {
    if (a.status === "COMPLETED") {
      completedTrips += 1;
      totalEarnedPaise += a.guaranteedPayoutPaise;
      const doneDate = a.completedAt ? new Date(a.completedAt) : null;
      if (doneDate && !Number.isNaN(doneDate.getTime())) {
        const key = istDateKey(doneDate);
        if (key === todayKey) dailyEarnedPaise += a.guaranteedPayoutPaise;
        if (key.slice(0, 7) === monthKey) monthlyEarnedPaise += a.guaranteedPayoutPaise;
      }
      if (a.payoutStatus === "PENDING") pendingPayoutPaise += a.guaranteedPayoutPaise;
      if (a.payoutStatus === "SCHEDULED") scheduledPayoutPaise += a.guaranteedPayoutPaise;
      if (a.payoutStatus === "SETTLED") settledPayoutPaise += a.guaranteedPayoutPaise;
    }

    if (a.status === "COMPLETED" || a.status === "ACCEPTED") {
      for (const stop of a.stops) {
        if (stop.noShowAt || stop.paymentStatus === "WAIVED") continue;
        if (a.status === "COMPLETED") {
          totalGrossFarePaise += stop.lockedFarePaise;
          totalPlatformCommissionPaise += stop.platformCommissionPaise;
          totalDriverNetEarningsPaise += stop.driverNetSharePaise;
        }
        if (stop.paymentStatus === "PAID_UPI") {
          totalUpiCollectedPaise += stop.lockedFarePaise;
        } else if (stop.paymentStatus === "PAID_CASH") {
          totalCashCollectedPaise += stop.lockedFarePaise;
        } else if (
          stop.droppedOffAt &&
          (stop.paymentStatus === "AWAITING_PAYMENT" ||
            stop.paymentStatus === "UPI_PENDING" ||
            stop.paymentStatus === "AWAITING_CASH_CONFIRMATION" ||
            stop.paymentStatus === "FAILED" ||
            stop.paymentStatus === "DISPUTED")
        ) {
          unpaidPassengerCount += 1;
          unpaidPassengerBalancePaise += stop.lockedFarePaise;
        }
      }
    }
  }

  for (const s of settlements) {
    if (s.status !== "SETTLED" && s.status !== "CANCELLED") {
      if (s.netDriverPayablePaise < 0) {
        outstandingCommissionPayablePaise += Math.abs(s.netDriverPayablePaise);
      } else if (s.netDriverPayablePaise > 0) {
        outstandingDriverPayoutReceivablePaise += s.netDriverPayablePaise;
      }
    }
  }

  if (settlements.length === 0) {
    const cashComm = assignments
      .filter((a) => a.status === "COMPLETED" || a.status === "ACCEPTED")
      .flatMap((a) => a.stops)
      .filter((s) => s.paymentStatus === "PAID_CASH")
      .reduce((sum, s) => sum + s.platformCommissionPaise, 0);
    const upiDriverShare = assignments
      .filter((a) => a.status === "COMPLETED" || a.status === "ACCEPTED")
      .flatMap((a) => a.stops)
      .filter((s) => s.paymentStatus === "PAID_UPI")
      .reduce((sum, s) => sum + s.driverNetSharePaise, 0);
    const net = upiDriverShare - cashComm;
    if (net < 0) outstandingCommissionPayablePaise = Math.abs(net);
    if (net > 0) outstandingDriverPayoutReceivablePaise = net;
  }

  return {
    completedTrips,
    totalEarnedPaise,
    dailyEarnedPaise,
    monthlyEarnedPaise,
    totalGrossFarePaise,
    totalPlatformCommissionPaise,
    totalDriverNetEarningsPaise,
    totalUpiCollectedPaise,
    totalCashCollectedPaise,
    outstandingCommissionPayablePaise,
    outstandingDriverPayoutReceivablePaise,
    unpaidPassengerCount,
    unpaidPassengerBalancePaise,
    pendingPayoutPaise,
    scheduledPayoutPaise,
    settledPayoutPaise,
    settlements,
  };
}

const ASSIGNMENT_INCLUDE = {
  rideBooking: {
    include: {
      members: {
        include: {
          tripRequest: {
            select: { seatCount: true, luggageCount: true },
          },
        },
      },
    },
  },
} as const;

export class PrismaDriverDispatchRepository implements DriverDispatchRepository {
  constructor(private readonly prisma: PrismaClient) {}

  public async getDriverProfileIdByUserId(userId: string): Promise<string | null> {
    const p = await this.prisma.driverProfile.findUnique({
      where: { userId },
      select: { id: true },
    });
    return p?.id ?? null;
  }

  public async getDriverConsole(
    userId: string,
    now: Date = new Date(),
  ): Promise<DriverDispatchConsoleDto | null> {
    await this.expireTimedOutOffers(now);
    const profile = await this.prisma.driverProfile.findUnique({
      where: { userId },
      include: {
        user: { select: { isActive: true, codeOfConductVersion: true } },
        verification: true,
        assignments: {
          include: ASSIGNMENT_INCLUDE,
          orderBy: { createdAt: "desc" },
          take: 30,
        },
        settlements: {
          orderBy: { updatedAt: "desc" },
          take: 30,
        },
      },
    });
    if (!profile) return null;

    const compliance = evaluateDriverCompliance(
      {
        userIsActive: profile.user.isActive,
        verificationStatus: (profile.verification?.status ?? null) as VerificationStatus | null,
        licenseExpiryDate: profile.verification?.licenseExpiryDate ?? null,
        insuranceExpiryDate: profile.verification?.insuranceExpiryDate ?? null,
        permitExpiryDate: profile.verification?.permitExpiryDate ?? null,
        codeOfConductAccepted:
          profile.user.codeOfConductVersion === AEROSHIELD_CODE_OF_CONDUCT_VERSION,
      },
      now,
    );

    const mapped = profile.assignments.map(mapAssignmentDto);
    const settlements: DriverSettlementDto[] = profile.settlements.map((s) => ({
      id: s.id,
      driverAssignmentId: s.driverAssignmentId,
      rideBookingId: s.rideBookingId,
      driverProfileId: s.driverProfileId,
      providerMode: s.providerMode as PaymentProviderMode,
      status: s.status as SettlementStatus,
      grossBookingFarePaise: s.grossBookingFarePaise,
      platformCommissionPaise: s.platformCommissionPaise,
      driverPayoutPaise: s.driverPayoutPaise,
      upiCollectedByPlatformPaise: s.upiCollectedByPlatformPaise,
      cashCollectedByDriverPaise: s.cashCollectedByDriverPaise,
      commissionOwedByDriverPaise: s.commissionOwedByDriverPaise,
      netDriverPayablePaise: s.netDriverPayablePaise,
      commissionSettledAt: s.commissionSettledAt ? s.commissionSettledAt.toISOString() : null,
      linkedAccountId: s.linkedAccountId,
      razorpayTransferId: s.razorpayTransferId,
      deferralReason: s.deferralReason,
      failureReason: s.failureReason,
      settledAt: s.settledAt ? s.settledAt.toISOString() : null,
      createdAt: s.createdAt.toISOString(),
      updatedAt: s.updatedAt.toISOString(),
    }));
    const currentOffer = mapped.find((a) => a.status === "OFFERED") ?? null;
    const activeAssignment = mapped.find((a) => a.status === "ACCEPTED") ?? null;
    const tripHistory = mapped.filter(
      (a) => a.status !== "OFFERED" && a.status !== "ACCEPTED",
    );

    return {
      success: true,
      activeAirport: "BOM",
      availabilityStatus: profile.availabilityStatus as DriverAvailabilityStatus,
      preferredTerminal: profile.preferredTerminal as "T1" | "T2",
      partnerOperatorName: profile.partnerOperatorName,
      vehicleCategory: profile.vehicleCategory as VehicleCategory,
      vehicleColor: profile.vehicleColor ?? null,
      seatCapacity: profile.seatCapacity,
      luggageCapacity: profile.luggageCapacity,
      compliant: compliance.compliant,
      complianceReasons: compliance.reasons,
      currentOffer,
      activeAssignment,
      tripHistory,
      earnings: summarizeEarnings(mapped, settlements, now),
    };
  }

  public async updateVehicleProfile(userId: string, input: UpdateVehicleInput): Promise<void> {
    const existing = await this.prisma.driverProfile.findUnique({
      where: { userId },
      select: { id: true },
    });
    if (!existing) {
      throw new AppError("Driver profile not found.", 404, "PROFILE_NOT_FOUND");
    }
    await this.prisma.driverProfile.update({
      where: { id: existing.id },
      data: {
        partnerOperatorName: input.partnerOperatorName ?? null,
        vehicleCategory: input.vehicleCategory,
        vehicleMakeModel: input.vehicleMakeModel,
        ...(input.vehicleColor !== undefined ? { vehicleColor: input.vehicleColor || null } : {}),
        seatCapacity: input.seatCapacity,
        luggageCapacity: input.luggageCapacity,
      },
    });
  }

  public async updateAvailability(
    userId: string,
    input: UpdateAvailabilityInput,
    now: Date = new Date(),
  ): Promise<void> {
    const profile = await this.prisma.driverProfile.findUnique({
      where: { userId },
      include: { user: { select: { isActive: true } }, verification: true },
    });
    if (!profile) {
      throw new AppError("Driver profile not found.", 404, "PROFILE_NOT_FOUND");
    }
    if (profile.availabilityStatus === "ON_TRIP" && input.availabilityStatus === "OFFLINE") {
      throw new AppError(
        "Cannot go offline while on an active assigned trip.",
        409,
        "DRIVER_ON_TRIP",
      );
    }

    if (input.availabilityStatus === "ONLINE") {
      const compliance = evaluateDriverCompliance(
        {
          userIsActive: profile.user.isActive,
          verificationStatus: (profile.verification?.status ?? null) as VerificationStatus | null,
          licenseExpiryDate: profile.verification?.licenseExpiryDate ?? null,
          insuranceExpiryDate: profile.verification?.insuranceExpiryDate ?? null,
          permitExpiryDate: profile.verification?.permitExpiryDate ?? null,
        },
        now,
      );
      if (!compliance.compliant) {
        throw new AppError(
          `Driver cannot go ONLINE: ${compliance.reasons.join(" ")}`,
          403,
          "DRIVER_NOT_COMPLIANT",
        );
      }
    }

    const terminalCode = input.preferredTerminal ?? (profile.preferredTerminal as "T1" | "T2");
    const terminal =
      MUMBAI_AIRPORT.terminals.find((t) => t.code === terminalCode) ?? MUMBAI_AIRPORT.terminals[0]!;
    const lat = input.currentLatitude ?? profile.currentLatitude ?? terminal.latitude;
    const lng = input.currentLongitude ?? profile.currentLongitude ?? terminal.longitude;

    await this.prisma.driverProfile.update({
      where: { id: profile.id },
      data: {
        availabilityStatus: input.availabilityStatus,
        preferredTerminal: terminalCode,
        currentLatitude: lat,
        currentLongitude: lng,
        lastLocationAt: now,
      },
    });
    await this.prisma.$executeRaw`
      UPDATE "DriverProfile"
      SET "currentLocation" = ST_SetSRID(ST_MakePoint(${lng}, ${lat}), 4326)::geography
      WHERE "id" = ${profile.id}
    `;
  }

  public async getBookingForDispatch(bookingId: string): Promise<DispatchBookingSnapshot | null> {
    const booking = await this.prisma.rideBooking.findUnique({
      where: { id: bookingId },
      include: {
        assignments: true,
        members: {
          where: { status: { in: ["RESERVED", "ACCEPTED", "REACCEPTANCE_REQUIRED"] } },
          include: { passengerProfile: { select: { userId: true } } },
        },
      },
    });
    if (!booking) return null;

    const excluded = booking.assignments
      .filter(
        (a) =>
          a.status === "DECLINED" ||
          a.status === "TIMED_OUT" ||
          (a.status === "CANCELLED" && a.cancellationReason !== SYSTEM_SUPERSEDED_REASON),
      )
      .map((a) => a.driverProfileId);
    const prefs = (booking.safetyPreferencesJson as { womanDriverRequired?: boolean } | null) ?? {};

    return {
      id: booking.id,
      status: booking.status as RideBookingStatus,
      pickupTerminal: booking.pickupTerminal as "T1" | "T2",
      vehicleCategory: booking.vehicleCategory as VehicleCategory,
      totalSeatsUsed: booking.totalSeatsUsed,
      totalLuggageUnits: booking.totalLuggageUnits,
      driverPayoutPaise: booking.driverPayoutPaise,
      assignedDriverProfileId: booking.assignedDriverProfileId,
      excludedDriverProfileIds: [...new Set(excluded)],
      hasActiveOffer: booking.assignments.some((a) => a.status === "OFFERED"),
      womanDriverRequired: Boolean(prefs.womanDriverRequired),
      passengerUserIds: booking.members.map((m) => m.passengerProfile.userId),
    };
  }

  public async findEligibleOnlineDrivers(params: {
    terminalCode: "T1" | "T2";
    requiredCategory: VehicleCategory;
    requiredSeats: number;
    requiredLuggageUnits: number;
    excludeDriverProfileIds: string[];
    maxRadiusMeters: number;
    womanDriverRequired?: boolean;
    passengerUserIds?: string[];
    now?: Date;
  }): Promise<EligibleOnlineDriver[]> {
    const now = params.now ?? new Date();
    const terminal =
      MUMBAI_AIRPORT.terminals.find((t) => t.code === params.terminalCode) ??
      MUMBAI_AIRPORT.terminals[0]!;
    const minRank = getVehicleTierRank(params.requiredCategory);

    // Load bidirectional Never-Match-Again blocks for every passenger in this booking.
    const blockedDriverUserIds = new Set<string>();
    if (params.passengerUserIds && params.passengerUserIds.length > 0) {
      const blocks = await this.prisma.safetyBlock.findMany({
        where: {
          OR: [
            { blockerUserId: { in: params.passengerUserIds } },
            { blockedUserId: { in: params.passengerUserIds } },
          ],
        },
        select: { blockerUserId: true, blockedUserId: true },
      });
      const pSet = new Set(params.passengerUserIds);
      for (const blk of blocks) {
        if (!pSet.has(blk.blockerUserId)) blockedDriverUserIds.add(blk.blockerUserId);
        if (!pSet.has(blk.blockedUserId)) blockedDriverUserIds.add(blk.blockedUserId);
      }
    }

    const rows = await this.prisma.driverProfile.findMany({
      where: {
        availabilityStatus: "ONLINE",
        seatCapacity: { gte: params.requiredSeats },
        luggageCapacity: { gte: Math.ceil(params.requiredLuggageUnits) },
        id: { notIn: params.excludeDriverProfileIds },
        user: {
          isActive: true,
          ...(params.womanDriverRequired
            ? { genderEligibilityStatus: "VERIFIED_WOMAN" }
            : {}),
        },
        verification: { status: "VERIFIED" },
        assignments: {
          none: { status: { in: ["OFFERED", "ACCEPTED"] } },
        },
      },
      include: {
        user: { select: { isActive: true, codeOfConductVersion: true, genderEligibilityStatus: true } },
        verification: true,
      },
    });

    const eligible: EligibleOnlineDriver[] = [];
    for (const d of rows) {
      if (blockedDriverUserIds.has(d.userId)) continue;
      if (getVehicleTierRank(d.vehicleCategory as VehicleCategory) < minRank) continue;
      const compliance = evaluateDriverCompliance(
        {
          userIsActive: d.user.isActive,
          verificationStatus: (d.verification?.status ?? null) as VerificationStatus | null,
          licenseExpiryDate: d.verification?.licenseExpiryDate ?? null,
          insuranceExpiryDate: d.verification?.insuranceExpiryDate ?? null,
          permitExpiryDate: d.verification?.permitExpiryDate ?? null,
          codeOfConductAccepted:
            d.user.codeOfConductVersion === AEROSHIELD_CODE_OF_CONDUCT_VERSION,
        },
        now,
      );
      if (!compliance.compliant) continue;

      const lat = d.currentLatitude ?? terminal.latitude;
      const lng = d.currentLongitude ?? terminal.longitude;
      const dist = Math.round(haversineMeters(lat, lng, terminal.latitude, terminal.longitude));
      if (dist > params.maxRadiusMeters) continue;

      eligible.push({
        driverProfileId: d.id,
        userId: d.userId,
        vehicleCategory: d.vehicleCategory as VehicleCategory,
        seatCapacity: d.seatCapacity,
        luggageCapacity: d.luggageCapacity,
        preferredTerminal: d.preferredTerminal as "T1" | "T2",
        currentLatitude: lat,
        currentLongitude: lng,
        distanceToTerminalMeters: dist,
      });
    }
    return eligible;
  }

  public async createAssignmentOffer(input: {
    rideBookingId: string;
    driverProfileId: string;
    estimatedPickupEtaMinutes: number;
    dispatchScore: number;
    guaranteedPayoutPaise: number;
    offerExpiresAt: Date;
  }): Promise<DriverAssignmentDto> {
    const created = await this.prisma.driverAssignment.create({
      data: {
        rideBookingId: input.rideBookingId,
        driverProfileId: input.driverProfileId,
        status: "OFFERED",
        estimatedPickupEtaMinutes: input.estimatedPickupEtaMinutes,
        dispatchScore: input.dispatchScore,
        guaranteedPayoutPaise: input.guaranteedPayoutPaise,
        payoutStatus: "PENDING",
        offerExpiresAt: input.offerExpiresAt,
      },
      include: ASSIGNMENT_INCLUDE,
    });
    return mapAssignmentDto(created);
  }

  public async expireTimedOutOffers(now: Date = new Date()): Promise<string[]> {
    const expired = await this.prisma.driverAssignment.findMany({
      where: { status: "OFFERED", offerExpiresAt: { lte: now } },
      select: { id: true, rideBookingId: true },
    });
    if (expired.length === 0) return [];
    await this.prisma.driverAssignment.updateMany({
      where: { id: { in: expired.map((e) => e.id) } },
      data: { status: "TIMED_OUT" },
    });
    return [...new Set(expired.map((e) => e.rideBookingId))];
  }

  public async acceptAssignment(
    assignmentId: string,
    driverProfileId: string,
    now: Date = new Date(),
  ): Promise<DriverAssignmentDto> {
    try {
      const updated = await this.prisma.$transaction(async (tx) => {
        const offer = await tx.driverAssignment.findUnique({
          where: { id: assignmentId },
        });
        if (!offer || offer.driverProfileId !== driverProfileId) {
          throw new AppError("Assignment offer not found.", 404, "ASSIGNMENT_NOT_FOUND");
        }

        // Lock booking row to serialize competing driver acceptances!
        await tx.$queryRaw<Array<{ id: string }>>`
          SELECT "id" FROM "RideBooking" WHERE "id" = ${offer.rideBookingId} FOR UPDATE
        `;

        const booking = await tx.rideBooking.findUnique({
          where: { id: offer.rideBookingId },
          include: { members: true },
        });
        if (!booking || booking.status !== "CONFIRMED" || booking.assignedDriverProfileId) {
          throw new AppError(
            "This ride has already been accepted by another driver.",
            409,
            "RIDE_ALREADY_ASSIGNED",
          );
        }

        const freshOffer = await tx.driverAssignment.findUnique({ where: { id: assignmentId } });
        if (!freshOffer || freshOffer.status !== "OFFERED") {
          throw new AppError("Assignment offer is no longer available.", 409, "OFFER_UNAVAILABLE");
        }
        if (freshOffer.offerExpiresAt <= now) {
          await tx.driverAssignment.update({
            where: { id: assignmentId },
            data: { status: "TIMED_OUT" },
          });
          throw new AppError("Assignment offer has timed out.", 409, "OFFER_TIMED_OUT");
        }

        const driver = await tx.driverProfile.findUnique({
          where: { id: driverProfileId },
          include: { user: { select: { isActive: true } }, verification: true },
        });
        if (!driver) {
          throw new AppError("Driver profile not found.", 404, "PROFILE_NOT_FOUND");
        }
        const compliance = evaluateDriverCompliance(
          {
            userIsActive: driver.user.isActive,
            verificationStatus: (driver.verification?.status ?? null) as VerificationStatus | null,
            licenseExpiryDate: driver.verification?.licenseExpiryDate ?? null,
            insuranceExpiryDate: driver.verification?.insuranceExpiryDate ?? null,
            permitExpiryDate: driver.verification?.permitExpiryDate ?? null,
          },
          now,
        );
        if (!compliance.compliant) {
          throw new AppError(
            `Driver is not compliant to accept rides: ${compliance.reasons.join(" ")}`,
            403,
            "DRIVER_NOT_COMPLIANT",
          );
        }

        // Mark winning offer ACCEPTED and cancel any competing offers on the same booking.
        await tx.driverAssignment.update({
          where: { id: assignmentId },
          data: { status: "ACCEPTED", acceptedAt: now },
        });
        await tx.driverAssignment.updateMany({
          where: {
            rideBookingId: booking.id,
            id: { not: assignmentId },
            status: "OFFERED",
          },
          data: { status: "CANCELLED", cancellationReason: SYSTEM_SUPERSEDED_REASON },
        });

        await tx.rideBooking.update({
          where: { id: booking.id },
          data: { status: "DRIVER_ASSIGNED", assignedDriverProfileId: driverProfileId },
        });
        await tx.driverProfile.update({
          where: { id: driverProfileId },
          data: { availabilityStatus: "ON_TRIP" },
        });

        // Generate individual 4-digit boarding OTP for each active passenger.
        const activeMembers = booking.members.filter(
          (m) =>
            m.status === "ACCEPTED" ||
            m.status === "RESERVED" ||
            m.status === "REACCEPTANCE_REQUIRED",
        );
        for (const m of activeMembers) {
          await tx.rideBookingMember.update({
            where: { id: m.id },
            data: { boardingOtpCode: generateFourDigitOtp(), boardedAt: null, droppedOffAt: null },
          });
        }

        return tx.driverAssignment.findUniqueOrThrow({
          where: { id: assignmentId },
          include: ASSIGNMENT_INCLUDE,
        });
      });

      return mapAssignmentDto(updated);
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        throw new AppError(
          "This ride has already been accepted by another driver.",
          409,
          "RIDE_ALREADY_ASSIGNED",
        );
      }
      throw error;
    }
  }

  public async declineAssignment(
    assignmentId: string,
    driverProfileId: string,
    reason = "Driver declined offer",
  ): Promise<{ assignment: DriverAssignmentDto; rideBookingId: string }> {
    const existing = await this.prisma.driverAssignment.findUnique({ where: { id: assignmentId } });
    if (!existing || existing.driverProfileId !== driverProfileId) {
      throw new AppError("Assignment offer not found.", 404, "ASSIGNMENT_NOT_FOUND");
    }
    if (existing.status !== "OFFERED") {
      throw new AppError(`Offer cannot be declined in status ${existing.status}.`, 409, "OFFER_UNAVAILABLE");
    }
    const updated = await this.prisma.driverAssignment.update({
      where: { id: assignmentId },
      data: { status: "DECLINED", cancellationReason: reason },
      include: ASSIGNMENT_INCLUDE,
    });
    return { assignment: mapAssignmentDto(updated), rideBookingId: existing.rideBookingId };
  }

  public async cancelAcceptedAssignment(
    assignmentId: string,
    driverProfileId: string,
    reason: string,
  ): Promise<{ assignment: DriverAssignmentDto; rideBookingId: string }> {
    const updated = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.driverAssignment.findUnique({
        where: { id: assignmentId },
        include: { rideBooking: true },
      });
      if (!existing || existing.driverProfileId !== driverProfileId) {
        throw new AppError("Assignment not found.", 404, "ASSIGNMENT_NOT_FOUND");
      }
      if (existing.status !== "ACCEPTED") {
        throw new AppError(
          `Cannot cancel assignment in status ${existing.status}.`,
          409,
          "INVALID_STATE_TRANSITION",
        );
      }
      if (
        existing.rideBooking.status !== "DRIVER_ASSIGNED" &&
        existing.rideBooking.status !== "PICKUP"
      ) {
        throw new AppError(
          `Cannot cancel after trip has reached status ${existing.rideBooking.status}.`,
          409,
          "INVALID_STATE_TRANSITION",
        );
      }

      await tx.driverAssignment.update({
        where: { id: assignmentId },
        data: { status: "CANCELLED", payoutStatus: "CANCELLED", cancellationReason: reason },
      });
      await tx.rideBooking.update({
        where: { id: existing.rideBookingId },
        data: { status: "CONFIRMED", assignedDriverProfileId: null },
      });
      await tx.rideBookingMember.updateMany({
        where: { rideBookingId: existing.rideBookingId },
        data: { boardingOtpCode: null, boardedAt: null, droppedOffAt: null },
      });
      await tx.driverProfile.update({
        where: { id: driverProfileId },
        data: { availabilityStatus: "ONLINE" },
      });

      return tx.driverAssignment.findUniqueOrThrow({
        where: { id: assignmentId },
        include: ASSIGNMENT_INCLUDE,
      });
    });

    return { assignment: mapAssignmentDto(updated), rideBookingId: updated.rideBookingId };
  }

  public async startPickup(
    assignmentId: string,
    driverProfileId: string,
  ): Promise<DriverAssignmentDto> {
    const updated = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.driverAssignment.findUnique({
        where: { id: assignmentId },
        include: { rideBooking: true },
      });
      if (!existing || existing.driverProfileId !== driverProfileId || existing.status !== "ACCEPTED") {
        throw new AppError("Active assignment not found.", 404, "ASSIGNMENT_NOT_FOUND");
      }
      if (existing.rideBooking.status !== "DRIVER_ASSIGNED") {
        throw new AppError(
          `Cannot move to PICKUP from status ${existing.rideBooking.status}.`,
          409,
          "INVALID_STATE_TRANSITION",
        );
      }
      await tx.rideBooking.update({
        where: { id: existing.rideBookingId },
        data: { status: "PICKUP" },
      });
      return tx.driverAssignment.findUniqueOrThrow({
        where: { id: assignmentId },
        include: ASSIGNMENT_INCLUDE,
      });
    });
    return mapAssignmentDto(updated);
  }

  public async verifyBoardingOtp(
    assignmentId: string,
    driverProfileId: string,
    bookingMemberId: string,
    otp: string,
    now: Date = new Date(),
  ): Promise<DriverAssignmentDto> {
    const updated = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.driverAssignment.findUnique({
        where: { id: assignmentId },
        include: { rideBooking: { include: { members: true } } },
      });
      if (!existing || existing.driverProfileId !== driverProfileId || existing.status !== "ACCEPTED") {
        throw new AppError("Active assignment not found.", 404, "ASSIGNMENT_NOT_FOUND");
      }
      if (
        existing.rideBooking.status !== "DRIVER_ASSIGNED" &&
        existing.rideBooking.status !== "PICKUP"
      ) {
        throw new AppError("Boarding OTP verification is only allowed during pickup.", 409, "INVALID_STATE_TRANSITION");
      }
      const member = existing.rideBooking.members.find((m) => m.id === bookingMemberId);
      if (!member || !member.boardingOtpCode) {
        throw new AppError("Passenger boarding record not found.", 404, "NOT_FOUND");
      }
      if (!timingSafeOtpMatch(otp, member.boardingOtpCode)) {
        throw new AppError("Invalid boarding OTP.", 400, "INVALID_BOARDING_OTP");
      }
      await tx.rideBookingMember.update({
        where: { id: member.id },
        data: { boardedAt: now },
      });
      return tx.driverAssignment.findUniqueOrThrow({
        where: { id: assignmentId },
        include: ASSIGNMENT_INCLUDE,
      });
    });
    return mapAssignmentDto(updated);
  }

  public async startTrip(
    assignmentId: string,
    driverProfileId: string,
  ): Promise<DriverAssignmentDto> {
    const updated = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.driverAssignment.findUnique({
        where: { id: assignmentId },
        include: {
          rideBooking: {
            include: {
              members: {
                include: {
                  tripRequest: {
                    select: {
                      seatCount: true,
                      companions: {
                        where: { isAdult: true, verificationStatus: "VERIFIED" },
                        select: { id: true },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      });
      if (!existing || existing.driverProfileId !== driverProfileId || existing.status !== "ACCEPTED") {
        throw new AppError("Active assignment not found.", 404, "ASSIGNMENT_NOT_FOUND");
      }
      if (existing.rideBooking.status !== "PICKUP") {
        throw new AppError(
          `Cannot start trip from status ${existing.rideBooking.status}. Move to PICKUP first.`,
          409,
          "INVALID_STATE_TRANSITION",
        );
      }
      const activeMembers = existing.rideBooking.members.filter(
        (m) =>
          m.status === "ACCEPTED" ||
          m.status === "RESERVED" ||
          m.status === "REACCEPTANCE_REQUIRED",
      );
      if (activeMembers.some((m) => !m.boardedAt)) {
        throw new AppError(
          "Every passenger's boarding OTP must be verified before starting the trip.",
          409,
          "BOARDING_INCOMPLETE",
        );
      }
      for (const m of activeMembers) {
        const required = Math.max(0, m.tripRequest.seatCount - 1);
        if (required > 0 && m.tripRequest.companions.length < required) {
          throw new AppError(
            "All accompanying adult travellers must be individually verified before starting the trip.",
            403,
            "UNVERIFIED_COMPANIONS",
          );
        }
      }
      await tx.rideBooking.update({
        where: { id: existing.rideBookingId },
        data: { status: "IN_PROGRESS" },
      });
      return tx.driverAssignment.findUniqueOrThrow({
        where: { id: assignmentId },
        include: ASSIGNMENT_INCLUDE,
      });
    });
    return mapAssignmentDto(updated);
  }

  public async markPassengerDropoff(
    assignmentId: string,
    driverProfileId: string,
    bookingMemberId: string,
    now: Date = new Date(),
  ): Promise<DriverAssignmentDto> {
    const updated = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.driverAssignment.findUnique({
        where: { id: assignmentId },
        include: { rideBooking: { include: { members: true } } },
      });
      if (!existing || existing.driverProfileId !== driverProfileId || existing.status !== "ACCEPTED") {
        throw new AppError("Active assignment not found.", 404, "ASSIGNMENT_NOT_FOUND");
      }
      if (existing.rideBooking.status !== "IN_PROGRESS") {
        throw new AppError("Drop-offs can only be recorded while trip is IN_PROGRESS.", 409, "INVALID_STATE_TRANSITION");
      }
      const member = existing.rideBooking.members.find((m) => m.id === bookingMemberId);
      if (!member) {
        throw new AppError("Passenger member not found.", 404, "NOT_FOUND");
      }
      if (member.noShowAt) {
        throw new AppError("Cannot mark a no-show passenger as dropped off.", 409, "INVALID_STATE_TRANSITION");
      }
      const nextPaymentStatus =
        member.paymentStatus === "NOT_YET_DUE" ? "AWAITING_PAYMENT" : member.paymentStatus;
      await tx.rideBookingMember.update({
        where: { id: member.id },
        data: {
          droppedOffAt: member.droppedOffAt ?? now,
          paymentStatus: nextPaymentStatus,
          paymentDueAt: member.paymentDueAt ?? now,
        },
      });

      const activeMembers = existing.rideBooking.members.filter(
        (m) =>
          !m.noShowAt &&
          (m.status === "ACCEPTED" ||
            m.status === "RESERVED" ||
            m.status === "REACCEPTANCE_REQUIRED"),
      );
      const allDropped = activeMembers.every(
        (m) => m.id === member.id || Boolean(m.droppedOffAt),
      );
      if (allDropped) {
        await tx.rideBooking.update({
          where: { id: existing.rideBookingId },
          data: { status: "COMPLETED" },
        });
        await tx.passengerTripRequest.updateMany({
          where: { id: { in: activeMembers.map((m) => m.tripRequestId) } },
          data: { status: "COMPLETED" },
        });
        await tx.driverAssignment.update({
          where: { id: assignmentId },
          data: { status: "COMPLETED", completedAt: now, payoutStatus: "SCHEDULED" },
        });
        await tx.driverProfile.update({
          where: { id: driverProfileId },
          data: { availabilityStatus: "ONLINE" },
        });
      }

      return tx.driverAssignment.findUniqueOrThrow({
        where: { id: assignmentId },
        include: ASSIGNMENT_INCLUDE,
      });
    });
    return mapAssignmentDto(updated);
  }

  public async markPassengerNoShow(
    assignmentId: string,
    driverProfileId: string,
    bookingMemberId: string,
    driverUserId: string,
    reason?: string,
    now: Date = new Date(),
  ): Promise<DriverAssignmentDto> {
    const updated = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.driverAssignment.findUnique({
        where: { id: assignmentId },
        include: { rideBooking: { include: { members: true } } },
      });
      if (!existing || existing.driverProfileId !== driverProfileId || existing.status !== "ACCEPTED") {
        throw new AppError("Active assignment not found.", 404, "ASSIGNMENT_NOT_FOUND");
      }
      if (existing.rideBooking.status !== "PICKUP") {
        throw new AppError("No-show can only be recorded during PICKUP.", 409, "INVALID_STATE_TRANSITION");
      }
      const member = existing.rideBooking.members.find((m) => m.id === bookingMemberId);
      if (!member) {
        throw new AppError("Passenger member not found.", 404, "NOT_FOUND");
      }
      if (member.boardedAt) {
        throw new AppError("A boarded passenger cannot be marked as no-show.", 409, "INVALID_STATE_TRANSITION");
      }
      await tx.rideBookingMember.update({
        where: { id: member.id },
        data: {
          noShowAt: now,
          noShowMarkedByUserId: driverUserId,
          status: "CANCELLED",
          paymentStatus: "WAIVED",
          unpaidReviewStatus: "FLAGGED",
          unpaidReviewNotes: reason ?? "Passenger marked no-show at pickup zone.",
        },
      });
      await tx.passengerTripRequest.update({
        where: { id: member.tripRequestId },
        data: { status: "CANCELLED", cancelledAt: now },
      });

      const remainingActive = existing.rideBooking.members.filter(
        (m) =>
          m.id !== member.id &&
          !m.noShowAt &&
          (m.status === "ACCEPTED" ||
            m.status === "RESERVED" ||
            m.status === "REACCEPTANCE_REQUIRED"),
      );
      if (remainingActive.length < 1) {
        await tx.rideBooking.update({
          where: { id: existing.rideBookingId },
          data: { status: "CANCELLED", cancellationReason: reason ?? "All passengers marked no-show." },
        });
        await tx.driverAssignment.update({
          where: { id: assignmentId },
          data: { status: "CANCELLED", cancellationReason: reason ?? "All passengers marked no-show." },
        });
        await tx.driverProfile.update({
          where: { id: driverProfileId },
          data: { availabilityStatus: "ONLINE" },
        });
      }

      return tx.driverAssignment.findUniqueOrThrow({
        where: { id: assignmentId },
        include: ASSIGNMENT_INCLUDE,
      });
    });
    return mapAssignmentDto(updated);
  }

  public async getPassengerUserIdForMember(bookingMemberId: string): Promise<string | null> {
    const member = await this.prisma.rideBookingMember.findUnique({
      where: { id: bookingMemberId },
      select: { passengerProfile: { select: { userId: true } } },
    });
    return member?.passengerProfile.userId ?? null;
  }
}

interface StoredInMemoryAssignment {
  id: string;
  rideBookingId: string;
  driverProfileId: string;
  status: DriverAssignmentStatus;
  estimatedPickupEtaMinutes: number;
  dispatchScore: number;
  guaranteedPayoutPaise: number;
  payoutStatus: DriverPayoutStatus;
  offerExpiresAt: Date;
  acceptedAt: Date | null;
  completedAt: Date | null;
  cancellationReason: string | null;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * In-memory DriverDispatchRepository strictly for deterministic unit/integration tests.
 */
export class InMemoryDriverDispatchRepository implements DriverDispatchRepository {
  public readonly assignments = new Map<string, StoredInMemoryAssignment>();

  public blockedUserIdsResolver?: (userId: string) => Promise<Set<string>>;
  public verifiedCompanionCountResolver?: (tripIds: string[]) => Promise<Map<string, number>>;

  constructor(
    private readonly authRepo: InMemoryAuthRepository,
    private readonly bookingsRepo: InMemoryRideBookingsRepository,
    private readonly tripsRepo: InMemoryTripsRepository,
  ) {}

  private hydrate(a: StoredInMemoryAssignment): RawAssignmentRow {
    const booking = this.bookingsRepo.bookings.get(a.rideBookingId)!;
    return {
      ...a,
      rideBooking: {
        status: booking.status,
        pickupTerminal: booking.pickupTerminal,
        vehicleCategory: booking.vehicleCategory,
        totalSeatsUsed: booking.totalSeatsUsed,
        totalLuggageUnits: booking.totalLuggageUnits,
        totalDistanceMeters: booking.totalDistanceMeters,
        totalDurationSeconds: booking.totalDurationSeconds,
        plannedPickupAt: booking.plannedPickupAt,
        quotedGroupFarePaise: booking.quotedGroupFarePaise,
        platformCommissionPaise: booking.platformCommissionPaise,
        driverPayoutPaise: booking.driverPayoutPaise,
        members: booking.members.map((m) => ({
          id: m.id,
          status: m.status,
          dropOffOrder: m.dropOffOrder,
          generalArea: m.generalArea,
          additionalTravelMinutes: m.additionalTravelMinutes,
          boardedAt: m.boardedAt ?? null,
          droppedOffAt: m.droppedOffAt ?? null,
          totalFarePaise: m.totalFarePaise,
          preferredPaymentMethod: m.preferredPaymentMethod ?? "UPI",
          paymentStatus: m.paymentStatus ?? "NOT_YET_DUE",
          paymentDueAt: m.paymentDueAt ?? null,
          paidAt: m.paidAt ?? null,
          cashMarkedPaidByPassengerAt: m.cashMarkedPaidByPassengerAt ?? null,
          cashConfirmedByDriverAt: m.cashConfirmedByDriverAt ?? null,
          cashReceiptNumber: m.cashReceiptNumber ?? null,
          noShowAt: m.noShowAt ?? null,
          tripRequest: {
            seatCount: this.tripsRepo.trips.get(m.tripRequestId)?.seatCount ?? 1,
            luggageCount: this.tripsRepo.trips.get(m.tripRequestId)?.luggageCount ?? 0,
          },
        })),
      },
    };
  }

  public async getDriverProfileIdByUserId(userId: string): Promise<string | null> {
    const d = [...this.authRepo.drivers.values()].find((x) => x.userId === userId);
    return d?.id ?? null;
  }

  public async getDriverConsole(
    userId: string,
    now: Date = new Date(),
  ): Promise<DriverDispatchConsoleDto | null> {
    await this.expireTimedOutOffers(now);
    const d = [...this.authRepo.drivers.values()].find((x) => x.userId === userId);
    const user = this.authRepo.users.get(userId);
    if (!d || !user) return null;

    const compliance = evaluateDriverCompliance(
      {
        userIsActive: user.isActive,
        verificationStatus: d.verification.status,
        licenseExpiryDate: d.verification.licenseExpiryDate,
        insuranceExpiryDate: d.verification.insuranceExpiryDate,
        permitExpiryDate: d.verification.permitExpiryDate,
      },
      now,
    );

    const mapped = [...this.assignments.values()]
      .filter((a) => a.driverProfileId === d.id)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .map((a) => mapAssignmentDto(this.hydrate(a)));

    return {
      success: true,
      activeAirport: "BOM",
      availabilityStatus: d.availabilityStatus,
      preferredTerminal: d.preferredTerminal,
      partnerOperatorName: d.partnerOperatorName,
      vehicleCategory: d.vehicleCategory,
      vehicleColor: (d as { vehicleColor?: string | null }).vehicleColor ?? null,
      seatCapacity: d.seatCapacity,
      luggageCapacity: d.luggageCapacity,
      compliant: compliance.compliant,
      complianceReasons: compliance.reasons,
      currentOffer: mapped.find((a) => a.status === "OFFERED") ?? null,
      activeAssignment: mapped.find((a) => a.status === "ACCEPTED") ?? null,
      tripHistory: mapped.filter((a) => a.status !== "OFFERED" && a.status !== "ACCEPTED"),
      earnings: summarizeEarnings(mapped, [], now),
    };
  }

  public async updateVehicleProfile(userId: string, input: UpdateVehicleInput): Promise<void> {
    const d = [...this.authRepo.drivers.values()].find((x) => x.userId === userId);
    if (!d) throw new AppError("Driver profile not found.", 404, "PROFILE_NOT_FOUND");
    d.partnerOperatorName = input.partnerOperatorName ?? null;
    d.vehicleCategory = input.vehicleCategory;
    d.vehicleMakeModel = input.vehicleMakeModel;
    if (input.vehicleColor !== undefined) {
      (d as { vehicleColor?: string | null }).vehicleColor = input.vehicleColor || null;
    }
    d.seatCapacity = input.seatCapacity;
    d.luggageCapacity = input.luggageCapacity;
  }

  public async updateAvailability(
    userId: string,
    input: UpdateAvailabilityInput,
    now: Date = new Date(),
  ): Promise<void> {
    const d = [...this.authRepo.drivers.values()].find((x) => x.userId === userId);
    const user = this.authRepo.users.get(userId);
    if (!d || !user) throw new AppError("Driver profile not found.", 404, "PROFILE_NOT_FOUND");
    if (d.availabilityStatus === "ON_TRIP" && input.availabilityStatus === "OFFLINE") {
      throw new AppError("Cannot go offline while on an active assigned trip.", 409, "DRIVER_ON_TRIP");
    }
    if (input.availabilityStatus === "ONLINE") {
      const compliance = evaluateDriverCompliance(
        {
          userIsActive: user.isActive,
          verificationStatus: d.verification.status,
          licenseExpiryDate: d.verification.licenseExpiryDate,
          insuranceExpiryDate: d.verification.insuranceExpiryDate,
          permitExpiryDate: d.verification.permitExpiryDate,
          codeOfConductAccepted:
            user.codeOfConductVersion === undefined
              ? true
              : user.codeOfConductVersion === AEROSHIELD_CODE_OF_CONDUCT_VERSION,
        },
        now,
      );
      if (!compliance.compliant) {
        throw new AppError(
          `Driver cannot go ONLINE: ${compliance.reasons.join(" ")}`,
          403,
          "DRIVER_NOT_COMPLIANT",
        );
      }
    }
    const terminalCode = input.preferredTerminal ?? d.preferredTerminal;
    const terminal =
      MUMBAI_AIRPORT.terminals.find((t) => t.code === terminalCode) ?? MUMBAI_AIRPORT.terminals[0]!;
    d.availabilityStatus = input.availabilityStatus;
    d.preferredTerminal = terminalCode;
    d.currentLatitude = input.currentLatitude ?? d.currentLatitude ?? terminal.latitude;
    d.currentLongitude = input.currentLongitude ?? d.currentLongitude ?? terminal.longitude;
    d.lastLocationAt = now;
  }

  public async getBookingForDispatch(bookingId: string): Promise<DispatchBookingSnapshot | null> {
    const b = this.bookingsRepo.bookings.get(bookingId) as
      | (ReturnType<typeof this.bookingsRepo.bookings.get> & {
          safetyPreferences?: { womanDriverRequired?: boolean };
        })
      | undefined;
    if (!b) return null;
    const rel = [...this.assignments.values()].filter((a) => a.rideBookingId === bookingId);
    const excluded = rel
      .filter(
        (a) =>
          a.status === "DECLINED" ||
          a.status === "TIMED_OUT" ||
          (a.status === "CANCELLED" && a.cancellationReason !== SYSTEM_SUPERSEDED_REASON),
      )
      .map((a) => a.driverProfileId);
    const passengerUserIds = b.members
      .filter((m) => m.status === "ACCEPTED" || m.status === "RESERVED" || m.status === "REACCEPTANCE_REQUIRED")
      .map((m) => this.authRepo.passengers.get(m.passengerProfileId)?.userId)
      .filter((id): id is string => Boolean(id));
    return {
      id: b.id,
      status: b.status,
      pickupTerminal: b.pickupTerminal,
      vehicleCategory: b.vehicleCategory,
      totalSeatsUsed: b.totalSeatsUsed,
      totalLuggageUnits: b.totalLuggageUnits,
      driverPayoutPaise: b.driverPayoutPaise,
      assignedDriverProfileId: b.assignedDriverProfileId ?? null,
      excludedDriverProfileIds: [...new Set(excluded)],
      hasActiveOffer: rel.some((a) => a.status === "OFFERED"),
      womanDriverRequired: Boolean(b.safetyPreferences?.womanDriverRequired),
      passengerUserIds,
    };
  }

  public async findEligibleOnlineDrivers(params: {
    terminalCode: "T1" | "T2";
    requiredCategory: VehicleCategory;
    requiredSeats: number;
    requiredLuggageUnits: number;
    excludeDriverProfileIds: string[];
    maxRadiusMeters: number;
    womanDriverRequired?: boolean;
    passengerUserIds?: string[];
    now?: Date;
  }): Promise<EligibleOnlineDriver[]> {
    const now = params.now ?? new Date();
    const terminal =
      MUMBAI_AIRPORT.terminals.find((t) => t.code === params.terminalCode) ??
      MUMBAI_AIRPORT.terminals[0]!;
    const minRank = getVehicleTierRank(params.requiredCategory);
    const excluded = new Set(params.excludeDriverProfileIds);
    const blockedDriverUserIds = new Set<string>();
    if (this.blockedUserIdsResolver && params.passengerUserIds) {
      for (const pUserId of params.passengerUserIds) {
        const set = await this.blockedUserIdsResolver(pUserId);
        for (const id of set) blockedDriverUserIds.add(id);
      }
    }
    const out: EligibleOnlineDriver[] = [];

    for (const d of this.authRepo.drivers.values()) {
      const user = this.authRepo.users.get(d.userId);
      if (!user) continue;
      if (excluded.has(d.id)) continue;
      if (blockedDriverUserIds.has(d.userId)) continue;
      if (params.womanDriverRequired && user.genderEligibilityStatus !== "VERIFIED_WOMAN") continue;
      if (d.availabilityStatus !== "ONLINE") continue;
      if (d.seatCapacity < params.requiredSeats) continue;
      if (d.luggageCapacity < Math.ceil(params.requiredLuggageUnits)) continue;
      if (getVehicleTierRank(d.vehicleCategory) < minRank) continue;

      const hasActive = [...this.assignments.values()].some(
        (a) =>
          a.driverProfileId === d.id &&
          (a.status === "OFFERED" || a.status === "ACCEPTED"),
      );
      if (hasActive) continue;

      const compliance = evaluateDriverCompliance(
        {
          userIsActive: user.isActive,
          verificationStatus: d.verification.status,
          licenseExpiryDate: d.verification.licenseExpiryDate,
          insuranceExpiryDate: d.verification.insuranceExpiryDate,
          permitExpiryDate: d.verification.permitExpiryDate,
          codeOfConductAccepted:
            user.codeOfConductVersion === undefined
              ? true
              : user.codeOfConductVersion === AEROSHIELD_CODE_OF_CONDUCT_VERSION,
        },
        now,
      );
      if (!compliance.compliant) continue;

      const lat = d.currentLatitude ?? terminal.latitude;
      const lng = d.currentLongitude ?? terminal.longitude;
      const dist = Math.round(haversineMeters(lat, lng, terminal.latitude, terminal.longitude));
      if (dist > params.maxRadiusMeters) continue;

      out.push({
        driverProfileId: d.id,
        userId: d.userId,
        vehicleCategory: d.vehicleCategory,
        seatCapacity: d.seatCapacity,
        luggageCapacity: d.luggageCapacity,
        preferredTerminal: d.preferredTerminal,
        currentLatitude: lat,
        currentLongitude: lng,
        distanceToTerminalMeters: dist,
      });
    }
    return out;
  }

  public async createAssignmentOffer(input: {
    rideBookingId: string;
    driverProfileId: string;
    estimatedPickupEtaMinutes: number;
    dispatchScore: number;
    guaranteedPayoutPaise: number;
    offerExpiresAt: Date;
  }): Promise<DriverAssignmentDto> {
    const now = new Date();
    const record: StoredInMemoryAssignment = {
      id: crypto.randomUUID(),
      ...input,
      status: "OFFERED",
      payoutStatus: "PENDING",
      acceptedAt: null,
      completedAt: null,
      cancellationReason: null,
      createdAt: now,
      updatedAt: now,
    };
    this.assignments.set(record.id, record);
    return mapAssignmentDto(this.hydrate(record));
  }

  public async expireTimedOutOffers(now: Date = new Date()): Promise<string[]> {
    const affected = new Set<string>();
    for (const a of this.assignments.values()) {
      if (a.status === "OFFERED" && a.offerExpiresAt <= now) {
        a.status = "TIMED_OUT";
        a.updatedAt = now;
        affected.add(a.rideBookingId);
      }
    }
    return [...affected];
  }

  public async acceptAssignment(
    assignmentId: string,
    driverProfileId: string,
    now: Date = new Date(),
  ): Promise<DriverAssignmentDto> {
    const offer = this.assignments.get(assignmentId);
    if (!offer || offer.driverProfileId !== driverProfileId) {
      throw new AppError("Assignment offer not found.", 404, "ASSIGNMENT_NOT_FOUND");
    }
    const booking = this.bookingsRepo.bookings.get(offer.rideBookingId);
    if (!booking || booking.status !== "CONFIRMED" || booking.assignedDriverProfileId) {
      throw new AppError(
        "This ride has already been accepted by another driver.",
        409,
        "RIDE_ALREADY_ASSIGNED",
      );
    }
    if (offer.status !== "OFFERED") {
      throw new AppError("Assignment offer is no longer available.", 409, "OFFER_UNAVAILABLE");
    }
    if (offer.offerExpiresAt <= now) {
      offer.status = "TIMED_OUT";
      throw new AppError("Assignment offer has timed out.", 409, "OFFER_TIMED_OUT");
    }
    const driver = this.authRepo.drivers.get(driverProfileId);
    const user = driver ? this.authRepo.users.get(driver.userId) : undefined;
    if (!driver || !user) {
      throw new AppError("Driver profile not found.", 404, "PROFILE_NOT_FOUND");
    }
    const compliance = evaluateDriverCompliance(
      {
        userIsActive: user.isActive,
        verificationStatus: driver.verification.status,
        licenseExpiryDate: driver.verification.licenseExpiryDate,
        insuranceExpiryDate: driver.verification.insuranceExpiryDate,
        permitExpiryDate: driver.verification.permitExpiryDate,
      },
      now,
    );
    if (!compliance.compliant) {
      throw new AppError(
        `Driver is not compliant to accept rides: ${compliance.reasons.join(" ")}`,
        403,
        "DRIVER_NOT_COMPLIANT",
      );
    }

    offer.status = "ACCEPTED";
    offer.acceptedAt = now;
    offer.updatedAt = now;
    for (const other of this.assignments.values()) {
      if (other.rideBookingId === booking.id && other.id !== offer.id && other.status === "OFFERED") {
        other.status = "CANCELLED";
        other.cancellationReason = SYSTEM_SUPERSEDED_REASON;
      }
    }
    booking.status = "DRIVER_ASSIGNED";
    booking.assignedDriverProfileId = driverProfileId;
    driver.availabilityStatus = "ON_TRIP";
    for (const m of booking.members) {
      if (m.status === "ACCEPTED" || m.status === "RESERVED" || m.status === "REACCEPTANCE_REQUIRED") {
        m.boardingOtpCode = generateFourDigitOtp();
        m.boardedAt = null;
        m.droppedOffAt = null;
      }
    }
    return mapAssignmentDto(this.hydrate(offer));
  }

  public async declineAssignment(
    assignmentId: string,
    driverProfileId: string,
    reason = "Driver declined offer",
    now: Date = new Date(),
  ): Promise<{ assignment: DriverAssignmentDto; rideBookingId: string }> {
    const offer = this.assignments.get(assignmentId);
    if (!offer || offer.driverProfileId !== driverProfileId) {
      throw new AppError("Assignment offer not found.", 404, "ASSIGNMENT_NOT_FOUND");
    }
    if (offer.status !== "OFFERED") {
      throw new AppError(`Offer cannot be declined in status ${offer.status}.`, 409, "OFFER_UNAVAILABLE");
    }
    offer.status = "DECLINED";
    offer.cancellationReason = reason;
    offer.updatedAt = now;
    return { assignment: mapAssignmentDto(this.hydrate(offer)), rideBookingId: offer.rideBookingId };
  }

  public async cancelAcceptedAssignment(
    assignmentId: string,
    driverProfileId: string,
    reason: string,
    now: Date = new Date(),
  ): Promise<{ assignment: DriverAssignmentDto; rideBookingId: string }> {
    const offer = this.assignments.get(assignmentId);
    if (!offer || offer.driverProfileId !== driverProfileId) {
      throw new AppError("Assignment not found.", 404, "ASSIGNMENT_NOT_FOUND");
    }
    const booking = this.bookingsRepo.bookings.get(offer.rideBookingId)!;
    if (offer.status !== "ACCEPTED" || (booking.status !== "DRIVER_ASSIGNED" && booking.status !== "PICKUP")) {
      throw new AppError(`Cannot cancel assignment in status ${booking.status}.`, 409, "INVALID_STATE_TRANSITION");
    }
    offer.status = "CANCELLED";
    offer.payoutStatus = "CANCELLED";
    offer.cancellationReason = reason;
    offer.updatedAt = now;
    booking.status = "CONFIRMED";
    booking.assignedDriverProfileId = null;
    for (const m of booking.members) {
      m.boardingOtpCode = null;
      m.boardedAt = null;
      m.droppedOffAt = null;
    }
    const driver = this.authRepo.drivers.get(driverProfileId);
    if (driver) driver.availabilityStatus = "ONLINE";
    return { assignment: mapAssignmentDto(this.hydrate(offer)), rideBookingId: offer.rideBookingId };
  }

  public async startPickup(
    assignmentId: string,
    driverProfileId: string,
    now: Date = new Date(),
  ): Promise<DriverAssignmentDto> {
    const offer = this.assignments.get(assignmentId);
    if (!offer || offer.driverProfileId !== driverProfileId || offer.status !== "ACCEPTED") {
      throw new AppError("Active assignment not found.", 404, "ASSIGNMENT_NOT_FOUND");
    }
    const booking = this.bookingsRepo.bookings.get(offer.rideBookingId)!;
    if (booking.status !== "DRIVER_ASSIGNED") {
      throw new AppError(`Cannot move to PICKUP from status ${booking.status}.`, 409, "INVALID_STATE_TRANSITION");
    }
    booking.status = "PICKUP";
    offer.updatedAt = now;
    return mapAssignmentDto(this.hydrate(offer));
  }

  public async verifyBoardingOtp(
    assignmentId: string,
    driverProfileId: string,
    bookingMemberId: string,
    otp: string,
    now: Date = new Date(),
  ): Promise<DriverAssignmentDto> {
    const offer = this.assignments.get(assignmentId);
    if (!offer || offer.driverProfileId !== driverProfileId || offer.status !== "ACCEPTED") {
      throw new AppError("Active assignment not found.", 404, "ASSIGNMENT_NOT_FOUND");
    }
    const booking = this.bookingsRepo.bookings.get(offer.rideBookingId)!;
    if (booking.status !== "DRIVER_ASSIGNED" && booking.status !== "PICKUP") {
      throw new AppError("Boarding OTP verification is only allowed during pickup.", 409, "INVALID_STATE_TRANSITION");
    }
    const member = booking.members.find((m) => m.id === bookingMemberId);
    if (!member || !member.boardingOtpCode) {
      throw new AppError("Passenger boarding record not found.", 404, "NOT_FOUND");
    }
    if (!timingSafeOtpMatch(otp, member.boardingOtpCode)) {
      throw new AppError("Invalid boarding OTP.", 400, "INVALID_BOARDING_OTP");
    }
    member.boardedAt = now;
    offer.updatedAt = now;
    return mapAssignmentDto(this.hydrate(offer));
  }

  public async startTrip(
    assignmentId: string,
    driverProfileId: string,
    now: Date = new Date(),
  ): Promise<DriverAssignmentDto> {
    const offer = this.assignments.get(assignmentId);
    if (!offer || offer.driverProfileId !== driverProfileId || offer.status !== "ACCEPTED") {
      throw new AppError("Active assignment not found.", 404, "ASSIGNMENT_NOT_FOUND");
    }
    const booking = this.bookingsRepo.bookings.get(offer.rideBookingId)!;
    if (booking.status !== "PICKUP") {
      throw new AppError(`Cannot start trip from status ${booking.status}.`, 409, "INVALID_STATE_TRANSITION");
    }
    const active = booking.members.filter(
      (m) => m.status === "ACCEPTED" || m.status === "RESERVED" || m.status === "REACCEPTANCE_REQUIRED",
    );
    if (active.some((m) => !m.boardedAt)) {
      throw new AppError(
        "Every passenger's boarding OTP must be verified before starting the trip.",
        409,
        "BOARDING_INCOMPLETE",
      );
    }
    if (this.verifiedCompanionCountResolver) {
      const counts = await this.verifiedCompanionCountResolver(
        active.map((m) => m.tripRequestId),
      );
      for (const m of active) {
        const seatCount = this.tripsRepo.trips.get(m.tripRequestId)?.seatCount ?? 1;
        const required = Math.max(0, seatCount - 1);
        if (required > 0 && (counts.get(m.tripRequestId) ?? 0) < required) {
          throw new AppError(
            "All accompanying adult travellers must be individually verified before starting the trip.",
            403,
            "UNVERIFIED_COMPANIONS",
          );
        }
      }
    }
    booking.status = "IN_PROGRESS";
    offer.updatedAt = now;
    return mapAssignmentDto(this.hydrate(offer));
  }

  public async markPassengerDropoff(
    assignmentId: string,
    driverProfileId: string,
    bookingMemberId: string,
    now: Date = new Date(),
  ): Promise<DriverAssignmentDto> {
    const offer = this.assignments.get(assignmentId);
    if (!offer || offer.driverProfileId !== driverProfileId || offer.status !== "ACCEPTED") {
      throw new AppError("Active assignment not found.", 404, "ASSIGNMENT_NOT_FOUND");
    }
    const booking = this.bookingsRepo.bookings.get(offer.rideBookingId)!;
    if (booking.status !== "IN_PROGRESS") {
      throw new AppError("Drop-offs can only be recorded while trip is IN_PROGRESS.", 409, "INVALID_STATE_TRANSITION");
    }
    const member = booking.members.find((m) => m.id === bookingMemberId);
    if (!member) {
      throw new AppError("Passenger member not found.", 404, "NOT_FOUND");
    }
    if (member.noShowAt) {
      throw new AppError("Cannot mark a no-show passenger as dropped off.", 409, "INVALID_STATE_TRANSITION");
    }
    member.droppedOffAt = member.droppedOffAt ?? now;
    if ((member.paymentStatus ?? "NOT_YET_DUE") === "NOT_YET_DUE") {
      member.paymentStatus = "AWAITING_PAYMENT";
    }
    member.paymentDueAt = member.paymentDueAt ?? now;
    const active = booking.members.filter(
      (m) =>
        !m.noShowAt &&
        (m.status === "ACCEPTED" || m.status === "RESERVED" || m.status === "REACCEPTANCE_REQUIRED"),
    );
    if (active.every((m) => Boolean(m.droppedOffAt))) {
      booking.status = "COMPLETED";
      for (const m of active) {
        const trip = this.tripsRepo.trips.get(m.tripRequestId);
        if (trip) trip.status = "COMPLETED";
      }
      offer.status = "COMPLETED";
      offer.completedAt = now;
      offer.payoutStatus = "SCHEDULED";
      const driver = this.authRepo.drivers.get(driverProfileId);
      if (driver) driver.availabilityStatus = "ONLINE";
    }
    offer.updatedAt = now;
    return mapAssignmentDto(this.hydrate(offer));
  }

  public async markPassengerNoShow(
    assignmentId: string,
    driverProfileId: string,
    bookingMemberId: string,
    driverUserId: string,
    reason?: string,
    now: Date = new Date(),
  ): Promise<DriverAssignmentDto> {
    const offer = this.assignments.get(assignmentId);
    if (!offer || offer.driverProfileId !== driverProfileId || offer.status !== "ACCEPTED") {
      throw new AppError("Active assignment not found.", 404, "ASSIGNMENT_NOT_FOUND");
    }
    const booking = this.bookingsRepo.bookings.get(offer.rideBookingId)!;
    if (booking.status !== "PICKUP") {
      throw new AppError("No-show can only be recorded during PICKUP.", 409, "INVALID_STATE_TRANSITION");
    }
    const member = booking.members.find((m) => m.id === bookingMemberId);
    if (!member) {
      throw new AppError("Passenger member not found.", 404, "NOT_FOUND");
    }
    if (member.boardedAt) {
      throw new AppError("A boarded passenger cannot be marked as no-show.", 409, "INVALID_STATE_TRANSITION");
    }
    member.noShowAt = now;
    member.noShowMarkedByUserId = driverUserId;
    member.status = "CANCELLED";
    member.paymentStatus = "WAIVED";
    member.unpaidReviewStatus = "FLAGGED";
    member.unpaidReviewNotes = reason ?? "Passenger marked no-show at pickup zone.";
    const trip = this.tripsRepo.trips.get(member.tripRequestId);
    if (trip) trip.status = "CANCELLED";

    const remainingActive = booking.members.filter(
      (m) =>
        !m.noShowAt &&
        (m.status === "ACCEPTED" || m.status === "RESERVED" || m.status === "REACCEPTANCE_REQUIRED"),
    );
    if (remainingActive.length < 1) {
      booking.status = "CANCELLED";
      booking.cancellationReason = reason ?? "All passengers marked no-show.";
      offer.status = "CANCELLED";
      offer.cancellationReason = reason ?? "All passengers marked no-show.";
      const driver = this.authRepo.drivers.get(driverProfileId);
      if (driver) driver.availabilityStatus = "ONLINE";
    }
    offer.updatedAt = now;
    return mapAssignmentDto(this.hydrate(offer));
  }

  public async getPassengerUserIdForMember(bookingMemberId: string): Promise<string | null> {
    for (const b of this.bookingsRepo.bookings.values()) {
      const m = b.members.find((x) => x.id === bookingMemberId);
      if (m) {
        const p = this.authRepo.passengers.get(m.passengerProfileId);
        return p?.userId ?? null;
      }
    }
    return null;
  }
}
