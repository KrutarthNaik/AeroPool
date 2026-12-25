import crypto from "node:crypto";
import {
  ACTIVE_RIDE_MEMBER_STATUSES,
  EMERGENCY_CONTACTS_INDIA,
  VEHICLE_SPECS,
  type AdminSafetyOverviewDto,
  type RideBookingStatus,
  type RideFeedbackDto,
  type RideMemberStatus,
  type SafetyIncidentCategory,
  type SafetySosAlertDto,
  type SosAlertStatus,
  type TripShareLinkDto,
  type VehicleCategory,
  type VerificationStatus,
} from "@aeropool/shared";
import type { PrismaClient } from "@prisma/client";
import type { InMemoryAuthRepository } from "../auth/auth.repository.js";
import type { InMemoryDriverDispatchRepository } from "../driver/dispatch.repository.js";
import type { InMemoryRideBookingsRepository } from "../rides/bookings.repository.js";
import type { InMemoryTripsRepository } from "../trips/trips.repository.js";

export const EMERGENCY_DISCLAIMER =
  "AeroPool has logged this alert and notified operations administrators. Emergency services (112/100/1091/108) were NOT automatically contacted — please tap Call Emergency immediately if you are in danger.";

export interface RideTrackingMemberContext {
  passengerProfileId: string;
  userId: string;
  fullName: string | null;
  verificationStatus: VerificationStatus;
  memberStatus: RideMemberStatus;
  dropOffOrder: number;
  generalArea: string;
  destinationLatitude: number;
  destinationLongitude: number;
  boardedAt: Date | null;
  droppedOffAt: Date | null;
}

export interface RideTrackingDriverContext {
  driverProfileId: string;
  userId: string;
  fullName: string | null;
  phone: string | null;
  verified: boolean;
  vehicleCategory: VehicleCategory;
  vehicleMakeModel: string;
  vehiclePlateNumber: string;
}

export interface RideLiveLocationRecord {
  latitude: number;
  longitude: number;
  heading: number | null;
  speedKmh: number | null;
  accuracyMeters: number | null;
  driverConsentGranted: boolean;
  trackingActive: boolean;
  estimatedEtaMinutes: number | null;
  lastPingAt: Date;
  stoppedAt: Date | null;
}

export interface RideTrackingContext {
  bookingId: string;
  status: RideBookingStatus;
  pickupTerminal: "T1" | "T2";
  vehicleCategory: VehicleCategory;
  vehicleLabel: string;
  members: RideTrackingMemberContext[];
  driver: RideTrackingDriverContext | null;
  liveLocation: RideLiveLocationRecord | null;
}

export interface StoredShareLinkRecord {
  id: string;
  rideBookingId: string;
  createdByUserId: string;
  passengerProfileId?: string | null;
  shareOwnAreaOnly?: boolean;
  tokenHash: string;
  recipientLabel: string | null;
  expiresAt: Date;
  revokedAt: Date | null;
  createdAt: Date;
}

export interface SafetyRepository {
  getRideTrackingContext(bookingId: string): Promise<RideTrackingContext | null>;
  listAdminUserIds(): Promise<string[]>;
  upsertDriverLiveLocation(input: {
    rideBookingId: string;
    driverProfileId: string;
    latitude: number;
    longitude: number;
    heading: number | null;
    speedKmh: number | null;
    accuracyMeters: number | null;
    estimatedEtaMinutes: number | null;
    now: Date;
  }): Promise<RideLiveLocationRecord>;
  stopRideTracking(bookingId: string, now: Date): Promise<void>;
  createShareLink(input: {
    rideBookingId: string;
    createdByUserId: string;
    tokenHash: string;
    recipientLabel: string | null;
    expiresAt: Date;
  }): Promise<StoredShareLinkRecord>;
  findShareLinkByTokenHash(tokenHash: string): Promise<StoredShareLinkRecord | null>;
  findShareLinkById(linkId: string): Promise<StoredShareLinkRecord | null>;
  listShareLinksForBooking(rideBookingId: string): Promise<TripShareLinkDto[]>;
  revokeShareLink(linkId: string, now: Date): Promise<TripShareLinkDto | null>;
  createSosAlert(input: {
    rideBookingId: string | null;
    reporterUserId: string;
    reporterRole: string;
    latitude: number | null;
    longitude: number | null;
    notes: string;
    trustedContactShared: boolean;
  }): Promise<SafetySosAlertDto>;
  updateSosAlertStatus(
    alertId: string,
    status: "ACKNOWLEDGED" | "RESOLVED",
    resolvedById: string,
    now: Date,
  ): Promise<SafetySosAlertDto | null>;
  listAdminSafetyOverview(): Promise<AdminSafetyOverviewDto>;
  upsertRideFeedback(input: {
    rideBookingId: string;
    raterUserId: string;
    targetUserId: string;
    rating: number;
    safetyCategory: SafetyIncidentCategory;
    comment: string | null;
  }): Promise<RideFeedbackDto>;
  listFeedbackForBooking(rideBookingId: string): Promise<RideFeedbackDto[]>;
}

function mapSosDto(row: {
  id: string;
  rideBookingId: string | null;
  reporterRole: string;
  latitude: number | null;
  longitude: number | null;
  notes: string;
  trustedContactShared: boolean;
  emergencyServicesAutoContacted: boolean;
  status: string;
  createdAt: Date;
  resolvedAt: Date | null;
}): SafetySosAlertDto {
  return {
    id: row.id,
    rideBookingId: row.rideBookingId,
    reporterRole: row.reporterRole,
    latitude: row.latitude,
    longitude: row.longitude,
    notes: row.notes,
    trustedContactShared: row.trustedContactShared,
    emergencyServicesAutoContacted: row.emergencyServicesAutoContacted,
    status: row.status as SosAlertStatus,
    createdAt: row.createdAt.toISOString(),
    resolvedAt: row.resolvedAt ? row.resolvedAt.toISOString() : null,
    emergencyDisclaimer: EMERGENCY_DISCLAIMER,
    emergencyContacts: EMERGENCY_CONTACTS_INDIA,
  };
}

function mapShareLinkDto(row: StoredShareLinkRecord): TripShareLinkDto {
  return {
    id: row.id,
    rideBookingId: row.rideBookingId,
    recipientLabel: row.recipientLabel,
    expiresAt: row.expiresAt.toISOString(),
    revokedAt: row.revokedAt ? row.revokedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
  };
}

function mapFeedbackDto(row: {
  id: string;
  rideBookingId: string;
  targetUserId: string;
  rating: number;
  safetyCategory: string;
  comment: string | null;
  createdAt: Date;
}): RideFeedbackDto {
  return {
    id: row.id,
    rideBookingId: row.rideBookingId,
    targetUserId: row.targetUserId,
    rating: row.rating,
    safetyCategory: row.safetyCategory as SafetyIncidentCategory,
    comment: row.comment,
    createdAt: row.createdAt.toISOString(),
  };
}

export class PrismaSafetyRepository implements SafetyRepository {
  constructor(private readonly prisma: PrismaClient) {}

  public async getRideTrackingContext(bookingId: string): Promise<RideTrackingContext | null> {
    const b = await this.prisma.rideBooking.findUnique({
      where: { id: bookingId },
      include: {
        liveLocation: true,
        members: {
          include: {
            tripRequest: { select: { destinationLatitude: true, destinationLongitude: true } },
            passengerProfile: {
              include: {
                user: { select: { id: true, fullName: true } },
                verification: { select: { status: true } },
              },
            },
          },
        },
        assignments: {
          where: { status: { in: ["ACCEPTED", "COMPLETED"] } },
          orderBy: { createdAt: "desc" },
          take: 1,
          include: {
            driverProfile: {
              include: {
                user: { select: { id: true, fullName: true, phone: true } },
                verification: { select: { status: true } },
              },
            },
          },
        },
      },
    });
    if (!b) return null;

    const category = b.vehicleCategory as VehicleCategory;
    const assigned = b.assignments[0]?.driverProfile ?? null;

    return {
      bookingId: b.id,
      status: b.status as RideBookingStatus,
      pickupTerminal: b.pickupTerminal as "T1" | "T2",
      vehicleCategory: category,
      vehicleLabel: VEHICLE_SPECS[category].label,
      members: b.members
        .filter((m) => ACTIVE_RIDE_MEMBER_STATUSES.includes(m.status as RideMemberStatus))
        .sort((a, b2) => a.dropOffOrder - b2.dropOffOrder)
        .map((m) => ({
          passengerProfileId: m.passengerProfileId,
          userId: m.passengerProfile.user.id,
          fullName: m.passengerProfile.user.fullName,
          verificationStatus: (m.passengerProfile.verification?.status ?? "PENDING") as VerificationStatus,
          memberStatus: m.status as RideMemberStatus,
          dropOffOrder: m.dropOffOrder,
          generalArea: m.generalArea,
          destinationLatitude: m.tripRequest.destinationLatitude,
          destinationLongitude: m.tripRequest.destinationLongitude,
          boardedAt: m.boardedAt,
          droppedOffAt: m.droppedOffAt,
        })),
      driver: assigned
        ? {
            driverProfileId: assigned.id,
            userId: assigned.user.id,
            fullName: assigned.user.fullName,
            phone: assigned.user.phone,
            verified: assigned.verification?.status === "VERIFIED",
            vehicleCategory: assigned.vehicleCategory as VehicleCategory,
            vehicleMakeModel: assigned.vehicleMakeModel,
            vehiclePlateNumber: assigned.vehiclePlateNumber,
          }
        : null,
      liveLocation: b.liveLocation
        ? {
            latitude: b.liveLocation.latitude,
            longitude: b.liveLocation.longitude,
            heading: b.liveLocation.heading,
            speedKmh: b.liveLocation.speedKmh,
            accuracyMeters: b.liveLocation.accuracyMeters,
            driverConsentGranted: b.liveLocation.driverConsentGranted,
            trackingActive: b.liveLocation.trackingActive,
            estimatedEtaMinutes: b.liveLocation.estimatedEtaMinutes,
            lastPingAt: b.liveLocation.lastPingAt,
            stoppedAt: b.liveLocation.stoppedAt,
          }
        : null,
    };
  }

  public async listAdminUserIds(): Promise<string[]> {
    const admins = await this.prisma.user.findMany({
      where: { role: "ADMIN", isActive: true },
      select: { id: true },
    });
    return admins.map((a) => a.id);
  }

  public async upsertDriverLiveLocation(input: {
    rideBookingId: string;
    driverProfileId: string;
    latitude: number;
    longitude: number;
    heading: number | null;
    speedKmh: number | null;
    accuracyMeters: number | null;
    estimatedEtaMinutes: number | null;
    now: Date;
  }): Promise<RideLiveLocationRecord> {
    const row = await this.prisma.rideLiveLocation.upsert({
      where: { rideBookingId: input.rideBookingId },
      create: {
        rideBookingId: input.rideBookingId,
        driverProfileId: input.driverProfileId,
        latitude: input.latitude,
        longitude: input.longitude,
        heading: input.heading,
        speedKmh: input.speedKmh,
        accuracyMeters: input.accuracyMeters,
        driverConsentGranted: true,
        trackingActive: true,
        estimatedEtaMinutes: input.estimatedEtaMinutes,
        lastPingAt: input.now,
        stoppedAt: null,
      },
      update: {
        driverProfileId: input.driverProfileId,
        latitude: input.latitude,
        longitude: input.longitude,
        heading: input.heading,
        speedKmh: input.speedKmh,
        accuracyMeters: input.accuracyMeters,
        driverConsentGranted: true,
        trackingActive: true,
        estimatedEtaMinutes: input.estimatedEtaMinutes,
        lastPingAt: input.now,
        stoppedAt: null,
      },
    });
    return {
      latitude: row.latitude,
      longitude: row.longitude,
      heading: row.heading,
      speedKmh: row.speedKmh,
      accuracyMeters: row.accuracyMeters,
      driverConsentGranted: row.driverConsentGranted,
      trackingActive: row.trackingActive,
      estimatedEtaMinutes: row.estimatedEtaMinutes,
      lastPingAt: row.lastPingAt,
      stoppedAt: row.stoppedAt,
    };
  }

  public async stopRideTracking(bookingId: string, now: Date): Promise<void> {
    await this.prisma.rideLiveLocation.updateMany({
      where: { rideBookingId: bookingId },
      data: { trackingActive: false, stoppedAt: now },
    });
  }

  public async createShareLink(input: {
    rideBookingId: string;
    createdByUserId: string;
    tokenHash: string;
    recipientLabel: string | null;
    expiresAt: Date;
  }): Promise<StoredShareLinkRecord> {
    return this.prisma.tripShareLink.create({ data: input });
  }

  public async findShareLinkByTokenHash(tokenHash: string): Promise<StoredShareLinkRecord | null> {
    return this.prisma.tripShareLink.findUnique({ where: { tokenHash } });
  }

  public async findShareLinkById(linkId: string): Promise<StoredShareLinkRecord | null> {
    return this.prisma.tripShareLink.findUnique({ where: { id: linkId } });
  }

  public async listShareLinksForBooking(rideBookingId: string): Promise<TripShareLinkDto[]> {
    const rows = await this.prisma.tripShareLink.findMany({
      where: { rideBookingId },
      orderBy: { createdAt: "desc" },
    });
    return rows.map(mapShareLinkDto);
  }

  public async revokeShareLink(linkId: string, now: Date): Promise<TripShareLinkDto | null> {
    const existing = await this.prisma.tripShareLink.findUnique({ where: { id: linkId } });
    if (!existing) return null;
    const updated = await this.prisma.tripShareLink.update({
      where: { id: linkId },
      data: { revokedAt: now },
    });
    return mapShareLinkDto(updated);
  }

  public async createSosAlert(input: {
    rideBookingId: string | null;
    reporterUserId: string;
    reporterRole: string;
    latitude: number | null;
    longitude: number | null;
    notes: string;
    trustedContactShared: boolean;
  }): Promise<SafetySosAlertDto> {
    const row = await this.prisma.safetySosAlert.create({
      data: {
        ...input,
        emergencyServicesAutoContacted: false,
        status: "OPEN",
      },
    });
    return mapSosDto(row);
  }

  public async updateSosAlertStatus(
    alertId: string,
    status: "ACKNOWLEDGED" | "RESOLVED",
    resolvedById: string,
    now: Date,
  ): Promise<SafetySosAlertDto | null> {
    const existing = await this.prisma.safetySosAlert.findUnique({ where: { id: alertId } });
    if (!existing) return null;
    const row = await this.prisma.safetySosAlert.update({
      where: { id: alertId },
      data: {
        status,
        resolvedById,
        resolvedAt: status === "RESOLVED" ? now : existing.resolvedAt,
      },
    });
    return mapSosDto(row);
  }

  public async listAdminSafetyOverview(): Promise<AdminSafetyOverviewDto> {
    const [alerts, reports] = await Promise.all([
      this.prisma.safetySosAlert.findMany({ orderBy: { createdAt: "desc" }, take: 50 }),
      this.prisma.rideFeedback.findMany({
        where: { safetyCategory: { not: "NONE" } },
        orderBy: { createdAt: "desc" },
        take: 50,
      }),
    ]);
    return {
      success: true,
      openSosCount: alerts.filter((a) => a.status === "OPEN").length,
      alerts: alerts.map(mapSosDto),
      safetyReports: reports.map((r) => ({
        id: r.id,
        rideBookingId: r.rideBookingId,
        rating: r.rating,
        safetyCategory: r.safetyCategory as SafetyIncidentCategory,
        comment: r.comment,
        createdAt: r.createdAt.toISOString(),
      })),
    };
  }

  public async upsertRideFeedback(input: {
    rideBookingId: string;
    raterUserId: string;
    targetUserId: string;
    rating: number;
    safetyCategory: SafetyIncidentCategory;
    comment: string | null;
  }): Promise<RideFeedbackDto> {
    const row = await this.prisma.rideFeedback.upsert({
      where: {
        rideBookingId_raterUserId_targetUserId: {
          rideBookingId: input.rideBookingId,
          raterUserId: input.raterUserId,
          targetUserId: input.targetUserId,
        },
      },
      create: input,
      update: {
        rating: input.rating,
        safetyCategory: input.safetyCategory,
        comment: input.comment,
      },
    });
    return mapFeedbackDto(row);
  }

  public async listFeedbackForBooking(rideBookingId: string): Promise<RideFeedbackDto[]> {
    const rows = await this.prisma.rideFeedback.findMany({
      where: { rideBookingId },
      orderBy: { createdAt: "desc" },
    });
    return rows.map(mapFeedbackDto);
  }
}

export class InMemorySafetyRepository implements SafetyRepository {
  public readonly locations = new Map<string, RideLiveLocationRecord & { driverProfileId: string }>();
  public readonly shareLinks = new Map<string, StoredShareLinkRecord>();
  public readonly sosAlerts = new Map<
    string,
    {
      id: string;
      rideBookingId: string | null;
      reporterUserId: string;
      reporterRole: string;
      latitude: number | null;
      longitude: number | null;
      notes: string;
      trustedContactShared: boolean;
      emergencyServicesAutoContacted: boolean;
      status: SosAlertStatus;
      resolvedById: string | null;
      resolvedAt: Date | null;
      createdAt: Date;
    }
  >();
  public readonly feedbacks = new Map<
    string,
    {
      id: string;
      rideBookingId: string;
      raterUserId: string;
      targetUserId: string;
      rating: number;
      safetyCategory: SafetyIncidentCategory;
      comment: string | null;
      createdAt: Date;
    }
  >();

  constructor(
    private readonly authRepo: InMemoryAuthRepository,
    private readonly tripsRepo: InMemoryTripsRepository,
    private readonly bookingsRepo: InMemoryRideBookingsRepository,
    private readonly dispatchRepo: InMemoryDriverDispatchRepository,
  ) {}

  public async getRideTrackingContext(bookingId: string): Promise<RideTrackingContext | null> {
    const b = this.bookingsRepo.bookings.get(bookingId);
    if (!b) return null;

    const assignment = [...this.dispatchRepo.assignments.values()]
      .filter((a) => a.rideBookingId === bookingId && (a.status === "ACCEPTED" || a.status === "COMPLETED"))
      .sort((a, b2) => b2.createdAt.getTime() - a.createdAt.getTime())[0];

    const driverProfile = assignment ? this.authRepo.drivers.get(assignment.driverProfileId) : undefined;
    const driverUser = driverProfile ? this.authRepo.users.get(driverProfile.userId) : undefined;
    const loc = this.locations.get(bookingId) ?? null;

    return {
      bookingId: b.id,
      status: b.status,
      pickupTerminal: b.pickupTerminal,
      vehicleCategory: b.vehicleCategory,
      vehicleLabel: VEHICLE_SPECS[b.vehicleCategory].label,
      members: b.members
        .filter((m) => ACTIVE_RIDE_MEMBER_STATUSES.includes(m.status))
        .sort((a, b2) => a.dropOffOrder - b2.dropOffOrder)
        .map((m) => {
          const prof = this.authRepo.passengers.get(m.passengerProfileId);
          const user = prof ? this.authRepo.users.get(prof.userId) : undefined;
          const trip = this.tripsRepo.trips.get(m.tripRequestId);
          return {
            passengerProfileId: m.passengerProfileId,
            userId: prof?.userId ?? "",
            fullName: user?.fullName ?? null,
            verificationStatus: prof?.verification.status ?? "PENDING",
            memberStatus: m.status,
            dropOffOrder: m.dropOffOrder,
            generalArea: m.generalArea,
            destinationLatitude: trip?.destinationLatitude ?? 19.06,
            destinationLongitude: trip?.destinationLongitude ?? 72.83,
            boardedAt: m.boardedAt ?? null,
            droppedOffAt: m.droppedOffAt ?? null,
          };
        }),
      driver:
        driverProfile && driverUser
          ? {
              driverProfileId: driverProfile.id,
              userId: driverUser.id,
              fullName: driverUser.fullName,
              phone: driverUser.phone,
              verified: driverProfile.verification.status === "VERIFIED",
              vehicleCategory: driverProfile.vehicleCategory,
              vehicleMakeModel: driverProfile.vehicleMakeModel,
              vehiclePlateNumber: driverProfile.vehiclePlateNumber,
            }
          : null,
      liveLocation: loc ? { ...loc } : null,
    };
  }

  public async listAdminUserIds(): Promise<string[]> {
    return [...this.authRepo.users.values()]
      .filter((u) => u.role === "ADMIN" && u.isActive)
      .map((u) => u.id);
  }

  public async upsertDriverLiveLocation(input: {
    rideBookingId: string;
    driverProfileId: string;
    latitude: number;
    longitude: number;
    heading: number | null;
    speedKmh: number | null;
    accuracyMeters: number | null;
    estimatedEtaMinutes: number | null;
    now: Date;
  }): Promise<RideLiveLocationRecord> {
    const record: RideLiveLocationRecord & { driverProfileId: string } = {
      driverProfileId: input.driverProfileId,
      latitude: input.latitude,
      longitude: input.longitude,
      heading: input.heading,
      speedKmh: input.speedKmh,
      accuracyMeters: input.accuracyMeters,
      driverConsentGranted: true,
      trackingActive: true,
      estimatedEtaMinutes: input.estimatedEtaMinutes,
      lastPingAt: input.now,
      stoppedAt: null,
    };
    this.locations.set(input.rideBookingId, record);
    return { ...record };
  }

  public async stopRideTracking(bookingId: string, now: Date): Promise<void> {
    const existing = this.locations.get(bookingId);
    if (existing) {
      existing.trackingActive = false;
      existing.stoppedAt = now;
    }
  }

  public async createShareLink(input: {
    rideBookingId: string;
    createdByUserId: string;
    tokenHash: string;
    recipientLabel: string | null;
    expiresAt: Date;
  }): Promise<StoredShareLinkRecord> {
    const record: StoredShareLinkRecord = {
      id: crypto.randomUUID(),
      ...input,
      revokedAt: null,
      createdAt: new Date(),
    };
    this.shareLinks.set(record.id, record);
    return record;
  }

  public async findShareLinkByTokenHash(tokenHash: string): Promise<StoredShareLinkRecord | null> {
    return [...this.shareLinks.values()].find((l) => l.tokenHash === tokenHash) ?? null;
  }

  public async findShareLinkById(linkId: string): Promise<StoredShareLinkRecord | null> {
    return this.shareLinks.get(linkId) ?? null;
  }

  public async listShareLinksForBooking(rideBookingId: string): Promise<TripShareLinkDto[]> {
    return [...this.shareLinks.values()]
      .filter((l) => l.rideBookingId === rideBookingId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .map(mapShareLinkDto);
  }

  public async revokeShareLink(linkId: string, now: Date): Promise<TripShareLinkDto | null> {
    const l = this.shareLinks.get(linkId);
    if (!l) return null;
    l.revokedAt = now;
    return mapShareLinkDto(l);
  }

  public async createSosAlert(input: {
    rideBookingId: string | null;
    reporterUserId: string;
    reporterRole: string;
    latitude: number | null;
    longitude: number | null;
    notes: string;
    trustedContactShared: boolean;
  }): Promise<SafetySosAlertDto> {
    const record = {
      id: crypto.randomUUID(),
      ...input,
      emergencyServicesAutoContacted: false,
      status: "OPEN" as SosAlertStatus,
      resolvedById: null,
      resolvedAt: null,
      createdAt: new Date(),
    };
    this.sosAlerts.set(record.id, record);
    return mapSosDto(record);
  }

  public async updateSosAlertStatus(
    alertId: string,
    status: "ACKNOWLEDGED" | "RESOLVED",
    resolvedById: string,
    now: Date,
  ): Promise<SafetySosAlertDto | null> {
    const a = this.sosAlerts.get(alertId);
    if (!a) return null;
    a.status = status;
    a.resolvedById = resolvedById;
    if (status === "RESOLVED") a.resolvedAt = now;
    return mapSosDto(a);
  }

  public async listAdminSafetyOverview(): Promise<AdminSafetyOverviewDto> {
    const alerts = [...this.sosAlerts.values()].sort(
      (a, b) => b.createdAt.getTime() - a.createdAt.getTime(),
    );
    const reports = [...this.feedbacks.values()]
      .filter((f) => f.safetyCategory !== "NONE")
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    return {
      success: true,
      openSosCount: alerts.filter((a) => a.status === "OPEN").length,
      alerts: alerts.map(mapSosDto),
      safetyReports: reports.map((r) => ({
        id: r.id,
        rideBookingId: r.rideBookingId,
        rating: r.rating,
        safetyCategory: r.safetyCategory,
        comment: r.comment,
        createdAt: r.createdAt.toISOString(),
      })),
    };
  }

  public async upsertRideFeedback(input: {
    rideBookingId: string;
    raterUserId: string;
    targetUserId: string;
    rating: number;
    safetyCategory: SafetyIncidentCategory;
    comment: string | null;
  }): Promise<RideFeedbackDto> {
    const key = `${input.rideBookingId}:${input.raterUserId}:${input.targetUserId}`;
    const record = {
      id: this.feedbacks.get(key)?.id ?? crypto.randomUUID(),
      ...input,
      createdAt: new Date(),
    };
    this.feedbacks.set(key, record);
    return mapFeedbackDto(record);
  }

  public async listFeedbackForBooking(rideBookingId: string): Promise<RideFeedbackDto[]> {
    return [...this.feedbacks.values()]
      .filter((f) => f.rideBookingId === rideBookingId)
      .map(mapFeedbackDto);
  }
}
