import crypto from "node:crypto";
import {
  ACTIVE_RIDE_MEMBER_STATUSES,
  extractGeneralDestinationArea,
  maskDocumentReference,
  maskPhoneNumber,
  MUMBAI_AIRPORT,
  type AdminAirportZoneDto,
  type AdminAuditLogDto,
  type AdminBusinessAnalyticsDto,
  type AdminDemandRouteDto,
  type AdminIncidentItemDto,
  type AdminLiveDriverDto,
  type AdminPaymentDisputeDto,
  type AdminPricingRuleDto,
  type AdminRideMonitorDto,
  type AdminVehicleRecordDto,
  type AdminVerificationRecordDto,
  type AirportTerminalType,
  type DriverAvailabilityStatus,
  type PaginatedResultDto,
  type PaymentDisputeStatus,
  type PaymentProviderMode,
  type RideBookingStatus,
  type SafetyIncidentCategory,
  type SettlementStatus,
  type SosAlertStatus,
  type VehicleCategory,
  type VerificationStatus,
} from "@aeropool/shared";
import type { Prisma, PrismaClient } from "@prisma/client";
import type { BookingPricingConfig } from "../../config/env.js";
import { AppError } from "../../shared/errors/app-error.js";
import type { InMemoryAuthRepository } from "../auth/auth.repository.js";
import type { InMemoryDriverDispatchRepository } from "../driver/dispatch.repository.js";
import type { InMemoryPaymentsRepository } from "../payments/payments.repository.js";
import type { InMemoryRideBookingsRepository } from "../rides/bookings.repository.js";
import type { InMemorySafetyRepository } from "../safety/safety.repository.js";
import type { InMemoryTripsRepository } from "../trips/trips.repository.js";

const ACTIVE_BOOKING_STATUSES: ReadonlySet<string> = new Set([
  "SEARCHING",
  "MATCHED",
  "AWAITING_ACCEPTANCE",
  "AWAITING_PAYMENT",
  "CONFIRMED",
  "DRIVER_ASSIGNED",
  "PICKUP",
  "IN_PROGRESS",
]);

const CONFIRMED_OR_FURTHER_STATUSES: ReadonlySet<string> = new Set([
  "CONFIRMED",
  "DRIVER_ASSIGNED",
  "PICKUP",
  "IN_PROGRESS",
  "COMPLETED",
]);

const VEHICLE_CATEGORIES: readonly VehicleCategory[] = ["SEDAN", "SUV", "XL_VAN"];

function isUniqueConstraintError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: string }).code === "P2002"
  );
}

function isMockIdentity(
  supabaseUserId: string | null | undefined,
  clerkUserId: string | null | undefined,
  firebaseUid: string | null | undefined,
): boolean {
  if (supabaseUserId) {
    return supabaseUserId.startsWith("mock:");
  }
  return Boolean(clerkUserId?.startsWith("mock:") || firebaseUid?.startsWith("mock:"));
}

function hasExpiredDriverDocs(
  v: {
    licenseExpiryDate: Date;
    insuranceExpiryDate?: Date | null;
    permitExpiryDate?: Date | null;
  },
  now = new Date(),
): boolean {
  if (v.licenseExpiryDate <= now) return true;
  if (v.insuranceExpiryDate && v.insuranceExpiryDate <= now) return true;
  if (v.permitExpiryDate && v.permitExpiryDate <= now) return true;
  return false;
}

function paginateItems<T>(items: T[], page: number, pageSize: number): PaginatedResultDto<T> {
  const total = items.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(Math.max(1, page), totalPages);
  const start = (safePage - 1) * pageSize;
  return {
    items: items.slice(start, start + pageSize),
    total,
    page: safePage,
    pageSize,
    totalPages,
  };
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function matchesSearch(search: string | undefined, fields: Array<string | null | undefined>): boolean {
  if (!search) return true;
  const needle = search.toLowerCase();
  return fields.some((f) => (f ?? "").toLowerCase().includes(needle));
}

export interface RecordAuditLogInput {
  adminUserId: string;
  adminEmail: string | null;
  action: string;
  entityType: string;
  entityId: string;
  reason?: string | null;
  metadata?: Record<string, unknown> | null;
}

export interface AdminUpdateVehicleInput {
  partnerOperatorName?: string | null;
  vehicleCategory?: VehicleCategory;
  vehicleMakeModel?: string;
  seatCapacity?: number;
  luggageCapacity?: number;
  preferredTerminal?: string;
  licenseExpiryDate?: string | null;
  insuranceExpiryDate?: string | null;
  permitExpiryDate?: string | null;
  verificationStatus?: VerificationStatus;
  rejectionReason?: string;
  reason: string;
}

export interface CreateAirportZoneInput {
  airportCode: string;
  terminalCode: string;
  name: string;
  terminalType: AirportTerminalType;
  pickupZoneLabel: string;
  latitude: number;
  longitude: number;
  isActive: boolean;
}

export interface UpdateAirportZoneInput {
  name?: string;
  terminalType?: AirportTerminalType;
  pickupZoneLabel?: string;
  latitude?: number;
  longitude?: number;
  isActive?: boolean;
}

export interface UpsertPricingRuleInput {
  baseFarePaise: number;
  perKmPaise: number;
  perMinutePaise: number;
  airportPickupChargePaise: number;
  tollEstimatePaise: number;
  platformCommissionBps: number;
  minSavingsBps: number;
  reservationTtlMinutes: number;
}

export interface AdminOperationsRepository {
  recordAuditLog(input: RecordAuditLogInput): Promise<AdminAuditLogDto>;
  listAuditLogs(query: {
    action?: string;
    entityType?: string;
    search?: string;
    page: number;
    pageSize: number;
  }): Promise<PaginatedResultDto<AdminAuditLogDto>>;

  listVerifications(query: {
    kind: "passenger" | "driver";
    status?: VerificationStatus;
    accountState: "all" | "active" | "suspended";
    search?: string;
    page: number;
    pageSize: number;
  }): Promise<PaginatedResultDto<AdminVerificationRecordDto>>;

  setUserSuspension(
    userId: string,
    adminUserId: string,
    suspended: boolean,
  ): Promise<{ userId: string; role: string; isActive: boolean }>;

  listVehicles(query: {
    category?: VehicleCategory;
    status?: VerificationStatus;
    search?: string;
    page: number;
    pageSize: number;
  }): Promise<PaginatedResultDto<AdminVehicleRecordDto>>;

  updateVehicleAndDocs(
    driverProfileId: string,
    adminUserId: string,
    input: AdminUpdateVehicleInput,
  ): Promise<AdminVehicleRecordDto>;

  listAirportZones(query: {
    airportCode?: string;
    activeOnly?: boolean;
    search?: string;
    page: number;
    pageSize: number;
  }): Promise<PaginatedResultDto<AdminAirportZoneDto>>;

  createAirportZone(input: CreateAirportZoneInput): Promise<AdminAirportZoneDto>;
  updateAirportZone(zoneId: string, input: UpdateAirportZoneInput): Promise<AdminAirportZoneDto>;

  listPricingRules(defaults: BookingPricingConfig): Promise<AdminPricingRuleDto[]>;
  upsertPricingRule(
    vehicleCategory: VehicleCategory,
    adminUserId: string,
    input: UpsertPricingRuleInput,
  ): Promise<AdminPricingRuleDto>;

  listRidesMonitor(query: {
    status?: RideBookingStatus;
    activeOnly?: boolean;
    terminalCode?: string;
    search?: string;
    page: number;
    pageSize: number;
  }): Promise<{
    summary: { activeRides: number; onlineDrivers: number; onTripDrivers: number };
    rides: PaginatedResultDto<AdminRideMonitorDto>;
  }>;

  listLiveDrivers(query: {
    availability?: DriverAvailabilityStatus;
    terminalCode?: string;
    search?: string;
    page: number;
    pageSize: number;
  }): Promise<PaginatedResultDto<AdminLiveDriverDto>>;

  adminCancelRideBooking(
    bookingId: string,
    reason: string,
  ): Promise<{ bookingId: string; status: RideBookingStatus; capturedPaymentIds: string[] }>;

  listDisputes(query: {
    status?: PaymentDisputeStatus;
    search?: string;
    page: number;
    pageSize: number;
  }): Promise<PaginatedResultDto<AdminPaymentDisputeDto>>;

  createDispute(input: {
    paymentId: string;
    reason: string;
    openedByUserId: string;
  }): Promise<AdminPaymentDisputeDto>;

  resolveDispute(
    disputeId: string,
    adminUserId: string,
    input: {
      status: "UNDER_REVIEW" | "RESOLVED_REFUNDED" | "REJECTED";
      resolutionNotes: string;
      memberPaymentResolution?: "PAID_CASH" | "AWAITING_PAYMENT" | "WAIVED";
    },
  ): Promise<AdminPaymentDisputeDto>;

  listIncidents(query: {
    type: "all" | "sos" | "complaints";
    status?: SosAlertStatus;
    category?: SafetyIncidentCategory;
    search?: string;
    page: number;
    pageSize: number;
  }): Promise<PaginatedResultDto<AdminIncidentItemDto>>;

  getBusinessAnalytics(query: {
    airportCode?: string;
    from?: string;
    to?: string;
  }): Promise<AdminBusinessAnalyticsDto>;
}

function buildDefaultPricingRule(
  category: VehicleCategory,
  defaults: BookingPricingConfig,
): AdminPricingRuleDto {
  const card = defaults.rateCards[category];
  return {
    vehicleCategory: category,
    baseFarePaise: card.baseFarePaise,
    perKmPaise: card.perKmPaise,
    perMinutePaise: card.perMinPaise,
    airportPickupChargePaise: card.airportPickupChargePaise,
    tollEstimatePaise: card.tollEstimatePaise,
    platformCommissionBps: defaults.platformCommissionBps,
    minSavingsBps: defaults.minSavingsBps,
    reservationTtlMinutes: defaults.reservationTtlMinutes,
    source: "default",
    updatedById: null,
    updatedAt: null,
  };
}

export class PrismaAdminOperationsRepository implements AdminOperationsRepository {
  constructor(private readonly prisma: PrismaClient) {}

  public async recordAuditLog(input: RecordAuditLogInput): Promise<AdminAuditLogDto> {
    const row = await this.prisma.adminAuditLog.create({
      data: {
        adminUserId: input.adminUserId,
        adminEmail: input.adminEmail,
        action: input.action,
        entityType: input.entityType,
        entityId: input.entityId,
        reason: input.reason ?? null,
        metadataJson: (input.metadata ?? undefined) as Prisma.InputJsonValue | undefined,
      },
    });
    return {
      id: row.id,
      adminUserId: row.adminUserId,
      adminEmail: row.adminEmail,
      action: row.action,
      entityType: row.entityType,
      entityId: row.entityId,
      reason: row.reason,
      metadata: (row.metadataJson as Record<string, unknown> | null) ?? null,
      createdAt: row.createdAt.toISOString(),
    };
  }

  public async listAuditLogs(query: {
    action?: string;
    entityType?: string;
    search?: string;
    page: number;
    pageSize: number;
  }): Promise<PaginatedResultDto<AdminAuditLogDto>> {
    const where: Prisma.AdminAuditLogWhereInput = {};
    if (query.action) where.action = query.action;
    if (query.entityType) where.entityType = query.entityType;
    if (query.search) {
      where.OR = [
        { action: { contains: query.search, mode: "insensitive" } },
        { entityType: { contains: query.search, mode: "insensitive" } },
        { entityId: { contains: query.search, mode: "insensitive" } },
        { adminEmail: { contains: query.search, mode: "insensitive" } },
        { reason: { contains: query.search, mode: "insensitive" } },
      ];
    }

    const [total, rows] = await Promise.all([
      this.prisma.adminAuditLog.count({ where }),
      this.prisma.adminAuditLog.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
    ]);

    return {
      items: rows.map((row) => ({
        id: row.id,
        adminUserId: row.adminUserId,
        adminEmail: row.adminEmail,
        action: row.action,
        entityType: row.entityType,
        entityId: row.entityId,
        reason: row.reason,
        metadata: (row.metadataJson as Record<string, unknown> | null) ?? null,
        createdAt: row.createdAt.toISOString(),
      })),
      total,
      page: query.page,
      pageSize: query.pageSize,
      totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
    };
  }

  public async listVerifications(query: {
    kind: "passenger" | "driver";
    status?: VerificationStatus;
    accountState: "all" | "active" | "suspended";
    search?: string;
    page: number;
    pageSize: number;
  }): Promise<PaginatedResultDto<AdminVerificationRecordDto>> {
    const now = new Date();
    if (query.kind === "passenger") {
      const rows = await this.prisma.passengerProfile.findMany({
        include: { user: true, verification: true },
        orderBy: { createdAt: "desc" },
      });
      const mapped: AdminVerificationRecordDto[] = [];
      for (const row of rows) {
        if (!row.verification) continue;
        const status = row.verification.status as VerificationStatus;
        if (query.status && status !== query.status) continue;
        if (query.accountState === "active" && !row.user.isActive) continue;
        if (query.accountState === "suspended" && row.user.isActive) continue;
        if (
          !matchesSearch(query.search, [
            row.user.fullName,
            row.user.email,
            row.id,
            row.userId,
            row.verification.documentType,
          ])
        ) {
          continue;
        }
        mapped.push({
          kind: "passenger",
          profileId: row.id,
          userId: row.userId,
          fullName: row.user.fullName,
          email: row.user.email,
          phoneMasked: row.user.phone ? maskPhoneNumber(row.user.phone) : null,
          isActive: row.user.isActive,
          isMockIdentity: isMockIdentity(row.user.supabaseUserId, row.user.clerkUserId, row.user.firebaseUid),
          status,
          documentLabel: row.verification.documentType ?? "UNKNOWN",
          documentReferenceMasked: maskDocumentReference(row.verification.documentReference),
          vehicleSummary: null,
          hasExpiredDocuments: false,
          submittedAt: row.verification.submittedAt.toISOString(),
          reviewedAt: row.verification.reviewedAt ? row.verification.reviewedAt.toISOString() : null,
          rejectionReason: row.verification.rejectionReason,
        });
      }
      return paginateItems(mapped, query.page, query.pageSize);
    }

    const rows = await this.prisma.driverProfile.findMany({
      include: { user: true, verification: true },
      orderBy: { createdAt: "desc" },
    });
    const mapped: AdminVerificationRecordDto[] = [];
    for (const row of rows) {
      if (!row.verification) continue;
      const status = row.verification.status as VerificationStatus;
      if (query.status && status !== query.status) continue;
      if (query.accountState === "active" && !row.user.isActive) continue;
      if (query.accountState === "suspended" && row.user.isActive) continue;
      if (
        !matchesSearch(query.search, [
          row.user.fullName,
          row.user.email,
          row.vehicleMakeModel,
          row.vehiclePlateNumber,
          row.partnerOperatorName,
          row.id,
        ])
      ) {
        continue;
      }
      mapped.push({
        kind: "driver",
        profileId: row.id,
        userId: row.userId,
        fullName: row.user.fullName,
        email: row.user.email,
        phoneMasked: row.user.phone ? maskPhoneNumber(row.user.phone) : null,
        isActive: row.user.isActive,
        isMockIdentity: isMockIdentity(row.user.supabaseUserId, row.user.clerkUserId, row.user.firebaseUid),
        status,
        documentLabel: "DRIVING_LICENSE_AND_RC",
        documentReferenceMasked: `DL ${maskDocumentReference(row.verification.licenseNumber)} / RC ${maskDocumentReference(row.verification.rcNumber)}`,
        vehicleSummary: `${row.vehicleCategory} • ${row.vehicleMakeModel} (${row.vehiclePlateNumber})`,
        hasExpiredDocuments: hasExpiredDriverDocs(row.verification, now),
        submittedAt: row.verification.submittedAt.toISOString(),
        reviewedAt: row.verification.reviewedAt ? row.verification.reviewedAt.toISOString() : null,
        rejectionReason: row.verification.rejectionReason,
      });
    }
    return paginateItems(mapped, query.page, query.pageSize);
  }

  public async setUserSuspension(
    userId: string,
    adminUserId: string,
    suspended: boolean,
  ): Promise<{ userId: string; role: string; isActive: boolean }> {
    if (userId === adminUserId && suspended) {
      throw new AppError(
        "Administrators cannot suspend their own account.",
        400,
        "CANNOT_SUSPEND_SELF",
      );
    }
    const existing = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { driverProfile: true },
    });
    if (!existing) {
      throw new AppError("User account not found.", 404, "USER_NOT_FOUND");
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const user = await tx.user.update({
        where: { id: userId },
        data: { isActive: !suspended },
      });
      if (suspended && existing.driverProfile) {
        await tx.driverProfile.update({
          where: { id: existing.driverProfile.id },
          data: { availabilityStatus: "OFFLINE" },
        });
      }
      return user;
    });

    return { userId: updated.id, role: updated.role, isActive: updated.isActive };
  }

  public async listVehicles(query: {
    category?: VehicleCategory;
    status?: VerificationStatus;
    search?: string;
    page: number;
    pageSize: number;
  }): Promise<PaginatedResultDto<AdminVehicleRecordDto>> {
    const now = new Date();
    const rows = await this.prisma.driverProfile.findMany({
      include: { user: true, verification: true },
      orderBy: { updatedAt: "desc" },
    });

    const mapped: AdminVehicleRecordDto[] = [];
    for (const row of rows) {
      if (!row.verification) continue;
      const cat = row.vehicleCategory as VehicleCategory;
      const status = row.verification.status as VerificationStatus;
      if (query.category && cat !== query.category) continue;
      if (query.status && status !== query.status) continue;
      if (
        !matchesSearch(query.search, [
          row.user.fullName,
          row.vehicleMakeModel,
          row.vehiclePlateNumber,
          row.partnerOperatorName,
          row.preferredTerminal,
        ])
      ) {
        continue;
      }
      mapped.push({
        driverProfileId: row.id,
        userId: row.userId,
        driverName: row.user.fullName,
        driverActive: row.user.isActive,
        isMockIdentity: isMockIdentity(row.user.supabaseUserId, row.user.clerkUserId, row.user.firebaseUid),
        partnerOperatorName: row.partnerOperatorName,
        vehicleCategory: cat,
        vehicleMakeModel: row.vehicleMakeModel,
        vehiclePlateNumber: row.vehiclePlateNumber,
        seatCapacity: row.seatCapacity,
        luggageCapacity: row.luggageCapacity,
        preferredTerminal: row.preferredTerminal,
        availabilityStatus: row.availabilityStatus as DriverAvailabilityStatus,
        verificationStatus: status,
        licenseExpiryDate: row.verification.licenseExpiryDate.toISOString(),
        insuranceExpiryDate: row.verification.insuranceExpiryDate
          ? row.verification.insuranceExpiryDate.toISOString()
          : null,
        permitExpiryDate: row.verification.permitExpiryDate
          ? row.verification.permitExpiryDate.toISOString()
          : null,
        rcReferenceMasked: maskDocumentReference(row.verification.rcNumber),
        permitReferenceMasked: row.verification.commercialPermitRef
          ? maskDocumentReference(row.verification.commercialPermitRef)
          : null,
        hasExpiredDocuments: hasExpiredDriverDocs(row.verification, now),
        rejectionReason: row.verification.rejectionReason,
        updatedAt: row.updatedAt.toISOString(),
      });
    }
    return paginateItems(mapped, query.page, query.pageSize);
  }

  public async updateVehicleAndDocs(
    driverProfileId: string,
    adminUserId: string,
    input: AdminUpdateVehicleInput,
  ): Promise<AdminVehicleRecordDto> {
    const existing = await this.prisma.driverProfile.findUnique({
      where: { id: driverProfileId },
      include: { user: true, verification: true },
    });
    if (!existing || !existing.verification) {
      throw new AppError("Driver vehicle record not found.", 404, "PROFILE_NOT_FOUND");
    }

    const nextLicenseExpiry =
      input.licenseExpiryDate !== undefined && input.licenseExpiryDate !== null
        ? new Date(input.licenseExpiryDate)
        : existing.verification.licenseExpiryDate;
    const nextInsuranceExpiry =
      input.insuranceExpiryDate === undefined
        ? existing.verification.insuranceExpiryDate
        : input.insuranceExpiryDate === null
          ? null
          : new Date(input.insuranceExpiryDate);
    const nextPermitExpiry =
      input.permitExpiryDate === undefined
        ? existing.verification.permitExpiryDate
        : input.permitExpiryDate === null
          ? null
          : new Date(input.permitExpiryDate);

    const now = new Date();
    if (input.verificationStatus === "VERIFIED") {
      if (isMockIdentity(existing.user.supabaseUserId, existing.user.clerkUserId, existing.user.firebaseUid)) {
        throw new AppError(
          "Mock identities cannot be marked as verified.",
          400,
          "MOCK_IDENTITY_CANNOT_BE_VERIFIED",
        );
      }
      if (
        hasExpiredDriverDocs(
          {
            licenseExpiryDate: nextLicenseExpiry,
            insuranceExpiryDate: nextInsuranceExpiry,
            permitExpiryDate: nextPermitExpiry,
          },
          now,
        )
      ) {
        throw new AppError(
          "Cannot approve vehicle/driver: driving license, insurance, or commercial permit is expired.",
          400,
          "EXPIRED_DRIVER_DOCUMENT",
        );
      }
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      await tx.driverProfile.update({
        where: { id: driverProfileId },
        data: {
          ...(input.partnerOperatorName !== undefined
            ? { partnerOperatorName: input.partnerOperatorName }
            : {}),
          ...(input.vehicleCategory !== undefined ? { vehicleCategory: input.vehicleCategory } : {}),
          ...(input.vehicleMakeModel !== undefined
            ? { vehicleMakeModel: input.vehicleMakeModel }
            : {}),
          ...(input.seatCapacity !== undefined ? { seatCapacity: input.seatCapacity } : {}),
          ...(input.luggageCapacity !== undefined
            ? { luggageCapacity: input.luggageCapacity }
            : {}),
          ...(input.preferredTerminal !== undefined
            ? { preferredTerminal: input.preferredTerminal }
            : {}),
          ...(input.verificationStatus === "REJECTED" ? { availabilityStatus: "OFFLINE" } : {}),
        },
      });

      await tx.driverDocumentVerification.update({
        where: { driverProfileId },
        data: {
          licenseExpiryDate: nextLicenseExpiry,
          insuranceExpiryDate: nextInsuranceExpiry,
          permitExpiryDate: nextPermitExpiry,
          ...(input.verificationStatus !== undefined
            ? {
                status: input.verificationStatus,
                rejectionReason:
                  input.verificationStatus === "REJECTED" ? input.rejectionReason ?? null : null,
                reviewedAt: now,
                reviewedById: adminUserId,
              }
            : {}),
        },
      });

      return tx.driverProfile.findUniqueOrThrow({
        where: { id: driverProfileId },
        include: { user: true, verification: true },
      });
    });

    const v = updated.verification!;
    return {
      driverProfileId: updated.id,
      userId: updated.userId,
      driverName: updated.user.fullName,
      driverActive: updated.user.isActive,
      isMockIdentity: isMockIdentity(updated.user.supabaseUserId, updated.user.clerkUserId, updated.user.firebaseUid),
      partnerOperatorName: updated.partnerOperatorName,
      vehicleCategory: updated.vehicleCategory as VehicleCategory,
      vehicleMakeModel: updated.vehicleMakeModel,
      vehiclePlateNumber: updated.vehiclePlateNumber,
      seatCapacity: updated.seatCapacity,
      luggageCapacity: updated.luggageCapacity,
      preferredTerminal: updated.preferredTerminal,
      availabilityStatus: updated.availabilityStatus as DriverAvailabilityStatus,
      verificationStatus: v.status as VerificationStatus,
      licenseExpiryDate: v.licenseExpiryDate.toISOString(),
      insuranceExpiryDate: v.insuranceExpiryDate ? v.insuranceExpiryDate.toISOString() : null,
      permitExpiryDate: v.permitExpiryDate ? v.permitExpiryDate.toISOString() : null,
      rcReferenceMasked: maskDocumentReference(v.rcNumber),
      permitReferenceMasked: v.commercialPermitRef
        ? maskDocumentReference(v.commercialPermitRef)
        : null,
      hasExpiredDocuments: hasExpiredDriverDocs(v, now),
      rejectionReason: v.rejectionReason,
      updatedAt: updated.updatedAt.toISOString(),
    };
  }

  public async listAirportZones(query: {
    airportCode?: string;
    activeOnly?: boolean;
    search?: string;
    page: number;
    pageSize: number;
  }): Promise<PaginatedResultDto<AdminAirportZoneDto>> {
    const where: Prisma.AirportZoneWhereInput = {};
    if (query.airportCode) where.airportCode = query.airportCode;
    if (query.activeOnly) where.isActive = true;
    if (query.search) {
      where.OR = [
        { airportCode: { contains: query.search, mode: "insensitive" } },
        { terminalCode: { contains: query.search, mode: "insensitive" } },
        { name: { contains: query.search, mode: "insensitive" } },
        { pickupZoneLabel: { contains: query.search, mode: "insensitive" } },
      ];
    }

    const [total, rows] = await Promise.all([
      this.prisma.airportZone.count({ where }),
      this.prisma.airportZone.findMany({
        where,
        orderBy: [{ airportCode: "asc" }, { terminalCode: "asc" }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
    ]);

    return {
      items: rows.map((r) => ({
        id: r.id,
        airportCode: r.airportCode,
        terminalCode: r.terminalCode,
        name: r.name,
        terminalType: r.terminalType as AirportTerminalType,
        pickupZoneLabel: r.pickupZoneLabel,
        latitude: r.latitude,
        longitude: r.longitude,
        isActive: r.isActive,
        createdAt: r.createdAt.toISOString(),
        updatedAt: r.updatedAt.toISOString(),
      })),
      total,
      page: query.page,
      pageSize: query.pageSize,
      totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
    };
  }

  public async createAirportZone(input: CreateAirportZoneInput): Promise<AdminAirportZoneDto> {
    try {
      const created = await this.prisma.airportZone.create({
        data: {
          airportCode: input.airportCode,
          terminalCode: input.terminalCode,
          name: input.name,
          terminalType: input.terminalType,
          pickupZoneLabel: input.pickupZoneLabel,
          latitude: input.latitude,
          longitude: input.longitude,
          isActive: input.isActive,
        },
      });
      await this.prisma.$executeRaw`
        UPDATE "AirportZone"
        SET "location" = ST_SetSRID(ST_MakePoint(${input.longitude}, ${input.latitude}), 4326)::geography
        WHERE "id" = ${created.id}
      `;
      return {
        id: created.id,
        airportCode: created.airportCode,
        terminalCode: created.terminalCode,
        name: created.name,
        terminalType: created.terminalType as AirportTerminalType,
        pickupZoneLabel: created.pickupZoneLabel,
        latitude: created.latitude,
        longitude: created.longitude,
        isActive: created.isActive,
        createdAt: created.createdAt.toISOString(),
        updatedAt: created.updatedAt.toISOString(),
      };
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        throw new AppError(
          `Pickup zone for ${input.airportCode} ${input.terminalCode} already exists.`,
          409,
          "DUPLICATE_AIRPORT_ZONE",
        );
      }
      throw error;
    }
  }

  public async updateAirportZone(
    zoneId: string,
    input: UpdateAirportZoneInput,
  ): Promise<AdminAirportZoneDto> {
    const existing = await this.prisma.airportZone.findUnique({ where: { id: zoneId } });
    if (!existing) {
      throw new AppError("Airport pickup zone not found.", 404, "NOT_FOUND");
    }

    const updated = await this.prisma.airportZone.update({
      where: { id: zoneId },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.terminalType !== undefined ? { terminalType: input.terminalType } : {}),
        ...(input.pickupZoneLabel !== undefined ? { pickupZoneLabel: input.pickupZoneLabel } : {}),
        ...(input.latitude !== undefined ? { latitude: input.latitude } : {}),
        ...(input.longitude !== undefined ? { longitude: input.longitude } : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
      },
    });

    if (input.latitude !== undefined || input.longitude !== undefined) {
      await this.prisma.$executeRaw`
        UPDATE "AirportZone"
        SET "location" = ST_SetSRID(ST_MakePoint(${updated.longitude}, ${updated.latitude}), 4326)::geography
        WHERE "id" = ${updated.id}
      `;
    }

    return {
      id: updated.id,
      airportCode: updated.airportCode,
      terminalCode: updated.terminalCode,
      name: updated.name,
      terminalType: updated.terminalType as AirportTerminalType,
      pickupZoneLabel: updated.pickupZoneLabel,
      latitude: updated.latitude,
      longitude: updated.longitude,
      isActive: updated.isActive,
      createdAt: updated.createdAt.toISOString(),
      updatedAt: updated.updatedAt.toISOString(),
    };
  }

  public async listPricingRules(defaults: BookingPricingConfig): Promise<AdminPricingRuleDto[]> {
    const rows = await this.prisma.pricingRuleConfig.findMany();
    const byCat = new Map(rows.map((r) => [r.vehicleCategory as VehicleCategory, r]));

    return VEHICLE_CATEGORIES.map((category) => {
      const stored = byCat.get(category);
      if (!stored) return buildDefaultPricingRule(category, defaults);
      return {
        vehicleCategory: category,
        baseFarePaise: stored.baseFarePaise,
        perKmPaise: stored.perKmPaise,
        perMinutePaise: stored.perMinutePaise,
        airportPickupChargePaise: stored.airportPickupChargePaise,
        tollEstimatePaise: stored.tollEstimatePaise,
        platformCommissionBps: stored.platformCommissionBps,
        minSavingsBps: stored.minSavingsBps,
        reservationTtlMinutes: stored.reservationTtlMinutes,
        source: "database",
        updatedById: stored.updatedById,
        updatedAt: stored.updatedAt.toISOString(),
      };
    });
  }

  public async upsertPricingRule(
    vehicleCategory: VehicleCategory,
    adminUserId: string,
    input: UpsertPricingRuleInput,
  ): Promise<AdminPricingRuleDto> {
    const row = await this.prisma.pricingRuleConfig.upsert({
      where: { vehicleCategory },
      create: {
        vehicleCategory,
        ...input,
        updatedById: adminUserId,
      },
      update: {
        ...input,
        updatedById: adminUserId,
      },
    });
    return {
      vehicleCategory: row.vehicleCategory as VehicleCategory,
      baseFarePaise: row.baseFarePaise,
      perKmPaise: row.perKmPaise,
      perMinutePaise: row.perMinutePaise,
      airportPickupChargePaise: row.airportPickupChargePaise,
      tollEstimatePaise: row.tollEstimatePaise,
      platformCommissionBps: row.platformCommissionBps,
      minSavingsBps: row.minSavingsBps,
      reservationTtlMinutes: row.reservationTtlMinutes,
      source: "database",
      updatedById: row.updatedById,
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  public async listRidesMonitor(query: {
    status?: RideBookingStatus;
    activeOnly?: boolean;
    terminalCode?: string;
    search?: string;
    page: number;
    pageSize: number;
  }): Promise<{
    summary: { activeRides: number; onlineDrivers: number; onTripDrivers: number };
    rides: PaginatedResultDto<AdminRideMonitorDto>;
  }> {
    const [bookings, onlineDrivers, onTripDrivers] = await Promise.all([
      this.prisma.rideBooking.findMany({
        include: {
          members: { orderBy: { dropOffOrder: "asc" } },
          assignments: {
            where: { status: { in: ["ACCEPTED", "COMPLETED", "OFFERED"] } },
            include: { driverProfile: { include: { user: true } } },
            orderBy: { createdAt: "desc" },
          },
        },
        orderBy: { updatedAt: "desc" },
      }),
      this.prisma.driverProfile.count({ where: { availabilityStatus: "ONLINE" } }),
      this.prisma.driverProfile.count({ where: { availabilityStatus: "ON_TRIP" } }),
    ]);

    const activeRides = bookings.filter((b) => ACTIVE_BOOKING_STATUSES.has(b.status)).length;
    const mapped: AdminRideMonitorDto[] = [];
    for (const b of bookings) {
      const status = b.status as RideBookingStatus;
      if (query.status && status !== query.status) continue;
      if (query.activeOnly && !ACTIVE_BOOKING_STATUSES.has(status)) continue;
      if (query.terminalCode && b.pickupTerminal !== query.terminalCode) continue;

      const activeMembers = b.members.filter((m) =>
        ACTIVE_RIDE_MEMBER_STATUSES.includes(m.status as (typeof ACTIVE_RIDE_MEMBER_STATUSES)[number]),
      );
      const dropOffAreas = [...new Set(activeMembers.map((m) => m.generalArea))];
      const assigned = b.assignments.find((a) => a.status === "ACCEPTED" || a.status === "COMPLETED");
      const driverName = assigned?.driverProfile.user.fullName ?? null;
      const driverPhoneMasked = assigned?.driverProfile.user.phone
        ? maskPhoneNumber(assigned.driverProfile.user.phone)
        : null;
      const vehiclePlateNumber = assigned?.driverProfile.vehiclePlateNumber ?? null;

      if (
        !matchesSearch(query.search, [
          b.id,
          b.pickupTerminal,
          b.status,
          driverName,
          vehiclePlateNumber,
          ...dropOffAreas,
        ])
      ) {
        continue;
      }

      mapped.push({
        bookingId: b.id,
        status,
        airportCode: b.airportCode,
        pickupTerminal: b.pickupTerminal,
        vehicleCategory: b.vehicleCategory as VehicleCategory,
        passengerCount: activeMembers.length,
        totalSeatsUsed: b.totalSeatsUsed,
        maxSeats: b.maxSeats,
        quotedGroupFarePaise: b.quotedGroupFarePaise,
        platformCommissionPaise: b.platformCommissionPaise,
        driverPayoutPaise: b.driverPayoutPaise,
        dropOffAreas,
        driverName,
        driverPhoneMasked,
        vehiclePlateNumber,
        plannedPickupAt: b.plannedPickupAt.toISOString(),
        cancellationReason: b.cancellationReason,
        updatedAt: b.updatedAt.toISOString(),
      });
    }

    return {
      summary: { activeRides, onlineDrivers, onTripDrivers },
      rides: paginateItems(mapped, query.page, query.pageSize),
    };
  }

  public async listLiveDrivers(query: {
    availability?: DriverAvailabilityStatus;
    terminalCode?: string;
    search?: string;
    page: number;
    pageSize: number;
  }): Promise<PaginatedResultDto<AdminLiveDriverDto>> {
    const rows = await this.prisma.driverProfile.findMany({
      include: {
        user: true,
        verification: true,
        assignments: { where: { status: { in: ["OFFERED", "ACCEPTED"] } }, select: { id: true } },
      },
      orderBy: [{ availabilityStatus: "asc" }, { updatedAt: "desc" }],
    });

    const mapped: AdminLiveDriverDto[] = [];
    for (const row of rows) {
      const availability = row.availabilityStatus as DriverAvailabilityStatus;
      if (query.availability && availability !== query.availability) continue;
      if (query.terminalCode && row.preferredTerminal !== query.terminalCode) continue;
      if (
        !matchesSearch(query.search, [
          row.user.fullName,
          row.vehicleMakeModel,
          row.vehiclePlateNumber,
          row.preferredTerminal,
        ])
      ) {
        continue;
      }
      mapped.push({
        driverProfileId: row.id,
        userId: row.userId,
        fullName: row.user.fullName,
        phoneMasked: row.user.phone ? maskPhoneNumber(row.user.phone) : null,
        isActive: row.user.isActive,
        vehicleCategory: row.vehicleCategory as VehicleCategory,
        vehicleMakeModel: row.vehicleMakeModel,
        vehiclePlateNumber: row.vehiclePlateNumber,
        seatCapacity: row.seatCapacity,
        luggageCapacity: row.luggageCapacity,
        availabilityStatus: availability,
        preferredTerminal: row.preferredTerminal,
        verificationStatus: (row.verification?.status as VerificationStatus | undefined) ?? "PENDING",
        lastLocationAt: row.lastLocationAt ? row.lastLocationAt.toISOString() : null,
        hasActiveAssignment: row.assignments.length > 0,
      });
    }
    return paginateItems(mapped, query.page, query.pageSize);
  }

  public async adminCancelRideBooking(
    bookingId: string,
    reason: string,
  ): Promise<{ bookingId: string; status: RideBookingStatus; capturedPaymentIds: string[] }> {
    return this.prisma.$transaction(async (tx) => {
      const booking = await tx.rideBooking.findUnique({
        where: { id: bookingId },
        include: {
          members: true,
          assignments: { where: { status: { in: ["OFFERED", "ACCEPTED"] } } },
          payments: { where: { status: { in: ["CAPTURED", "PARTIALLY_REFUNDED"] } } },
        },
      });
      if (!booking) {
        throw new AppError("Ride booking not found.", 404, "BOOKING_NOT_FOUND");
      }
      if (booking.status === "COMPLETED" || booking.status === "CANCELLED") {
        throw new AppError(
          `Cannot cancel a ride that is already ${booking.status}.`,
          409,
          "INVALID_STATE_TRANSITION",
        );
      }

      await tx.rideBooking.update({
        where: { id: bookingId },
        data: { status: "CANCELLED", cancellationReason: `Admin cancelled: ${reason}` },
      });
      await tx.rideBookingMember.updateMany({
        where: {
          rideBookingId: bookingId,
          status: { in: ["RESERVED", "ACCEPTED", "REACCEPTANCE_REQUIRED"] },
        },
        data: { status: "CANCELLED" },
      });
      const tripIds = booking.members.map((m) => m.tripRequestId);
      if (tripIds.length > 0) {
        await tx.passengerTripRequest.updateMany({
          where: { id: { in: tripIds }, status: "MATCHED" },
          data: { status: "UNMATCHED" },
        });
      }
      for (const a of booking.assignments) {
        await tx.driverAssignment.update({
          where: { id: a.id },
          data: {
            status: "CANCELLED",
            payoutStatus: "CANCELLED",
            cancellationReason: `Admin cancelled: ${reason}`,
          },
        });
        await tx.driverProfile.updateMany({
          where: { id: a.driverProfileId, availabilityStatus: "ON_TRIP" },
          data: { availabilityStatus: "ONLINE" },
        });
      }

      return {
        bookingId,
        status: "CANCELLED" as RideBookingStatus,
        capturedPaymentIds: booking.payments
          .filter((p) => p.amountPaise - p.refundedAmountPaise > 0)
          .map((p) => p.id),
      };
    });
  }

  public async listDisputes(query: {
    status?: PaymentDisputeStatus;
    search?: string;
    page: number;
    pageSize: number;
  }): Promise<PaginatedResultDto<AdminPaymentDisputeDto>> {
    const rows = await this.prisma.paymentDispute.findMany({
      where: query.status ? { status: query.status } : undefined,
      orderBy: { createdAt: "desc" },
    });
    const paymentIds = [
      ...new Set(rows.map((r) => r.paymentId).filter((id): id is string => Boolean(id))),
    ];
    const payments =
      paymentIds.length > 0
        ? await this.prisma.passengerPayment.findMany({ where: { id: { in: paymentIds } } })
        : [];
    const paymentMap = new Map(payments.map((p) => [p.id, p]));
    const memberIds = [
      ...new Set(rows.map((r) => r.bookingMemberId).filter((id): id is string => Boolean(id))),
    ];
    const members =
      memberIds.length > 0
        ? await this.prisma.rideBookingMember.findMany({ where: { id: { in: memberIds } } })
        : [];
    const memberMap = new Map(members.map((m) => [m.id, m]));

    const mapped: AdminPaymentDisputeDto[] = [];
    for (const d of rows) {
      const p = d.paymentId ? paymentMap.get(d.paymentId) : undefined;
      const m = d.bookingMemberId ? memberMap.get(d.bookingMemberId) : undefined;
      const item: AdminPaymentDisputeDto = {
        id: d.id,
        paymentId: d.paymentId,
        bookingMemberId: d.bookingMemberId,
        paymentChannel: (d.paymentChannel as "UPI" | "CASH") ?? "UPI",
        openedByRole: d.openedByRole,
        rideBookingId: d.rideBookingId,
        razorpayOrderId:
          p?.razorpayOrderId ?? (d.paymentChannel === "CASH" ? "CASH_DIRECT_TO_DRIVER" : "UNKNOWN"),
        amountPaise: p?.amountPaise ?? m?.totalFarePaise ?? 0,
        refundedAmountPaise: p?.refundedAmountPaise ?? 0,
        paymentStatus: p?.status ?? m?.paymentStatus ?? "UNKNOWN",
        status: d.status as PaymentDisputeStatus,
        reason: d.reason,
        resolutionNotes: d.resolutionNotes,
        openedByUserId: d.openedByUserId,
        resolvedById: d.resolvedById,
        createdAt: d.createdAt.toISOString(),
        resolvedAt: d.resolvedAt ? d.resolvedAt.toISOString() : null,
        updatedAt: d.updatedAt.toISOString(),
      };
      if (
        !matchesSearch(query.search, [
          item.id,
          item.paymentId ?? "",
          item.bookingMemberId ?? "",
          item.rideBookingId,
          item.razorpayOrderId,
          item.reason,
          item.resolutionNotes,
        ])
      ) {
        continue;
      }
      mapped.push(item);
    }
    return paginateItems(mapped, query.page, query.pageSize);
  }

  public async createDispute(input: {
    paymentId: string;
    reason: string;
    openedByUserId: string;
  }): Promise<AdminPaymentDisputeDto> {
    const payment = await this.prisma.passengerPayment.findUnique({
      where: { id: input.paymentId },
    });
    if (!payment) {
      throw new AppError("Payment record not found.", 404, "PAYMENT_NOT_FOUND");
    }

    const row = await this.prisma.paymentDispute.create({
      data: {
        paymentId: payment.id,
        rideBookingId: payment.rideBookingId,
        status: "OPEN",
        reason: input.reason,
        openedByUserId: input.openedByUserId,
      },
    });
    return {
      id: row.id,
      paymentId: row.paymentId,
      rideBookingId: row.rideBookingId,
      razorpayOrderId: payment.razorpayOrderId,
      amountPaise: payment.amountPaise,
      refundedAmountPaise: payment.refundedAmountPaise,
      paymentStatus: payment.status,
      status: row.status as PaymentDisputeStatus,
      reason: row.reason,
      resolutionNotes: row.resolutionNotes,
      openedByUserId: row.openedByUserId,
      resolvedById: row.resolvedById,
      createdAt: row.createdAt.toISOString(),
      resolvedAt: null,
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  public async resolveDispute(
    disputeId: string,
    adminUserId: string,
    input: {
      status: "UNDER_REVIEW" | "RESOLVED_REFUNDED" | "REJECTED";
      resolutionNotes: string;
      memberPaymentResolution?: "PAID_CASH" | "AWAITING_PAYMENT" | "WAIVED";
    },
  ): Promise<AdminPaymentDisputeDto> {
    const existing = await this.prisma.paymentDispute.findUnique({ where: { id: disputeId } });
    if (!existing) {
      throw new AppError("Payment dispute not found.", 404, "NOT_FOUND");
    }
    const isTerminal = input.status === "RESOLVED_REFUNDED" || input.status === "REJECTED";
    const row = await this.prisma.paymentDispute.update({
      where: { id: disputeId },
      data: {
        status: input.status,
        resolutionNotes: input.resolutionNotes,
        resolvedById: adminUserId,
        resolvedAt: isTerminal ? new Date() : null,
      },
    });
    if (isTerminal && existing.bookingMemberId && input.memberPaymentResolution) {
      await this.prisma.rideBookingMember.update({
        where: { id: existing.bookingMemberId },
        data: {
          paymentStatus: input.memberPaymentResolution,
          ...(input.memberPaymentResolution === "PAID_CASH" ? { paidAt: new Date() } : {}),
        },
      });
    }
    const payment = row.paymentId
      ? await this.prisma.passengerPayment.findUnique({
          where: { id: row.paymentId },
        })
      : null;
    const member = row.bookingMemberId
      ? await this.prisma.rideBookingMember.findUnique({
          where: { id: row.bookingMemberId },
        })
      : null;
    return {
      id: row.id,
      paymentId: row.paymentId,
      bookingMemberId: row.bookingMemberId,
      paymentChannel: (row.paymentChannel as "UPI" | "CASH") ?? "UPI",
      openedByRole: row.openedByRole,
      rideBookingId: row.rideBookingId,
      razorpayOrderId:
        payment?.razorpayOrderId ?? (row.paymentChannel === "CASH" ? "CASH_DIRECT_TO_DRIVER" : "UNKNOWN"),
      amountPaise: payment?.amountPaise ?? member?.totalFarePaise ?? 0,
      refundedAmountPaise: payment?.refundedAmountPaise ?? 0,
      paymentStatus: payment?.status ?? member?.paymentStatus ?? "UNKNOWN",
      status: row.status as PaymentDisputeStatus,
      reason: row.reason,
      resolutionNotes: row.resolutionNotes,
      openedByUserId: row.openedByUserId,
      resolvedById: row.resolvedById,
      createdAt: row.createdAt.toISOString(),
      resolvedAt: row.resolvedAt ? row.resolvedAt.toISOString() : null,
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  public async listIncidents(query: {
    type: "all" | "sos" | "complaints";
    status?: SosAlertStatus;
    category?: SafetyIncidentCategory;
    search?: string;
    page: number;
    pageSize: number;
  }): Promise<PaginatedResultDto<AdminIncidentItemDto>> {
    const items: AdminIncidentItemDto[] = [];

    if (query.type === "all" || query.type === "sos") {
      const sosRows = await this.prisma.safetySosAlert.findMany({
        where: query.status ? { status: query.status } : undefined,
        orderBy: { createdAt: "desc" },
      });
      for (const s of sosRows) {
        if (query.category && query.category !== "OTHER") continue;
        items.push({
          id: s.id,
          kind: "SOS",
          rideBookingId: s.rideBookingId,
          status: s.status as SosAlertStatus,
          safetyCategory: "OTHER",
          rating: null,
          summary: s.notes,
          reporterRole: s.reporterRole,
          trustedContactShared: s.trustedContactShared,
          createdAt: s.createdAt.toISOString(),
          resolvedAt: s.resolvedAt ? s.resolvedAt.toISOString() : null,
        });
      }
    }

    if (query.type === "all" || query.type === "complaints") {
      const feedbackRows = await this.prisma.rideFeedback.findMany({
        where: {
          OR: [
            { safetyCategory: { not: "NONE" } },
            { rating: { lte: 2 } },
            { comment: { not: null } },
          ],
        },
        orderBy: { createdAt: "desc" },
      });
      for (const f of feedbackRows) {
        if (query.status) continue;
        const cat = f.safetyCategory as SafetyIncidentCategory;
        if (query.category && cat !== query.category) continue;
        if (cat === "NONE" && f.rating > 2 && !f.comment?.trim()) continue;
        items.push({
          id: f.id,
          kind: "COMPLAINT",
          rideBookingId: f.rideBookingId,
          status: "REPORTED",
          safetyCategory: cat,
          rating: f.rating,
          summary: f.comment?.trim() || `${cat} (Rating ${f.rating}/5)`,
          reporterRole: "PARTICIPANT",
          trustedContactShared: false,
          createdAt: f.createdAt.toISOString(),
          resolvedAt: null,
        });
      }
    }

    items.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    const filtered = items.filter((item) =>
      matchesSearch(query.search, [item.id, item.rideBookingId, item.summary, item.safetyCategory]),
    );
    return paginateItems(filtered, query.page, query.pageSize);
  }

  public async getBusinessAnalytics(query: {
    airportCode?: string;
    from?: string;
    to?: string;
  }): Promise<AdminBusinessAnalyticsDto> {
    const fromDate = query.from ? new Date(query.from) : undefined;
    const toDate = query.to ? new Date(query.to) : undefined;
    const dateFilter: Prisma.DateTimeFilter | undefined =
      fromDate || toDate
        ? {
            ...(fromDate ? { gte: fromDate } : {}),
            ...(toDate ? { lte: toDate } : {}),
          }
        : undefined;

    const [
      totalPassengers,
      activePassengers,
      totalDrivers,
      verifiedDrivers,
      trips,
      bookings,
      payments,
      settlements,
    ] = await Promise.all([
      this.prisma.passengerProfile.count(),
      this.prisma.passengerProfile.count({ where: { user: { isActive: true } } }),
      this.prisma.driverProfile.count(),
      this.prisma.driverDocumentVerification.count({ where: { status: "VERIFIED" } }),
      this.prisma.passengerTripRequest.findMany({
        where: {
          ...(query.airportCode ? { airportCode: query.airportCode } : {}),
          ...(dateFilter ? { createdAt: dateFilter } : {}),
        },
        select: {
          airportCode: true,
          terminalCode: true,
          destinationAddress: true,
          status: true,
          optInPooling: true,
        },
      }),
      this.prisma.rideBooking.findMany({
        where: {
          ...(query.airportCode ? { airportCode: query.airportCode } : {}),
          ...(dateFilter ? { createdAt: dateFilter } : {}),
        },
        include: { members: true },
      }),
      this.prisma.passengerPayment.findMany({
        where: {
          ...(dateFilter ? { createdAt: dateFilter } : {}),
          ...(query.airportCode ? { rideBooking: { airportCode: query.airportCode } } : {}),
        },
      }),
      this.prisma.driverSettlement.findMany({
        where: {
          ...(dateFilter ? { createdAt: dateFilter } : {}),
          ...(query.airportCode ? { rideBooking: { airportCode: query.airportCode } } : {}),
        },
      }),
    ]);

    return computeAnalyticsFromRecords({
      filters: {
        airportCode: query.airportCode ?? null,
        from: query.from ?? null,
        to: query.to ?? null,
      },
      totalPassengers,
      activePassengers,
      totalDrivers,
      verifiedDrivers,
      trips,
      bookings: bookings.map((b) => ({
        status: b.status as RideBookingStatus,
        totalSeatsUsed: b.totalSeatsUsed,
        maxSeats: b.maxSeats,
        quotedGroupFarePaise: b.quotedGroupFarePaise,
        platformCommissionPaise: b.platformCommissionPaise,
        driverPayoutPaise: b.driverPayoutPaise,
        members: b.members.map((m) => ({
          status: m.status,
          estimatedWaitingMinutes: m.estimatedWaitingMinutes,
          savingsPaise: m.savingsPaise,
          savingsPercent: m.savingsPercent,
        })),
      })),
      payments: payments.map((p) => ({
        status: p.status,
        providerMode: p.providerMode as PaymentProviderMode,
        amountPaise: p.amountPaise,
        platformCommissionPaise: p.platformCommissionPaise,
        driverPayoutSharePaise: p.driverPayoutSharePaise,
        refundedAmountPaise: p.refundedAmountPaise,
      })),
      settlements: settlements.map((s) => ({
        status: s.status as SettlementStatus,
        driverPayoutPaise: s.driverPayoutPaise,
      })),
    });
  }
}

function computeAnalyticsFromRecords(input: {
  filters: { airportCode: string | null; from: string | null; to: string | null };
  totalPassengers: number;
  activePassengers: number;
  totalDrivers: number;
  verifiedDrivers: number;
  trips: Array<{
    airportCode: string;
    terminalCode: string;
    destinationAddress: string;
    status: string;
    optInPooling: boolean;
  }>;
  bookings: Array<{
    status: RideBookingStatus;
    totalSeatsUsed: number;
    maxSeats: number;
    quotedGroupFarePaise: number;
    platformCommissionPaise: number;
    driverPayoutPaise: number;
    members: Array<{
      status: string;
      estimatedWaitingMinutes: number;
      savingsPaise: number;
      savingsPercent: number;
    }>;
  }>;
  payments: Array<{
    status: string;
    providerMode: PaymentProviderMode;
    amountPaise: number;
    platformCommissionPaise: number;
    driverPayoutSharePaise: number;
    refundedAmountPaise: number;
  }>;
  settlements: Array<{
    status: SettlementStatus;
    driverPayoutPaise: number;
  }>;
}): AdminBusinessAnalyticsDto {
  const completedRides = input.bookings.filter((b) => b.status === "COMPLETED").length;
  const cancelledRides = input.bookings.filter((b) => b.status === "CANCELLED").length;
  const activeRides = input.bookings.filter((b) => ACTIVE_BOOKING_STATUSES.has(b.status)).length;

  const poolingTrips = input.trips.filter((t) => t.optInPooling);
  const matchedOrCompletedTrips = poolingTrips.filter(
    (t) => t.status === "MATCHED" || t.status === "COMPLETED",
  ).length;
  const matchingSuccessRatePercent =
    poolingTrips.length > 0 ? round2((matchedOrCompletedTrips / poolingTrips.length) * 100) : null;

  const waitingSamples: number[] = [];
  const savingsPaiseSamples: number[] = [];
  const savingsPctSamples: number[] = [];
  const occupancySamples: number[] = [];

  for (const b of input.bookings) {
    if (CONFIRMED_OR_FURTHER_STATUSES.has(b.status) && b.maxSeats > 0) {
      occupancySamples.push((b.totalSeatsUsed / b.maxSeats) * 100);
    }
    if (b.status === "CANCELLED" || b.status === "EXPIRED") continue;
    for (const m of b.members) {
      if (m.status === "CANCELLED" || m.status === "DECLINED" || m.status === "EXPIRED") continue;
      waitingSamples.push(m.estimatedWaitingMinutes);
      savingsPaiseSamples.push(m.savingsPaise);
      savingsPctSamples.push(m.savingsPercent);
    }
  }

  const capturedPayments = input.payments.filter(
    (p) => p.status === "CAPTURED" || p.status === "PARTIALLY_REFUNDED" || p.status === "REFUNDED",
  );
  const capturedGrossPaise = capturedPayments.reduce((s, p) => s + p.amountPaise, 0);
  const refundedTotalPaise = capturedPayments.reduce((s, p) => s + p.refundedAmountPaise, 0);

  const confirmedBookings = input.bookings.filter((b) =>
    CONFIRMED_OR_FURTHER_STATUSES.has(b.status),
  );
  const quotedGrossPaise = confirmedBookings.reduce((s, b) => s + b.quotedGroupFarePaise, 0);
  const grossBookingValuePaise = capturedGrossPaise > 0 ? capturedGrossPaise : quotedGrossPaise;

  const capturedCommissionPaise = capturedPayments.reduce(
    (s, p) => s + p.platformCommissionPaise,
    0,
  );
  const quotedCommissionPaise = confirmedBookings.reduce((s, b) => s + b.platformCommissionPaise, 0);
  const platformGrossCommissionPaise =
    capturedPayments.length > 0 ? capturedCommissionPaise : quotedCommissionPaise;

  const byStatus: Partial<Record<SettlementStatus, number>> = {};
  let settledPaise = 0;
  let deferredOrPendingPaise = 0;
  for (const s of input.settlements) {
    byStatus[s.status] = (byStatus[s.status] ?? 0) + s.driverPayoutPaise;
    if (s.status === "SETTLED") settledPaise += s.driverPayoutPaise;
    else if (s.status === "DEFERRED" || s.status === "PENDING" || s.status === "PROCESSING") {
      deferredOrPendingPaise += s.driverPayoutPaise;
    }
  }
  const settlementSum = settledPaise + deferredOrPendingPaise;
  const totalDriverPayoutsPaise =
    settlementSum > 0
      ? settlementSum
      : confirmedBookings.reduce((s, b) => s + b.driverPayoutPaise, 0);
  if (settlementSum === 0 && totalDriverPayoutsPaise > 0) {
    deferredOrPendingPaise = totalDriverPayoutsPaise;
  }

  const routeBuckets = new Map<string, AdminDemandRouteDto>();
  for (const t of input.trips) {
    const area = extractGeneralDestinationArea(t.destinationAddress);
    const key = `${t.airportCode}|${t.terminalCode}|${area}`;
    const existing = routeBuckets.get(key) ?? {
      airportCode: t.airportCode,
      terminalCode: t.terminalCode,
      generalArea: area,
      tripCount: 0,
      completedCount: 0,
      cancelledCount: 0,
    };
    existing.tripCount += 1;
    if (t.status === "COMPLETED") existing.completedCount += 1;
    if (t.status === "CANCELLED") existing.cancelledCount += 1;
    routeBuckets.set(key, existing);
  }
  const topDemandRoutes = [...routeBuckets.values()]
    .sort((a, b) => b.tripCount - a.tripCount || a.generalArea.localeCompare(b.generalArea))
    .slice(0, 10);

  return {
    success: true,
    generatedAt: new Date().toISOString(),
    filters: input.filters,
    totalPassengers: input.totalPassengers,
    activePassengers: input.activePassengers,
    totalDrivers: input.totalDrivers,
    verifiedDrivers: input.verifiedDrivers,
    completedRides,
    cancelledRides,
    activeRides,
    totalTrips: poolingTrips.length,
    matchedOrCompletedTrips,
    matchingSuccessRatePercent,
    averageWaitingMinutes:
      waitingSamples.length > 0
        ? round2(waitingSamples.reduce((a, b) => a + b, 0) / waitingSamples.length)
        : null,
    waitingSampleCount: waitingSamples.length,
    averagePassengerSavingsPaise:
      savingsPaiseSamples.length > 0
        ? Math.round(savingsPaiseSamples.reduce((a, b) => a + b, 0) / savingsPaiseSamples.length)
        : null,
    averagePassengerSavingsPercent:
      savingsPctSamples.length > 0
        ? round2(savingsPctSamples.reduce((a, b) => a + b, 0) / savingsPctSamples.length)
        : null,
    savingsSampleCount: savingsPaiseSamples.length,
    averageVehicleOccupancyPercent:
      occupancySamples.length > 0
        ? round2(occupancySamples.reduce((a, b) => a + b, 0) / occupancySamples.length)
        : null,
    occupancySampleCount: occupancySamples.length,
    grossBookingValuePaise,
    platformGrossCommissionPaise,
    driverPayouts: {
      totalPaise: totalDriverPayoutsPaise,
      settledPaise,
      deferredOrPendingPaise,
      byStatus,
    },
    refundedTotalPaise,
    paymentProviderModes: [...new Set(input.payments.map((p) => p.providerMode))],
    topDemandRoutes,
  };
}

/**
 * In-memory AdminOperationsRepository strictly for deterministic automated tests.
 */
export class InMemoryAdminOperationsRepository implements AdminOperationsRepository {
  public readonly auditLogs: AdminAuditLogDto[] = [];
  public readonly airportZones = new Map<string, AdminAirportZoneDto>();
  public readonly pricingRules = new Map<VehicleCategory, AdminPricingRuleDto>();
  public readonly disputes = new Map<string, AdminPaymentDisputeDto>();

  constructor(
    private readonly authRepo: InMemoryAuthRepository,
    private readonly tripsRepo: InMemoryTripsRepository,
    private readonly bookingsRepo: InMemoryRideBookingsRepository,
    private readonly dispatchRepo: InMemoryDriverDispatchRepository,
    private readonly paymentsRepo: InMemoryPaymentsRepository,
    private readonly safetyRepo: InMemorySafetyRepository,
  ) {
    const now = new Date().toISOString();
    for (const t of MUMBAI_AIRPORT.terminals) {
      const id = `zone_bom_${t.code.toLowerCase()}`;
      this.airportZones.set(id, {
        id,
        airportCode: "BOM",
        terminalCode: t.code,
        name: t.name,
        terminalType: t.type,
        pickupZoneLabel: t.pickupZoneLabel,
        latitude: t.latitude,
        longitude: t.longitude,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      });
    }
  }

  public async recordAuditLog(input: RecordAuditLogInput): Promise<AdminAuditLogDto> {
    const dto: AdminAuditLogDto = {
      id: crypto.randomUUID(),
      adminUserId: input.adminUserId,
      adminEmail: input.adminEmail,
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId,
      reason: input.reason ?? null,
      metadata: input.metadata ?? null,
      createdAt: new Date().toISOString(),
    };
    this.auditLogs.unshift(dto);
    return dto;
  }

  public async listAuditLogs(query: {
    action?: string;
    entityType?: string;
    search?: string;
    page: number;
    pageSize: number;
  }): Promise<PaginatedResultDto<AdminAuditLogDto>> {
    const filtered = this.auditLogs.filter((l) => {
      if (query.action && l.action !== query.action) return false;
      if (query.entityType && l.entityType !== query.entityType) return false;
      return matchesSearch(query.search, [
        l.action,
        l.entityType,
        l.entityId,
        l.adminEmail,
        l.reason,
      ]);
    });
    return paginateItems(filtered, query.page, query.pageSize);
  }

  public async listVerifications(query: {
    kind: "passenger" | "driver";
    status?: VerificationStatus;
    accountState: "all" | "active" | "suspended";
    search?: string;
    page: number;
    pageSize: number;
  }): Promise<PaginatedResultDto<AdminVerificationRecordDto>> {
    const now = new Date();
    const out: AdminVerificationRecordDto[] = [];
    if (query.kind === "passenger") {
      for (const p of this.authRepo.passengers.values()) {
        const u = this.authRepo.users.get(p.userId);
        if (!u) continue;
        if (query.status && p.verification.status !== query.status) continue;
        if (query.accountState === "active" && !u.isActive) continue;
        if (query.accountState === "suspended" && u.isActive) continue;
        if (!matchesSearch(query.search, [u.fullName, u.email, p.id, u.id])) continue;
        out.push({
          kind: "passenger",
          profileId: p.id,
          userId: u.id,
          fullName: u.fullName,
          email: u.email,
          phoneMasked: u.phone ? maskPhoneNumber(u.phone) : null,
          isActive: u.isActive,
          isMockIdentity: isMockIdentity(u.supabaseUserId, u.clerkUserId, u.firebaseUid),
          status: p.verification.status,
          documentLabel: p.verification.documentType ?? "UNKNOWN",
          documentReferenceMasked: maskDocumentReference(p.verification.documentReference),
          vehicleSummary: null,
          hasExpiredDocuments: false,
          submittedAt: p.verification.submittedAt.toISOString(),
          reviewedAt: p.verification.reviewedAt ? p.verification.reviewedAt.toISOString() : null,
          rejectionReason: p.verification.rejectionReason,
        });
      }
      return paginateItems(out, query.page, query.pageSize);
    }

    for (const d of this.authRepo.drivers.values()) {
      const u = this.authRepo.users.get(d.userId);
      if (!u) continue;
      if (query.status && d.verification.status !== query.status) continue;
      if (query.accountState === "active" && !u.isActive) continue;
      if (query.accountState === "suspended" && u.isActive) continue;
      if (
        !matchesSearch(query.search, [
          u.fullName,
          u.email,
          d.vehicleMakeModel,
          d.vehiclePlateNumber,
          d.partnerOperatorName,
        ])
      ) {
        continue;
      }
      out.push({
        kind: "driver",
        profileId: d.id,
        userId: u.id,
        fullName: u.fullName,
        email: u.email,
        phoneMasked: u.phone ? maskPhoneNumber(u.phone) : null,
        isActive: u.isActive,
        isMockIdentity: isMockIdentity(u.supabaseUserId, u.clerkUserId, u.firebaseUid),
        status: d.verification.status,
        documentLabel: "DRIVING_LICENSE_AND_RC",
        documentReferenceMasked: `DL ${maskDocumentReference(d.verification.licenseNumber)} / RC ${maskDocumentReference(d.verification.rcNumber)}`,
        vehicleSummary: `${d.vehicleCategory} • ${d.vehicleMakeModel} (${d.vehiclePlateNumber})`,
        hasExpiredDocuments: hasExpiredDriverDocs(d.verification, now),
        submittedAt: d.verification.submittedAt.toISOString(),
        reviewedAt: d.verification.reviewedAt ? d.verification.reviewedAt.toISOString() : null,
        rejectionReason: d.verification.rejectionReason,
      });
    }
    return paginateItems(out, query.page, query.pageSize);
  }

  public async setUserSuspension(
    userId: string,
    adminUserId: string,
    suspended: boolean,
  ): Promise<{ userId: string; role: string; isActive: boolean }> {
    if (userId === adminUserId && suspended) {
      throw new AppError(
        "Administrators cannot suspend their own account.",
        400,
        "CANNOT_SUSPEND_SELF",
      );
    }
    const u = this.authRepo.users.get(userId);
    if (!u) {
      throw new AppError("User account not found.", 404, "USER_NOT_FOUND");
    }
    u.isActive = !suspended;
    if (suspended) {
      for (const d of this.authRepo.drivers.values()) {
        if (d.userId === userId) d.availabilityStatus = "OFFLINE";
      }
    }
    return { userId: u.id, role: u.role, isActive: u.isActive };
  }

  public async listVehicles(query: {
    category?: VehicleCategory;
    status?: VerificationStatus;
    search?: string;
    page: number;
    pageSize: number;
  }): Promise<PaginatedResultDto<AdminVehicleRecordDto>> {
    const now = new Date();
    const out: AdminVehicleRecordDto[] = [];
    for (const d of this.authRepo.drivers.values()) {
      const u = this.authRepo.users.get(d.userId);
      if (!u) continue;
      if (query.category && d.vehicleCategory !== query.category) continue;
      if (query.status && d.verification.status !== query.status) continue;
      if (
        !matchesSearch(query.search, [
          u.fullName,
          d.vehicleMakeModel,
          d.vehiclePlateNumber,
          d.partnerOperatorName,
        ])
      ) {
        continue;
      }
      out.push({
        driverProfileId: d.id,
        userId: u.id,
        driverName: u.fullName,
        driverActive: u.isActive,
        isMockIdentity: isMockIdentity(u.supabaseUserId, u.clerkUserId, u.firebaseUid),
        partnerOperatorName: d.partnerOperatorName,
        vehicleCategory: d.vehicleCategory,
        vehicleMakeModel: d.vehicleMakeModel,
        vehiclePlateNumber: d.vehiclePlateNumber,
        seatCapacity: d.seatCapacity,
        luggageCapacity: d.luggageCapacity,
        preferredTerminal: d.preferredTerminal,
        availabilityStatus: d.availabilityStatus,
        verificationStatus: d.verification.status,
        licenseExpiryDate: d.verification.licenseExpiryDate.toISOString(),
        insuranceExpiryDate: d.verification.insuranceExpiryDate
          ? d.verification.insuranceExpiryDate.toISOString()
          : null,
        permitExpiryDate: d.verification.permitExpiryDate
          ? d.verification.permitExpiryDate.toISOString()
          : null,
        rcReferenceMasked: maskDocumentReference(d.verification.rcNumber),
        permitReferenceMasked: d.verification.commercialPermitRef
          ? maskDocumentReference(d.verification.commercialPermitRef)
          : null,
        hasExpiredDocuments: hasExpiredDriverDocs(d.verification, now),
        rejectionReason: d.verification.rejectionReason,
        updatedAt: now.toISOString(),
      });
    }
    return paginateItems(out, query.page, query.pageSize);
  }

  public async updateVehicleAndDocs(
    driverProfileId: string,
    adminUserId: string,
    input: AdminUpdateVehicleInput,
  ): Promise<AdminVehicleRecordDto> {
    const d = this.authRepo.drivers.get(driverProfileId);
    const u = d ? this.authRepo.users.get(d.userId) : undefined;
    if (!d || !u) {
      throw new AppError("Driver vehicle record not found.", 404, "PROFILE_NOT_FOUND");
    }

    const nextLicense =
      input.licenseExpiryDate !== undefined && input.licenseExpiryDate !== null
        ? new Date(input.licenseExpiryDate)
        : d.verification.licenseExpiryDate;
    const nextInsurance =
      input.insuranceExpiryDate === undefined
        ? d.verification.insuranceExpiryDate
        : input.insuranceExpiryDate === null
          ? null
          : new Date(input.insuranceExpiryDate);
    const nextPermit =
      input.permitExpiryDate === undefined
        ? d.verification.permitExpiryDate
        : input.permitExpiryDate === null
          ? null
          : new Date(input.permitExpiryDate);

    const now = new Date();
    if (input.verificationStatus === "VERIFIED") {
      if (isMockIdentity(u.supabaseUserId, u.clerkUserId, u.firebaseUid)) {
        throw new AppError(
          "Mock identities cannot be marked as verified.",
          400,
          "MOCK_IDENTITY_CANNOT_BE_VERIFIED",
        );
      }
      if (
        hasExpiredDriverDocs(
          {
            licenseExpiryDate: nextLicense,
            insuranceExpiryDate: nextInsurance,
            permitExpiryDate: nextPermit,
          },
          now,
        )
      ) {
        throw new AppError(
          "Cannot approve vehicle/driver: driving license, insurance, or commercial permit is expired.",
          400,
          "EXPIRED_DRIVER_DOCUMENT",
        );
      }
    }

    if (input.partnerOperatorName !== undefined) d.partnerOperatorName = input.partnerOperatorName;
    if (input.vehicleCategory !== undefined) d.vehicleCategory = input.vehicleCategory;
    if (input.vehicleMakeModel !== undefined) d.vehicleMakeModel = input.vehicleMakeModel;
    if (input.seatCapacity !== undefined) d.seatCapacity = input.seatCapacity;
    if (input.luggageCapacity !== undefined) d.luggageCapacity = input.luggageCapacity;
    if (input.preferredTerminal === "T1" || input.preferredTerminal === "T2") {
      d.preferredTerminal = input.preferredTerminal;
    }
    d.verification.licenseExpiryDate = nextLicense;
    d.verification.insuranceExpiryDate = nextInsurance;
    d.verification.permitExpiryDate = nextPermit;
    if (input.verificationStatus !== undefined) {
      d.verification.status = input.verificationStatus;
      d.verification.rejectionReason =
        input.verificationStatus === "REJECTED" ? input.rejectionReason ?? null : null;
      d.verification.reviewedAt = now;
      d.verification.reviewedById = adminUserId;
      if (input.verificationStatus === "REJECTED") d.availabilityStatus = "OFFLINE";
    }

    return {
      driverProfileId: d.id,
      userId: u.id,
      driverName: u.fullName,
      driverActive: u.isActive,
      isMockIdentity: isMockIdentity(u.supabaseUserId, u.clerkUserId, u.firebaseUid),
      partnerOperatorName: d.partnerOperatorName,
      vehicleCategory: d.vehicleCategory,
      vehicleMakeModel: d.vehicleMakeModel,
      vehiclePlateNumber: d.vehiclePlateNumber,
      seatCapacity: d.seatCapacity,
      luggageCapacity: d.luggageCapacity,
      preferredTerminal: d.preferredTerminal,
      availabilityStatus: d.availabilityStatus,
      verificationStatus: d.verification.status,
      licenseExpiryDate: d.verification.licenseExpiryDate.toISOString(),
      insuranceExpiryDate: d.verification.insuranceExpiryDate
        ? d.verification.insuranceExpiryDate.toISOString()
        : null,
      permitExpiryDate: d.verification.permitExpiryDate
        ? d.verification.permitExpiryDate.toISOString()
        : null,
      rcReferenceMasked: maskDocumentReference(d.verification.rcNumber),
      permitReferenceMasked: d.verification.commercialPermitRef
        ? maskDocumentReference(d.verification.commercialPermitRef)
        : null,
      hasExpiredDocuments: hasExpiredDriverDocs(d.verification, now),
      rejectionReason: d.verification.rejectionReason,
      updatedAt: now.toISOString(),
    };
  }

  public async listAirportZones(query: {
    airportCode?: string;
    activeOnly?: boolean;
    search?: string;
    page: number;
    pageSize: number;
  }): Promise<PaginatedResultDto<AdminAirportZoneDto>> {
    const filtered = [...this.airportZones.values()]
      .filter((z) => {
        if (query.airportCode && z.airportCode !== query.airportCode) return false;
        if (query.activeOnly && !z.isActive) return false;
        return matchesSearch(query.search, [
          z.airportCode,
          z.terminalCode,
          z.name,
          z.pickupZoneLabel,
        ]);
      })
      .sort((a, b) =>
        `${a.airportCode}:${a.terminalCode}`.localeCompare(`${b.airportCode}:${b.terminalCode}`),
      );
    return paginateItems(filtered, query.page, query.pageSize);
  }

  public async createAirportZone(input: CreateAirportZoneInput): Promise<AdminAirportZoneDto> {
    const dup = [...this.airportZones.values()].find(
      (z) => z.airportCode === input.airportCode && z.terminalCode === input.terminalCode,
    );
    if (dup) {
      throw new AppError(
        `Pickup zone for ${input.airportCode} ${input.terminalCode} already exists.`,
        409,
        "DUPLICATE_AIRPORT_ZONE",
      );
    }
    const now = new Date().toISOString();
    const dto: AdminAirportZoneDto = {
      id: crypto.randomUUID(),
      ...input,
      createdAt: now,
      updatedAt: now,
    };
    this.airportZones.set(dto.id, dto);
    return dto;
  }

  public async updateAirportZone(
    zoneId: string,
    input: UpdateAirportZoneInput,
  ): Promise<AdminAirportZoneDto> {
    const existing = this.airportZones.get(zoneId);
    if (!existing) throw new AppError("Airport pickup zone not found.", 404, "NOT_FOUND");
    const updated: AdminAirportZoneDto = {
      ...existing,
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.terminalType !== undefined ? { terminalType: input.terminalType } : {}),
      ...(input.pickupZoneLabel !== undefined ? { pickupZoneLabel: input.pickupZoneLabel } : {}),
      ...(input.latitude !== undefined ? { latitude: input.latitude } : {}),
      ...(input.longitude !== undefined ? { longitude: input.longitude } : {}),
      ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
      updatedAt: new Date().toISOString(),
    };
    this.airportZones.set(zoneId, updated);
    return updated;
  }

  public async listPricingRules(defaults: BookingPricingConfig): Promise<AdminPricingRuleDto[]> {
    return VEHICLE_CATEGORIES.map(
      (cat) => this.pricingRules.get(cat) ?? buildDefaultPricingRule(cat, defaults),
    );
  }

  public async upsertPricingRule(
    vehicleCategory: VehicleCategory,
    adminUserId: string,
    input: UpsertPricingRuleInput,
  ): Promise<AdminPricingRuleDto> {
    const dto: AdminPricingRuleDto = {
      vehicleCategory,
      ...input,
      source: "database",
      updatedById: adminUserId,
      updatedAt: new Date().toISOString(),
    };
    this.pricingRules.set(vehicleCategory, dto);
    return dto;
  }

  public async listRidesMonitor(query: {
    status?: RideBookingStatus;
    activeOnly?: boolean;
    terminalCode?: string;
    search?: string;
    page: number;
    pageSize: number;
  }): Promise<{
    summary: { activeRides: number; onlineDrivers: number; onTripDrivers: number };
    rides: PaginatedResultDto<AdminRideMonitorDto>;
  }> {
    const allBookings = [...this.bookingsRepo.bookings.values()].sort(
      (a, b) => b.updatedAt.getTime() - a.updatedAt.getTime(),
    );
    const activeRides = allBookings.filter((b) => ACTIVE_BOOKING_STATUSES.has(b.status)).length;
    const onlineDrivers = [...this.authRepo.drivers.values()].filter(
      (d) => d.availabilityStatus === "ONLINE",
    ).length;
    const onTripDrivers = [...this.authRepo.drivers.values()].filter(
      (d) => d.availabilityStatus === "ON_TRIP",
    ).length;

    const mapped: AdminRideMonitorDto[] = [];
    for (const b of allBookings) {
      if (query.status && b.status !== query.status) continue;
      if (query.activeOnly && !ACTIVE_BOOKING_STATUSES.has(b.status)) continue;
      if (query.terminalCode && b.pickupTerminal !== query.terminalCode) continue;

      const activeMembers = b.members.filter((m) => ACTIVE_RIDE_MEMBER_STATUSES.includes(m.status));
      const dropOffAreas = [...new Set(activeMembers.map((m) => m.generalArea))];
      const assignment = [...this.dispatchRepo.assignments.values()].find(
        (a) => a.rideBookingId === b.id && (a.status === "ACCEPTED" || a.status === "COMPLETED"),
      );
      const drv = assignment ? this.authRepo.drivers.get(assignment.driverProfileId) : undefined;
      const drvUser = drv ? this.authRepo.users.get(drv.userId) : undefined;

      if (
        !matchesSearch(query.search, [
          b.id,
          b.pickupTerminal,
          b.status,
          drvUser?.fullName,
          drv?.vehiclePlateNumber,
          ...dropOffAreas,
        ])
      ) {
        continue;
      }

      mapped.push({
        bookingId: b.id,
        status: b.status,
        airportCode: b.airportCode,
        pickupTerminal: b.pickupTerminal,
        vehicleCategory: b.vehicleCategory,
        passengerCount: activeMembers.length,
        totalSeatsUsed: b.totalSeatsUsed,
        maxSeats: b.maxSeats,
        quotedGroupFarePaise: b.quotedGroupFarePaise,
        platformCommissionPaise: b.platformCommissionPaise,
        driverPayoutPaise: b.driverPayoutPaise,
        dropOffAreas,
        driverName: drvUser?.fullName ?? null,
        driverPhoneMasked: drvUser?.phone ? maskPhoneNumber(drvUser.phone) : null,
        vehiclePlateNumber: drv?.vehiclePlateNumber ?? null,
        plannedPickupAt: b.plannedPickupAt.toISOString(),
        cancellationReason: b.cancellationReason,
        updatedAt: b.updatedAt.toISOString(),
      });
    }

    return {
      summary: { activeRides, onlineDrivers, onTripDrivers },
      rides: paginateItems(mapped, query.page, query.pageSize),
    };
  }

  public async listLiveDrivers(query: {
    availability?: DriverAvailabilityStatus;
    terminalCode?: string;
    search?: string;
    page: number;
    pageSize: number;
  }): Promise<PaginatedResultDto<AdminLiveDriverDto>> {
    const out: AdminLiveDriverDto[] = [];
    for (const d of this.authRepo.drivers.values()) {
      const u = this.authRepo.users.get(d.userId);
      if (!u) continue;
      if (query.availability && d.availabilityStatus !== query.availability) continue;
      if (query.terminalCode && d.preferredTerminal !== query.terminalCode) continue;
      if (!matchesSearch(query.search, [u.fullName, d.vehicleMakeModel, d.vehiclePlateNumber])) {
        continue;
      }
      const hasActiveAssignment = [...this.dispatchRepo.assignments.values()].some(
        (a) => a.driverProfileId === d.id && (a.status === "OFFERED" || a.status === "ACCEPTED"),
      );
      out.push({
        driverProfileId: d.id,
        userId: u.id,
        fullName: u.fullName,
        phoneMasked: u.phone ? maskPhoneNumber(u.phone) : null,
        isActive: u.isActive,
        vehicleCategory: d.vehicleCategory,
        vehicleMakeModel: d.vehicleMakeModel,
        vehiclePlateNumber: d.vehiclePlateNumber,
        seatCapacity: d.seatCapacity,
        luggageCapacity: d.luggageCapacity,
        availabilityStatus: d.availabilityStatus,
        preferredTerminal: d.preferredTerminal,
        verificationStatus: d.verification.status,
        lastLocationAt: d.lastLocationAt ? d.lastLocationAt.toISOString() : null,
        hasActiveAssignment,
      });
    }
    return paginateItems(out, query.page, query.pageSize);
  }

  public async adminCancelRideBooking(
    bookingId: string,
    reason: string,
  ): Promise<{ bookingId: string; status: RideBookingStatus; capturedPaymentIds: string[] }> {
    const b = this.bookingsRepo.bookings.get(bookingId);
    if (!b) throw new AppError("Ride booking not found.", 404, "BOOKING_NOT_FOUND");
    if (b.status === "COMPLETED" || b.status === "CANCELLED") {
      throw new AppError(
        `Cannot cancel a ride that is already ${b.status}.`,
        409,
        "INVALID_STATE_TRANSITION",
      );
    }
    const now = new Date();
    b.status = "CANCELLED";
    b.cancellationReason = `Admin cancelled: ${reason}`;
    b.updatedAt = now;
    for (const m of b.members) {
      if (ACTIVE_RIDE_MEMBER_STATUSES.includes(m.status)) m.status = "CANCELLED";
      const trip = this.tripsRepo.trips.get(m.tripRequestId);
      if (trip && trip.status === "MATCHED") trip.status = "UNMATCHED";
    }
    for (const a of this.dispatchRepo.assignments.values()) {
      if (a.rideBookingId === bookingId && (a.status === "OFFERED" || a.status === "ACCEPTED")) {
        a.status = "CANCELLED";
        a.payoutStatus = "CANCELLED";
        a.cancellationReason = `Admin cancelled: ${reason}`;
        const drv = this.authRepo.drivers.get(a.driverProfileId);
        if (drv && drv.availabilityStatus === "ON_TRIP") drv.availabilityStatus = "ONLINE";
      }
    }
    const capturedPaymentIds = [...this.paymentsRepo.payments.values()]
      .filter(
        (p) =>
          p.rideBookingId === bookingId &&
          (p.status === "CAPTURED" || p.status === "PARTIALLY_REFUNDED") &&
          p.amountPaise - p.refundedAmountPaise > 0,
      )
      .map((p) => p.id);

    return { bookingId, status: "CANCELLED", capturedPaymentIds };
  }

  public async listDisputes(query: {
    status?: PaymentDisputeStatus;
    search?: string;
    page: number;
    pageSize: number;
  }): Promise<PaginatedResultDto<AdminPaymentDisputeDto>> {
    const filtered = [...this.disputes.values()]
      .map((d) => {
        const p = d.paymentId ? this.paymentsRepo.payments.get(d.paymentId) : undefined;
        return p
          ? {
              ...d,
              refundedAmountPaise: p.refundedAmountPaise,
              paymentStatus: p.status,
            }
          : d;
      })
      .filter((d) => {
        if (query.status && d.status !== query.status) return false;
        return matchesSearch(query.search, [
          d.id,
          d.paymentId ?? "",
          d.rideBookingId,
          d.razorpayOrderId,
          d.reason,
          d.resolutionNotes,
        ]);
      })
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    return paginateItems(filtered, query.page, query.pageSize);
  }

  public async createDispute(input: {
    paymentId: string;
    reason: string;
    openedByUserId: string;
  }): Promise<AdminPaymentDisputeDto> {
    const p = this.paymentsRepo.payments.get(input.paymentId);
    if (!p) throw new AppError("Payment record not found.", 404, "PAYMENT_NOT_FOUND");
    const now = new Date().toISOString();
    const dto: AdminPaymentDisputeDto = {
      id: crypto.randomUUID(),
      paymentId: p.id,
      rideBookingId: p.rideBookingId,
      razorpayOrderId: p.razorpayOrderId,
      amountPaise: p.amountPaise,
      refundedAmountPaise: p.refundedAmountPaise,
      paymentStatus: p.status,
      status: "OPEN",
      reason: input.reason,
      resolutionNotes: null,
      openedByUserId: input.openedByUserId,
      resolvedById: null,
      createdAt: now,
      resolvedAt: null,
      updatedAt: now,
    };
    this.disputes.set(dto.id, dto);
    return dto;
  }

  public async resolveDispute(
    disputeId: string,
    adminUserId: string,
    input: {
      status: "UNDER_REVIEW" | "RESOLVED_REFUNDED" | "REJECTED";
      resolutionNotes: string;
      memberPaymentResolution?: "PAID_CASH" | "AWAITING_PAYMENT" | "WAIVED";
    },
  ): Promise<AdminPaymentDisputeDto> {
    const existing = this.disputes.get(disputeId);
    if (!existing) throw new AppError("Payment dispute not found.", 404, "NOT_FOUND");
    const now = new Date().toISOString();
    const isTerminal = input.status === "RESOLVED_REFUNDED" || input.status === "REJECTED";
    const p = existing.paymentId ? this.paymentsRepo.payments.get(existing.paymentId) : undefined;
    const updated: AdminPaymentDisputeDto = {
      ...existing,
      refundedAmountPaise: p?.refundedAmountPaise ?? existing.refundedAmountPaise,
      paymentStatus: p?.status ?? existing.paymentStatus,
      status: input.status,
      resolutionNotes: input.resolutionNotes,
      resolvedById: adminUserId,
      resolvedAt: isTerminal ? now : null,
      updatedAt: now,
    };
    this.disputes.set(disputeId, updated);
    return updated;
  }

  public async listIncidents(query: {
    type: "all" | "sos" | "complaints";
    status?: SosAlertStatus;
    category?: SafetyIncidentCategory;
    search?: string;
    page: number;
    pageSize: number;
  }): Promise<PaginatedResultDto<AdminIncidentItemDto>> {
    const items: AdminIncidentItemDto[] = [];
    if (query.type === "all" || query.type === "sos") {
      for (const s of this.safetyRepo.sosAlerts.values()) {
        if (query.status && s.status !== query.status) continue;
        if (query.category && query.category !== "OTHER") continue;
        items.push({
          id: s.id,
          kind: "SOS",
          rideBookingId: s.rideBookingId,
          status: s.status,
          safetyCategory: "OTHER",
          rating: null,
          summary: s.notes,
          reporterRole: s.reporterRole,
          trustedContactShared: s.trustedContactShared,
          createdAt: s.createdAt.toISOString(),
          resolvedAt: s.resolvedAt ? s.resolvedAt.toISOString() : null,
        });
      }
    }
    if (query.type === "all" || query.type === "complaints") {
      for (const f of this.safetyRepo.feedbacks.values()) {
        if (query.status) continue;
        if (query.category && f.safetyCategory !== query.category) continue;
        if (f.safetyCategory === "NONE" && f.rating > 2 && !f.comment?.trim()) continue;
        items.push({
          id: f.id,
          kind: "COMPLAINT",
          rideBookingId: f.rideBookingId,
          status: "REPORTED",
          safetyCategory: f.safetyCategory,
          rating: f.rating,
          summary: f.comment?.trim() || `${f.safetyCategory} (Rating ${f.rating}/5)`,
          reporterRole: "PARTICIPANT",
          trustedContactShared: false,
          createdAt: f.createdAt.toISOString(),
          resolvedAt: null,
        });
      }
    }
    items.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    const filtered = items.filter((item) =>
      matchesSearch(query.search, [item.id, item.rideBookingId, item.summary, item.safetyCategory]),
    );
    return paginateItems(filtered, query.page, query.pageSize);
  }

  public async getBusinessAnalytics(query: {
    airportCode?: string;
    from?: string;
    to?: string;
  }): Promise<AdminBusinessAnalyticsDto> {
    const fromMs = query.from ? Date.parse(query.from) : null;
    const toMs = query.to ? Date.parse(query.to) : null;
    const inRange = (d: Date) => {
      const ms = d.getTime();
      if (fromMs !== null && ms < fromMs) return false;
      if (toMs !== null && ms > toMs) return false;
      return true;
    };

    const passengers = [...this.authRepo.passengers.values()];
    const activePassengers = passengers.filter(
      (p) => this.authRepo.users.get(p.userId)?.isActive,
    ).length;
    const drivers = [...this.authRepo.drivers.values()];
    const verifiedDrivers = drivers.filter((d) => d.verification.status === "VERIFIED").length;

    const trips = [...this.tripsRepo.trips.values()].filter(
      (t) => (!query.airportCode || t.airportCode === query.airportCode) && inRange(t.createdAt),
    );
    const bookings = [...this.bookingsRepo.bookings.values()].filter(
      (b) => (!query.airportCode || b.airportCode === query.airportCode) && inRange(b.createdAt),
    );
    const allowedBookingIds = new Set(bookings.map((b) => b.id));
    const payments = [...this.paymentsRepo.payments.values()].filter(
      (p) => inRange(p.createdAt) && (!query.airportCode || allowedBookingIds.has(p.rideBookingId)),
    );
    const settlements = [...this.paymentsRepo.settlements.values()].filter(
      (s) => inRange(s.createdAt) && (!query.airportCode || allowedBookingIds.has(s.rideBookingId)),
    );

    return computeAnalyticsFromRecords({
      filters: {
        airportCode: query.airportCode ?? null,
        from: query.from ?? null,
        to: query.to ?? null,
      },
      totalPassengers: passengers.length,
      activePassengers,
      totalDrivers: drivers.length,
      verifiedDrivers,
      trips,
      bookings,
      payments,
      settlements,
    });
  }
}
