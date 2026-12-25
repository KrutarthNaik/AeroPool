import crypto from "node:crypto";
import {
  AEROSHIELD_CODE_OF_CONDUCT_VERSION,
  maskFirstName,
  normalizeSafetyPreference,
  VEHICLE_SPECS,
  type GenderEligibilityStatus,
  type LuggageSize,
  type MatchGroupDto,
  type MatchGroupStatus,
  type MatchMemberStatus,
  type MatchPassengerSummaryDto,
  type MatchScoreBreakdownDto,
  type MatchStopDto,
  type MatchingPreference,
  type SafetyPoolingPreference,
  type TripRequestStatus,
  type VehicleCategory,
  type VerificationStatus,
} from "@aeropool/shared";
import type { Prisma, PrismaClient } from "@prisma/client";
import { AppError } from "../../shared/errors/app-error.js";
import type { AeroShieldRepository } from "../aeroshield/aeroshield.repository.js";
import type { InMemoryAuthRepository } from "../auth/auth.repository.js";
import type { InMemoryTripsRepository } from "../trips/trips.repository.js";

export interface EligibleMatchingTrip {
  id: string;
  passengerProfileId: string;
  status: TripRequestStatus;
  airportCode: "BOM";
  terminalCode: "T1" | "T2";
  flightNumber: string;
  arrivalDate: string;
  flightStatus: string;
  estimatedArrivalAt: Date;
  pickupWindowStart: Date;
  pickupWindowEnd: Date;
  maxWaitingMinutes: number;
  maxAdditionalTravelMinutes: number;
  destinationAddress: string;
  destinationLatitude: number;
  destinationLongitude: number;
  routeDistanceMeters: number;
  routeDurationSeconds: number;
  seatCount: number;
  luggageCount: number;
  luggageSize: LuggageSize;
  matchingPreference: MatchingPreference;
  optInPooling: boolean;
  womenOnlyPreference?: boolean;
  safetyPreference?: SafetyPoolingPreference;
  noSoloLegPreference?: boolean;
  allowCrossTerminal: boolean;
  maxCoPassengers: number;
  verificationStatus: VerificationStatus;
  userIsActive: boolean;
  userId?: string;
  fullName?: string | null;
  completedJourneyCount?: number;
  codeOfConductAccepted?: boolean;
  genderEligibilityStatus?: GenderEligibilityStatus;
  verifiedAdultCompanionCount?: number;
}

export interface AllocateMatchMemberInput {
  tripRequestId: string;
  passengerProfileId: string;
  dropOffOrder: number;
  generalArea: string;
  estimatedWaitingMinutes: number;
  additionalTravelMinutes: number;
  soloFareInr: number;
  sharedFareInr: number;
  estimatedSavingsInr: number;
  savingsPercent: number;
  estimatedDropoffAt: Date;
  legDistanceMeters: number;
  legDurationSeconds: number;
}

export interface AllocateMatchGroupInput {
  airportCode: "BOM";
  pickupTerminal: "T1" | "T2";
  crossTerminal: boolean;
  vehicleCategory: VehicleCategory;
  plannedPickupAt: Date;
  expiresAt: Date;
  totalDistanceMeters: number;
  totalDurationSeconds: number;
  totalFareInr: number;
  matchScore: number;
  scoreBreakdown: MatchScoreBreakdownDto;
  totalSeatsUsed: number;
  totalLuggageUnits: number;
  members: AllocateMatchMemberInput[];
  requestingPassengerProfileId: string;
}

export interface ActiveMatchInfo {
  matchGroupId: string;
  plannedPickupAt: Date;
  expiresAt: Date;
  maxGroupWaitingMinutes: number;
  otherMembersCount: number;
}

export interface MatchingRepository {
  findTripWithVerification(
    tripId: string,
    passengerProfileId: string,
  ): Promise<EligibleMatchingTrip | null>;
  findEligibleCandidates(
    requester: EligibleMatchingTrip,
    options: { radiusMeters: number; maxCandidates: number },
  ): Promise<EligibleMatchingTrip[]>;
  findTripsByIdsWithVerification(tripIds: string[]): Promise<EligibleMatchingTrip[]>;
  allocateMatchGroup(input: AllocateMatchGroupInput): Promise<MatchGroupDto>;
  listMatchGroupsForPassenger(passengerProfileId: string): Promise<MatchGroupDto[]>;
  cancelMembership(
    matchGroupId: string,
    passengerProfileId: string,
    reason?: string,
  ): Promise<MatchGroupDto>;
  handleTripCancelled(tripId: string, passengerProfileId: string): Promise<void>;
  expireStaleMatchGroups(now?: Date): Promise<number>;
  findActiveMatchForTrip(tripId: string): Promise<ActiveMatchInfo | null>;
  listBlockedUserIdsForUser?(userId: string): Promise<Set<string>>;
}

function haversineMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371_000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function isUniqueConstraintError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: string }).code === "P2002"
  );
}

interface RawMatchGroupWithMembers {
  id: string;
  status: string;
  airportCode: string;
  pickupTerminal: string;
  crossTerminal: boolean;
  vehicleCategory: string;
  plannedPickupAt: Date;
  expiresAt: Date;
  totalDistanceMeters: number;
  totalDurationSeconds: number;
  totalFareInr: number;
  matchScore: number;
  scoreBreakdownJson: unknown;
  totalSeatsUsed: number;
  totalLuggageUnits: number;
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
    soloFareInr: number;
    sharedFareInr: number;
    estimatedSavingsInr: number;
    savingsPercent: number;
    estimatedDropoffAt: Date;
    legDistanceMeters: number;
    legDurationSeconds: number;
    tripRequest: {
      terminalCode: string;
      flightNumber: string;
      arrivalDate: string;
      seatCount: number;
      luggageCount: number;
      luggageSize: string;
      matchingPreference: string;
    };
  }>;
}

function mapGroupToDto(
  group: RawMatchGroupWithMembers,
  viewerProfileId: string,
): MatchGroupDto {
  const sortedMembers = [...group.members].sort((a, b) => a.dropOffOrder - b.dropOffOrder);
  const viewerMember = sortedMembers.find((m) => m.passengerProfileId === viewerProfileId);
  if (!viewerMember) {
    throw new AppError("Match group not found.", 404, "MATCH_NOT_FOUND");
  }

  const viewerFlightKey = `${viewerMember.tripRequest.flightNumber}:${viewerMember.tripRequest.arrivalDate}`;

  const passengers: MatchPassengerSummaryDto[] = sortedMembers.map((m) => {
    const memberFlightKey = `${m.tripRequest.flightNumber}:${m.tripRequest.arrivalDate}`;
      return {
      isCurrentUser: m.passengerProfileId === viewerProfileId,
      maskedFirstName: maskFirstName(null),
      verificationStatus: "VERIFIED",
      terminalCode: m.tripRequest.terminalCode as "T1" | "T2",
      flightBand: memberFlightKey === viewerFlightKey ? "SAME_FLIGHT" : "DIFFERENT_FLIGHT",
      seatCount: m.tripRequest.seatCount,
      luggageCount: m.tripRequest.luggageCount,
      luggageSize: m.tripRequest.luggageSize as LuggageSize,
      generalArea: m.generalArea,
      estimatedWaitingMinutes: m.estimatedWaitingMinutes,
      additionalTravelMinutes: m.additionalTravelMinutes,
      soloFareInr: m.soloFareInr,
      sharedFareInr: m.sharedFareInr,
      estimatedSavingsInr: m.estimatedSavingsInr,
      savingsPercent: m.savingsPercent,
      dropOffOrder: m.dropOffOrder,
      matchingPreference: m.tripRequest.matchingPreference as MatchingPreference,
    };
  });

  const stops: MatchStopDto[] = sortedMembers.map((m) => ({
    sequenceOrder: m.dropOffOrder,
    generalArea: m.generalArea,
    isCurrentUser: m.passengerProfileId === viewerProfileId,
    estimatedDropoffAt: m.estimatedDropoffAt.toISOString(),
    legDurationSeconds: m.legDurationSeconds,
    legDistanceMeters: m.legDistanceMeters,
  }));

  const currentUserSummary = passengers.find((p) => p.isCurrentUser) ?? passengers[0]!;
  const vehicleCategory = group.vehicleCategory as VehicleCategory;
  const generalAreas = [...new Set(sortedMembers.map((m) => m.generalArea))];

  return {
    id: group.id,
    status: group.status as MatchGroupStatus,
    airportCode: "BOM",
    pickupTerminal: group.pickupTerminal as "T1" | "T2",
    crossTerminal: group.crossTerminal,
    vehicleCategory,
    vehicleLabel: VEHICLE_SPECS[vehicleCategory].label,
    plannedPickupAt: group.plannedPickupAt.toISOString(),
    expiresAt: group.expiresAt.toISOString(),
    totalDistanceMeters: group.totalDistanceMeters,
    totalDurationSeconds: group.totalDurationSeconds,
    totalFareInr: group.totalFareInr,
    matchScore: group.matchScore,
    scoreBreakdown: group.scoreBreakdownJson as MatchScoreBreakdownDto,
    totalSeatsUsed: group.totalSeatsUsed,
    totalLuggageUnits: group.totalLuggageUnits,
    compatiblePassengerCount: Math.max(0, sortedMembers.length - 1),
    generalAreas,
    stops,
    passengers,
    currentUserTripId: viewerMember.tripRequestId,
    currentUserMemberStatus: viewerMember.status as MatchMemberStatus,
    currentUserSummary,
    createdAt: group.createdAt.toISOString(),
    updatedAt: group.updatedAt.toISOString(),
  };
}

function mapPrismaTrip(row: {
  id: string;
  passengerProfileId: string;
  status: string;
  airportCode: string;
  terminalCode: string;
  flightNumber: string;
  arrivalDate: string;
  flightStatus: string;
  estimatedArrivalAt: Date;
  pickupWindowStart: Date;
  pickupWindowEnd: Date;
  maxWaitingMinutes: number;
  maxAdditionalTravelMinutes: number;
  destinationAddress: string;
  destinationLatitude: number;
  destinationLongitude: number;
  routeDistanceMeters: number;
  routeDurationSeconds: number;
  seatCount: number;
  luggageCount: number;
  luggageSize: string;
  matchingPreference: string;
  optInPooling: boolean;
  womenOnlyPreference?: boolean;
  safetyPreference?: string;
  noSoloLegPreference?: boolean;
  allowCrossTerminal: boolean;
  maxCoPassengers: number;
  companions?: Array<{ id: string }>;
  passengerProfile: {
    userId?: string;
    user: {
      id?: string;
      fullName?: string | null;
      isActive: boolean;
      codeOfConductVersion?: string | null;
      genderEligibilityStatus?: string;
    };
    verification: { status: string } | null;
    bookingMemberships?: Array<{ id: string }>;
  };
}): EligibleMatchingTrip {
  const effSafetyPref = normalizeSafetyPreference(
    row.safetyPreference as SafetyPoolingPreference | undefined,
    row.womenOnlyPreference,
  );
  return {
    id: row.id,
    passengerProfileId: row.passengerProfileId,
    status: row.status as TripRequestStatus,
    airportCode: row.airportCode as "BOM",
    terminalCode: row.terminalCode as "T1" | "T2",
    flightNumber: row.flightNumber,
    arrivalDate: row.arrivalDate,
    flightStatus: row.flightStatus,
    estimatedArrivalAt: row.estimatedArrivalAt,
    pickupWindowStart: row.pickupWindowStart,
    pickupWindowEnd: row.pickupWindowEnd,
    maxWaitingMinutes: row.maxWaitingMinutes,
    maxAdditionalTravelMinutes: row.maxAdditionalTravelMinutes,
    destinationAddress: row.destinationAddress,
    destinationLatitude: row.destinationLatitude,
    destinationLongitude: row.destinationLongitude,
    routeDistanceMeters: row.routeDistanceMeters,
    routeDurationSeconds: row.routeDurationSeconds,
    seatCount: row.seatCount,
    luggageCount: row.luggageCount,
    luggageSize: row.luggageSize as LuggageSize,
    matchingPreference: row.matchingPreference as MatchingPreference,
    optInPooling: row.optInPooling,
    womenOnlyPreference: Boolean(row.womenOnlyPreference || effSafetyPref === "WOMEN_ONLY_PASSENGERS" || effSafetyPref === "WOMEN_ONLY_AND_WOMAN_DRIVER"),
    safetyPreference: effSafetyPref,
    noSoloLegPreference: Boolean(row.noSoloLegPreference),
    allowCrossTerminal: row.allowCrossTerminal,
    maxCoPassengers: row.maxCoPassengers,
    verificationStatus: (row.passengerProfile.verification?.status ??
      "PENDING") as VerificationStatus,
    userIsActive: row.passengerProfile.user.isActive,
    userId: row.passengerProfile.user.id ?? row.passengerProfile.userId,
    fullName: row.passengerProfile.user.fullName ?? null,
    completedJourneyCount: row.passengerProfile.bookingMemberships?.length ?? 0,
    codeOfConductAccepted:
      row.passengerProfile.user.codeOfConductVersion === AEROSHIELD_CODE_OF_CONDUCT_VERSION,
    genderEligibilityStatus: (row.passengerProfile.user.genderEligibilityStatus ??
      "NOT_REQUESTED") as GenderEligibilityStatus,
    verifiedAdultCompanionCount: row.companions?.length ?? 0,
  };
}

export class PrismaMatchingRepository implements MatchingRepository {
  constructor(private readonly prisma: PrismaClient) {}

  public async findTripWithVerification(
    tripId: string,
    passengerProfileId: string,
  ): Promise<EligibleMatchingTrip | null> {
    const row = await this.prisma.passengerTripRequest.findFirst({
      where: { id: tripId, passengerProfileId },
      include: {
        companions: {
          where: { isAdult: true, verificationStatus: "VERIFIED" },
          select: { id: true },
        },
        passengerProfile: {
          include: {
            verification: { select: { status: true } },
            user: {
              select: {
                id: true,
                fullName: true,
                isActive: true,
                codeOfConductVersion: true,
                genderEligibilityStatus: true,
              },
            },
            bookingMemberships: {
              where: { rideBooking: { status: "COMPLETED" } },
              select: { id: true },
            },
          },
        },
      },
    });
    return row ? mapPrismaTrip(row) : null;
  }

  public async listBlockedUserIdsForUser(userId: string): Promise<Set<string>> {
    const rows = await this.prisma.safetyBlock.findMany({
      where: { OR: [{ blockerUserId: userId }, { blockedUserId: userId }] },
      select: { blockerUserId: true, blockedUserId: true },
    });
    const out = new Set<string>();
    for (const r of rows) {
      if (r.blockerUserId !== userId) out.add(r.blockerUserId);
      if (r.blockedUserId !== userId) out.add(r.blockedUserId);
    }
    return out;
  }

  public async findEligibleCandidates(
    requester: EligibleMatchingTrip,
    options: { radiusMeters: number; maxCandidates: number },
  ): Promise<EligibleMatchingTrip[]> {
    // Scale the pre-filter to either trip's road length for intercity corridors.
    // The bounded matrix and detour/savings gates still decide actual compatibility.
    const rows = await this.prisma.$queryRaw<Array<{ id: string }>>`
      SELECT t."id"
      FROM "PassengerTripRequest" t
      INNER JOIN "PassengerProfile" pp ON pp."id" = t."passengerProfileId"
      INNER JOIN "PassengerVerification" pv ON pv."passengerProfileId" = pp."id"
      INNER JOIN "User" u ON u."id" = pp."userId"
      WHERE t."status" = 'UNMATCHED'
        AND t."airportCode" = ${requester.airportCode}
        AND t."passengerProfileId" <> ${requester.passengerProfileId}
        AND t."optInPooling" = true
        AND pv."status" = 'VERIFIED'
        AND u."isActive" = true
        AND t."pickupWindowStart" <= ${requester.pickupWindowEnd}
        AND t."pickupWindowEnd" >= ${requester.pickupWindowStart}
        AND (
          t."terminalCode" = ${requester.terminalCode}
          OR (t."allowCrossTerminal" = true AND ${requester.allowCrossTerminal} = true)
        )
        AND NOT EXISTS (
          SELECT 1 FROM "MatchGroupMember" mgm
          WHERE mgm."tripRequestId" = t."id" AND mgm."status" = 'ALLOCATED'
        )
        AND t."destinationLocation" IS NOT NULL
        AND ST_DWithin(
          t."destinationLocation",
          ST_SetSRID(ST_MakePoint(${requester.destinationLongitude}, ${requester.destinationLatitude}), 4326)::geography,
          GREATEST(${options.radiusMeters}, t."routeDistanceMeters", ${requester.routeDistanceMeters})
        )
      ORDER BY ST_Distance(
        t."destinationLocation",
        ST_SetSRID(ST_MakePoint(${requester.destinationLongitude}, ${requester.destinationLatitude}), 4326)::geography
      ) ASC
      LIMIT ${options.maxCandidates}
    `;

    const ids = rows.map((r) => r.id);
    if (ids.length === 0) return [];
    return this.findTripsByIdsWithVerification(ids);
  }

  public async findTripsByIdsWithVerification(
    tripIds: string[],
  ): Promise<EligibleMatchingTrip[]> {
    if (tripIds.length === 0) return [];
    const rows = await this.prisma.passengerTripRequest.findMany({
      where: { id: { in: tripIds } },
      include: {
        companions: {
          where: { isAdult: true, verificationStatus: "VERIFIED" },
          select: { id: true },
        },
        passengerProfile: {
          include: {
            verification: { select: { status: true } },
            user: {
              select: {
                id: true,
                fullName: true,
                isActive: true,
                codeOfConductVersion: true,
                genderEligibilityStatus: true,
              },
            },
            bookingMemberships: {
              where: { rideBooking: { status: "COMPLETED" } },
              select: { id: true },
            },
          },
        },
      },
    });
    const byId = new Map(rows.map((r) => [r.id, mapPrismaTrip(r)]));
    return tripIds.map((id) => byId.get(id)).filter((t): t is EligibleMatchingTrip => Boolean(t));
  }

  public async allocateMatchGroup(input: AllocateMatchGroupInput): Promise<MatchGroupDto> {
    const tripIds = [...new Set(input.members.map((m) => m.tripRequestId))].sort();

    try {
      const created = await this.prisma.$transaction(async (tx) => {
        // Acquire deterministic row locks in sorted ID order to prevent deadlocks & races.
        await tx.$queryRaw<Array<{ id: string }>>`
          SELECT "id"
          FROM "PassengerTripRequest"
          WHERE "id" = ANY(${tripIds}::text[])
          ORDER BY "id" ASC
          FOR UPDATE
        `;

        const lockedTrips = await tx.passengerTripRequest.findMany({
          where: { id: { in: tripIds } },
          include: {
            passengerProfile: {
              include: {
                verification: { select: { status: true } },
                user: { select: { isActive: true } },
              },
            },
            matchMemberships: {
              where: { status: "ALLOCATED" },
              select: { id: true },
            },
          },
        });

        if (lockedTrips.length !== tripIds.length) {
          throw new AppError(
            "One or more trip requests could not be found.",
            404,
            "TRIP_NOT_FOUND",
          );
        }

        for (const t of lockedTrips) {
          if (t.status !== "UNMATCHED" || t.matchMemberships.length > 0) {
            throw new AppError(
              "One or more trips are no longer available for matching.",
              409,
              "TRIP_ALREADY_MATCHED",
            );
          }
          if (!t.optInPooling) {
            throw new AppError(
              "All passengers in a shared group must opt in to pooling.",
              409,
              "MATCH_INELIGIBLE",
            );
          }
          if (
            t.passengerProfile.verification?.status !== "VERIFIED" ||
            !t.passengerProfile.user.isActive
          ) {
            throw new AppError(
              "All passengers in a shared group must be active and VERIFIED.",
              403,
              "PASSENGER_NOT_VERIFIED",
            );
          }
        }

        const group = await tx.matchGroup.create({
          data: {
            status: "CONFIRMED",
            airportCode: input.airportCode,
            pickupTerminal: input.pickupTerminal,
            crossTerminal: input.crossTerminal,
            vehicleCategory: input.vehicleCategory,
            plannedPickupAt: input.plannedPickupAt,
            expiresAt: input.expiresAt,
            totalDistanceMeters: input.totalDistanceMeters,
            totalDurationSeconds: input.totalDurationSeconds,
            totalFareInr: input.totalFareInr,
            matchScore: input.matchScore,
            scoreBreakdownJson: input.scoreBreakdown as unknown as Prisma.InputJsonValue,
            totalSeatsUsed: input.totalSeatsUsed,
            totalLuggageUnits: input.totalLuggageUnits,
            members: {
              create: input.members.map((m) => ({
                tripRequestId: m.tripRequestId,
                passengerProfileId: m.passengerProfileId,
                status: "ALLOCATED",
                dropOffOrder: m.dropOffOrder,
                generalArea: m.generalArea,
                estimatedWaitingMinutes: m.estimatedWaitingMinutes,
                additionalTravelMinutes: m.additionalTravelMinutes,
                soloFareInr: m.soloFareInr,
                sharedFareInr: m.sharedFareInr,
                estimatedSavingsInr: m.estimatedSavingsInr,
                savingsPercent: m.savingsPercent,
                estimatedDropoffAt: m.estimatedDropoffAt,
                legDistanceMeters: m.legDistanceMeters,
                legDurationSeconds: m.legDurationSeconds,
              })),
            },
          },
          include: {
            members: {
              include: {
                tripRequest: {
                  select: {
                    terminalCode: true,
                    flightNumber: true,
                    arrivalDate: true,
                    seatCount: true,
                    luggageCount: true,
                    luggageSize: true,
                    matchingPreference: true,
                  },
                },
              },
            },
          },
        });

        await tx.passengerTripRequest.updateMany({
          where: { id: { in: tripIds } },
          data: { status: "MATCHED" },
        });

        return group;
      });

      return mapGroupToDto(created, input.requestingPassengerProfileId);
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        throw new AppError(
          "One or more trips are already allocated to another active match.",
          409,
          "TRIP_ALREADY_MATCHED",
        );
      }
      throw error;
    }
  }

  public async listMatchGroupsForPassenger(
    passengerProfileId: string,
  ): Promise<MatchGroupDto[]> {
    const groups = await this.prisma.matchGroup.findMany({
      where: {
        members: {
          some: { passengerProfileId },
        },
      },
      include: {
        members: {
          include: {
            tripRequest: {
              select: {
                terminalCode: true,
                flightNumber: true,
                arrivalDate: true,
                seatCount: true,
                luggageCount: true,
                luggageSize: true,
                matchingPreference: true,
              },
            },
          },
        },
      },
      orderBy: { createdAt: "desc" },
    });
    return groups.map((g) => mapGroupToDto(g, passengerProfileId));
  }

  public async cancelMembership(
    matchGroupId: string,
    passengerProfileId: string,
    reason = "Passenger left shared match",
  ): Promise<MatchGroupDto> {
    const updated = await this.prisma.$transaction(async (tx) => {
      const group = await tx.matchGroup.findUnique({
        where: { id: matchGroupId },
        include: { members: true },
      });
      if (!group) {
        throw new AppError("Match group not found.", 404, "MATCH_NOT_FOUND");
      }

      const member = group.members.find((m) => m.passengerProfileId === passengerProfileId);
      if (!member) {
        throw new AppError("Match group not found.", 404, "MATCH_NOT_FOUND");
      }
      if (member.status !== "ALLOCATED") {
        throw new AppError(
          `Match membership is already ${member.status}.`,
          409,
          "MATCH_NOT_ACTIVE",
        );
      }

      await tx.matchGroupMember.update({
        where: { id: member.id },
        data: { status: "CANCELLED" },
      });

      await tx.passengerTripRequest.updateMany({
        where: { id: member.tripRequestId, status: "MATCHED" },
        data: { status: "UNMATCHED" },
      });

      const remaining = group.members.filter(
        (m) => m.id !== member.id && m.status === "ALLOCATED",
      );

      // A shared cab requires at least 2 passengers; release remaining passengers if below 2.
      if (remaining.length < 2) {
        await tx.matchGroup.update({
          where: { id: group.id },
          data: { status: "CANCELLED", cancellationReason: reason },
        });
        if (remaining.length > 0) {
          await tx.matchGroupMember.updateMany({
            where: { id: { in: remaining.map((m) => m.id) } },
            data: { status: "CANCELLED" },
          });
          await tx.passengerTripRequest.updateMany({
            where: { id: { in: remaining.map((m) => m.tripRequestId) }, status: "MATCHED" },
            data: { status: "UNMATCHED" },
          });
        }
      }

      return tx.matchGroup.findUniqueOrThrow({
        where: { id: matchGroupId },
        include: {
          members: {
            include: {
              tripRequest: {
                select: {
                  terminalCode: true,
                  flightNumber: true,
                  arrivalDate: true,
                  seatCount: true,
                  luggageCount: true,
                  luggageSize: true,
                  matchingPreference: true,
                },
              },
            },
          },
        },
      });
    });

    return mapGroupToDto(updated, passengerProfileId);
  }

  public async handleTripCancelled(
    tripId: string,
    passengerProfileId: string,
  ): Promise<void> {
    const activeMembership = await this.prisma.matchGroupMember.findFirst({
      where: {
        tripRequestId: tripId,
        passengerProfileId,
        status: "ALLOCATED",
      },
      select: { matchGroupId: true },
    });
    if (!activeMembership) return;
    await this.cancelMembership(
      activeMembership.matchGroupId,
      passengerProfileId,
      "Co-passenger cancelled trip request",
    );
  }

  public async expireStaleMatchGroups(now: Date = new Date()): Promise<number> {
    return this.prisma.$transaction(async (tx) => {
      const stale = await tx.matchGroup.findMany({
        where: {
          status: { in: ["PROPOSED", "CONFIRMED"] },
          expiresAt: { lt: now },
        },
        include: { members: { where: { status: "ALLOCATED" } } },
      });
      if (stale.length === 0) return 0;

      const groupIds = stale.map((g) => g.id);
      const memberIds = stale.flatMap((g) => g.members.map((m) => m.id));
      const tripIds = stale.flatMap((g) => g.members.map((m) => m.tripRequestId));

      await tx.matchGroup.updateMany({
        where: { id: { in: groupIds } },
        data: { status: "EXPIRED", cancellationReason: "Match offer expired" },
      });
      if (memberIds.length > 0) {
        await tx.matchGroupMember.updateMany({
          where: { id: { in: memberIds } },
          data: { status: "EXPIRED" },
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

  public async findActiveMatchForTrip(tripId: string): Promise<ActiveMatchInfo | null> {
    const membership = await this.prisma.matchGroupMember.findFirst({
      where: { tripRequestId: tripId, status: "ALLOCATED" },
      include: {
        matchGroup: {
          include: {
            members: {
              where: { status: "ALLOCATED" },
              include: {
                tripRequest: {
                  select: { maxWaitingMinutes: true },
                },
              },
            },
          },
        },
      },
    });
    if (!membership) return null;

    const others = membership.matchGroup.members.filter((m) => m.tripRequestId !== tripId);
    const maxGroupWaitingMinutes =
      others.length > 0
        ? Math.min(...others.map((m) => m.tripRequest.maxWaitingMinutes))
        : 0;

    return {
      matchGroupId: membership.matchGroupId,
      plannedPickupAt: membership.matchGroup.plannedPickupAt,
      expiresAt: membership.matchGroup.expiresAt,
      maxGroupWaitingMinutes,
      otherMembersCount: others.length,
    };
  }
}

interface StoredInMemoryGroup {
  id: string;
  status: MatchGroupStatus;
  airportCode: "BOM";
  pickupTerminal: "T1" | "T2";
  crossTerminal: boolean;
  vehicleCategory: VehicleCategory;
  plannedPickupAt: Date;
  expiresAt: Date;
  totalDistanceMeters: number;
  totalDurationSeconds: number;
  totalFareInr: number;
  matchScore: number;
  scoreBreakdownJson: MatchScoreBreakdownDto;
  totalSeatsUsed: number;
  totalLuggageUnits: number;
  cancellationReason: string | null;
  createdAt: Date;
  updatedAt: Date;
  members: Array<{
    id: string;
    tripRequestId: string;
    passengerProfileId: string;
    status: MatchMemberStatus;
    dropOffOrder: number;
    generalArea: string;
    estimatedWaitingMinutes: number;
    additionalTravelMinutes: number;
    soloFareInr: number;
    sharedFareInr: number;
    estimatedSavingsInr: number;
    savingsPercent: number;
    estimatedDropoffAt: Date;
    legDistanceMeters: number;
    legDurationSeconds: number;
  }>;
}

/**
 * In-memory MatchingRepository strictly for deterministic unit/integration tests.
 * Uses synchronous JS event-loop atomicity inside allocateMatchGroup to accurately
 * verify concurrent allocation rejection (409 TRIP_ALREADY_MATCHED).
 */
export class InMemoryMatchingRepository implements MatchingRepository {
  public readonly groups = new Map<string, StoredInMemoryGroup>();

  private aeroShieldRepo?: AeroShieldRepository;

  constructor(
    private readonly tripsRepo: InMemoryTripsRepository,
    private readonly authRepo: InMemoryAuthRepository,
  ) {}

  public setAeroShieldRepository(repo: AeroShieldRepository): void {
    this.aeroShieldRepo = repo;
  }

  public async listBlockedUserIdsForUser(userId: string): Promise<Set<string>> {
    if (!this.aeroShieldRepo) return new Set();
    return this.aeroShieldRepo.listBlockedUserIdsForUser(userId);
  }

  private toEligibleTrip(tripId: string): EligibleMatchingTrip | null {
    const trip = this.tripsRepo.trips.get(tripId);
    if (!trip) return null;
    const profile = this.authRepo.passengers.get(trip.passengerProfileId);
    if (!profile) return null;
    const user = this.authRepo.users.get(profile.userId);
    if (!user) return null;

    const effSafetyPref = normalizeSafetyPreference(
      trip.safetyPreference,
      trip.womenOnlyPreference,
    );
    const companionVerifiedCount =
      this.aeroShieldRepo &&
      "companions" in this.aeroShieldRepo
        ? [
            ...(
              this.aeroShieldRepo as unknown as {
                companions: Map<string, { tripRequestId: string; isAdult: boolean; verificationStatus: string }>;
              }
            ).companions.values(),
          ].filter(
            (c) => c.tripRequestId === trip.id && c.isAdult && c.verificationStatus === "VERIFIED",
          ).length
        : 0;

    return {
      id: trip.id,
      passengerProfileId: trip.passengerProfileId,
      status: trip.status,
      airportCode: trip.airportCode,
      terminalCode: trip.terminalCode,
      flightNumber: trip.flightNumber,
      arrivalDate: trip.arrivalDate,
      flightStatus: trip.flightStatus,
      estimatedArrivalAt: trip.estimatedArrivalAt,
      pickupWindowStart: trip.pickupWindowStart,
      pickupWindowEnd: trip.pickupWindowEnd,
      maxWaitingMinutes: trip.maxWaitingMinutes,
      maxAdditionalTravelMinutes: trip.maxAdditionalTravelMinutes,
      destinationAddress: trip.destinationAddress,
      destinationLatitude: trip.destinationLatitude,
      destinationLongitude: trip.destinationLongitude,
      routeDistanceMeters: trip.routeDistanceMeters,
      routeDurationSeconds: trip.routeDurationSeconds,
      seatCount: trip.seatCount,
      luggageCount: trip.luggageCount,
      luggageSize: trip.luggageSize,
      matchingPreference: trip.matchingPreference,
      optInPooling: trip.optInPooling,
      womenOnlyPreference: Boolean(trip.womenOnlyPreference || effSafetyPref === "WOMEN_ONLY_PASSENGERS" || effSafetyPref === "WOMEN_ONLY_AND_WOMAN_DRIVER"),
      safetyPreference: effSafetyPref,
      noSoloLegPreference: Boolean(trip.noSoloLegPreference),
      allowCrossTerminal: trip.allowCrossTerminal,
      maxCoPassengers: trip.maxCoPassengers,
      verificationStatus: profile.verification.status,
      userIsActive: user.isActive,
      userId: user.id,
      fullName: user.fullName,
      completedJourneyCount: 0,
      codeOfConductAccepted:
        user.codeOfConductVersion === undefined
          ? true
          : user.codeOfConductVersion === AEROSHIELD_CODE_OF_CONDUCT_VERSION,
      genderEligibilityStatus: user.genderEligibilityStatus ?? "NOT_REQUESTED",
      verifiedAdultCompanionCount: companionVerifiedCount,
    };
  }

  private hasActiveAllocation(tripId: string): boolean {
    for (const g of this.groups.values()) {
      if (g.members.some((m) => m.tripRequestId === tripId && m.status === "ALLOCATED")) {
        return true;
      }
    }
    return false;
  }

  private hydrateGroup(group: StoredInMemoryGroup): RawMatchGroupWithMembers {
    return {
      ...group,
      members: group.members.map((m) => {
        const trip = this.tripsRepo.trips.get(m.tripRequestId);
        return {
          ...m,
          tripRequest: {
            terminalCode: trip?.terminalCode ?? "T2",
            flightNumber: trip?.flightNumber ?? "",
            arrivalDate: trip?.arrivalDate ?? "",
            seatCount: trip?.seatCount ?? 1,
            luggageCount: trip?.luggageCount ?? 0,
            luggageSize: trip?.luggageSize ?? "MEDIUM",
            matchingPreference: trip?.matchingPreference ?? "SAME_OR_DIFFERENT_FLIGHT",
          },
        };
      }),
    };
  }

  public async findTripWithVerification(
    tripId: string,
    passengerProfileId: string,
  ): Promise<EligibleMatchingTrip | null> {
    const t = this.toEligibleTrip(tripId);
    if (!t || t.passengerProfileId !== passengerProfileId) return null;
    return t;
  }

  public async findEligibleCandidates(
    requester: EligibleMatchingTrip,
    options: { radiusMeters: number; maxCandidates: number },
  ): Promise<EligibleMatchingTrip[]> {
    const candidates: Array<{ trip: EligibleMatchingTrip; distance: number }> = [];

    for (const raw of this.tripsRepo.trips.values()) {
      const trip = this.toEligibleTrip(raw.id);
      if (!trip) continue;
      if (trip.status !== "UNMATCHED") continue;
      if (trip.airportCode !== requester.airportCode) continue;
      if (trip.passengerProfileId === requester.passengerProfileId) continue;
      if (!trip.optInPooling) continue;
      if (Boolean(requester.womenOnlyPreference) !== Boolean(trip.womenOnlyPreference)) continue;
      if (trip.verificationStatus !== "VERIFIED" || !trip.userIsActive) continue;
      if (this.hasActiveAllocation(trip.id)) continue;

      const sameTerminal = trip.terminalCode === requester.terminalCode;
      if (!sameTerminal && !(trip.allowCrossTerminal && requester.allowCrossTerminal)) {
        continue;
      }

      if (
        trip.pickupWindowStart > requester.pickupWindowEnd ||
        trip.pickupWindowEnd < requester.pickupWindowStart
      ) {
        continue;
      }

      const distance = haversineMeters(
        requester.destinationLatitude,
        requester.destinationLongitude,
        trip.destinationLatitude,
        trip.destinationLongitude,
      );
      if (distance > Math.max(options.radiusMeters, trip.routeDistanceMeters, requester.routeDistanceMeters)) continue;

      candidates.push({ trip, distance });
    }

    return candidates
      .sort((a, b) => a.distance - b.distance)
      .slice(0, options.maxCandidates)
      .map((c) => c.trip);
  }

  public async findTripsByIdsWithVerification(
    tripIds: string[],
  ): Promise<EligibleMatchingTrip[]> {
    return tripIds
      .map((id) => this.toEligibleTrip(id))
      .filter((t): t is EligibleMatchingTrip => Boolean(t));
  }

  public async allocateMatchGroup(input: AllocateMatchGroupInput): Promise<MatchGroupDto> {
    const tripIds = [...new Set(input.members.map((m) => m.tripRequestId))].sort();

    // Synchronous check + mutate guarantees zero race conditions across concurrent Promise.all calls.
    for (const id of tripIds) {
      const t = this.toEligibleTrip(id);
      if (!t) {
        throw new AppError("One or more trip requests could not be found.", 404, "TRIP_NOT_FOUND");
      }
      if (t.status !== "UNMATCHED" || this.hasActiveAllocation(id)) {
        throw new AppError(
          "One or more trips are no longer available for matching.",
          409,
          "TRIP_ALREADY_MATCHED",
        );
      }
      if (!t.optInPooling) {
        throw new AppError(
          "All passengers in a shared group must opt in to pooling.",
          409,
          "MATCH_INELIGIBLE",
        );
      }
      if (t.verificationStatus !== "VERIFIED" || !t.userIsActive) {
        throw new AppError(
          "All passengers in a shared group must be active and VERIFIED.",
          403,
          "PASSENGER_NOT_VERIFIED",
        );
      }
    }

    const now = new Date();
    const group: StoredInMemoryGroup = {
      id: crypto.randomUUID(),
      status: "CONFIRMED",
      airportCode: input.airportCode,
      pickupTerminal: input.pickupTerminal,
      crossTerminal: input.crossTerminal,
      vehicleCategory: input.vehicleCategory,
      plannedPickupAt: input.plannedPickupAt,
      expiresAt: input.expiresAt,
      totalDistanceMeters: input.totalDistanceMeters,
      totalDurationSeconds: input.totalDurationSeconds,
      totalFareInr: input.totalFareInr,
      matchScore: input.matchScore,
      scoreBreakdownJson: input.scoreBreakdown,
      totalSeatsUsed: input.totalSeatsUsed,
      totalLuggageUnits: input.totalLuggageUnits,
      cancellationReason: null,
      createdAt: now,
      updatedAt: now,
      members: input.members.map((m) => ({
        id: crypto.randomUUID(),
        ...m,
        status: "ALLOCATED",
      })),
    };

    this.groups.set(group.id, group);
    for (const id of tripIds) {
      const trip = this.tripsRepo.trips.get(id)!;
      trip.status = "MATCHED";
      trip.updatedAt = now;
    }

    return mapGroupToDto(this.hydrateGroup(group), input.requestingPassengerProfileId);
  }

  public async listMatchGroupsForPassenger(
    passengerProfileId: string,
  ): Promise<MatchGroupDto[]> {
    return [...this.groups.values()]
      .filter((g) => g.members.some((m) => m.passengerProfileId === passengerProfileId))
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .map((g) => mapGroupToDto(this.hydrateGroup(g), passengerProfileId));
  }

  public async cancelMembership(
    matchGroupId: string,
    passengerProfileId: string,
    reason = "Passenger left shared match",
  ): Promise<MatchGroupDto> {
    const group = this.groups.get(matchGroupId);
    if (!group) {
      throw new AppError("Match group not found.", 404, "MATCH_NOT_FOUND");
    }
    const member = group.members.find((m) => m.passengerProfileId === passengerProfileId);
    if (!member) {
      throw new AppError("Match group not found.", 404, "MATCH_NOT_FOUND");
    }
    if (member.status !== "ALLOCATED") {
      throw new AppError(
        `Match membership is already ${member.status}.`,
        409,
        "MATCH_NOT_ACTIVE",
      );
    }

    const now = new Date();
    member.status = "CANCELLED";
    const memberTrip = this.tripsRepo.trips.get(member.tripRequestId);
    if (memberTrip && memberTrip.status === "MATCHED") {
      memberTrip.status = "UNMATCHED";
      memberTrip.updatedAt = now;
    }

    const remaining = group.members.filter((m) => m.id !== member.id && m.status === "ALLOCATED");
    if (remaining.length < 2) {
      group.status = "CANCELLED";
      group.cancellationReason = reason;
      for (const r of remaining) {
        r.status = "CANCELLED";
        const rTrip = this.tripsRepo.trips.get(r.tripRequestId);
        if (rTrip && rTrip.status === "MATCHED") {
          rTrip.status = "UNMATCHED";
          rTrip.updatedAt = now;
        }
      }
    }
    group.updatedAt = now;

    return mapGroupToDto(this.hydrateGroup(group), passengerProfileId);
  }

  public async handleTripCancelled(
    tripId: string,
    passengerProfileId: string,
  ): Promise<void> {
    for (const g of this.groups.values()) {
      const m = g.members.find(
        (mem) =>
          mem.tripRequestId === tripId &&
          mem.passengerProfileId === passengerProfileId &&
          mem.status === "ALLOCATED",
      );
      if (m) {
        await this.cancelMembership(
          g.id,
          passengerProfileId,
          "Co-passenger cancelled trip request",
        );
        return;
      }
    }
  }

  public async expireStaleMatchGroups(now: Date = new Date()): Promise<number> {
    let count = 0;
    for (const g of this.groups.values()) {
      if ((g.status === "PROPOSED" || g.status === "CONFIRMED") && g.expiresAt < now) {
        g.status = "EXPIRED";
        g.cancellationReason = "Match offer expired";
        g.updatedAt = now;
        for (const m of g.members) {
          if (m.status === "ALLOCATED") {
            m.status = "EXPIRED";
            const trip = this.tripsRepo.trips.get(m.tripRequestId);
            if (trip && trip.status === "MATCHED") {
              trip.status = "UNMATCHED";
              trip.updatedAt = now;
            }
          }
        }
        count += 1;
      }
    }
    return count;
  }

  public async findActiveMatchForTrip(tripId: string): Promise<ActiveMatchInfo | null> {
    for (const g of this.groups.values()) {
      if (g.status !== "CONFIRMED" && g.status !== "PROPOSED") continue;
      const member = g.members.find((m) => m.tripRequestId === tripId && m.status === "ALLOCATED");
      if (!member) continue;
      const others = g.members.filter((m) => m.tripRequestId !== tripId && m.status === "ALLOCATED");
      const maxGroupWaitingMinutes =
        others.length > 0
          ? Math.min(
              ...others.map(
                (m) => this.tripsRepo.trips.get(m.tripRequestId)?.maxWaitingMinutes ?? 0,
              ),
            )
          : 0;
      return {
        matchGroupId: g.id,
        plannedPickupAt: g.plannedPickupAt,
        expiresAt: g.expiresAt,
        maxGroupWaitingMinutes,
        otherMembersCount: others.length,
      };
    }
    return null;
  }
}
