import crypto from "node:crypto";
import {
  normalizeSafetyPreference,
  requiresWomenOnlyPool,
  type ArrivalTimeSource,
  type FlightStatus,
  type IntegrationMode,
  type LuggageSize,
  type MatchingPreference,
  type PassengerTripDto,
  type SafetyPoolingPreference,
  type TravelProofStatus,
  type TripRequestStatus,
} from "@aeropool/shared";
import type { PrismaClient } from "@prisma/client";
import { AppError } from "../../shared/errors/app-error.js";

export function computePickupWindow(
  estimatedArrivalAt: Date,
  pickupReadinessMinutes: number,
  maxWaitingMinutes: number,
): { pickupWindowStart: Date; pickupWindowEnd: Date } {
  const start = new Date(estimatedArrivalAt.getTime() + pickupReadinessMinutes * 60_000);
  const end = new Date(start.getTime() + maxWaitingMinutes * 60_000);
  return { pickupWindowStart: start, pickupWindowEnd: end };
}

/**
 * Computes a one-way SHA-256 commitment for optional consent-based proof of
 * flight travel so raw boarding-pass/PNR references are never persisted.
 */
export function hashTravelProof(
  flightNumber: string,
  arrivalDate: string,
  boardingPassRef: string,
): string {
  return crypto
    .createHash("sha256")
    .update(`${flightNumber}:${arrivalDate}:${boardingPassRef.trim()}`)
    .digest("hex");
}

export interface CreateTripData {
  airportCode: "BOM";
  terminalCode: "T1" | "T2";
  flightNumber: string;
  arrivalDate: string;
  flightStatus: FlightStatus;
  flightProviderMode: IntegrationMode;
  arrivalTimeSource: ArrivalTimeSource;
  scheduledArrivalAt: Date | null;
  estimatedArrivalAt: Date;
  delayMinutes: number;
  destinationPlaceId: string | null;
  destinationAddress: string;
  destinationLatitude: number;
  destinationLongitude: number;
  routeDistanceMeters: number;
  routeDurationSeconds: number;
  routeSummary: string;
  routePolyline: string | null;
  seatCount: number;
  luggageCount: number;
  luggageSize: LuggageSize;
  pickupReadinessMinutes: number;
  maxWaitingMinutes: number;
  maxAdditionalTravelMinutes: number;
  pickupWindowStart: Date;
  pickupWindowEnd: Date;
  matchingPreference: MatchingPreference;
  optInPooling?: boolean;
  womenOnlyPreference?: boolean;
  safetyPreference?: SafetyPoolingPreference;
  noSoloLegPreference?: boolean;
  allowCrossTerminal?: boolean;
  maxCoPassengers?: number;
  travelProofStatus: TravelProofStatus;
  travelProofConsentAt: Date | null;
  travelProofMethod: string | null;
  travelProofFlightHash: string | null;
}

export interface UpdateTripData {
  terminalCode?: "T1" | "T2";
  flightStatus?: FlightStatus;
  flightProviderMode?: IntegrationMode;
  arrivalTimeSource?: ArrivalTimeSource;
  scheduledArrivalAt?: Date | null;
  estimatedArrivalAt?: Date;
  delayMinutes?: number;
  destinationPlaceId?: string | null;
  destinationAddress?: string;
  destinationLatitude?: number;
  destinationLongitude?: number;
  routeDistanceMeters?: number;
  routeDurationSeconds?: number;
  routeSummary?: string;
  routePolyline?: string | null;
  seatCount?: number;
  luggageCount?: number;
  luggageSize?: LuggageSize;
  pickupReadinessMinutes?: number;
  maxWaitingMinutes?: number;
  maxAdditionalTravelMinutes?: number;
  pickupWindowStart?: Date;
  pickupWindowEnd?: Date;
  matchingPreference?: MatchingPreference;
  optInPooling?: boolean;
  womenOnlyPreference?: boolean;
  safetyPreference?: SafetyPoolingPreference;
  noSoloLegPreference?: boolean;
  allowCrossTerminal?: boolean;
  maxCoPassengers?: number;
  travelProofStatus?: TravelProofStatus;
  travelProofConsentAt?: Date | null;
  travelProofMethod?: string | null;
  travelProofFlightHash?: string | null;
}

export interface TripsRepository {
  getPassengerProfileIdByUserId(userId: string): Promise<string | null>;
  listTripsByPassengerProfile(passengerProfileId: string): Promise<PassengerTripDto[]>;
  findTripByIdForPassenger(tripId: string, passengerProfileId: string): Promise<PassengerTripDto | null>;
  createTrip(passengerProfileId: string, data: CreateTripData): Promise<PassengerTripDto>;
  updateTrip(tripId: string, passengerProfileId: string, data: UpdateTripData): Promise<PassengerTripDto>;
  cancelTrip(tripId: string, passengerProfileId: string): Promise<PassengerTripDto>;
}

function mapRowToDto(row: {
  id: string;
  passengerProfileId: string;
  status: string;
  airportCode: string;
  terminalCode: string;
  flightNumber: string;
  arrivalDate: string;
  flightStatus: string;
  flightProviderMode: string;
  arrivalTimeSource: string;
  scheduledArrivalAt: Date | null;
  estimatedArrivalAt: Date;
  delayMinutes: number;
  destinationPlaceId: string | null;
  destinationAddress: string;
  destinationLatitude: number;
  destinationLongitude: number;
  routeDistanceMeters: number;
  routeDurationSeconds: number;
  routeSummary: string;
  routePolyline: string | null;
  seatCount: number;
  luggageCount: number;
  luggageSize: string;
  pickupReadinessMinutes: number;
  maxWaitingMinutes: number;
  maxAdditionalTravelMinutes: number;
  pickupWindowStart: Date;
  pickupWindowEnd: Date;
  matchingPreference: string;
  optInPooling: boolean;
  womenOnlyPreference: boolean;
  safetyPreference?: string;
  noSoloLegPreference?: boolean;
  allowCrossTerminal: boolean;
  maxCoPassengers: number;
  travelProofStatus: string;
  travelProofConsentAt: Date | null;
  travelProofMethod: string | null;
  cancelledAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}): PassengerTripDto {
  return {
    id: row.id,
    passengerProfileId: row.passengerProfileId,
    status: row.status as TripRequestStatus,
    airportCode: row.airportCode as "BOM",
    terminalCode: row.terminalCode as "T1" | "T2",
    flightNumber: row.flightNumber,
    arrivalDate: row.arrivalDate,
    flightStatus: row.flightStatus as FlightStatus,
    flightProviderMode: row.flightProviderMode as IntegrationMode,
    arrivalTimeSource: row.arrivalTimeSource as ArrivalTimeSource,
    scheduledArrivalAt: row.scheduledArrivalAt ? row.scheduledArrivalAt.toISOString() : null,
    estimatedArrivalAt: row.estimatedArrivalAt.toISOString(),
    delayMinutes: row.delayMinutes,
    destinationPlaceId: row.destinationPlaceId,
    destinationAddress: row.destinationAddress,
    destinationLatitude: row.destinationLatitude,
    destinationLongitude: row.destinationLongitude,
    routeDistanceMeters: row.routeDistanceMeters,
    routeDurationSeconds: row.routeDurationSeconds,
    routeSummary: row.routeSummary,
    routePolyline: row.routePolyline,
    seatCount: row.seatCount,
    luggageCount: row.luggageCount,
    luggageSize: row.luggageSize as LuggageSize,
    pickupReadinessMinutes: row.pickupReadinessMinutes,
    maxWaitingMinutes: row.maxWaitingMinutes,
    maxAdditionalTravelMinutes: row.maxAdditionalTravelMinutes,
    pickupWindowStart: row.pickupWindowStart.toISOString(),
    pickupWindowEnd: row.pickupWindowEnd.toISOString(),
    matchingPreference: row.matchingPreference as MatchingPreference,
    optInPooling: row.optInPooling,
    womenOnlyPreference: row.womenOnlyPreference,
    safetyPreference: normalizeSafetyPreference(
      row.safetyPreference as SafetyPoolingPreference | undefined,
      row.womenOnlyPreference,
    ),
    noSoloLegPreference: Boolean(row.noSoloLegPreference),
    allowCrossTerminal: row.allowCrossTerminal,
    maxCoPassengers: row.maxCoPassengers,
    travelProofStatus: row.travelProofStatus as TravelProofStatus,
    travelProofConsentAt: row.travelProofConsentAt ? row.travelProofConsentAt.toISOString() : null,
    travelProofMethod: row.travelProofMethod,
    cancelledAt: row.cancelledAt ? row.cancelledAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export class PrismaTripsRepository implements TripsRepository {
  constructor(private readonly prisma: PrismaClient) {}

  private async updateDestinationGeography(
    tripId: string,
    lat: number,
    lng: number,
  ): Promise<void> {
    await this.prisma.$executeRaw`
      UPDATE "PassengerTripRequest"
      SET "destinationLocation" = ST_SetSRID(ST_MakePoint(${lng}, ${lat}), 4326)::geography
      WHERE "id" = ${tripId}
    `;
  }

  public async getPassengerProfileIdByUserId(userId: string): Promise<string | null> {
    const profile = await this.prisma.passengerProfile.findUnique({
      where: { userId },
      select: { id: true },
    });
    return profile?.id ?? null;
  }

  public async listTripsByPassengerProfile(
    passengerProfileId: string,
  ): Promise<PassengerTripDto[]> {
    const rows = await this.prisma.passengerTripRequest.findMany({
      where: { passengerProfileId },
      orderBy: { createdAt: "desc" },
    });
    return rows.map(mapRowToDto);
  }

  public async findTripByIdForPassenger(
    tripId: string,
    passengerProfileId: string,
  ): Promise<PassengerTripDto | null> {
    const row = await this.prisma.passengerTripRequest.findFirst({
      where: { id: tripId, passengerProfileId },
    });
    return row ? mapRowToDto(row) : null;
  }

  public async createTrip(
    passengerProfileId: string,
    data: CreateTripData,
  ): Promise<PassengerTripDto> {
    const created = await this.prisma.passengerTripRequest.create({
      data: {
        passengerProfileId,
        status: "UNMATCHED",
        ...data,
      },
    });
    await this.updateDestinationGeography(
      created.id,
      data.destinationLatitude,
      data.destinationLongitude,
    );
    return mapRowToDto(created);
  }

  public async updateTrip(
    tripId: string,
    passengerProfileId: string,
    data: UpdateTripData,
  ): Promise<PassengerTripDto> {
    const existing = await this.prisma.passengerTripRequest.findFirst({
      where: { id: tripId, passengerProfileId },
    });
    if (!existing) {
      throw new AppError("Trip request not found.", 404, "TRIP_NOT_FOUND");
    }

    const updated = await this.prisma.passengerTripRequest.update({
      where: { id: tripId },
      data,
    });

    if (
      data.destinationLatitude !== undefined &&
      data.destinationLongitude !== undefined
    ) {
      await this.updateDestinationGeography(
        updated.id,
        data.destinationLatitude,
        data.destinationLongitude,
      );
    }

    return mapRowToDto(updated);
  }

  public async cancelTrip(
    tripId: string,
    passengerProfileId: string,
  ): Promise<PassengerTripDto> {
    const existing = await this.prisma.passengerTripRequest.findFirst({
      where: { id: tripId, passengerProfileId },
    });
    if (!existing) {
      throw new AppError("Trip request not found.", 404, "TRIP_NOT_FOUND");
    }
    const updated = await this.prisma.passengerTripRequest.update({
      where: { id: tripId },
      data: {
        status: "CANCELLED",
        cancelledAt: new Date(),
      },
    });
    return mapRowToDto(updated);
  }
}

interface StoredInMemoryTrip {
  id: string;
  passengerProfileId: string;
  status: TripRequestStatus;
  airportCode: "BOM";
  terminalCode: "T1" | "T2";
  flightNumber: string;
  arrivalDate: string;
  flightStatus: FlightStatus;
  flightProviderMode: IntegrationMode;
  arrivalTimeSource: ArrivalTimeSource;
  scheduledArrivalAt: Date | null;
  estimatedArrivalAt: Date;
  delayMinutes: number;
  destinationPlaceId: string | null;
  destinationAddress: string;
  destinationLatitude: number;
  destinationLongitude: number;
  routeDistanceMeters: number;
  routeDurationSeconds: number;
  routeSummary: string;
  routePolyline: string | null;
  seatCount: number;
  luggageCount: number;
  luggageSize: LuggageSize;
  pickupReadinessMinutes: number;
  maxWaitingMinutes: number;
  maxAdditionalTravelMinutes: number;
  pickupWindowStart: Date;
  pickupWindowEnd: Date;
  matchingPreference: MatchingPreference;
  optInPooling: boolean;
  womenOnlyPreference: boolean;
  safetyPreference: SafetyPoolingPreference;
  noSoloLegPreference: boolean;
  allowCrossTerminal: boolean;
  maxCoPassengers: number;
  travelProofStatus: TravelProofStatus;
  travelProofConsentAt: Date | null;
  travelProofMethod: string | null;
  travelProofFlightHash: string | null;
  cancelledAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * In-memory TripsRepository strictly for automated unit/integration tests.
 */
export class InMemoryTripsRepository implements TripsRepository {
  public readonly trips = new Map<string, StoredInMemoryTrip>();
  public readonly profileByUserId = new Map<string, string>();

  public async getPassengerProfileIdByUserId(userId: string): Promise<string | null> {
    return this.profileByUserId.get(userId) ?? null;
  }

  public async listTripsByPassengerProfile(
    passengerProfileId: string,
  ): Promise<PassengerTripDto[]> {
    return [...this.trips.values()]
      .filter((t) => t.passengerProfileId === passengerProfileId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .map(mapRowToDto);
  }

  public async findTripByIdForPassenger(
    tripId: string,
    passengerProfileId: string,
  ): Promise<PassengerTripDto | null> {
    const t = this.trips.get(tripId);
    if (!t || t.passengerProfileId !== passengerProfileId) return null;
    return mapRowToDto(t);
  }

  public async createTrip(
    passengerProfileId: string,
    data: CreateTripData,
  ): Promise<PassengerTripDto> {
    const now = new Date();
    const record: StoredInMemoryTrip = {
      id: crypto.randomUUID(),
      passengerProfileId,
      status: "UNMATCHED",
      ...data,
      optInPooling: data.optInPooling ?? true,
      womenOnlyPreference: requiresWomenOnlyPool(
        normalizeSafetyPreference(data.safetyPreference, data.womenOnlyPreference),
      ),
      safetyPreference: normalizeSafetyPreference(data.safetyPreference, data.womenOnlyPreference),
      noSoloLegPreference: data.noSoloLegPreference ?? false,
      allowCrossTerminal: data.allowCrossTerminal ?? false,
      maxCoPassengers: data.maxCoPassengers ?? 3,
      cancelledAt: null,
      createdAt: now,
      updatedAt: now,
    };
    this.trips.set(record.id, record);
    return mapRowToDto(record);
  }

  public async updateTrip(
    tripId: string,
    passengerProfileId: string,
    data: UpdateTripData,
  ): Promise<PassengerTripDto> {
    const existing = this.trips.get(tripId);
    if (!existing || existing.passengerProfileId !== passengerProfileId) {
      throw new AppError("Trip request not found.", 404, "TRIP_NOT_FOUND");
    }
    const updated: StoredInMemoryTrip = {
      ...existing,
      ...data,
      updatedAt: new Date(),
    };
    this.trips.set(tripId, updated);
    return mapRowToDto(updated);
  }

  public async cancelTrip(
    tripId: string,
    passengerProfileId: string,
  ): Promise<PassengerTripDto> {
    const existing = this.trips.get(tripId);
    if (!existing || existing.passengerProfileId !== passengerProfileId) {
      throw new AppError("Trip request not found.", 404, "TRIP_NOT_FOUND");
    }
    existing.status = "CANCELLED";
    existing.cancelledAt = new Date();
    existing.updatedAt = new Date();
    return mapRowToDto(existing);
  }
}
