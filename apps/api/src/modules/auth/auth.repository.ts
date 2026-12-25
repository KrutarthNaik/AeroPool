import crypto from "node:crypto";
import {
  AEROSHIELD_CODE_OF_CONDUCT_VERSION,
  type AccountRole,
  type AdminDashboardDto,
  type AdminVerificationQueueItem,
  type AuthUserDto,
  type DriverAvailabilityStatus,
  type DriverDashboardDto,
  type GenderEligibilityStatus,
  type IdentityDocumentType,
  type PassengerDashboardDto,
  type VehicleCategory,
  type VerificationStatus,
} from "@aeropool/shared";
import type {
  AccountRole as PrismaAccountRole,
  IdentityDocumentType as PrismaIdentityDocumentType,
  PrismaClient,
  VerificationStatus as PrismaVerificationStatus,
} from "@prisma/client";
import { AppError } from "../../shared/errors/app-error.js";

export interface StoredUserRecord {
  id: string;
  supabaseUserId: string | null;
  clerkUserId: string | null;
  firebaseUid: string | null;
  phone: string | null;
  email: string | null;
  fullName: string | null;
  role: AccountRole;
  isActive: boolean;
  codeOfConductVersion?: string | null;
  codeOfConductAcceptedAt?: Date | null;
  genderEligibilityStatus?: GenderEligibilityStatus;
  genderEligibilityConsentAt?: Date | null;
  genderEligibilityReviewedAt?: Date | null;
  genderEligibilityNotes?: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface CreatePassengerInput {
  supabaseUserId: string;
  phone?: string;
  fullName: string;
  email?: string;
  emergencyContactName?: string;
  emergencyContactPhone?: string;
  preferredTerminal?: string;
  documentType: IdentityDocumentType;
  documentReference: string;
}

export interface CreateDriverInput {
  supabaseUserId: string;
  phone?: string;
  fullName: string;
  email?: string;
  vehicleMakeModel: string;
  vehiclePlateNumber: string;
  seatCapacity: number;
  luggageCapacity: number;
  licenseNumber: string;
  licenseExpiryDate: Date;
  rcNumber: string;
  commercialPermitRef?: string;
}

export interface CreateAdminInput {
  supabaseUserId: string;
  phone?: string;
  fullName: string;
  email?: string;
}

export interface UpdatePassengerVerificationInput {
  documentType: IdentityDocumentType;
  documentReference: string;
}

export interface UpdateDriverVerificationInput {
  licenseNumber: string;
  licenseExpiryDate: Date;
  rcNumber: string;
  commercialPermitRef?: string;
  insuranceExpiryDate?: Date;
  permitExpiryDate?: Date;
}

function assertDriverDocsNotExpired(
  verification: {
    licenseExpiryDate: Date;
    insuranceExpiryDate?: Date | null;
    permitExpiryDate?: Date | null;
  },
  status: "VERIFIED" | "REJECTED",
): void {
  if (status !== "VERIFIED") return;
  const now = new Date();
  if (verification.licenseExpiryDate <= now) {
    throw new AppError(
      "Cannot approve driver with an expired driving license.",
      400,
      "EXPIRED_DRIVER_DOCUMENT",
    );
  }
  if (verification.insuranceExpiryDate && verification.insuranceExpiryDate <= now) {
    throw new AppError(
      "Cannot approve driver with expired vehicle insurance.",
      400,
      "EXPIRED_DRIVER_DOCUMENT",
    );
  }
  if (verification.permitExpiryDate && verification.permitExpiryDate <= now) {
    throw new AppError(
      "Cannot approve driver with an expired commercial permit.",
      400,
      "EXPIRED_DRIVER_DOCUMENT",
    );
  }
}

export interface ReviewVerificationInput {
  status: "VERIFIED" | "REJECTED";
  rejectionReason?: string;
}

export interface AuthRepository {
  findUserBySupabaseUserId(supabaseUserId: string): Promise<AuthUserDto | null>;
  findUserByEmail(email: string): Promise<AuthUserDto | null>;
  findUserByPhone(phone: string): Promise<AuthUserDto | null>;
  linkSupabaseUserId(userId: string, supabaseUserId: string): Promise<AuthUserDto>;
  createPassengerUser(input: CreatePassengerInput): Promise<AuthUserDto>;
  createDriverUser(input: CreateDriverInput): Promise<AuthUserDto>;
  createAdminUser(input: CreateAdminInput): Promise<AuthUserDto>;
  getPassengerDashboard(userId: string): Promise<Omit<PassengerDashboardDto, "success" | "activeAirport"> | null>;
  updatePassengerVerification(userId: string, input: UpdatePassengerVerificationInput): Promise<void>;
  getDriverDashboard(userId: string): Promise<Omit<DriverDashboardDto, "success" | "activeAirport"> | null>;
  updateDriverVerification(userId: string, input: UpdateDriverVerificationInput): Promise<void>;
  getAdminDashboard(adminUser: AuthUserDto): Promise<AdminDashboardDto>;
  reviewPassengerVerification(
    passengerProfileId: string,
    reviewerId: string,
    input: ReviewVerificationInput,
  ): Promise<VerificationStatus>;
  reviewDriverVerification(
    driverProfileId: string,
    reviewerId: string,
    input: ReviewVerificationInput,
  ): Promise<VerificationStatus>;
}

function isMockIdentity(
  supabaseUserId: string | null | undefined,
  clerkUserId: string | null | undefined,
  firebaseUid: string | null | undefined,
): boolean {
  if (supabaseUserId) {
    return supabaseUserId.startsWith("mock:");
  }
  return Boolean(
    clerkUserId?.startsWith("mock:") || firebaseUid?.startsWith("mock:"),
  );
}

function assertVerificationReviewAllowed(
  supabaseUserId: string | null | undefined,
  clerkUserId: string | null | undefined,
  firebaseUid: string | null | undefined,
  requestedStatus: "VERIFIED" | "REJECTED",
): void {
  if (
    requestedStatus === "VERIFIED" &&
    isMockIdentity(supabaseUserId, clerkUserId, firebaseUid)
  ) {
    throw new AppError(
      "Mock identities cannot be marked as verified. Live Supabase authentication and human document review are required.",
      400,
      "MOCK_IDENTITY_CANNOT_BE_VERIFIED",
    );
  }
}

function emptyCounts(): Record<VerificationStatus, number> {
  return { PENDING: 0, VERIFIED: 0, REJECTED: 0 };
}

function toAuthUserDto(
  user: {
    id: string;
    supabaseUserId: string | null;
    clerkUserId: string | null;
    firebaseUid: string | null;
    phone: string | null;
    email: string | null;
    fullName: string | null;
    role: AccountRole | PrismaAccountRole;
    isActive: boolean;
  },
  verificationStatus: VerificationStatus | null,
): AuthUserDto {
  return {
    id: user.id,
    supabaseUserId: user.supabaseUserId,
    clerkUserId: user.clerkUserId,
    firebaseUid: user.firebaseUid,
    phone: user.phone,
    email: user.email,
    fullName: user.fullName,
    role: user.role as AccountRole,
    isActive: user.isActive,
    isMockIdentity: isMockIdentity(user.supabaseUserId, user.clerkUserId, user.firebaseUid),
    verificationStatus,
  };
}

export class PrismaAuthRepository implements AuthRepository {
  constructor(private readonly prisma: PrismaClient) {}

  private async mapUserWithStatus(userId: string): Promise<AuthUserDto | null> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: {
        passengerProfile: { include: { verification: true } },
        driverProfile: { include: { verification: true } },
      },
    });
    if (!user) return null;

    const verificationStatus =
      user.role === "PASSENGER"
        ? (user.passengerProfile?.verification?.status as VerificationStatus | undefined) ?? "PENDING"
        : user.role === "DRIVER"
          ? (user.driverProfile?.verification?.status as VerificationStatus | undefined) ?? "PENDING"
          : null;

    return toAuthUserDto(user, verificationStatus);
  }

  public async findUserBySupabaseUserId(supabaseUserId: string): Promise<AuthUserDto | null> {
    const user = await this.prisma.user.findUnique({
      where: { supabaseUserId },
      select: { id: true },
    });
    return user ? this.mapUserWithStatus(user.id) : null;
  }

  public async findUserByEmail(email: string): Promise<AuthUserDto | null> {
    const user = await this.prisma.user.findUnique({
      where: { email: email.toLowerCase() },
      select: { id: true },
    });
    return user ? this.mapUserWithStatus(user.id) : null;
  }

  public async findUserByPhone(phone: string): Promise<AuthUserDto | null> {
    const user = await this.prisma.user.findUnique({
      where: { phone },
      select: { id: true },
    });
    return user ? this.mapUserWithStatus(user.id) : null;
  }

  public async linkSupabaseUserId(userId: string, supabaseUserId: string): Promise<AuthUserDto> {
    await this.prisma.user.update({
      where: { id: userId },
      data: { supabaseUserId },
    });
    const dto = await this.mapUserWithStatus(userId);
    if (!dto) throw new AppError("Failed to load linked user.", 500, "INTERNAL_ERROR");
    return dto;
  }

  public async createPassengerUser(input: CreatePassengerInput): Promise<AuthUserDto> {
    const created = await this.prisma.user.create({
      data: {
        supabaseUserId: input.supabaseUserId,
        phone: input.phone || null,
        email: input.email ? input.email.toLowerCase() : null,
        fullName: input.fullName,
        role: "PASSENGER",
        passengerProfile: {
          create: {
            preferredTerminal: input.preferredTerminal ?? null,
            emergencyContactName: input.emergencyContactName || null,
            emergencyContactPhone: input.emergencyContactPhone || null,
            verification: {
              create: {
                status: "PENDING",
                documentType: input.documentType as PrismaIdentityDocumentType,
                documentReference: input.documentReference,
              },
            },
          },
        },
      },
    });

    const dto = await this.mapUserWithStatus(created.id);
    if (!dto) throw new AppError("Failed to load created passenger.", 500, "INTERNAL_ERROR");
    return dto;
  }

  public async createDriverUser(input: CreateDriverInput): Promise<AuthUserDto> {
    const created = await this.prisma.user.create({
      data: {
        supabaseUserId: input.supabaseUserId,
        phone: input.phone || null,
        email: input.email ? input.email.toLowerCase() : null,
        fullName: input.fullName,
        role: "DRIVER",
        driverProfile: {
          create: {
            vehicleMakeModel: input.vehicleMakeModel,
            vehiclePlateNumber: input.vehiclePlateNumber,
            seatCapacity: input.seatCapacity,
            luggageCapacity: input.luggageCapacity,
            verification: {
              create: {
                status: "PENDING",
                licenseNumber: input.licenseNumber,
                licenseExpiryDate: input.licenseExpiryDate,
                rcNumber: input.rcNumber,
                commercialPermitRef: input.commercialPermitRef || null,
              },
            },
          },
        },
      },
    });

    const dto = await this.mapUserWithStatus(created.id);
    if (!dto) throw new AppError("Failed to load created driver.", 500, "INTERNAL_ERROR");
    return dto;
  }

  public async createAdminUser(input: CreateAdminInput): Promise<AuthUserDto> {
    const created = await this.prisma.user.create({
      data: {
        supabaseUserId: input.supabaseUserId,
        phone: input.phone || null,
        email: input.email ? input.email.toLowerCase() : null,
        fullName: input.fullName,
        role: "ADMIN",
      },
    });

    return toAuthUserDto(created, null);
  }

  public async getPassengerDashboard(
    userId: string,
  ): Promise<Omit<PassengerDashboardDto, "success" | "activeAirport"> | null> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: {
        passengerProfile: { include: { verification: true } },
      },
    });
    if (!user) return null;
    const p = user.passengerProfile;
    const v = p?.verification;
    if (!p || !v) return null;

    const status = v.status as VerificationStatus;
    return {
      user: toAuthUserDto(user, status),
      profile: {
        id: p.id,
        preferredTerminal: p.preferredTerminal,
        emergencyContactName: p.emergencyContactName,
        emergencyContactPhone: p.emergencyContactPhone,
      },
      verification: {
        status,
        documentType: v.documentType as IdentityDocumentType | null,
        documentReference: v.documentReference,
        submittedAt: v.submittedAt.toISOString(),
        reviewedAt: v.reviewedAt ? v.reviewedAt.toISOString() : null,
        rejectionReason: v.rejectionReason,
      },
      bookingEnabled: status === "VERIFIED",
    };
  }

  public async updatePassengerVerification(
    userId: string,
    input: UpdatePassengerVerificationInput,
  ): Promise<void> {
    const profile = await this.prisma.passengerProfile.findUnique({
      where: { userId },
      select: { id: true },
    });
    if (!profile) {
      throw new AppError("Passenger profile not found.", 404, "PROFILE_NOT_FOUND");
    }

    await this.prisma.passengerVerification.update({
      where: { passengerProfileId: profile.id },
      data: {
        status: "PENDING",
        documentType: input.documentType as PrismaIdentityDocumentType,
        documentReference: input.documentReference,
        rejectionReason: null,
        reviewedAt: null,
        reviewedById: null,
        submittedAt: new Date(),
      },
    });
  }

  public async getDriverDashboard(
    userId: string,
  ): Promise<Omit<DriverDashboardDto, "success" | "activeAirport"> | null> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: {
        driverProfile: { include: { verification: true } },
      },
    });
    if (!user) return null;
    const p = user.driverProfile;
    const v = p?.verification;
    if (!p || !v) return null;

    const status = v.status as VerificationStatus;
    const now = new Date();
    const docsValid =
      v.licenseExpiryDate > now &&
      (!v.insuranceExpiryDate || v.insuranceExpiryDate > now) &&
      (!v.permitExpiryDate || v.permitExpiryDate > now);
    return {
      user: toAuthUserDto(user, status),
      profile: {
        id: p.id,
        partnerOperatorName: p.partnerOperatorName,
        vehicleCategory: p.vehicleCategory as VehicleCategory,
        vehicleMakeModel: p.vehicleMakeModel,
        vehiclePlateNumber: p.vehiclePlateNumber,
        seatCapacity: p.seatCapacity,
        luggageCapacity: p.luggageCapacity,
        availabilityStatus: p.availabilityStatus as DriverAvailabilityStatus,
        preferredTerminal: p.preferredTerminal as "T1" | "T2",
      },
      verification: {
        status,
        licenseNumber: v.licenseNumber,
        licenseExpiryDate: v.licenseExpiryDate.toISOString(),
        rcNumber: v.rcNumber,
        commercialPermitRef: v.commercialPermitRef,
        insuranceExpiryDate: v.insuranceExpiryDate ? v.insuranceExpiryDate.toISOString() : null,
        permitExpiryDate: v.permitExpiryDate ? v.permitExpiryDate.toISOString() : null,
        submittedAt: v.submittedAt.toISOString(),
        reviewedAt: v.reviewedAt ? v.reviewedAt.toISOString() : null,
        rejectionReason: v.rejectionReason,
      },
      dispatchEnabled: status === "VERIFIED" && docsValid,
    };
  }

  public async updateDriverVerification(
    userId: string,
    input: UpdateDriverVerificationInput,
  ): Promise<void> {
    const profile = await this.prisma.driverProfile.findUnique({
      where: { userId },
      select: { id: true },
    });
    if (!profile) {
      throw new AppError("Driver profile not found.", 404, "PROFILE_NOT_FOUND");
    }

    await this.prisma.driverDocumentVerification.update({
      where: { driverProfileId: profile.id },
      data: {
        status: "PENDING",
        licenseNumber: input.licenseNumber,
        licenseExpiryDate: input.licenseExpiryDate,
        rcNumber: input.rcNumber,
        commercialPermitRef: input.commercialPermitRef || null,
        ...(input.insuranceExpiryDate !== undefined
          ? { insuranceExpiryDate: input.insuranceExpiryDate }
          : {}),
        ...(input.permitExpiryDate !== undefined
          ? { permitExpiryDate: input.permitExpiryDate }
          : {}),
        rejectionReason: null,
        reviewedAt: null,
        reviewedById: null,
        submittedAt: new Date(),
      },
    });
  }

  public async getAdminDashboard(adminUser: AuthUserDto): Promise<AdminDashboardDto> {
    const [passengerRows, driverRows] = await Promise.all([
      this.prisma.passengerProfile.findMany({
        include: { user: true, verification: true },
        orderBy: { createdAt: "desc" },
        take: 50,
      }),
      this.prisma.driverProfile.findMany({
        include: { user: true, verification: true },
        orderBy: { createdAt: "desc" },
        take: 50,
      }),
    ]);

    const passengerCounts = emptyCounts();
    const passengers: AdminVerificationQueueItem[] = [];
    for (const row of passengerRows) {
      const v = row.verification;
      if (!v) continue;
      const status = v.status as VerificationStatus;
      passengerCounts[status] += 1;
      passengers.push({
        profileId: row.id,
        userId: row.userId,
        fullName: row.user.fullName,
        phone: row.user.phone,
        email: row.user.email,
        isMockIdentity: isMockIdentity(row.user.supabaseUserId, row.user.clerkUserId, row.user.firebaseUid),
        status,
        submittedAt: v.submittedAt.toISOString(),
        reviewedAt: v.reviewedAt ? v.reviewedAt.toISOString() : null,
        rejectionReason: v.rejectionReason,
        summary: `${v.documentType ?? "UNKNOWN"}: ${v.documentReference ?? "N/A"}`,
      });
    }

    const driverCounts = emptyCounts();
    const drivers: AdminVerificationQueueItem[] = [];
    for (const row of driverRows) {
      const v = row.verification;
      if (!v) continue;
      const status = v.status as VerificationStatus;
      driverCounts[status] += 1;
      drivers.push({
        profileId: row.id,
        userId: row.userId,
        fullName: row.user.fullName,
        phone: row.user.phone,
        email: row.user.email,
        isMockIdentity: isMockIdentity(row.user.supabaseUserId, row.user.clerkUserId, row.user.firebaseUid),
        status,
        submittedAt: v.submittedAt.toISOString(),
        reviewedAt: v.reviewedAt ? v.reviewedAt.toISOString() : null,
        rejectionReason: v.rejectionReason,
        summary: `${row.vehicleMakeModel} (${row.vehiclePlateNumber}) • DL ${v.licenseNumber}`,
      });
    }

    return {
      success: true,
      user: adminUser,
      activeAirport: "BOM",
      counts: { passengers: passengerCounts, drivers: driverCounts },
      passengers,
      drivers,
    };
  }

  public async reviewPassengerVerification(
    passengerProfileId: string,
    reviewerId: string,
    input: ReviewVerificationInput,
  ): Promise<VerificationStatus> {
    const profile = await this.prisma.passengerProfile.findUnique({
      where: { id: passengerProfileId },
      include: { user: true, verification: true },
    });
    if (!profile?.verification) {
      throw new AppError("Passenger verification record not found.", 404, "NOT_FOUND");
    }

    assertVerificationReviewAllowed(
      profile.user.supabaseUserId,
      profile.user.clerkUserId,
      profile.user.firebaseUid,
      input.status,
    );

    const updated = await this.prisma.passengerVerification.update({
      where: { passengerProfileId },
      data: {
        status: input.status as PrismaVerificationStatus,
        rejectionReason: input.status === "REJECTED" ? input.rejectionReason ?? null : null,
        reviewedAt: new Date(),
        reviewedById: reviewerId,
      },
    });

    return updated.status as VerificationStatus;
  }

  public async reviewDriverVerification(
    driverProfileId: string,
    reviewerId: string,
    input: ReviewVerificationInput,
  ): Promise<VerificationStatus> {
    const profile = await this.prisma.driverProfile.findUnique({
      where: { id: driverProfileId },
      include: { user: true, verification: true },
    });
    if (!profile?.verification) {
      throw new AppError("Driver verification record not found.", 404, "NOT_FOUND");
    }

    assertVerificationReviewAllowed(
      profile.user.supabaseUserId,
      profile.user.clerkUserId,
      profile.user.firebaseUid,
      input.status,
    );
    assertDriverDocsNotExpired(profile.verification, input.status);

    const updated = await this.prisma.driverDocumentVerification.update({
      where: { driverProfileId },
      data: {
        status: input.status as PrismaVerificationStatus,
        rejectionReason: input.status === "REJECTED" ? input.rejectionReason ?? null : null,
        reviewedAt: new Date(),
        reviewedById: reviewerId,
      },
    });

    return updated.status as VerificationStatus;
  }
}

interface InMemoryPassengerData {
  id: string;
  userId: string;
  preferredTerminal: string | null;
  emergencyContactName: string | null;
  emergencyContactPhone: string | null;
  verification: {
    status: VerificationStatus;
    documentType: IdentityDocumentType | null;
    documentReference: string | null;
    rejectionReason: string | null;
    submittedAt: Date;
    reviewedAt: Date | null;
    reviewedById: string | null;
  };
}

interface InMemoryDriverData {
  id: string;
  userId: string;
  partnerOperatorName: string | null;
  vehicleCategory: VehicleCategory;
  vehicleMakeModel: string;
  vehiclePlateNumber: string;
  seatCapacity: number;
  luggageCapacity: number;
  availabilityStatus: DriverAvailabilityStatus;
  preferredTerminal: "T1" | "T2";
  currentLatitude: number | null;
  currentLongitude: number | null;
  lastLocationAt: Date | null;
  razorpayAccountId?: string | null;
  razorpayAccountApproved?: boolean;
  verification: {
    status: VerificationStatus;
    licenseNumber: string;
    licenseExpiryDate: Date;
    rcNumber: string;
    commercialPermitRef: string | null;
    insuranceExpiryDate: Date | null;
    permitExpiryDate: Date | null;
    rejectionReason: string | null;
    submittedAt: Date;
    reviewedAt: Date | null;
    reviewedById: string | null;
  };
}

/**
 * In-memory AuthRepository used strictly in automated tests when PostgreSQL is not attached.
 */
export class InMemoryAuthRepository implements AuthRepository {
  public readonly users = new Map<string, StoredUserRecord>();
  public readonly passengers = new Map<string, InMemoryPassengerData>();
  public readonly drivers = new Map<string, InMemoryDriverData>();
  private readonly defaultCodeOfConductAccepted: boolean;

  constructor(options?: { defaultCodeOfConductAccepted?: boolean }) {
    this.defaultCodeOfConductAccepted = options?.defaultCodeOfConductAccepted ?? true;
  }

  private mapUser(user: StoredUserRecord): AuthUserDto {
    let verificationStatus: VerificationStatus | null = null;
    if (user.role === "PASSENGER") {
      const p = [...this.passengers.values()].find((item) => item.userId === user.id);
      verificationStatus = p?.verification.status ?? "PENDING";
    } else if (user.role === "DRIVER") {
      const d = [...this.drivers.values()].find((item) => item.userId === user.id);
      verificationStatus = d?.verification.status ?? "PENDING";
    }
    return toAuthUserDto(user, verificationStatus);
  }

  public async findUserBySupabaseUserId(supabaseUserId: string): Promise<AuthUserDto | null> {
    const found = [...this.users.values()].find((u) => u.supabaseUserId === supabaseUserId);
    return found ? this.mapUser(found) : null;
  }

  public async findUserByEmail(email: string): Promise<AuthUserDto | null> {
    const normalized = email.toLowerCase();
    const found = [...this.users.values()].find((u) => u.email?.toLowerCase() === normalized);
    return found ? this.mapUser(found) : null;
  }

  public async findUserByPhone(phone: string): Promise<AuthUserDto | null> {
    const found = [...this.users.values()].find((u) => u.phone === phone);
    return found ? this.mapUser(found) : null;
  }

  public async linkSupabaseUserId(userId: string, supabaseUserId: string): Promise<AuthUserDto> {
    const user = this.users.get(userId);
    if (!user) throw new AppError("User not found.", 404, "NOT_FOUND");
    user.supabaseUserId = supabaseUserId;
    user.updatedAt = new Date();
    return this.mapUser(user);
  }

  public async createPassengerUser(input: CreatePassengerInput): Promise<AuthUserDto> {
    const now = new Date();
    const user: StoredUserRecord = {
      id: crypto.randomUUID(),
      supabaseUserId: input.supabaseUserId,
      clerkUserId: null,
      firebaseUid: null,
      phone: input.phone || null,
      email: input.email ? input.email.toLowerCase() : null,
      fullName: input.fullName,
      role: "PASSENGER",
      isActive: true,
      codeOfConductVersion: this.defaultCodeOfConductAccepted
        ? AEROSHIELD_CODE_OF_CONDUCT_VERSION
        : null,
      codeOfConductAcceptedAt: this.defaultCodeOfConductAccepted ? now : null,
      genderEligibilityStatus: "NOT_REQUESTED",
      genderEligibilityConsentAt: null,
      genderEligibilityReviewedAt: null,
      genderEligibilityNotes: null,
      createdAt: now,
      updatedAt: now,
    };
    this.users.set(user.id, user);

    const profileId = crypto.randomUUID();
    this.passengers.set(profileId, {
      id: profileId,
      userId: user.id,
      preferredTerminal: input.preferredTerminal ?? null,
      emergencyContactName: input.emergencyContactName || null,
      emergencyContactPhone: input.emergencyContactPhone || null,
      verification: {
        status: "PENDING",
        documentType: input.documentType,
        documentReference: input.documentReference,
        rejectionReason: null,
        submittedAt: now,
        reviewedAt: null,
        reviewedById: null,
      },
    });

    return this.mapUser(user);
  }

  public async createDriverUser(input: CreateDriverInput): Promise<AuthUserDto> {
    const plateExists = [...this.drivers.values()].some(
      (d) => d.vehiclePlateNumber === input.vehiclePlateNumber,
    );
    if (plateExists) {
      throw new AppError("Vehicle plate number is already registered.", 409, "CONFLICT");
    }

    const now = new Date();
    const user: StoredUserRecord = {
      id: crypto.randomUUID(),
      supabaseUserId: input.supabaseUserId,
      clerkUserId: null,
      firebaseUid: null,
      phone: input.phone || null,
      email: input.email ? input.email.toLowerCase() : null,
      fullName: input.fullName,
      role: "DRIVER",
      isActive: true,
      codeOfConductVersion: this.defaultCodeOfConductAccepted
        ? AEROSHIELD_CODE_OF_CONDUCT_VERSION
        : null,
      codeOfConductAcceptedAt: this.defaultCodeOfConductAccepted ? now : null,
      genderEligibilityStatus: "NOT_REQUESTED",
      genderEligibilityConsentAt: null,
      genderEligibilityReviewedAt: null,
      genderEligibilityNotes: null,
      createdAt: now,
      updatedAt: now,
    };
    this.users.set(user.id, user);

    const profileId = crypto.randomUUID();
    this.drivers.set(profileId, {
      id: profileId,
      userId: user.id,
      partnerOperatorName: null,
      vehicleCategory: "SEDAN",
      vehicleMakeModel: input.vehicleMakeModel,
      vehiclePlateNumber: input.vehiclePlateNumber,
      seatCapacity: input.seatCapacity,
      luggageCapacity: input.luggageCapacity,
      availabilityStatus: "OFFLINE",
      preferredTerminal: "T2",
      currentLatitude: null,
      currentLongitude: null,
      lastLocationAt: null,
      verification: {
        status: "PENDING",
        licenseNumber: input.licenseNumber,
        licenseExpiryDate: input.licenseExpiryDate,
        rcNumber: input.rcNumber,
        commercialPermitRef: input.commercialPermitRef || null,
        insuranceExpiryDate: null,
        permitExpiryDate: null,
        rejectionReason: null,
        submittedAt: now,
        reviewedAt: null,
        reviewedById: null,
      },
    });

    return this.mapUser(user);
  }

  public async createAdminUser(input: CreateAdminInput): Promise<AuthUserDto> {
    const now = new Date();
    const user: StoredUserRecord = {
      id: crypto.randomUUID(),
      supabaseUserId: input.supabaseUserId,
      clerkUserId: null,
      firebaseUid: null,
      phone: input.phone || null,
      email: input.email ? input.email.toLowerCase() : null,
      fullName: input.fullName,
      role: "ADMIN",
      isActive: true,
      createdAt: now,
      updatedAt: now,
    };
    this.users.set(user.id, user);
    return this.mapUser(user);
  }

  public async getPassengerDashboard(
    userId: string,
  ): Promise<Omit<PassengerDashboardDto, "success" | "activeAirport"> | null> {
    const user = this.users.get(userId);
    const profile = [...this.passengers.values()].find((p) => p.userId === userId);
    if (!user || !profile) return null;
    const v = profile.verification;

    return {
      user: this.mapUser(user),
      profile: {
        id: profile.id,
        preferredTerminal: profile.preferredTerminal,
        emergencyContactName: profile.emergencyContactName,
        emergencyContactPhone: profile.emergencyContactPhone,
      },
      verification: {
        status: v.status,
        documentType: v.documentType,
        documentReference: v.documentReference,
        submittedAt: v.submittedAt.toISOString(),
        reviewedAt: v.reviewedAt ? v.reviewedAt.toISOString() : null,
        rejectionReason: v.rejectionReason,
      },
      bookingEnabled: v.status === "VERIFIED",
    };
  }

  public async updatePassengerVerification(
    userId: string,
    input: UpdatePassengerVerificationInput,
  ): Promise<void> {
    const profile = [...this.passengers.values()].find((p) => p.userId === userId);
    if (!profile) throw new AppError("Passenger profile not found.", 404, "PROFILE_NOT_FOUND");
    profile.verification = {
      status: "PENDING",
      documentType: input.documentType,
      documentReference: input.documentReference,
      rejectionReason: null,
      submittedAt: new Date(),
      reviewedAt: null,
      reviewedById: null,
    };
  }

  public async getDriverDashboard(
    userId: string,
  ): Promise<Omit<DriverDashboardDto, "success" | "activeAirport"> | null> {
    const user = this.users.get(userId);
    const profile = [...this.drivers.values()].find((d) => d.userId === userId);
    if (!user || !profile) return null;
    const v = profile.verification;
    const now = new Date();
    const docsValid =
      v.licenseExpiryDate > now &&
      (!v.insuranceExpiryDate || v.insuranceExpiryDate > now) &&
      (!v.permitExpiryDate || v.permitExpiryDate > now);

    return {
      user: this.mapUser(user),
      profile: {
        id: profile.id,
        partnerOperatorName: profile.partnerOperatorName,
        vehicleCategory: profile.vehicleCategory,
        vehicleMakeModel: profile.vehicleMakeModel,
        vehiclePlateNumber: profile.vehiclePlateNumber,
        seatCapacity: profile.seatCapacity,
        luggageCapacity: profile.luggageCapacity,
        availabilityStatus: profile.availabilityStatus,
        preferredTerminal: profile.preferredTerminal,
      },
      verification: {
        status: v.status,
        licenseNumber: v.licenseNumber,
        licenseExpiryDate: v.licenseExpiryDate.toISOString(),
        rcNumber: v.rcNumber,
        commercialPermitRef: v.commercialPermitRef,
        insuranceExpiryDate: v.insuranceExpiryDate ? v.insuranceExpiryDate.toISOString() : null,
        permitExpiryDate: v.permitExpiryDate ? v.permitExpiryDate.toISOString() : null,
        submittedAt: v.submittedAt.toISOString(),
        reviewedAt: v.reviewedAt ? v.reviewedAt.toISOString() : null,
        rejectionReason: v.rejectionReason,
      },
      dispatchEnabled: v.status === "VERIFIED" && docsValid,
    };
  }

  public async updateDriverVerification(
    userId: string,
    input: UpdateDriverVerificationInput,
  ): Promise<void> {
    const profile = [...this.drivers.values()].find((d) => d.userId === userId);
    if (!profile) throw new AppError("Driver profile not found.", 404, "PROFILE_NOT_FOUND");
    profile.verification = {
      status: "PENDING",
      licenseNumber: input.licenseNumber,
      licenseExpiryDate: input.licenseExpiryDate,
      rcNumber: input.rcNumber,
      commercialPermitRef: input.commercialPermitRef || null,
      insuranceExpiryDate: input.insuranceExpiryDate ?? profile.verification.insuranceExpiryDate,
      permitExpiryDate: input.permitExpiryDate ?? profile.verification.permitExpiryDate,
      rejectionReason: null,
      submittedAt: new Date(),
      reviewedAt: null,
      reviewedById: null,
    };
  }

  public async getAdminDashboard(adminUser: AuthUserDto): Promise<AdminDashboardDto> {
    const passengerCounts = emptyCounts();
    const passengers: AdminVerificationQueueItem[] = [];
    for (const p of this.passengers.values()) {
      const u = this.users.get(p.userId);
      if (!u) continue;
      passengerCounts[p.verification.status] += 1;
      passengers.push({
        profileId: p.id,
        userId: p.userId,
        fullName: u.fullName,
        phone: u.phone,
        email: u.email,
        isMockIdentity: isMockIdentity(u.supabaseUserId, u.clerkUserId, u.firebaseUid),
        status: p.verification.status,
        submittedAt: p.verification.submittedAt.toISOString(),
        reviewedAt: p.verification.reviewedAt ? p.verification.reviewedAt.toISOString() : null,
        rejectionReason: p.verification.rejectionReason,
        summary: `${p.verification.documentType ?? "UNKNOWN"}: ${p.verification.documentReference ?? "N/A"}`,
      });
    }

    const driverCounts = emptyCounts();
    const drivers: AdminVerificationQueueItem[] = [];
    for (const d of this.drivers.values()) {
      const u = this.users.get(d.userId);
      if (!u) continue;
      driverCounts[d.verification.status] += 1;
      drivers.push({
        profileId: d.id,
        userId: d.userId,
        fullName: u.fullName,
        phone: u.phone,
        email: u.email,
        isMockIdentity: isMockIdentity(u.supabaseUserId, u.clerkUserId, u.firebaseUid),
        status: d.verification.status,
        submittedAt: d.verification.submittedAt.toISOString(),
        reviewedAt: d.verification.reviewedAt ? d.verification.reviewedAt.toISOString() : null,
        rejectionReason: d.verification.rejectionReason,
        summary: `${d.vehicleMakeModel} (${d.vehiclePlateNumber}) • DL ${d.verification.licenseNumber}`,
      });
    }

    return {
      success: true,
      user: adminUser,
      activeAirport: "BOM",
      counts: { passengers: passengerCounts, drivers: driverCounts },
      passengers,
      drivers,
    };
  }

  public async reviewPassengerVerification(
    passengerProfileId: string,
    reviewerId: string,
    input: ReviewVerificationInput,
  ): Promise<VerificationStatus> {
    const profile = this.passengers.get(passengerProfileId);
    const user = profile ? this.users.get(profile.userId) : undefined;
    if (!profile || !user) {
      throw new AppError("Passenger verification record not found.", 404, "NOT_FOUND");
    }

    assertVerificationReviewAllowed(user.supabaseUserId, user.clerkUserId, user.firebaseUid, input.status);

    profile.verification.status = input.status;
    profile.verification.rejectionReason =
      input.status === "REJECTED" ? input.rejectionReason ?? null : null;
    profile.verification.reviewedAt = new Date();
    profile.verification.reviewedById = reviewerId;
    return profile.verification.status;
  }

  public async reviewDriverVerification(
    driverProfileId: string,
    reviewerId: string,
    input: ReviewVerificationInput,
  ): Promise<VerificationStatus> {
    const profile = this.drivers.get(driverProfileId);
    const user = profile ? this.users.get(profile.userId) : undefined;
    if (!profile || !user) {
      throw new AppError("Driver verification record not found.", 404, "NOT_FOUND");
    }

    assertVerificationReviewAllowed(user.supabaseUserId, user.clerkUserId, user.firebaseUid, input.status);
    assertDriverDocsNotExpired(profile.verification, input.status);

    profile.verification.status = input.status;
    profile.verification.rejectionReason =
      input.status === "REJECTED" ? input.rejectionReason ?? null : null;
    profile.verification.reviewedAt = new Date();
    profile.verification.reviewedById = reviewerId;
    return profile.verification.status;
  }
}
