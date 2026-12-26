import crypto from "node:crypto";
import {
  ACTIVE_RIDE_MEMBER_STATUSES,
  isValidRideTransition,
  VEHICLE_SPECS,
  type DepartureMode,
  type MemberPaymentStatus,
  type PassengerFareBreakdownDto,
  type PreferredPaymentMethod,
  type RideBookingDto,
  type RideBookingMemberDto,
  type RideBookingStatus,
  type RideMemberStatus,
  type VehicleCategory,
} from "@aeropool/shared";
import type { Prisma, PrismaClient } from "@prisma/client";
import { AppError } from "../../shared/errors/app-error.js";
import type { InMemoryAuthRepository } from "../auth/auth.repository.js";
import type { InMemoryTripsRepository } from "../trips/trips.repository.js";

export interface BookingMemberQuoteInput {
  tripRequestId: string;
  passengerProfileId: string;
  dropOffOrder: number;
  generalArea: string;
  estimatedWaitingMinutes: number;
  additionalTravelMinutes: number;
  fareBreakdown: PassengerFareBreakdownDto;
}

export interface BookingQuoteInput {
  pickupTerminal: "T1" | "T2";
  crossTerminal: boolean;
  vehicleCategory: VehicleCategory;
  plannedPickupAt: Date;
  waitDeadlineAt: Date;
  reservationExpiresAt: Date;
  totalSeatsUsed: number;
  maxSeats: number;
  totalLuggageUnits: number;
  maxLuggageUnits: number;
  totalDistanceMeters: number;
  totalDurationSeconds: number;
  quotedGroupFarePaise: number;
  baseFarePaise: number;
  pickupChargePaise: number;
  tollPaise: number;
  distanceChargePaise: number;
  timeChargePaise: number;
  platformCommissionBps: number;
  platformCommissionPaise: number;
  driverPayoutPaise: number;
  safetyPreferences?: {
    womenOnlyPassengers: boolean;
    womanDriverRequired: boolean;
    noSoloLegRequired: boolean;
  };
  plannedDropoffSequence?: string[];
  members: BookingMemberQuoteInput[];
}

export interface CreateBookingRepoInput extends BookingQuoteInput {
  airportCode: "BOM";
  departureMode: DepartureMode;
  requestingPassengerProfileId: string;
  preferredPaymentMethod?: PreferredPaymentMethod;
}

export interface InternalBookingSnapshot {
  id: string;
  status: RideBookingStatus;
  departureMode: DepartureMode;
  airportCode: "BOM";
  pickupTerminal: "T1" | "T2";
  crossTerminal: boolean;
  vehicleCategory: VehicleCategory;
  quoteVersion: number;
  tollPaise: number;
  waitDeadlineAt: Date;
  reservationExpiresAt: Date;
  activeMemberTripIds: string[];
  activeMemberProfileIds: string[];
}

export interface VerifiedFleetCapacity {
  maxSeatCapacity: number;
  maxLuggageCapacity: number;
}

export interface RideBookingsRepository {
  getMaxVerifiedVehicleCapacity(): Promise<VerifiedFleetCapacity | null>;
  createBooking(input: CreateBookingRepoInput): Promise<RideBookingDto>;
  listBookingsForPassenger(passengerProfileId: string): Promise<RideBookingDto[]>;
  listOpenWaitingBookings(
    airportCode: "BOM",
    terminalCode: "T1" | "T2",
    allowCrossTerminal: boolean,
    now?: Date,
  ): Promise<RideBookingDto[]>;
  findBookingSnapshot(bookingId: string): Promise<InternalBookingSnapshot | null>;
  respondToBooking(params: {
    bookingId: string;
    passengerProfileId: string;
    action: "ACCEPT" | "DECLINE";
    expectedQuoteVersion: number;
    preferredPaymentMethod?: PreferredPaymentMethod;
    recomputeOnDecline?: (remainingTripIds: string[], tollPaise: number) => Promise<BookingQuoteInput | null>;
    now?: Date;
  }): Promise<RideBookingDto>;
  updateMemberPaymentPreference(params: {
    bookingId: string;
    passengerProfileId: string;
    preferredPaymentMethod: PreferredPaymentMethod;
    now?: Date;
  }): Promise<RideBookingDto>;
  addMemberToWaitingBooking(params: {
    bookingId: string;
    requestingPassengerProfileId: string;
    newTripId: string;
    updatedQuote: BookingQuoteInput;
    now?: Date;
  }): Promise<RideBookingDto>;
  cancelMember(params: {
    bookingId: string;
    passengerProfileId: string;
    reason?: string;
    recomputeRemaining?: (remainingTripIds: string[], tollPaise: number) => Promise<BookingQuoteInput | null>;
    now?: Date;
  }): Promise<RideBookingDto>;
  updateDepartureMode(params: {
    bookingId: string;
    passengerProfileId: string;
    departureMode: DepartureMode;
    now?: Date;
  }): Promise<RideBookingDto>;
  transitionState(params: {
    bookingId: string;
    passengerProfileId: string;
    targetStatus: RideBookingStatus;
    reason?: string;
    now?: Date;
  }): Promise<RideBookingDto>;
  expireStaleBookings(now?: Date): Promise<number>;
}

function isUniqueConstraintError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: string }).code === "P2002"
  );
}

interface RawBookingWithMembers {
  id: string;
  status: string;
  departureMode: string;
  airportCode: string;
  pickupTerminal: string;
  crossTerminal: boolean;
  vehicleCategory: string;
  quoteVersion: number;
  plannedPickupAt: Date;
  waitDeadlineAt: Date;
  reservationExpiresAt: Date;
  totalSeatsUsed: number;
  maxSeats: number;
  totalLuggageUnits: number;
  maxLuggageUnits: number;
  totalDistanceMeters: number;
  totalDurationSeconds: number;
  quotedGroupFarePaise: number;
  baseFarePaise: number;
  pickupChargePaise: number;
  tollPaise: number;
  distanceChargePaise: number;
  timeChargePaise: number;
  platformCommissionBps: number;
  platformCommissionPaise: number;
  driverPayoutPaise: number;
  assignedDriverProfileId?: string | null;
  manifestVersion?: number;
  safetyPreferencesJson?: unknown;
  cancellationReason: string | null;
  createdAt: Date;
  updatedAt: Date;
  members: Array<{
    id: string;
    tripRequestId: string;
    passengerProfileId: string;
    status: string;
    dropOffOrder: number;
    generalArea: string;
    estimatedWaitingMinutes: number;
    additionalTravelMinutes: number;
    fareBreakdownJson: unknown;
    acceptedQuoteVersion: number | null;
    quoteLockedAt: Date | null;
    boardingOtpCode?: string | null;
    boardedAt?: Date | null;
    droppedOffAt?: Date | null;
    preferredPaymentMethod?: string;
    paymentStatus?: string;
    paymentDueAt?: Date | null;
    paidAt?: Date | null;
    cashMarkedPaidByPassengerAt?: Date | null;
    cashConfirmedByDriverAt?: Date | null;
    cashReceiptNumber?: string | null;
    noShowAt?: Date | null;
    tripRequest: {
      terminalCode: string;
      seatCount: number;
      luggageCount: number;
    };
  }>;
}

function mapBookingToDto(
  row: RawBookingWithMembers,
  viewerProfileId: string | null,
): RideBookingDto {
  const sorted = [...row.members].sort((a, b) => a.dropOffOrder - b.dropOffOrder);
  const viewerMember = viewerProfileId
    ? sorted.find((m) => m.passengerProfileId === viewerProfileId) ?? sorted[0]!
    : sorted[0]!;

  const members: RideBookingMemberDto[] = sorted.map((m) => {
    const isCurrentUser = Boolean(viewerProfileId && m.passengerProfileId === viewerProfileId);
    const showOtp =
      isCurrentUser &&
      (row.status === "DRIVER_ASSIGNED" || row.status === "PICKUP") &&
      Boolean(m.boardingOtpCode);
    return {
      id: m.id,
      isCurrentUser,
      status: m.status as RideMemberStatus,
      verificationStatus: "VERIFIED",
      generalArea: m.generalArea,
      terminalCode: m.tripRequest.terminalCode as "T1" | "T2",
      seatCount: m.tripRequest.seatCount,
      luggageCount: m.tripRequest.luggageCount,
      dropOffOrder: m.dropOffOrder,
      estimatedWaitingMinutes: m.estimatedWaitingMinutes,
      additionalTravelMinutes: m.additionalTravelMinutes,
      acceptedQuoteVersion: m.acceptedQuoteVersion,
      quoteLockedAt: m.quoteLockedAt ? m.quoteLockedAt.toISOString() : null,
      boardingOtp: showOtp ? m.boardingOtpCode ?? null : null,
      boardedAt: m.boardedAt ? m.boardedAt.toISOString() : null,
      droppedOffAt: m.droppedOffAt ? m.droppedOffAt.toISOString() : null,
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
      noShowAt: m.noShowAt ? m.noShowAt.toISOString() : null,
      fareBreakdown: m.fareBreakdownJson as PassengerFareBreakdownDto,
    };
  });

  const activeMembers = sorted.filter((m) =>
    ACTIVE_RIDE_MEMBER_STATUSES.includes(m.status as RideMemberStatus),
  );
  const acceptedCount = activeMembers.filter(
    (m) => m.status === "ACCEPTED" && m.acceptedQuoteVersion === row.quoteVersion,
  ).length;
  const reacceptCount = activeMembers.filter((m) => m.status === "REACCEPTANCE_REQUIRED").length;
  const vehicleCategory = row.vehicleCategory as VehicleCategory;
  const currentUserSummary =
    members.find((m) => m.isCurrentUser) ?? members[0]!;

  return {
    id: row.id,
    status: row.status as RideBookingStatus,
    departureMode: row.departureMode as DepartureMode,
    airportCode: "BOM",
    pickupTerminal: row.pickupTerminal as "T1" | "T2",
    crossTerminal: row.crossTerminal,
    vehicleCategory,
    vehicleLabel: VEHICLE_SPECS[vehicleCategory].label,
    quoteVersion: row.quoteVersion,
    plannedPickupAt: row.plannedPickupAt.toISOString(),
    waitDeadlineAt: row.waitDeadlineAt.toISOString(),
    reservationExpiresAt: row.reservationExpiresAt.toISOString(),
    totalSeatsUsed: row.totalSeatsUsed,
    maxSeats: row.maxSeats,
    totalLuggageUnits: row.totalLuggageUnits,
    maxLuggageUnits: row.maxLuggageUnits,
    totalDistanceMeters: row.totalDistanceMeters,
    totalDurationSeconds: row.totalDurationSeconds,
    quotedGroupFarePaise: row.quotedGroupFarePaise,
    baseFarePaise: row.baseFarePaise,
    pickupChargePaise: row.pickupChargePaise,
    tollPaise: row.tollPaise,
    distanceChargePaise: row.distanceChargePaise,
    timeChargePaise: row.timeChargePaise,
    platformCommissionBps: row.platformCommissionBps,
    platformCommissionPaise: row.platformCommissionPaise,
    driverPayoutPaise: row.driverPayoutPaise,
    activeMemberCount: activeMembers.length,
    acceptedMemberCount: acceptedCount,
    reacceptanceRequiredCount: reacceptCount,
    manifestVersion: row.manifestVersion ?? 1,
    ...(row.safetyPreferencesJson
      ? {
          safetyPreferences: row.safetyPreferencesJson as {
            womenOnlyPassengers: boolean;
            womanDriverRequired: boolean;
            noSoloLegRequired: boolean;
          },
        }
      : {}),
    cancellationReason: row.cancellationReason,
    currentUserTripId: viewerMember.tripRequestId,
    currentUserMemberStatus: viewerMember.status as RideMemberStatus,
    currentUserSummary,
    members,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

const BOOKING_INCLUDE = {
  members: {
    include: {
      tripRequest: {
        select: {
          terminalCode: true,
          seatCount: true,
          luggageCount: true,
        },
      },
    },
  },
} as const;

export class PrismaRideBookingsRepository implements RideBookingsRepository {
  constructor(private readonly prisma: PrismaClient) {}

  public async getMaxVerifiedVehicleCapacity(): Promise<VerifiedFleetCapacity | null> {
    const drivers = await this.prisma.driverProfile.findMany({
      where: {
        user: { isActive: true },
        verification: { status: "VERIFIED" },
      },
      select: { seatCapacity: true, luggageCapacity: true },
    });
    if (drivers.length === 0) return null;
    return {
      maxSeatCapacity: Math.max(...drivers.map((d) => d.seatCapacity)),
      maxLuggageCapacity: Math.max(...drivers.map((d) => d.luggageCapacity)),
    };
  }

  public async createBooking(input: CreateBookingRepoInput): Promise<RideBookingDto> {
    const tripIds = [...new Set(input.members.map((m) => m.tripRequestId))].sort();
    try {
      const created = await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw<Array<{ id: string }>>`
          SELECT "id"
          FROM "PassengerTripRequest"
          WHERE "id" = ANY(${tripIds}::text[])
          ORDER BY "id" ASC
          FOR UPDATE
        `;

        const trips = await tx.passengerTripRequest.findMany({
          where: { id: { in: tripIds } },
          include: {
            passengerProfile: {
              include: {
                verification: { select: { status: true } },
                user: { select: { isActive: true } },
              },
            },
            bookingMemberships: {
              where: {
                status: { in: ["RESERVED", "ACCEPTED", "REACCEPTANCE_REQUIRED"] },
              },
              select: { id: true },
            },
          },
        });

        if (trips.length !== tripIds.length) {
          throw new AppError("One or more trips were not found.", 404, "TRIP_NOT_FOUND");
        }
        for (const t of trips) {
          if (t.status !== "UNMATCHED" || t.bookingMemberships.length > 0) {
            throw new AppError(
              "One or more trips already have an active booking reservation.",
              409,
              "TRIP_ALREADY_BOOKED",
            );
          }
          if (!t.optInPooling) {
            throw new AppError("All passengers must opt in to shared pooling.", 409, "MATCH_INELIGIBLE");
          }
          if (
            t.passengerProfile.verification?.status !== "VERIFIED" ||
            !t.passengerProfile.user.isActive
          ) {
            throw new AppError(
              "All passengers must be active and VERIFIED.",
              403,
              "PASSENGER_NOT_VERIFIED",
            );
          }
        }

        const booking = await tx.rideBooking.create({
          data: {
            status: "AWAITING_ACCEPTANCE",
            departureMode: input.departureMode,
            airportCode: input.airportCode,
            pickupTerminal: input.pickupTerminal,
            crossTerminal: input.crossTerminal,
            vehicleCategory: input.vehicleCategory,
            quoteVersion: 1,
            plannedPickupAt: input.plannedPickupAt,
            waitDeadlineAt: input.waitDeadlineAt,
            reservationExpiresAt: input.reservationExpiresAt,
            totalSeatsUsed: input.totalSeatsUsed,
            maxSeats: input.maxSeats,
            totalLuggageUnits: input.totalLuggageUnits,
            maxLuggageUnits: input.maxLuggageUnits,
            totalDistanceMeters: input.totalDistanceMeters,
            totalDurationSeconds: input.totalDurationSeconds,
            quotedGroupFarePaise: input.quotedGroupFarePaise,
            baseFarePaise: input.baseFarePaise,
            pickupChargePaise: input.pickupChargePaise,
            tollPaise: input.tollPaise,
            distanceChargePaise: input.distanceChargePaise,
            timeChargePaise: input.timeChargePaise,
            platformCommissionBps: input.platformCommissionBps,
            platformCommissionPaise: input.platformCommissionPaise,
            driverPayoutPaise: input.driverPayoutPaise,
            manifestVersion: 1,
            ...(input.safetyPreferences
              ? {
                  safetyPreferencesJson: input.safetyPreferences as unknown as Prisma.InputJsonValue,
                }
              : {}),
            ...(input.plannedDropoffSequence
              ? {
                  plannedDropoffSequenceJson: input.plannedDropoffSequence as unknown as Prisma.InputJsonValue,
                }
              : {}),
            members: {
              create: input.members.map((m) => ({
                tripRequestId: m.tripRequestId,
                passengerProfileId: m.passengerProfileId,
                status: "RESERVED",
                dropOffOrder: m.dropOffOrder,
                generalArea: m.generalArea,
                estimatedWaitingMinutes: m.estimatedWaitingMinutes,
                additionalTravelMinutes: m.additionalTravelMinutes,
                baseAndPickupSharePaise: m.fareBreakdown.baseAndPickupSharePaise,
                sharedSegmentsPaise: m.fareBreakdown.sharedSegmentsPaise,
                exclusiveDetourPaise: m.fareBreakdown.exclusiveDetourPaise,
                tollSharePaise: m.fareBreakdown.tollSharePaise,
                totalFarePaise: m.fareBreakdown.totalFarePaise,
                soloFarePaise: m.fareBreakdown.soloFarePaise,
                savingsPaise: m.fareBreakdown.savingsPaise,
                savingsPercent: m.fareBreakdown.savingsPercent,
                fareBreakdownJson: m.fareBreakdown as unknown as Prisma.InputJsonValue,
                preferredPaymentMethod:
                  m.passengerProfileId === input.requestingPassengerProfileId
                    ? input.preferredPaymentMethod ?? "UPI"
                    : "UPI",
                paymentStatus: "NOT_YET_DUE",
              })),
            },
          },
          include: BOOKING_INCLUDE,
        });

        await tx.passengerTripRequest.updateMany({
          where: { id: { in: tripIds } },
          data: { status: "MATCHED" },
        });

        return booking;
      });

      return mapBookingToDto(created, input.requestingPassengerProfileId);
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        throw new AppError(
          "Duplicate booking membership or active reservation detected.",
          409,
          "TRIP_ALREADY_BOOKED",
        );
      }
      throw error;
    }
  }

  public async listBookingsForPassenger(
    passengerProfileId: string,
  ): Promise<RideBookingDto[]> {
    const rows = await this.prisma.rideBooking.findMany({
      where: { members: { some: { passengerProfileId } } },
      include: BOOKING_INCLUDE,
      orderBy: { createdAt: "desc" },
    });
    return rows.map((r) => mapBookingToDto(r, passengerProfileId));
  }

  public async listOpenWaitingBookings(
    airportCode: "BOM",
    terminalCode: "T1" | "T2",
    allowCrossTerminal: boolean,
    now: Date = new Date(),
  ): Promise<RideBookingDto[]> {
    const rows = await this.prisma.rideBooking.findMany({
      where: {
        airportCode,
        departureMode: "WAIT_FOR_MORE",
        status: { in: ["AWAITING_ACCEPTANCE", "AWAITING_PAYMENT"] },
        waitDeadlineAt: { gt: now },
        reservationExpiresAt: { gt: now },
        ...(allowCrossTerminal
          ? { OR: [{ pickupTerminal: terminalCode }, { crossTerminal: true }] }
          : { pickupTerminal: terminalCode }),
      },
      include: BOOKING_INCLUDE,
      orderBy: { plannedPickupAt: "asc" },
      take: 10,
    });
    return rows
      .filter((r) => r.totalSeatsUsed < r.maxSeats)
      .map((r) => mapBookingToDto(r, null));
  }

  public async findBookingSnapshot(bookingId: string): Promise<InternalBookingSnapshot | null> {
    const row = await this.prisma.rideBooking.findUnique({
      where: { id: bookingId },
      include: { members: true },
    });
    if (!row) return null;
    const active = row.members.filter((m) =>
      ACTIVE_RIDE_MEMBER_STATUSES.includes(m.status as RideMemberStatus),
    );
    return {
      id: row.id,
      status: row.status as RideBookingStatus,
      departureMode: row.departureMode as DepartureMode,
      airportCode: "BOM",
      pickupTerminal: row.pickupTerminal as "T1" | "T2",
      crossTerminal: row.crossTerminal,
      vehicleCategory: row.vehicleCategory as VehicleCategory,
      quoteVersion: row.quoteVersion,
      tollPaise: row.tollPaise,
      waitDeadlineAt: row.waitDeadlineAt,
      reservationExpiresAt: row.reservationExpiresAt,
      activeMemberTripIds: active.map((m) => m.tripRequestId),
      activeMemberProfileIds: active.map((m) => m.passengerProfileId),
    };
  }

  public async respondToBooking(params: {
    bookingId: string;
    passengerProfileId: string;
    action: "ACCEPT" | "DECLINE";
    expectedQuoteVersion: number;
    preferredPaymentMethod?: PreferredPaymentMethod;
    recomputeOnDecline?: (
      remainingTripIds: string[],
      tollPaise: number,
    ) => Promise<BookingQuoteInput | null>;
    now?: Date;
  }): Promise<RideBookingDto> {
    const now = params.now ?? new Date();
    if (params.action === "DECLINE") {
      // Strictly validate unaccepted, unexpired quote eligibility before declining.
      await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw<Array<{ id: string }>>`
          SELECT "id" FROM "RideBooking" WHERE "id" = ${params.bookingId} FOR UPDATE
        `;
        const booking = await tx.rideBooking.findUnique({
          where: { id: params.bookingId },
          include: { members: true },
        });
        if (!booking) {
          throw new AppError("Booking not found.", 404, "BOOKING_NOT_FOUND");
        }
        const member = booking.members.find(
          (m) => m.passengerProfileId === params.passengerProfileId,
        );
        if (!member) {
          throw new AppError("Booking not found.", 404, "BOOKING_NOT_FOUND");
        }
        if (booking.status !== "AWAITING_ACCEPTANCE" && booking.status !== "AWAITING_PAYMENT") {
          throw new AppError(
            `Booking cannot be declined in status ${booking.status}.`,
            409,
            "INVALID_STATE_TRANSITION",
          );
        }
        if (booking.reservationExpiresAt <= now) {
          throw new AppError("Seat reservation has expired.", 409, "RESERVATION_EXPIRED");
        }
        if (params.expectedQuoteVersion !== booking.quoteVersion) {
          throw new AppError(
            "Quote has been updated. Please review the latest quote version.",
            409,
            "QUOTE_VERSION_STALE",
          );
        }
        if (member.status !== "RESERVED" && member.status !== "REACCEPTANCE_REQUIRED") {
          throw new AppError(
            "Accepted quotes cannot be declined. Use Cancel Booking instead.",
            409,
            "INVALID_STATE_TRANSITION",
          );
        }
      });

      return this.cancelMember({
        bookingId: params.bookingId,
        passengerProfileId: params.passengerProfileId,
        reason: "Passenger declined proposed shared ride",
        recomputeRemaining: params.recomputeOnDecline,
        now,
      });
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id" FROM "RideBooking" WHERE "id" = ${params.bookingId} FOR UPDATE
      `;
      const booking = await tx.rideBooking.findUnique({
        where: { id: params.bookingId },
        include: { members: true },
      });
      if (!booking) {
        throw new AppError("Booking not found.", 404, "BOOKING_NOT_FOUND");
      }
      const member = booking.members.find(
        (m) => m.passengerProfileId === params.passengerProfileId,
      );
      if (!member) {
        throw new AppError("Booking not found.", 404, "BOOKING_NOT_FOUND");
      }
      if (!ACTIVE_RIDE_MEMBER_STATUSES.includes(member.status as RideMemberStatus)) {
        throw new AppError(
          `Cannot accept a ${member.status} reservation.`,
          409,
          "MEMBER_NOT_ACTIVE",
        );
      }
      if (booking.status !== "AWAITING_ACCEPTANCE" && booking.status !== "AWAITING_PAYMENT") {
        throw new AppError(
          `Booking cannot be accepted in status ${booking.status}.`,
          409,
          "INVALID_STATE_TRANSITION",
        );
      }
      if (booking.reservationExpiresAt <= now) {
        throw new AppError("Seat reservation has expired.", 409, "RESERVATION_EXPIRED");
      }
      if (params.expectedQuoteVersion !== booking.quoteVersion) {
        throw new AppError(
          "Quote has been updated. Please review and accept the latest quote version.",
          409,
          "QUOTE_VERSION_STALE",
        );
      }
      // Idempotent accept for duplicate clicks/retries on the current quote version.
      if (member.status === "ACCEPTED" && member.acceptedQuoteVersion === booking.quoteVersion) {
        return tx.rideBooking.findUniqueOrThrow({
          where: { id: booking.id },
          include: BOOKING_INCLUDE,
        });
      }

      await tx.rideBookingMember.update({
        where: { id: member.id },
        data: {
          status: "ACCEPTED",
          acceptedQuoteVersion: booking.quoteVersion,
          quoteLockedAt: now,
          ...(params.preferredPaymentMethod
            ? { preferredPaymentMethod: params.preferredPaymentMethod }
            : {}),
        },
      });

      const activeAfter = booking.members
        .filter((m) => ACTIVE_RIDE_MEMBER_STATUSES.includes(m.status as RideMemberStatus))
        .map((m) =>
          m.id === member.id
            ? { ...m, status: "ACCEPTED", acceptedQuoteVersion: booking.quoteVersion }
            : m,
        );

      const allAcceptedCurrent = activeAfter.every(
        (m) => m.status === "ACCEPTED" && m.acceptedQuoteVersion === booking.quoteVersion,
      );
      const readyToConfirm =
        allAcceptedCurrent &&
        (booking.departureMode === "DEPART_IMMEDIATELY" ||
          booking.totalSeatsUsed >= booking.maxSeats ||
          now >= booking.waitDeadlineAt);

      if (readyToConfirm && booking.status === "AWAITING_ACCEPTANCE") {
        await tx.rideBooking.update({
          where: { id: booking.id },
          data: { status: "CONFIRMED" },
        });
      }

      return tx.rideBooking.findUniqueOrThrow({
        where: { id: booking.id },
        include: BOOKING_INCLUDE,
      });
    });

    return mapBookingToDto(updated, params.passengerProfileId);
  }

  public async updateMemberPaymentPreference(params: {
    bookingId: string;
    passengerProfileId: string;
    preferredPaymentMethod: PreferredPaymentMethod;
    now?: Date;
  }): Promise<RideBookingDto> {
    const updated = await this.prisma.$transaction(async (tx) => {
      const booking = await tx.rideBooking.findUnique({
        where: { id: params.bookingId },
        include: { members: true },
      });
      if (!booking) {
        throw new AppError("Booking not found.", 404, "BOOKING_NOT_FOUND");
      }
      if (booking.status === "CANCELLED" || booking.status === "EXPIRED") {
        throw new AppError(
          `Payment method cannot be changed for a ${booking.status} booking.`,
          409,
          "INVALID_STATE_TRANSITION",
        );
      }
      const member = booking.members.find(
        (m) => m.passengerProfileId === params.passengerProfileId,
      );
      if (!member) {
        throw new AppError("Booking not found.", 404, "BOOKING_NOT_FOUND");
      }
      if (
        member.paymentStatus === "PAID_UPI" ||
        member.paymentStatus === "PAID_CASH" ||
        member.paymentStatus === "REFUNDED" ||
        member.paymentStatus === "WAIVED" ||
        member.paymentStatus === "DISPUTED"
      ) {
        throw new AppError(
          `Payment method cannot be changed once status is ${member.paymentStatus}.`,
          409,
          "PAYMENT_ALREADY_COMPLETED",
        );
      }
      const resetCashClaim =
        params.preferredPaymentMethod === "UPI" &&
        member.paymentStatus === "AWAITING_CASH_CONFIRMATION";
      await tx.rideBookingMember.update({
        where: { id: member.id },
        data: {
          preferredPaymentMethod: params.preferredPaymentMethod,
          ...(resetCashClaim
            ? {
                paymentStatus: "AWAITING_PAYMENT",
                cashMarkedPaidByPassengerAt: null,
                cashMarkedPaidByUserId: null,
              }
            : {}),
        },
      });
      return tx.rideBooking.findUniqueOrThrow({
        where: { id: booking.id },
        include: BOOKING_INCLUDE,
      });
    });
    return mapBookingToDto(updated, params.passengerProfileId);
  }

  public async addMemberToWaitingBooking(params: {
    bookingId: string;
    requestingPassengerProfileId: string;
    newTripId: string;
    updatedQuote: BookingQuoteInput;
    now?: Date;
  }): Promise<RideBookingDto> {
    const now = params.now ?? new Date();
    try {
      const updated = await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw<Array<{ id: string }>>`
          SELECT "id" FROM "RideBooking" WHERE "id" = ${params.bookingId} FOR UPDATE
        `;
        await tx.$queryRaw<Array<{ id: string }>>`
          SELECT "id" FROM "PassengerTripRequest" WHERE "id" = ${params.newTripId} FOR UPDATE
        `;

        const booking = await tx.rideBooking.findUnique({
          where: { id: params.bookingId },
          include: { members: true },
        });
        if (!booking) {
          throw new AppError("Booking not found.", 404, "BOOKING_NOT_FOUND");
        }
        if (
          booking.departureMode !== "WAIT_FOR_MORE" ||
          (booking.status !== "AWAITING_ACCEPTANCE" && booking.status !== "AWAITING_PAYMENT")
        ) {
          throw new AppError(
            "This booking is not open for additional passengers.",
            409,
            "BOOKING_NOT_OPEN",
          );
        }
        if (booking.waitDeadlineAt <= now || booking.reservationExpiresAt <= now) {
          throw new AppError("Booking waiting window has expired.", 409, "RESERVATION_EXPIRED");
        }
        if (
          booking.totalSeatsUsed >= booking.maxSeats ||
          booking.totalLuggageUnits >= booking.maxLuggageUnits
        ) {
          throw new AppError(
            "All seats or luggage capacity in this vehicle are already allocated.",
            409,
            "BOOKING_NOT_OPEN",
          );
        }
        if (
          booking.members.some(
            (m) => m.passengerProfileId === params.requestingPassengerProfileId,
          )
        ) {
          throw new AppError("Passenger is already part of this booking.", 409, "DUPLICATE_MEMBER");
        }
        const newTrip = await tx.passengerTripRequest.findUnique({
          where: { id: params.newTripId },
          include: {
            bookingMemberships: {
              where: { status: { in: ["RESERVED", "ACCEPTED", "REACCEPTANCE_REQUIRED"] } },
              select: { id: true },
            },
          },
        });
        if (!newTrip || newTrip.status !== "UNMATCHED" || newTrip.bookingMemberships.length > 0) {
          throw new AppError(
            "Trip is already reserved in another booking.",
            409,
            "TRIP_ALREADY_BOOKED",
          );
        }

        const q = params.updatedQuote;
        const nextQuoteVersion = booking.quoteVersion + 1;

        // Re-quote existing active members and require explicit renewed acceptance!
        for (const memberQuote of q.members) {
          const existing = booking.members.find(
            (m) => m.tripRequestId === memberQuote.tripRequestId,
          );
          if (existing) {
            await tx.rideBookingMember.update({
              where: { id: existing.id },
              data: {
                status:
                  existing.status === "ACCEPTED" ? "REACCEPTANCE_REQUIRED" : existing.status,
                dropOffOrder: memberQuote.dropOffOrder,
                generalArea: memberQuote.generalArea,
                estimatedWaitingMinutes: memberQuote.estimatedWaitingMinutes,
                additionalTravelMinutes: memberQuote.additionalTravelMinutes,
                baseAndPickupSharePaise: memberQuote.fareBreakdown.baseAndPickupSharePaise,
                sharedSegmentsPaise: memberQuote.fareBreakdown.sharedSegmentsPaise,
                exclusiveDetourPaise: memberQuote.fareBreakdown.exclusiveDetourPaise,
                tollSharePaise: memberQuote.fareBreakdown.tollSharePaise,
                totalFarePaise: memberQuote.fareBreakdown.totalFarePaise,
                soloFarePaise: memberQuote.fareBreakdown.soloFarePaise,
                savingsPaise: memberQuote.fareBreakdown.savingsPaise,
                savingsPercent: memberQuote.fareBreakdown.savingsPercent,
                fareBreakdownJson: memberQuote.fareBreakdown as unknown as Prisma.InputJsonValue,
                acceptedQuoteVersion: null,
                quoteLockedAt: null,
              },
            });
          } else {
            await tx.rideBookingMember.create({
              data: {
                rideBookingId: booking.id,
                tripRequestId: memberQuote.tripRequestId,
                passengerProfileId: memberQuote.passengerProfileId,
                status: "RESERVED",
                dropOffOrder: memberQuote.dropOffOrder,
                generalArea: memberQuote.generalArea,
                estimatedWaitingMinutes: memberQuote.estimatedWaitingMinutes,
                additionalTravelMinutes: memberQuote.additionalTravelMinutes,
                baseAndPickupSharePaise: memberQuote.fareBreakdown.baseAndPickupSharePaise,
                sharedSegmentsPaise: memberQuote.fareBreakdown.sharedSegmentsPaise,
                exclusiveDetourPaise: memberQuote.fareBreakdown.exclusiveDetourPaise,
                tollSharePaise: memberQuote.fareBreakdown.tollSharePaise,
                totalFarePaise: memberQuote.fareBreakdown.totalFarePaise,
                soloFarePaise: memberQuote.fareBreakdown.soloFarePaise,
                savingsPaise: memberQuote.fareBreakdown.savingsPaise,
                savingsPercent: memberQuote.fareBreakdown.savingsPercent,
                fareBreakdownJson: memberQuote.fareBreakdown as unknown as Prisma.InputJsonValue,
              },
            });
          }
        }

        await tx.rideBooking.update({
          where: { id: booking.id },
          data: {
            status: "AWAITING_ACCEPTANCE",
            departureMode:
              q.totalSeatsUsed >= q.maxSeats || q.totalLuggageUnits >= q.maxLuggageUnits
                ? "DEPART_IMMEDIATELY"
                : booking.departureMode,
            vehicleCategory: q.vehicleCategory,
            quoteVersion: nextQuoteVersion,
            manifestVersion: { increment: 1 },
            pickupTerminal: q.pickupTerminal,
            crossTerminal: q.crossTerminal,
            plannedPickupAt: q.plannedPickupAt,
            waitDeadlineAt: q.waitDeadlineAt,
            reservationExpiresAt: q.reservationExpiresAt,
            totalSeatsUsed: q.totalSeatsUsed,
            maxSeats: q.maxSeats,
            totalLuggageUnits: q.totalLuggageUnits,
            maxLuggageUnits: q.maxLuggageUnits,
            totalDistanceMeters: q.totalDistanceMeters,
            totalDurationSeconds: q.totalDurationSeconds,
            quotedGroupFarePaise: q.quotedGroupFarePaise,
            baseFarePaise: q.baseFarePaise,
            pickupChargePaise: q.pickupChargePaise,
            tollPaise: q.tollPaise,
            distanceChargePaise: q.distanceChargePaise,
            timeChargePaise: q.timeChargePaise,
            platformCommissionBps: q.platformCommissionBps,
            platformCommissionPaise: q.platformCommissionPaise,
            driverPayoutPaise: q.driverPayoutPaise,
          },
        });

        await tx.passengerTripRequest.update({
          where: { id: params.newTripId },
          data: { status: "MATCHED" },
        });

        return tx.rideBooking.findUniqueOrThrow({
          where: { id: booking.id },
          include: BOOKING_INCLUDE,
        });
      });

      return mapBookingToDto(updated, params.requestingPassengerProfileId);
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        throw new AppError(
          "Duplicate booking membership or active reservation detected.",
          409,
          "TRIP_ALREADY_BOOKED",
        );
      }
      throw error;
    }
  }

  public async cancelMember(params: {
    bookingId: string;
    passengerProfileId: string;
    reason?: string;
    recomputeRemaining?: (
      remainingTripIds: string[],
      tollPaise: number,
    ) => Promise<BookingQuoteInput | null>;
    now?: Date;
  }): Promise<RideBookingDto> {
    const updated = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id" FROM "RideBooking" WHERE "id" = ${params.bookingId} FOR UPDATE
      `;
      const booking = await tx.rideBooking.findUnique({
        where: { id: params.bookingId },
        include: { members: true },
      });
      if (!booking) {
        throw new AppError("Booking not found.", 404, "BOOKING_NOT_FOUND");
      }
      const member = booking.members.find(
        (m) => m.passengerProfileId === params.passengerProfileId,
      );
      if (!member) {
        throw new AppError("Booking not found.", 404, "BOOKING_NOT_FOUND");
      }
      if (!ACTIVE_RIDE_MEMBER_STATUSES.includes(member.status as RideMemberStatus)) {
        throw new AppError(`Reservation is already ${member.status}.`, 409, "MEMBER_NOT_ACTIVE");
      }
      if (
        booking.status === "IN_PROGRESS" ||
        booking.status === "COMPLETED" ||
        booking.status === "CANCELLED" ||
        booking.status === "EXPIRED"
      ) {
        throw new AppError(
          `Cannot cancel booking in status ${booking.status}.`,
          409,
          "INVALID_STATE_TRANSITION",
        );
      }
      const now = params.now ?? new Date();
      if (
        (booking.status === "AWAITING_ACCEPTANCE" || booking.status === "AWAITING_PAYMENT") &&
        booking.reservationExpiresAt <= now
      ) {
        throw new AppError("Seat reservation has expired.", 409, "RESERVATION_EXPIRED");
      }

      const leaveStatus =
        params.reason?.toLowerCase().includes("declined") ? "DECLINED" : "CANCELLED";
      await tx.rideBookingMember.update({
        where: { id: member.id },
        data: { status: leaveStatus, acceptedQuoteVersion: null, quoteLockedAt: null },
      });
      await tx.passengerTripRequest.updateMany({
        where: { id: member.tripRequestId, status: "MATCHED" },
        data: { status: "UNMATCHED" },
      });

      const remaining = booking.members.filter(
        (m) => m.id !== member.id && ACTIVE_RIDE_MEMBER_STATUSES.includes(m.status as RideMemberStatus),
      );

      // Re-quote remaining >=2 members (ALWAYS requiring renewed acceptance — never silently raising fare!)
      if (remaining.length >= 2 && params.recomputeRemaining) {
        const revised = await params.recomputeRemaining(
          remaining.map((m) => m.tripRequestId),
          booking.tollPaise,
        );
        if (revised) {
          const nextQuoteVersion = booking.quoteVersion + 1;
          for (const mQuote of revised.members) {
            const target = remaining.find((r) => r.tripRequestId === mQuote.tripRequestId);
            if (!target) continue;
            await tx.rideBookingMember.update({
              where: { id: target.id },
              data: {
                status: "REACCEPTANCE_REQUIRED",
                dropOffOrder: mQuote.dropOffOrder,
                generalArea: mQuote.generalArea,
                estimatedWaitingMinutes: mQuote.estimatedWaitingMinutes,
                additionalTravelMinutes: mQuote.additionalTravelMinutes,
                baseAndPickupSharePaise: mQuote.fareBreakdown.baseAndPickupSharePaise,
                sharedSegmentsPaise: mQuote.fareBreakdown.sharedSegmentsPaise,
                exclusiveDetourPaise: mQuote.fareBreakdown.exclusiveDetourPaise,
                tollSharePaise: mQuote.fareBreakdown.tollSharePaise,
                totalFarePaise: mQuote.fareBreakdown.totalFarePaise,
                soloFarePaise: mQuote.fareBreakdown.soloFarePaise,
                savingsPaise: mQuote.fareBreakdown.savingsPaise,
                savingsPercent: mQuote.fareBreakdown.savingsPercent,
                fareBreakdownJson: mQuote.fareBreakdown as unknown as Prisma.InputJsonValue,
                acceptedQuoteVersion: null,
                quoteLockedAt: null,
              },
            });
          }
          await tx.rideBooking.update({
            where: { id: booking.id },
            data: {
              status: "AWAITING_ACCEPTANCE",
              vehicleCategory: revised.vehicleCategory,
              quoteVersion: nextQuoteVersion,
              manifestVersion: { increment: 1 },
              totalSeatsUsed: revised.totalSeatsUsed,
              maxSeats: revised.maxSeats,
              totalLuggageUnits: revised.totalLuggageUnits,
              maxLuggageUnits: revised.maxLuggageUnits,
              totalDistanceMeters: revised.totalDistanceMeters,
              totalDurationSeconds: revised.totalDurationSeconds,
              quotedGroupFarePaise: revised.quotedGroupFarePaise,
              baseFarePaise: revised.baseFarePaise,
              pickupChargePaise: revised.pickupChargePaise,
              tollPaise: revised.tollPaise,
              distanceChargePaise: revised.distanceChargePaise,
              timeChargePaise: revised.timeChargePaise,
              platformCommissionBps: revised.platformCommissionBps,
              platformCommissionPaise: revised.platformCommissionPaise,
              driverPayoutPaise: revised.driverPayoutPaise,
              reservationExpiresAt: revised.reservationExpiresAt,
              cancellationReason: null,
            },
          });

          return tx.rideBooking.findUniqueOrThrow({
            where: { id: booking.id },
            include: BOOKING_INCLUDE,
          });
        }
      }

      // Incomplete group (<2 remaining or remaining group no longer saves money): cancel & release all!
      await tx.rideBooking.update({
        where: { id: booking.id },
        data: {
          status: "CANCELLED",
          cancellationReason:
            remaining.length < 2
              ? "Incomplete shared group after passenger cancellation/decline"
              : "Remaining passengers no longer qualify for shared savings after cancellation",
        },
      });
      if (remaining.length > 0) {
        await tx.rideBookingMember.updateMany({
          where: { id: { in: remaining.map((m) => m.id) } },
          data: { status: "CANCELLED", acceptedQuoteVersion: null, quoteLockedAt: null },
        });
        await tx.passengerTripRequest.updateMany({
          where: { id: { in: remaining.map((m) => m.tripRequestId) }, status: "MATCHED" },
          data: { status: "UNMATCHED" },
        });
      }

      return tx.rideBooking.findUniqueOrThrow({
        where: { id: booking.id },
        include: BOOKING_INCLUDE,
      });
    });

    return mapBookingToDto(updated, params.passengerProfileId);
  }

  public async updateDepartureMode(params: {
    bookingId: string;
    passengerProfileId: string;
    departureMode: DepartureMode;
    now?: Date;
  }): Promise<RideBookingDto> {
    const now = params.now ?? new Date();
    const updated = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id" FROM "RideBooking" WHERE "id" = ${params.bookingId} FOR UPDATE
      `;
      const booking = await tx.rideBooking.findUnique({
        where: { id: params.bookingId },
        include: { members: true },
      });
      if (!booking) {
        throw new AppError("Booking not found.", 404, "BOOKING_NOT_FOUND");
      }
      const member = booking.members.find(
        (m) => m.passengerProfileId === params.passengerProfileId,
      );
      if (!member) {
        throw new AppError("Booking not found.", 404, "BOOKING_NOT_FOUND");
      }
      if (!ACTIVE_RIDE_MEMBER_STATUSES.includes(member.status as RideMemberStatus)) {
        throw new AppError("Only active passengers can update departure mode.", 403, "FORBIDDEN");
      }
      if (booking.status !== "AWAITING_ACCEPTANCE" && booking.status !== "AWAITING_PAYMENT") {
        throw new AppError(
          `Departure mode cannot be changed in status ${booking.status}.`,
          409,
          "INVALID_STATE_TRANSITION",
        );
      }
      if (booking.reservationExpiresAt <= now) {
        throw new AppError("Seat reservation has expired.", 409, "RESERVATION_EXPIRED");
      }

      const active = booking.members.filter((m) =>
        ACTIVE_RIDE_MEMBER_STATUSES.includes(m.status as RideMemberStatus),
      );
      if (active.length < 2) {
        throw new AppError(
          "At least two active passengers are required for a shared ride.",
          409,
          "INVALID_STATE_TRANSITION",
        );
      }
      if (
        booking.totalSeatsUsed > booking.maxSeats ||
        booking.totalLuggageUnits > booking.maxLuggageUnits
      ) {
        throw new AppError(
          "Vehicle capacity is exceeded for this group.",
          409,
          "CAPACITY_EXCEEDED",
        );
      }
      if (
        params.departureMode === "WAIT_FOR_MORE" &&
        (booking.totalSeatsUsed >= booking.maxSeats ||
          booking.totalLuggageUnits >= booking.maxLuggageUnits)
      ) {
        throw new AppError(
          "All seats in this vehicle are already allocated.",
          409,
          "CAPACITY_FULL",
        );
      }

      const allAccepted = active.every(
        (m) => m.status === "ACCEPTED" && m.acceptedQuoteVersion === booking.quoteVersion,
      );
      const nextStatus =
        params.departureMode === "DEPART_IMMEDIATELY" &&
        allAccepted &&
        booking.status === "AWAITING_ACCEPTANCE"
          ? "CONFIRMED"
          : booking.status;

      await tx.rideBooking.update({
        where: { id: booking.id },
        data: { departureMode: params.departureMode, status: nextStatus },
      });

      return tx.rideBooking.findUniqueOrThrow({
        where: { id: booking.id },
        include: BOOKING_INCLUDE,
      });
    });

    return mapBookingToDto(updated, params.passengerProfileId);
  }

  public async transitionState(params: {
    bookingId: string;
    passengerProfileId: string;
    targetStatus: RideBookingStatus;
    reason?: string;
    now?: Date;
  }): Promise<RideBookingDto> {
    const updated = await this.prisma.$transaction(async (tx) => {
      const booking = await tx.rideBooking.findUnique({
        where: { id: params.bookingId },
        include: { members: true },
      });
      if (!booking) {
        throw new AppError("Booking not found.", 404, "BOOKING_NOT_FOUND");
      }
      if (!booking.members.some((m) => m.passengerProfileId === params.passengerProfileId)) {
        throw new AppError("Booking not found.", 404, "BOOKING_NOT_FOUND");
      }

      const currentStatus = booking.status as RideBookingStatus;
      if (!isValidRideTransition(currentStatus, params.targetStatus)) {
        throw new AppError(
          `Invalid ride state transition from ${currentStatus} to ${params.targetStatus}.`,
          409,
          "INVALID_STATE_TRANSITION",
        );
      }

      const active = booking.members.filter((m) =>
        ACTIVE_RIDE_MEMBER_STATUSES.includes(m.status as RideMemberStatus),
      );
      if (params.targetStatus === "CONFIRMED") {
        const allAccepted = active.every(
          (m) => m.status === "ACCEPTED" && m.acceptedQuoteVersion === booking.quoteVersion,
        );
        if (!allAccepted) {
          throw new AppError(
            "All active passengers must accept the current quote version before confirming.",
            409,
            "ACCEPTANCE_REQUIRED",
          );
        }
      }

      await tx.rideBooking.update({
        where: { id: booking.id },
        data: {
          status: params.targetStatus,
          ...(params.reason ? { cancellationReason: params.reason } : {}),
        },
      });

      if (params.targetStatus === "CANCELLED" || params.targetStatus === "EXPIRED") {
        if (active.length > 0) {
          await tx.rideBookingMember.updateMany({
            where: { id: { in: active.map((m) => m.id) } },
            data: { status: params.targetStatus === "EXPIRED" ? "EXPIRED" : "CANCELLED" },
          });
          await tx.passengerTripRequest.updateMany({
            where: { id: { in: active.map((m) => m.tripRequestId) }, status: "MATCHED" },
            data: { status: "UNMATCHED" },
          });
        }
      } else if (params.targetStatus === "COMPLETED") {
        await tx.passengerTripRequest.updateMany({
          where: { id: { in: active.map((m) => m.tripRequestId) } },
          data: { status: "COMPLETED" },
        });
      }

      return tx.rideBooking.findUniqueOrThrow({
        where: { id: booking.id },
        include: BOOKING_INCLUDE,
      });
    });

    return mapBookingToDto(updated, params.passengerProfileId);
  }

  public async expireStaleBookings(now: Date = new Date()): Promise<number> {
    return this.prisma.$transaction(async (tx) => {
      const stale = await tx.rideBooking.findMany({
        where: {
          status: { in: ["SEARCHING", "MATCHED", "AWAITING_ACCEPTANCE", "AWAITING_PAYMENT"] },
          reservationExpiresAt: { lt: now },
        },
        include: {
          members: {
            where: { status: { in: ["RESERVED", "ACCEPTED", "REACCEPTANCE_REQUIRED"] } },
          },
        },
      });
      if (stale.length === 0) return 0;

      const bookingIds = stale.map((b) => b.id);
      const memberIds = stale.flatMap((b) => b.members.map((m) => m.id));
      const tripIds = stale.flatMap((b) => b.members.map((m) => m.tripRequestId));

      await tx.rideBooking.updateMany({
        where: { id: { in: bookingIds } },
        data: { status: "EXPIRED", cancellationReason: "Seat reservation expired" },
      });
      if (memberIds.length > 0) {
        await tx.rideBookingMember.updateMany({
          where: { id: { in: memberIds } },
          data: { status: "EXPIRED", acceptedQuoteVersion: null, quoteLockedAt: null },
        });
      }
      if (tripIds.length > 0) {
        await tx.passengerTripRequest.updateMany({
          where: { id: { in: tripIds }, status: "MATCHED" },
          data: { status: "UNMATCHED" },
        });
      }

      return stale.length;
    });
  }
}

interface StoredInMemoryBooking {
  id: string;
  status: RideBookingStatus;
  departureMode: DepartureMode;
  airportCode: "BOM";
  pickupTerminal: "T1" | "T2";
  crossTerminal: boolean;
  vehicleCategory: VehicleCategory;
  quoteVersion: number;
  plannedPickupAt: Date;
  waitDeadlineAt: Date;
  reservationExpiresAt: Date;
  totalSeatsUsed: number;
  maxSeats: number;
  totalLuggageUnits: number;
  maxLuggageUnits: number;
  totalDistanceMeters: number;
  totalDurationSeconds: number;
  quotedGroupFarePaise: number;
  baseFarePaise: number;
  pickupChargePaise: number;
  tollPaise: number;
  distanceChargePaise: number;
  timeChargePaise: number;
  platformCommissionBps: number;
  platformCommissionPaise: number;
  driverPayoutPaise: number;
  assignedDriverProfileId?: string | null;
  manifestVersion?: number;
  safetyPreferences?: {
    womenOnlyPassengers: boolean;
    womanDriverRequired: boolean;
    noSoloLegRequired: boolean;
  };
  safetyPreferencesJson?: unknown;
  plannedDropoffSequence?: string[];
  cancellationReason: string | null;
  createdAt: Date;
  updatedAt: Date;
  members: Array<{
    id: string;
    tripRequestId: string;
    passengerProfileId: string;
    status: RideMemberStatus;
    dropOffOrder: number;
    generalArea: string;
    estimatedWaitingMinutes: number;
    additionalTravelMinutes: number;
    baseAndPickupSharePaise: number;
    sharedSegmentsPaise: number;
    exclusiveDetourPaise: number;
    tollSharePaise: number;
    totalFarePaise: number;
    soloFarePaise: number;
    savingsPaise: number;
    savingsPercent: number;
    fareBreakdownJson: PassengerFareBreakdownDto;
    acceptedQuoteVersion: number | null;
    quoteLockedAt: Date | null;
    boardingOtpCode?: string | null;
    boardedAt?: Date | null;
    droppedOffAt?: Date | null;
    preferredPaymentMethod?: PreferredPaymentMethod;
    paymentStatus?: MemberPaymentStatus;
    paymentDueAt?: Date | null;
    paidAt?: Date | null;
    cashMarkedPaidByPassengerAt?: Date | null;
    cashMarkedPaidByUserId?: string | null;
    cashConfirmedByDriverAt?: Date | null;
    cashConfirmedByUserId?: string | null;
    cashReceiptNumber?: string | null;
    cashReceiptSnapshotJson?: unknown;
    noShowAt?: Date | null;
    noShowMarkedByUserId?: string | null;
    unpaidReviewStatus?: string | null;
    unpaidReviewNotes?: string | null;
  }>;
}

/**
 * In-memory RideBookingsRepository strictly for deterministic unit/integration tests.
 */
export class InMemoryRideBookingsRepository implements RideBookingsRepository {
  public readonly bookings = new Map<string, StoredInMemoryBooking>();
  public verifiedCapacityOverride: VerifiedFleetCapacity | null = null;

  constructor(
    private readonly tripsRepo: InMemoryTripsRepository,
    private readonly authRepo: InMemoryAuthRepository,
  ) {}

  private hasActiveReservation(tripId: string): boolean {
    for (const b of this.bookings.values()) {
      if (
        b.members.some(
          (m) =>
            m.tripRequestId === tripId &&
            ACTIVE_RIDE_MEMBER_STATUSES.includes(m.status),
        )
      ) {
        return true;
      }
    }
    return false;
  }

  private hydrate(b: StoredInMemoryBooking): RawBookingWithMembers {
    return {
      ...b,
      members: b.members.map((m) => {
        const trip = this.tripsRepo.trips.get(m.tripRequestId);
        return {
          ...m,
          tripRequest: {
            terminalCode: trip?.terminalCode ?? "T2",
            seatCount: trip?.seatCount ?? 1,
            luggageCount: trip?.luggageCount ?? 0,
          },
        };
      }),
    };
  }

  public async getMaxVerifiedVehicleCapacity(): Promise<VerifiedFleetCapacity | null> {
    return this.verifiedCapacityOverride;
  }

  public async createBooking(input: CreateBookingRepoInput): Promise<RideBookingDto> {
    const tripIds = [...new Set(input.members.map((m) => m.tripRequestId))].sort();
    for (const id of tripIds) {
      const trip = this.tripsRepo.trips.get(id);
      if (!trip) throw new AppError("Trip not found.", 404, "TRIP_NOT_FOUND");
      if (trip.status !== "UNMATCHED" || this.hasActiveReservation(id)) {
        throw new AppError(
          "One or more trips already have an active booking reservation.",
          409,
          "TRIP_ALREADY_BOOKED",
        );
      }
      const profile = this.authRepo.passengers.get(trip.passengerProfileId);
      if (!profile || profile.verification.status !== "VERIFIED") {
        throw new AppError("All passengers must be VERIFIED.", 403, "PASSENGER_NOT_VERIFIED");
      }
      if (!trip.optInPooling) {
        throw new AppError("All passengers must opt in to shared pooling.", 409, "MATCH_INELIGIBLE");
      }
    }

    const now = new Date();
    const booking: StoredInMemoryBooking = {
      id: crypto.randomUUID(),
      status: "AWAITING_ACCEPTANCE",
      departureMode: input.departureMode,
      airportCode: input.airportCode,
      pickupTerminal: input.pickupTerminal,
      crossTerminal: input.crossTerminal,
      vehicleCategory: input.vehicleCategory,
      quoteVersion: 1,
      plannedPickupAt: input.plannedPickupAt,
      waitDeadlineAt: input.waitDeadlineAt,
      reservationExpiresAt: input.reservationExpiresAt,
      totalSeatsUsed: input.totalSeatsUsed,
      maxSeats: input.maxSeats,
      totalLuggageUnits: input.totalLuggageUnits,
      maxLuggageUnits: input.maxLuggageUnits,
      totalDistanceMeters: input.totalDistanceMeters,
      totalDurationSeconds: input.totalDurationSeconds,
      quotedGroupFarePaise: input.quotedGroupFarePaise,
      baseFarePaise: input.baseFarePaise,
      pickupChargePaise: input.pickupChargePaise,
      tollPaise: input.tollPaise,
      distanceChargePaise: input.distanceChargePaise,
      timeChargePaise: input.timeChargePaise,
      platformCommissionBps: input.platformCommissionBps,
      platformCommissionPaise: input.platformCommissionPaise,
      driverPayoutPaise: input.driverPayoutPaise,
      assignedDriverProfileId: null,
      manifestVersion: 1,
      safetyPreferences: input.safetyPreferences,
      safetyPreferencesJson: input.safetyPreferences,
      plannedDropoffSequence: input.plannedDropoffSequence,
      cancellationReason: null,
      createdAt: now,
      updatedAt: now,
      members: input.members.map((m) => ({
        id: crypto.randomUUID(),
        tripRequestId: m.tripRequestId,
        passengerProfileId: m.passengerProfileId,
        status: "RESERVED",
        dropOffOrder: m.dropOffOrder,
        generalArea: m.generalArea,
        estimatedWaitingMinutes: m.estimatedWaitingMinutes,
        additionalTravelMinutes: m.additionalTravelMinutes,
        baseAndPickupSharePaise: m.fareBreakdown.baseAndPickupSharePaise,
        sharedSegmentsPaise: m.fareBreakdown.sharedSegmentsPaise,
        exclusiveDetourPaise: m.fareBreakdown.exclusiveDetourPaise,
        tollSharePaise: m.fareBreakdown.tollSharePaise,
        totalFarePaise: m.fareBreakdown.totalFarePaise,
        soloFarePaise: m.fareBreakdown.soloFarePaise,
        savingsPaise: m.fareBreakdown.savingsPaise,
        savingsPercent: m.fareBreakdown.savingsPercent,
        fareBreakdownJson: m.fareBreakdown,
        acceptedQuoteVersion: null,
        quoteLockedAt: null,
        boardingOtpCode: null,
        boardedAt: null,
        droppedOffAt: null,
        preferredPaymentMethod:
          m.passengerProfileId === input.requestingPassengerProfileId
            ? input.preferredPaymentMethod ?? "UPI"
            : "UPI",
        paymentStatus: "NOT_YET_DUE",
        paymentDueAt: null,
        paidAt: null,
        cashMarkedPaidByPassengerAt: null,
        cashMarkedPaidByUserId: null,
        cashConfirmedByDriverAt: null,
        cashConfirmedByUserId: null,
        cashReceiptNumber: null,
        cashReceiptSnapshotJson: null,
        noShowAt: null,
        noShowMarkedByUserId: null,
        unpaidReviewStatus: null,
        unpaidReviewNotes: null,
      })),
    };

    this.bookings.set(booking.id, booking);
    for (const id of tripIds) {
      this.tripsRepo.trips.get(id)!.status = "MATCHED";
    }
    return mapBookingToDto(this.hydrate(booking), input.requestingPassengerProfileId);
  }

  public async listBookingsForPassenger(passengerProfileId: string): Promise<RideBookingDto[]> {
    return [...this.bookings.values()]
      .filter((b) => b.members.some((m) => m.passengerProfileId === passengerProfileId))
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .map((b) => mapBookingToDto(this.hydrate(b), passengerProfileId));
  }

  public async listOpenWaitingBookings(
    airportCode: "BOM",
    terminalCode: "T1" | "T2",
    allowCrossTerminal: boolean,
    now: Date = new Date(),
  ): Promise<RideBookingDto[]> {
    return [...this.bookings.values()]
      .filter(
        (b) =>
          b.airportCode === airportCode &&
          b.departureMode === "WAIT_FOR_MORE" &&
          (b.status === "AWAITING_ACCEPTANCE" || b.status === "AWAITING_PAYMENT") &&
          b.waitDeadlineAt > now &&
          b.reservationExpiresAt > now &&
          b.totalSeatsUsed < b.maxSeats &&
          (b.pickupTerminal === terminalCode || (allowCrossTerminal && b.crossTerminal)),
      )
      .map((b) => mapBookingToDto(this.hydrate(b), null));
  }

  public async findBookingSnapshot(bookingId: string): Promise<InternalBookingSnapshot | null> {
    const b = this.bookings.get(bookingId);
    if (!b) return null;
    const active = b.members.filter((m) => ACTIVE_RIDE_MEMBER_STATUSES.includes(m.status));
    return {
      id: b.id,
      status: b.status,
      departureMode: b.departureMode,
      airportCode: b.airportCode,
      pickupTerminal: b.pickupTerminal,
      crossTerminal: b.crossTerminal,
      vehicleCategory: b.vehicleCategory,
      quoteVersion: b.quoteVersion,
      tollPaise: b.tollPaise,
      waitDeadlineAt: b.waitDeadlineAt,
      reservationExpiresAt: b.reservationExpiresAt,
      activeMemberTripIds: active.map((m) => m.tripRequestId),
      activeMemberProfileIds: active.map((m) => m.passengerProfileId),
    };
  }

  public async respondToBooking(params: {
    bookingId: string;
    passengerProfileId: string;
    action: "ACCEPT" | "DECLINE";
    expectedQuoteVersion: number;
    preferredPaymentMethod?: PreferredPaymentMethod;
    recomputeOnDecline?: (
      remainingTripIds: string[],
      tollPaise: number,
    ) => Promise<BookingQuoteInput | null>;
    now?: Date;
  }): Promise<RideBookingDto> {
    const now = params.now ?? new Date();
    if (params.action === "DECLINE") {
      const b = this.bookings.get(params.bookingId);
      if (!b) throw new AppError("Booking not found.", 404, "BOOKING_NOT_FOUND");
      const member = b.members.find((m) => m.passengerProfileId === params.passengerProfileId);
      if (!member) throw new AppError("Booking not found.", 404, "BOOKING_NOT_FOUND");
      if (b.status !== "AWAITING_ACCEPTANCE" && b.status !== "AWAITING_PAYMENT") {
        throw new AppError(
          `Booking cannot be declined in status ${b.status}.`,
          409,
          "INVALID_STATE_TRANSITION",
        );
      }
      if (b.reservationExpiresAt <= now) {
        throw new AppError("Seat reservation has expired.", 409, "RESERVATION_EXPIRED");
      }
      if (params.expectedQuoteVersion !== b.quoteVersion) {
        throw new AppError(
          "Quote has been updated. Please review the latest quote version.",
          409,
          "QUOTE_VERSION_STALE",
        );
      }
      if (member.status !== "RESERVED" && member.status !== "REACCEPTANCE_REQUIRED") {
        throw new AppError(
          "Accepted quotes cannot be declined. Use Cancel Booking instead.",
          409,
          "INVALID_STATE_TRANSITION",
        );
      }

      return this.cancelMember({
        bookingId: params.bookingId,
        passengerProfileId: params.passengerProfileId,
        reason: "Passenger declined proposed shared ride",
        recomputeRemaining: params.recomputeOnDecline,
        now,
      });
    }

    const b = this.bookings.get(params.bookingId);
    if (!b) throw new AppError("Booking not found.", 404, "BOOKING_NOT_FOUND");
    const member = b.members.find((m) => m.passengerProfileId === params.passengerProfileId);
    if (!member) throw new AppError("Booking not found.", 404, "BOOKING_NOT_FOUND");
    if (!ACTIVE_RIDE_MEMBER_STATUSES.includes(member.status)) {
      throw new AppError(`Cannot accept a ${member.status} reservation.`, 409, "MEMBER_NOT_ACTIVE");
    }
    if (b.status !== "AWAITING_ACCEPTANCE" && b.status !== "AWAITING_PAYMENT") {
      throw new AppError(
        `Booking cannot be accepted in status ${b.status}.`,
        409,
        "INVALID_STATE_TRANSITION",
      );
    }
    if (b.reservationExpiresAt <= now) {
      throw new AppError("Seat reservation has expired.", 409, "RESERVATION_EXPIRED");
    }
    if (params.expectedQuoteVersion !== b.quoteVersion) {
      throw new AppError(
        "Quote has been updated. Please review and accept the latest quote version.",
        409,
        "QUOTE_VERSION_STALE",
      );
    }
    if (member.status === "ACCEPTED" && member.acceptedQuoteVersion === b.quoteVersion) {
      return mapBookingToDto(this.hydrate(b), params.passengerProfileId);
    }

    member.status = "ACCEPTED";
    member.acceptedQuoteVersion = b.quoteVersion;
    member.quoteLockedAt = now;
    if (params.preferredPaymentMethod) {
      member.preferredPaymentMethod = params.preferredPaymentMethod;
    }

    const active = b.members.filter((m) => ACTIVE_RIDE_MEMBER_STATUSES.includes(m.status));
    const allAccepted = active.every(
      (m) => m.status === "ACCEPTED" && m.acceptedQuoteVersion === b.quoteVersion,
    );
    if (
      allAccepted &&
      b.status === "AWAITING_ACCEPTANCE" &&
      (b.departureMode === "DEPART_IMMEDIATELY" ||
        b.totalSeatsUsed >= b.maxSeats ||
        now >= b.waitDeadlineAt)
    ) {
      b.status = "CONFIRMED";
    }
    b.updatedAt = now;
    return mapBookingToDto(this.hydrate(b), params.passengerProfileId);
  }

  public async updateMemberPaymentPreference(params: {
    bookingId: string;
    passengerProfileId: string;
    preferredPaymentMethod: PreferredPaymentMethod;
    now?: Date;
  }): Promise<RideBookingDto> {
    const b = this.bookings.get(params.bookingId);
    if (!b) throw new AppError("Booking not found.", 404, "BOOKING_NOT_FOUND");
    if (b.status === "CANCELLED" || b.status === "EXPIRED") {
      throw new AppError(
        `Payment method cannot be changed for a ${b.status} booking.`,
        409,
        "INVALID_STATE_TRANSITION",
      );
    }
    const member = b.members.find((m) => m.passengerProfileId === params.passengerProfileId);
    if (!member) throw new AppError("Booking not found.", 404, "BOOKING_NOT_FOUND");
    const status = member.paymentStatus ?? "NOT_YET_DUE";
    if (
      status === "PAID_UPI" ||
      status === "PAID_CASH" ||
      status === "REFUNDED" ||
      status === "WAIVED" ||
      status === "DISPUTED"
    ) {
      throw new AppError(
        `Payment method cannot be changed once status is ${status}.`,
        409,
        "PAYMENT_ALREADY_COMPLETED",
      );
    }
    member.preferredPaymentMethod = params.preferredPaymentMethod;
    if (params.preferredPaymentMethod === "UPI" && status === "AWAITING_CASH_CONFIRMATION") {
      member.paymentStatus = "AWAITING_PAYMENT";
      member.cashMarkedPaidByPassengerAt = null;
      member.cashMarkedPaidByUserId = null;
    }
    b.updatedAt = params.now ?? new Date();
    return mapBookingToDto(this.hydrate(b), params.passengerProfileId);
  }

  public async addMemberToWaitingBooking(params: {
    bookingId: string;
    requestingPassengerProfileId: string;
    newTripId: string;
    updatedQuote: BookingQuoteInput;
    now?: Date;
  }): Promise<RideBookingDto> {
    const now = params.now ?? new Date();
    const b = this.bookings.get(params.bookingId);
    if (!b) throw new AppError("Booking not found.", 404, "BOOKING_NOT_FOUND");
    if (
      b.departureMode !== "WAIT_FOR_MORE" ||
      (b.status !== "AWAITING_ACCEPTANCE" && b.status !== "AWAITING_PAYMENT")
    ) {
      throw new AppError("Booking is not open for additional passengers.", 409, "BOOKING_NOT_OPEN");
    }
    if (b.waitDeadlineAt <= now || b.reservationExpiresAt <= now) {
      throw new AppError("Booking waiting window has expired.", 409, "RESERVATION_EXPIRED");
    }
    if (b.totalSeatsUsed >= b.maxSeats || b.totalLuggageUnits >= b.maxLuggageUnits) {
      throw new AppError(
        "All seats or luggage capacity in this vehicle are already allocated.",
        409,
        "BOOKING_NOT_OPEN",
      );
    }
    if (b.members.some((m) => m.passengerProfileId === params.requestingPassengerProfileId)) {
      throw new AppError("Passenger is already part of this booking.", 409, "DUPLICATE_MEMBER");
    }
    const newTrip = this.tripsRepo.trips.get(params.newTripId);
    if (!newTrip || newTrip.status !== "UNMATCHED" || this.hasActiveReservation(params.newTripId)) {
      throw new AppError("Trip is already reserved in another booking.", 409, "TRIP_ALREADY_BOOKED");
    }

    const q = params.updatedQuote;
    b.quoteVersion += 1;
    b.manifestVersion = (b.manifestVersion ?? 1) + 1;
    b.status = "AWAITING_ACCEPTANCE";
    if (q.totalSeatsUsed >= q.maxSeats || q.totalLuggageUnits >= q.maxLuggageUnits) {
      b.departureMode = "DEPART_IMMEDIATELY";
    }
    b.vehicleCategory = q.vehicleCategory;
    b.pickupTerminal = q.pickupTerminal;
    b.crossTerminal = q.crossTerminal;
    b.plannedPickupAt = q.plannedPickupAt;
    b.waitDeadlineAt = q.waitDeadlineAt;
    b.reservationExpiresAt = q.reservationExpiresAt;
    b.totalSeatsUsed = q.totalSeatsUsed;
    b.maxSeats = q.maxSeats;
    b.totalLuggageUnits = q.totalLuggageUnits;
    b.maxLuggageUnits = q.maxLuggageUnits;
    b.totalDistanceMeters = q.totalDistanceMeters;
    b.totalDurationSeconds = q.totalDurationSeconds;
    b.quotedGroupFarePaise = q.quotedGroupFarePaise;
    b.baseFarePaise = q.baseFarePaise;
    b.pickupChargePaise = q.pickupChargePaise;
    b.tollPaise = q.tollPaise;
    b.distanceChargePaise = q.distanceChargePaise;
    b.timeChargePaise = q.timeChargePaise;
    b.platformCommissionBps = q.platformCommissionBps;
    b.platformCommissionPaise = q.platformCommissionPaise;
    b.driverPayoutPaise = q.driverPayoutPaise;
    b.updatedAt = now;

    for (const mq of q.members) {
      const existing = b.members.find((m) => m.tripRequestId === mq.tripRequestId);
      if (existing) {
        existing.status = existing.status === "ACCEPTED" ? "REACCEPTANCE_REQUIRED" : existing.status;
        existing.dropOffOrder = mq.dropOffOrder;
        existing.generalArea = mq.generalArea;
        existing.estimatedWaitingMinutes = mq.estimatedWaitingMinutes;
        existing.additionalTravelMinutes = mq.additionalTravelMinutes;
        existing.baseAndPickupSharePaise = mq.fareBreakdown.baseAndPickupSharePaise;
        existing.sharedSegmentsPaise = mq.fareBreakdown.sharedSegmentsPaise;
        existing.exclusiveDetourPaise = mq.fareBreakdown.exclusiveDetourPaise;
        existing.tollSharePaise = mq.fareBreakdown.tollSharePaise;
        existing.totalFarePaise = mq.fareBreakdown.totalFarePaise;
        existing.soloFarePaise = mq.fareBreakdown.soloFarePaise;
        existing.savingsPaise = mq.fareBreakdown.savingsPaise;
        existing.savingsPercent = mq.fareBreakdown.savingsPercent;
        existing.fareBreakdownJson = mq.fareBreakdown;
        existing.acceptedQuoteVersion = null;
        existing.quoteLockedAt = null;
      } else {
        b.members.push({
          id: crypto.randomUUID(),
          tripRequestId: mq.tripRequestId,
          passengerProfileId: mq.passengerProfileId,
          status: "RESERVED",
          dropOffOrder: mq.dropOffOrder,
          generalArea: mq.generalArea,
          estimatedWaitingMinutes: mq.estimatedWaitingMinutes,
          additionalTravelMinutes: mq.additionalTravelMinutes,
          baseAndPickupSharePaise: mq.fareBreakdown.baseAndPickupSharePaise,
          sharedSegmentsPaise: mq.fareBreakdown.sharedSegmentsPaise,
          exclusiveDetourPaise: mq.fareBreakdown.exclusiveDetourPaise,
          tollSharePaise: mq.fareBreakdown.tollSharePaise,
          totalFarePaise: mq.fareBreakdown.totalFarePaise,
          soloFarePaise: mq.fareBreakdown.soloFarePaise,
          savingsPaise: mq.fareBreakdown.savingsPaise,
          savingsPercent: mq.fareBreakdown.savingsPercent,
          fareBreakdownJson: mq.fareBreakdown,
          acceptedQuoteVersion: null,
          quoteLockedAt: null,
        });
      }
    }

    newTrip.status = "MATCHED";
    return mapBookingToDto(this.hydrate(b), params.requestingPassengerProfileId);
  }

  public async cancelMember(params: {
    bookingId: string;
    passengerProfileId: string;
    reason?: string;
    recomputeRemaining?: (
      remainingTripIds: string[],
      tollPaise: number,
    ) => Promise<BookingQuoteInput | null>;
    now?: Date;
  }): Promise<RideBookingDto> {
    const b = this.bookings.get(params.bookingId);
    if (!b) throw new AppError("Booking not found.", 404, "BOOKING_NOT_FOUND");
    const member = b.members.find((m) => m.passengerProfileId === params.passengerProfileId);
    if (!member) throw new AppError("Booking not found.", 404, "BOOKING_NOT_FOUND");
    if (!ACTIVE_RIDE_MEMBER_STATUSES.includes(member.status)) {
      throw new AppError(`Reservation is already ${member.status}.`, 409, "MEMBER_NOT_ACTIVE");
    }
    if (
      b.status === "IN_PROGRESS" ||
      b.status === "COMPLETED" ||
      b.status === "CANCELLED" ||
      b.status === "EXPIRED"
    ) {
      throw new AppError(
        `Cannot cancel booking in status ${b.status}.`,
        409,
        "INVALID_STATE_TRANSITION",
      );
    }
    const now = params.now ?? new Date();
    if (
      (b.status === "AWAITING_ACCEPTANCE" || b.status === "AWAITING_PAYMENT") &&
      b.reservationExpiresAt <= now
    ) {
      throw new AppError("Seat reservation has expired.", 409, "RESERVATION_EXPIRED");
    }

    member.status = params.reason?.toLowerCase().includes("declined") ? "DECLINED" : "CANCELLED";
    member.acceptedQuoteVersion = null;
    member.quoteLockedAt = null;
    const memberTrip = this.tripsRepo.trips.get(member.tripRequestId);
    if (memberTrip && memberTrip.status === "MATCHED") {
      memberTrip.status = "UNMATCHED";
    }

    const remaining = b.members.filter(
      (m) => m.id !== member.id && ACTIVE_RIDE_MEMBER_STATUSES.includes(m.status),
    );

    if (remaining.length >= 2 && params.recomputeRemaining) {
      const revised = await params.recomputeRemaining(
        remaining.map((m) => m.tripRequestId),
        b.tollPaise,
      );
      if (revised) {
        b.quoteVersion += 1;
        b.manifestVersion = (b.manifestVersion ?? 1) + 1;
        b.status = "AWAITING_ACCEPTANCE";
        b.vehicleCategory = revised.vehicleCategory;
        b.totalSeatsUsed = revised.totalSeatsUsed;
        b.maxSeats = revised.maxSeats;
        b.totalLuggageUnits = revised.totalLuggageUnits;
        b.maxLuggageUnits = revised.maxLuggageUnits;
        b.totalDistanceMeters = revised.totalDistanceMeters;
        b.totalDurationSeconds = revised.totalDurationSeconds;
        b.quotedGroupFarePaise = revised.quotedGroupFarePaise;
        b.baseFarePaise = revised.baseFarePaise;
        b.pickupChargePaise = revised.pickupChargePaise;
        b.tollPaise = revised.tollPaise;
        b.distanceChargePaise = revised.distanceChargePaise;
        b.timeChargePaise = revised.timeChargePaise;
        b.platformCommissionBps = revised.platformCommissionBps;
        b.platformCommissionPaise = revised.platformCommissionPaise;
        b.driverPayoutPaise = revised.driverPayoutPaise;
        b.reservationExpiresAt = revised.reservationExpiresAt;
        b.cancellationReason = null;

        for (const mq of revised.members) {
          const target = remaining.find((r) => r.tripRequestId === mq.tripRequestId);
          if (!target) continue;
          target.status = "REACCEPTANCE_REQUIRED";
          target.dropOffOrder = mq.dropOffOrder;
          target.generalArea = mq.generalArea;
          target.estimatedWaitingMinutes = mq.estimatedWaitingMinutes;
          target.additionalTravelMinutes = mq.additionalTravelMinutes;
          target.baseAndPickupSharePaise = mq.fareBreakdown.baseAndPickupSharePaise;
          target.sharedSegmentsPaise = mq.fareBreakdown.sharedSegmentsPaise;
          target.exclusiveDetourPaise = mq.fareBreakdown.exclusiveDetourPaise;
          target.tollSharePaise = mq.fareBreakdown.tollSharePaise;
          target.totalFarePaise = mq.fareBreakdown.totalFarePaise;
          target.soloFarePaise = mq.fareBreakdown.soloFarePaise;
          target.savingsPaise = mq.fareBreakdown.savingsPaise;
          target.savingsPercent = mq.fareBreakdown.savingsPercent;
          target.fareBreakdownJson = mq.fareBreakdown;
          target.acceptedQuoteVersion = null;
          target.quoteLockedAt = null;
        }
        return mapBookingToDto(this.hydrate(b), params.passengerProfileId);
      }
    }

    b.status = "CANCELLED";
    b.cancellationReason =
      remaining.length < 2
        ? "Incomplete shared group after passenger cancellation/decline"
        : "Remaining passengers no longer qualify for shared savings after cancellation";
    for (const r of remaining) {
      r.status = "CANCELLED";
      r.acceptedQuoteVersion = null;
      r.quoteLockedAt = null;
      const rTrip = this.tripsRepo.trips.get(r.tripRequestId);
      if (rTrip && rTrip.status === "MATCHED") {
        rTrip.status = "UNMATCHED";
      }
    }
    return mapBookingToDto(this.hydrate(b), params.passengerProfileId);
  }

  public async updateDepartureMode(params: {
    bookingId: string;
    passengerProfileId: string;
    departureMode: DepartureMode;
    now?: Date;
  }): Promise<RideBookingDto> {
    const now = params.now ?? new Date();
    const b = this.bookings.get(params.bookingId);
    if (!b) throw new AppError("Booking not found.", 404, "BOOKING_NOT_FOUND");
    const member = b.members.find((m) => m.passengerProfileId === params.passengerProfileId);
    if (!member) throw new AppError("Booking not found.", 404, "BOOKING_NOT_FOUND");
    if (!ACTIVE_RIDE_MEMBER_STATUSES.includes(member.status)) {
      throw new AppError("Only active passengers can update departure mode.", 403, "FORBIDDEN");
    }
    if (b.status !== "AWAITING_ACCEPTANCE" && b.status !== "AWAITING_PAYMENT") {
      throw new AppError(
        `Departure mode cannot be changed in status ${b.status}.`,
        409,
        "INVALID_STATE_TRANSITION",
      );
    }
    if (b.reservationExpiresAt <= now) {
      throw new AppError("Seat reservation has expired.", 409, "RESERVATION_EXPIRED");
    }
    const active = b.members.filter((m) => ACTIVE_RIDE_MEMBER_STATUSES.includes(m.status));
    if (active.length < 2) {
      throw new AppError(
        "At least two active passengers are required for a shared ride.",
        409,
        "INVALID_STATE_TRANSITION",
      );
    }
    if (b.totalSeatsUsed > b.maxSeats || b.totalLuggageUnits > b.maxLuggageUnits) {
      throw new AppError("Vehicle capacity is exceeded for this group.", 409, "CAPACITY_EXCEEDED");
    }
    if (
      params.departureMode === "WAIT_FOR_MORE" &&
      (b.totalSeatsUsed >= b.maxSeats || b.totalLuggageUnits >= b.maxLuggageUnits)
    ) {
      throw new AppError(
        "All seats in this vehicle are already allocated.",
        409,
        "CAPACITY_FULL",
      );
    }
    b.departureMode = params.departureMode;
    const allAccepted = active.every(
      (m) => m.status === "ACCEPTED" && m.acceptedQuoteVersion === b.quoteVersion,
    );
    if (params.departureMode === "DEPART_IMMEDIATELY" && allAccepted && b.status === "AWAITING_ACCEPTANCE") {
      b.status = "CONFIRMED";
    }
    b.updatedAt = now;
    return mapBookingToDto(this.hydrate(b), params.passengerProfileId);
  }

  public async transitionState(params: {
    bookingId: string;
    passengerProfileId: string;
    targetStatus: RideBookingStatus;
    reason?: string;
    now?: Date;
  }): Promise<RideBookingDto> {
    const b = this.bookings.get(params.bookingId);
    if (!b) throw new AppError("Booking not found.", 404, "BOOKING_NOT_FOUND");
    if (!b.members.some((m) => m.passengerProfileId === params.passengerProfileId)) {
      throw new AppError("Booking not found.", 404, "BOOKING_NOT_FOUND");
    }
    if (!isValidRideTransition(b.status, params.targetStatus)) {
      throw new AppError(
        `Invalid ride state transition from ${b.status} to ${params.targetStatus}.`,
        409,
        "INVALID_STATE_TRANSITION",
      );
    }
    const active = b.members.filter((m) => ACTIVE_RIDE_MEMBER_STATUSES.includes(m.status));
    if (params.targetStatus === "CONFIRMED") {
      const allAccepted = active.every(
        (m) => m.status === "ACCEPTED" && m.acceptedQuoteVersion === b.quoteVersion,
      );
      if (!allAccepted) {
        throw new AppError(
          "All active passengers must accept the current quote version before confirming.",
          409,
          "ACCEPTANCE_REQUIRED",
        );
      }
    }

    b.status = params.targetStatus;
    if (params.reason) b.cancellationReason = params.reason;
    if (params.targetStatus === "CANCELLED" || params.targetStatus === "EXPIRED") {
      for (const m of active) {
        m.status = params.targetStatus === "EXPIRED" ? "EXPIRED" : "CANCELLED";
        const t = this.tripsRepo.trips.get(m.tripRequestId);
        if (t && t.status === "MATCHED") t.status = "UNMATCHED";
      }
    } else if (params.targetStatus === "COMPLETED") {
      for (const m of active) {
        const t = this.tripsRepo.trips.get(m.tripRequestId);
        if (t) t.status = "COMPLETED";
      }
    }
    b.updatedAt = params.now ?? new Date();
    return mapBookingToDto(this.hydrate(b), params.passengerProfileId);
  }

  public async expireStaleBookings(now: Date = new Date()): Promise<number> {
    let count = 0;
    for (const b of this.bookings.values()) {
      if (
        (b.status === "SEARCHING" ||
          b.status === "MATCHED" ||
          b.status === "AWAITING_ACCEPTANCE" ||
          b.status === "AWAITING_PAYMENT") &&
        b.reservationExpiresAt < now
      ) {
        b.status = "EXPIRED";
        b.cancellationReason = "Seat reservation expired";
        for (const m of b.members) {
          if (ACTIVE_RIDE_MEMBER_STATUSES.includes(m.status)) {
            m.status = "EXPIRED";
            m.acceptedQuoteVersion = null;
            m.quoteLockedAt = null;
            const t = this.tripsRepo.trips.get(m.tripRequestId);
            if (t && t.status === "MATCHED") t.status = "UNMATCHED";
          }
        }
        count += 1;
      }
    }
    return count;
  }
}
