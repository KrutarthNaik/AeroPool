import crypto from "node:crypto";
import type {
  AccountRole,
  AdminDashboardDto,
  AdminVerificationQueueItem,
  AuthUserDto,
  DriverDashboardDto,
  IdentityDocumentType,
  PassengerDashboardDto,
  VerificationStatus,
} from "@aeropool/shared";
import {
  AccountRole as PrismaAccountRole,
  IdentityDocumentType as PrismaIdentityDocumentType,
  VerificationStatus as PrismaVerificationStatus,
  type PrismaClient,
} from "@prisma/client";
import { AppError } from "../../shared/errors/app-error.js";

export interface StoredUserRecord {
  id: string;
  firebaseUid: string;
  phone: string;
  email: string | null;
  fullName: string | null;
  role: AccountRole;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface StoredSessionRecord {
  id: string;
  userId: string;
  tokenHash: string;
  expiresAt: Date;
  revokedAt: Date | null;
  ipAddress: string | null;
  userAgent: string | null;
  createdAt: Date;
}

export interface CreatePassengerInput {
  firebaseUid: string;
  phone: string;
  fullName: string;
  email?: string;
  emergencyContactName?: string;
  emergencyContactPhone?: string;
  preferredTerminal?: string;
  documentType: IdentityDocumentType;
  documentReference: string;
}

export interface CreateDriverInput {
  firebaseUid: string;
  phone: string;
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
  firebaseUid: string;
  phone: string;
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
}

export interface ReviewVerificationInput {
  status: "VERIFIED" | "REJECTED";
  rejectionReason?: string;
}

export interface AuthRepository {
  findUserByFirebaseUid(firebaseUid: string): Promise<AuthUserDto | null>;
  findUserByPhone(phone: string): Promise<AuthUserDto | null>;
  createPassengerUser(input: CreatePassengerInput): Promise<AuthUserDto>;
  createDriverUser(input: CreateDriverInput): Promise<AuthUserDto>;
  createAdminUser(input: CreateAdminInput): Promise<AuthUserDto>;
  createSession(input: {
    userId: string;
    tokenHash: string;
    expiresAt: Date;
    ipAddress?: string;
    userAgent?: string;
  }): Promise<StoredSessionRecord>;
  findSessionWithUserByTokenHash(tokenHash: string): Promise<{
    session: StoredSessionRecord;
    user: AuthUserDto;
  } | null>;
  revokeSession(sessionId: string): Promise<void>;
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

export function hashSessionToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

function isMockUid(firebaseUid: string): boolean {
  return firebaseUid.startsWith("mock:");
}

function assertVerificationReviewAllowed(
  targetFirebaseUid: string,
  requestedStatus: "VERIFIED" | "REJECTED",
): void {
  if (requestedStatus === "VERIFIED" && isMockUid(targetFirebaseUid)) {
    throw new AppError(
      "Mock identities cannot be marked as verified. Live Firebase authentication and human document review are required.",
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
    firebaseUid: string;
    phone: string;
    email: string | null;
    fullName: string | null;
    role: AccountRole | PrismaAccountRole;
    isActive: boolean;
  },
  verificationStatus: VerificationStatus | null,
): AuthUserDto {
  return {
    id: user.id,
    firebaseUid: user.firebaseUid,
    phone: user.phone,
    email: user.email,
    fullName: user.fullName,
    role: user.role as AccountRole,
    isActive: user.isActive,
    isMockIdentity: isMockUid(user.firebaseUid),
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
      user.role === PrismaAccountRole.PASSENGER
        ? (user.passengerProfile?.verification?.status as VerificationStatus | undefined) ?? "PENDING"
        : user.role === PrismaAccountRole.DRIVER
          ? (user.driverProfile?.verification?.status as VerificationStatus | undefined) ?? "PENDING"
          : null;

    return toAuthUserDto(user, verificationStatus);
  }

  public async findUserByFirebaseUid(firebaseUid: string): Promise<AuthUserDto | null> {
    const user = await this.prisma.user.findUnique({
      where: { firebaseUid },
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

  public async createPassengerUser(input: CreatePassengerInput): Promise<AuthUserDto> {
    const created = await this.prisma.user.create({
      data: {
        firebaseUid: input.firebaseUid,
        phone: input.phone,
        email: input.email || null,
        fullName: input.fullName,
        role: PrismaAccountRole.PASSENGER,
        passengerProfile: {
          create: {
            preferredTerminal: input.preferredTerminal ?? null,
            emergencyContactName: input.emergencyContactName || null,
            emergencyContactPhone: input.emergencyContactPhone || null,
            verification: {
              create: {
                status: PrismaVerificationStatus.PENDING,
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
        firebaseUid: input.firebaseUid,
        phone: input.phone,
        email: input.email || null,
        fullName: input.fullName,
        role: PrismaAccountRole.DRIVER,
        driverProfile: {
          create: {
            vehicleMakeModel: input.vehicleMakeModel,
            vehiclePlateNumber: input.vehiclePlateNumber,
            seatCapacity: input.seatCapacity,
            luggageCapacity: input.luggageCapacity,
            verification: {
              create: {
                status: PrismaVerificationStatus.PENDING,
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
        firebaseUid: input.firebaseUid,
        phone: input.phone,
        email: input.email || null,
        fullName: input.fullName,
        role: PrismaAccountRole.ADMIN,
      },
    });

    return toAuthUserDto(created, null);
  }

  public async createSession(input: {
    userId: string;
    tokenHash: string;
    expiresAt: Date;
    ipAddress?: string;
    userAgent?: string;
  }): Promise<StoredSessionRecord> {
    return this.prisma.session.create({
      data: {
        userId: input.userId,
        tokenHash: input.tokenHash,
        expiresAt: input.expiresAt,
        ipAddress: input.ipAddress ?? null,
        userAgent: input.userAgent ?? null,
      },
    });
  }

  public async findSessionWithUserByTokenHash(tokenHash: string): Promise<{
    session: StoredSessionRecord;
    user: AuthUserDto;
  } | null> {
    const session = await this.prisma.session.findUnique({
      where: { tokenHash },
    });
    if (!session) return null;

    const user = await this.mapUserWithStatus(session.userId);
    if (!user) return null;

    return { session, user };
  }

  public async revokeSession(sessionId: string): Promise<void> {
    await this.prisma.session.update({
      where: { id: sessionId },
      data: { revokedAt: new Date() },
    });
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
    if (!user?.passengerProfile?.verification) return null;

    const v = user.passengerProfile.verification;
    const status = v.status as VerificationStatus;
    const dto = toAuthUserDto(user, status);

    return {
      user: dto,
      profile: {
        id: user.passengerProfile.id,
        preferredTerminal: user.passengerProfile.preferredTerminal,
        emergencyContactName: user.passengerProfile.emergencyContactName,
        emergencyContactPhone: user.passengerProfile.emergencyContactPhone,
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
        status: PrismaVerificationStatus.PENDING,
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

    return {
      user: toAuthUserDto(user, status),
      profile: {
        id: p.id,
        vehicleMakeModel: p.vehicleMakeModel,
        vehiclePlateNumber: p.vehiclePlateNumber,
        seatCapacity: p.seatCapacity,
        luggageCapacity: p.luggageCapacity,
      },
      verification: {
        status,
        licenseNumber: v.licenseNumber,
        licenseExpiryDate: v.licenseExpiryDate.toISOString(),
        rcNumber: v.rcNumber,
        commercialPermitRef: v.commercialPermitRef,
        submittedAt: v.submittedAt.toISOString(),
        reviewedAt: v.reviewedAt ? v.reviewedAt.toISOString() : null,
        rejectionReason: v.rejectionReason,
      },
      dispatchEnabled: status === "VERIFIED",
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
        status: PrismaVerificationStatus.PENDING,
        licenseNumber: input.licenseNumber,
        licenseExpiryDate: input.licenseExpiryDate,
        rcNumber: input.rcNumber,
        commercialPermitRef: input.commercialPermitRef || null,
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
        isMockIdentity: isMockUid(row.user.firebaseUid),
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
        isMockIdentity: isMockUid(row.user.firebaseUid),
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

    assertVerificationReviewAllowed(profile.user.firebaseUid, input.status);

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

    assertVerificationReviewAllowed(profile.user.firebaseUid, input.status);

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
  vehicleMakeModel: string;
  vehiclePlateNumber: string;
  seatCapacity: number;
  luggageCapacity: number;
  verification: {
    status: VerificationStatus;
    licenseNumber: string;
    licenseExpiryDate: Date;
    rcNumber: string;
    commercialPermitRef: string | null;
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
  public readonly sessions = new Map<string, StoredSessionRecord>();
  public readonly passengers = new Map<string, InMemoryPassengerData>();
  public readonly drivers = new Map<string, InMemoryDriverData>();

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

  public async findUserByFirebaseUid(firebaseUid: string): Promise<AuthUserDto | null> {
    const found = [...this.users.values()].find((u) => u.firebaseUid === firebaseUid);
    return found ? this.mapUser(found) : null;
  }

  public async findUserByPhone(phone: string): Promise<AuthUserDto | null> {
    const found = [...this.users.values()].find((u) => u.phone === phone);
    return found ? this.mapUser(found) : null;
  }

  public async createPassengerUser(input: CreatePassengerInput): Promise<AuthUserDto> {
    const now = new Date();
    const user: StoredUserRecord = {
      id: crypto.randomUUID(),
      firebaseUid: input.firebaseUid,
      phone: input.phone,
      email: input.email || null,
      fullName: input.fullName,
      role: "PASSENGER",
      isActive: true,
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
      firebaseUid: input.firebaseUid,
      phone: input.phone,
      email: input.email || null,
      fullName: input.fullName,
      role: "DRIVER",
      isActive: true,
      createdAt: now,
      updatedAt: now,
    };
    this.users.set(user.id, user);

    const profileId = crypto.randomUUID();
    this.drivers.set(profileId, {
      id: profileId,
      userId: user.id,
      vehicleMakeModel: input.vehicleMakeModel,
      vehiclePlateNumber: input.vehiclePlateNumber,
      seatCapacity: input.seatCapacity,
      luggageCapacity: input.luggageCapacity,
      verification: {
        status: "PENDING",
        licenseNumber: input.licenseNumber,
        licenseExpiryDate: input.licenseExpiryDate,
        rcNumber: input.rcNumber,
        commercialPermitRef: input.commercialPermitRef || null,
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
      firebaseUid: input.firebaseUid,
      phone: input.phone,
      email: input.email || null,
      fullName: input.fullName,
      role: "ADMIN",
      isActive: true,
      createdAt: now,
      updatedAt: now,
    };
    this.users.set(user.id, user);
    return this.mapUser(user);
  }

  public async createSession(input: {
    userId: string;
    tokenHash: string;
    expiresAt: Date;
    ipAddress?: string;
    userAgent?: string;
  }): Promise<StoredSessionRecord> {
    const record: StoredSessionRecord = {
      id: crypto.randomUUID(),
      userId: input.userId,
      tokenHash: input.tokenHash,
      expiresAt: input.expiresAt,
      revokedAt: null,
      ipAddress: input.ipAddress ?? null,
      userAgent: input.userAgent ?? null,
      createdAt: new Date(),
    };
    this.sessions.set(record.id, record);
    return record;
  }

  public async findSessionWithUserByTokenHash(tokenHash: string): Promise<{
    session: StoredSessionRecord;
    user: AuthUserDto;
  } | null> {
    const session = [...this.sessions.values()].find((s) => s.tokenHash === tokenHash);
    if (!session) return null;
    const user = this.users.get(session.userId);
    if (!user) return null;
    return { session, user: this.mapUser(user) };
  }

  public async revokeSession(sessionId: string): Promise<void> {
    const session = this.sessions.get(sessionId);
    if (session) {
      session.revokedAt = new Date();
    }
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

    return {
      user: this.mapUser(user),
      profile: {
        id: profile.id,
        vehicleMakeModel: profile.vehicleMakeModel,
        vehiclePlateNumber: profile.vehiclePlateNumber,
        seatCapacity: profile.seatCapacity,
        luggageCapacity: profile.luggageCapacity,
      },
      verification: {
        status: v.status,
        licenseNumber: v.licenseNumber,
        licenseExpiryDate: v.licenseExpiryDate.toISOString(),
        rcNumber: v.rcNumber,
        commercialPermitRef: v.commercialPermitRef,
        submittedAt: v.submittedAt.toISOString(),
        reviewedAt: v.reviewedAt ? v.reviewedAt.toISOString() : null,
        rejectionReason: v.rejectionReason,
      },
      dispatchEnabled: v.status === "VERIFIED",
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
        isMockIdentity: isMockUid(u.firebaseUid),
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
        isMockIdentity: isMockUid(u.firebaseUid),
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

    assertVerificationReviewAllowed(user.firebaseUid, input.status);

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

    assertVerificationReviewAllowed(user.firebaseUid, input.status);

    profile.verification.status = input.status;
    profile.verification.rejectionReason =
      input.status === "REJECTED" ? input.rejectionReason ?? null : null;
    profile.verification.reviewedAt = new Date();
    profile.verification.reviewedById = reviewerId;
    return profile.verification.status;
  }
}
