import crypto from "node:crypto";
import {
  ACTIVE_RIDE_MEMBER_STATUSES,
  AEROSHIELD_CODE_OF_CONDUCT_VERSION,
  maskFirstName,
  maskPhoneNumber,
  type AdminEmergencyAction,
  type AdminSafetyIncidentDto,
  type AppealStatus,
  type CompanionVerificationStatus,
  type EmergencyIncidentDossierDto,
  type EmergencyLocationPointDto,
  type EmergencyLocationSource,
  type EscalationEntryDto,
  type GenderEligibilityStatus,
  type GuardianDeliveryStatus,
  type GuardianEventType,
  type GuardianNotificationDto,
  type IdentityDocumentType,
  type RideBookingStatus,
  type RideManifestDto,
  type SafetyAnomalyAlertDto,
  type SafetyBlockDto,
  type SafetyBlockScope,
  type SafetyCheckInDto,
  type SafetyCheckInResponse,
  type SafetyIncidentSeverity,
  type SafetyIncidentStatus,
  type SafetyIncidentType,
  type SafetyRestrictionAppealDto,
  type SosDeliveryState,
  type TripCompanionDto,
  type TrustedContactDto,
  type VehicleCategory,
  type VerificationStatus,
} from "@aeropool/shared";
import type { Prisma, PrismaClient } from "@prisma/client";
import { AppError } from "../../shared/errors/app-error.js";
import { encryptSensitiveText, maskEmailAddress } from "../../shared/security/crypto.js";
import type { InMemoryAuthRepository } from "../auth/auth.repository.js";
import type { InMemoryDriverDispatchRepository } from "../driver/dispatch.repository.js";
import type { InMemoryRideBookingsRepository } from "../rides/bookings.repository.js";
import type { InMemorySafetyRepository } from "../safety/safety.repository.js";
import type { InMemoryTripsRepository } from "../trips/trips.repository.js";

const NON_ACCUSATORY_CHECKIN_NOTE =
  "A check-in is optional reassurance. A missed response only prompts a gentle operations review and never implies danger or fault.";

export interface UserSafetyFlags {
  userId: string;
  role: string;
  fullName: string | null;
  codeOfConductVersion: string | null;
  codeOfConductAcceptedAt: Date | null;
  genderEligibilityStatus: GenderEligibilityStatus;
  genderEligibilityConsentAt: Date | null;
  genderEligibilityReviewedAt: Date | null;
  genderEligibilityNotes: string | null;
}

export interface StoredTrustedContactInternal extends TrustedContactDto {
  userId: string;
  linkedUserId: string | null;
}

export interface BookingManifestContext {
  bookingId: string;
  status: RideBookingStatus;
  pickupTerminal: "T1" | "T2";
  manifestVersion: number;
  safetyPreferences: {
    womenOnlyPassengers: boolean;
    womanDriverRequired: boolean;
    noSoloLegRequired: boolean;
  };
  plannedDropoffSequence: string[];
  driver: {
    driverProfileId: string;
    userId: string;
    fullName: string | null;
    phone: string | null;
    verified: boolean;
    verificationStatus: VerificationStatus;
    vehicleCategory: VehicleCategory;
    vehicleMakeModel: string;
    vehicleColor: string | null;
    vehiclePlateNumber: string;
    genderEligibilityStatus: GenderEligibilityStatus;
    codeOfConductAccepted: boolean;
  } | null;
  members: Array<{
    bookingMemberId: string;
    tripRequestId: string;
    passengerProfileId: string;
    userId: string;
    fullName: string | null;
    phone: string | null;
    verificationStatus: VerificationStatus;
    completedJourneyCount: number;
    seatCount: number;
    companionsVerified: number;
    dropOffOrder: number;
    generalArea: string;
    destinationAddress: string | null;
    latitude: number;
    longitude: number;
    status: string;
    manifestAcceptedVersion: number | null;
    boardedAt: Date | null;
    droppedOffAt: Date | null;
  }>;
  updatedAt: Date;
}

export interface CreateSafetyIncidentInput {
  rideBookingId: string | null;
  reporterUserId: string;
  reporterRole: string;
  incidentType: SafetyIncidentType;
  severity: SafetyIncidentSeverity;
  subjectType: string | null;
  subjectUserId: string | null;
  latitude: number | null;
  longitude: number | null;
  notes: string;
  trustedContactShared: boolean;
  isConfidential: boolean;
  isSilent?: boolean;
  deliveryState?: SosDeliveryState;
  clientIncidentId?: string | null;
  incidentDossier?: EmergencyIncidentDossierDto | null;
  correlationGroupId?: string | null;
  safeExitRequested?: boolean;
  alternativeRideRequested?: boolean;
  passengerExitedVehicle?: boolean;
  postExitLocationConsent?: boolean;
  safetyRefundStatus?: string | null;
}

export interface IncidentInternalRecord extends AdminSafetyIncidentDto {
  reporterUserId: string;
  clientIncidentId: string | null;
  dossier: EmergencyIncidentDossierDto | null;
  correlatedIncidentIds: string[];
  safetyPaymentDisputes: Array<{
    id: string;
    status: string;
    paymentChannel: string;
    reason: string;
    createdAt: string;
  }>;
}

export interface AdminIncidentRawData {
  incidents: AdminSafetyIncidentDto[];
  anomalies: SafetyAnomalyAlertDto[];
  genderEligibilityRequests: Array<{
    userId: string;
    maskedFirstName: string;
    role: string;
    status: GenderEligibilityStatus;
    consentAt: string | null;
    notes: string | null;
  }>;
  pendingCompanions: Array<{
    id: string;
    tripRequestId: string;
    maskedName: string;
    isAdult: boolean;
    documentType: string | null;
    documentReferenceMasked: string | null;
    verificationStatus: CompanionVerificationStatus;
    createdAt: string;
  }>;
  appeals: SafetyRestrictionAppealDto[];
  staleGpsActiveRides: number;
  overdueCheckIns: number;
}

export interface AeroShieldRepository {
  getUserSafetyFlags(userId: string): Promise<UserSafetyFlags | null>;
  acceptCodeOfConduct(userId: string, version: string, now: Date): Promise<UserSafetyFlags>;
  requestGenderEligibility(
    userId: string,
    notes: string | null,
    now: Date,
  ): Promise<UserSafetyFlags>;
  reviewGenderEligibility(
    targetUserId: string,
    status: "VERIFIED_WOMAN" | "REJECTED",
    notes: string | null,
    now: Date,
  ): Promise<UserSafetyFlags>;
  findActiveVerifiedUserByEmail(email: string): Promise<{
    id: string;
    fullName: string | null;
    verified: boolean;
  } | null>;
  findUserIdByEmail(email: string): Promise<string | null>;

  // Companions
  findTripOwner(tripId: string): Promise<{ tripId: string; userId: string; passengerProfileId: string; seatCount: number } | null>;
  listTripCompanions(tripId: string): Promise<TripCompanionDto[]>;
  getVerifiedCompanionCountsByTripIds(tripIds: string[]): Promise<Map<string, number>>;
  addTripCompanion(input: {
    tripRequestId: string;
    linkedUserId: string | null;
    fullNameEncrypted: string;
    maskedName: string;
    isAdult: boolean;
    documentType: IdentityDocumentType | null;
    documentReferenceMasked: string | null;
    verificationStatus: CompanionVerificationStatus;
    now: Date;
  }): Promise<TripCompanionDto>;
  deleteTripCompanion(companionId: string, ownerUserId: string): Promise<boolean>;
  reviewTripCompanion(
    companionId: string,
    status: "VERIFIED" | "REJECTED",
    reviewerId: string,
    rejectionReason: string | null,
    now: Date,
  ): Promise<TripCompanionDto | null>;

  // Trusted contacts & guardian logs
  listTrustedContacts(userId: string): Promise<StoredTrustedContactInternal[]>;
  createTrustedContact(input: {
    userId: string;
    name: string;
    relationship: string | null;
    phoneEncrypted: string;
    phoneMasked: string;
    emailEncrypted: string | null;
    emailMasked: string | null;
    linkedUserId: string | null;
    notifyOnBoarding: boolean;
    notifyOnStart: boolean;
    notifyOnDelay: boolean;
    notifyOnSafetyAlert: boolean;
    notifyOnDropoff: boolean;
    now: Date;
  }): Promise<TrustedContactDto>;
  updateTrustedContact(
    userId: string,
    contactId: string,
    patch: Partial<{
      name: string;
      relationship: string | null;
      notifyOnBoarding: boolean;
      notifyOnStart: boolean;
      notifyOnDelay: boolean;
      notifyOnSafetyAlert: boolean;
      notifyOnDropoff: boolean;
    }>,
  ): Promise<TrustedContactDto | null>;
  deleteTrustedContact(userId: string, contactId: string): Promise<boolean>;
  recordGuardianNotification(input: {
    rideBookingId: string;
    userId: string;
    trustedContactId: string | null;
    contactName: string;
    eventType: GuardianEventType;
    deliveryStatus: GuardianDeliveryStatus;
    channelUsed: string;
    detailMessage: string;
    dedupeKey?: string;
  }): Promise<GuardianNotificationDto>;
  listGuardianNotifications(rideBookingId: string, userId: string): Promise<GuardianNotificationDto[]>;
  createPassengerScopedShareLink(input: {
    rideBookingId: string;
    createdByUserId: string;
    passengerProfileId: string;
    shareOwnAreaOnly: boolean;
    continueOnEmergencyExit?: boolean;
    activeEmergencyIncidentId?: string | null;
    tokenHash: string;
    recipientLabel: string;
    expiresAt: Date;
  }): Promise<{ id: string; expiresAt: Date }>;
  revokeShareLinksForPassenger(rideBookingId: string, passengerProfileId: string, now: Date): Promise<number>;
  markShareLinksForEmergencyContinuity(
    rideBookingId: string,
    passengerProfileId: string,
    incidentId: string,
  ): Promise<number>;

  // Never Match Again blocks
  createSafetyBlock(input: {
    blockerUserId: string;
    blockedUserId: string;
    scope: SafetyBlockScope;
    note: string | null;
  }): Promise<SafetyBlockDto>;
  listOwnSafetyBlocks(blockerUserId: string): Promise<SafetyBlockDto[]>;
  revokeSafetyBlock(blockerUserId: string, blockId: string): Promise<boolean>;
  hasBlockBetween(userA: string, userB: string): Promise<boolean>;
  listBlockedUserIdsForUser(userId: string): Promise<Set<string>>;

  // Manifest & safe arrival
  getBookingManifestContext(bookingId: string): Promise<BookingManifestContext | null>;
  confirmBookingManifest(
    bookingId: string,
    userId: string,
    manifestVersion: number,
    now: Date,
  ): Promise<RideManifestDto>;
  incrementManifestVersion(bookingId: string): Promise<number>;
  confirmSafeArrival(bookingId: string, userId: string, now: Date): Promise<{ confirmedAt: string }>;

  // Monitoring & check-ins
  recordAnomalyAlert(input: {
    rideBookingId: string;
    incidentType: SafetyIncidentType;
    severity: SafetyIncidentSeverity;
    summary: string;
    metadata: Record<string, unknown>;
    dedupeKey: string;
  }): Promise<SafetyAnomalyAlertDto | null>;
  listAnomaliesForBooking(rideBookingId: string): Promise<SafetyAnomalyAlertDto[]>;
  createCheckIn(input: {
    rideBookingId: string;
    userId: string;
    triggerReason: string;
    dueAt: Date;
  }): Promise<SafetyCheckInDto>;
  respondToCheckIn(
    checkInId: string,
    userId: string,
    response: SafetyCheckInResponse,
    notes: string | null,
    now: Date,
  ): Promise<SafetyCheckInDto | null>;
  listCheckInsForBooking(rideBookingId: string, userId: string): Promise<SafetyCheckInDto[]>;
  listOverdueOpenCheckIns(now: Date): Promise<Array<{ id: string; rideBookingId: string; userId: string; triggerReason: string; dueAt: Date }>>;

  // Confidential incidents & admin control center
  createSafetyIncident(input: CreateSafetyIncidentInput): Promise<AdminSafetyIncidentDto>;
  findIncidentByClientId(
    reporterUserId: string,
    clientIncidentId: string,
  ): Promise<IncidentInternalRecord | null>;
  listOwnSafetyIncidents(reporterUserId: string): Promise<Array<{
    id: string;
    rideBookingId: string | null;
    incidentType: SafetyIncidentType;
    severity: SafetyIncidentSeverity;
    status: SafetyIncidentStatus;
    notes: string;
    safetyRefundStatus: string | null;
    createdAt: string;
  }>>;
  listOwnEmergencyIncidents(reporterUserId: string): Promise<IncidentInternalRecord[]>;
  getIncidentById(incidentId: string): Promise<AdminSafetyIncidentDto | null>;
  getIncidentDetailInternal(incidentId: string): Promise<IncidentInternalRecord | null>;
  listActiveEmergencyIncidentsForBooking(rideBookingId: string): Promise<Array<{ id: string; reporterUserId: string }>>;
  appendEmergencyLocation(input: {
    incidentId: string;
    rideBookingId: string | null;
    userId: string;
    source: EmergencyLocationSource;
    latitude: number;
    longitude: number;
    accuracyMeters: number | null;
    heading: number | null;
    speedKmh: number | null;
    consentGranted: boolean;
    isPostExit: boolean;
    recordedAt: Date;
  }): Promise<EmergencyLocationPointDto>;
  listEmergencyLocations(incidentId: string): Promise<EmergencyLocationPointDto[]>;
  updateEmergencyLocationConsent(
    incidentId: string,
    reporterUserId: string,
    patch: { consentGranted: boolean; passengerExitedVehicle?: boolean },
    now: Date,
  ): Promise<IncidentInternalRecord | null>;
  applyAdminEmergencyAction(
    incidentId: string,
    adminUserId: string,
    input: {
      action: AdminEmergencyAction;
      note?: string;
      assignAdminId?: string;
      severity?: SafetyIncidentSeverity;
    },
    now: Date,
  ): Promise<IncidentInternalRecord | null>;
  listUnacknowledgedSosForEscalation(): Promise<IncidentInternalRecord[]>;
  recordSosEscalation(
    incidentId: string,
    escalationLevel: number,
    severity: SafetyIncidentSeverity,
    note: string,
    now: Date,
  ): Promise<IncidentInternalRecord | null>;
  dismissAnomalyAlert(
    anomalyId: string,
    adminUserId: string,
    resolution: "LEGITIMATE_DETOUR" | "RESOLVED",
    note: string,
    now: Date,
  ): Promise<SafetyAnomalyAlertDto | null>;
  listAdminUserIds(): Promise<string[]>;
  updateAdminIncident(
    incidentId: string,
    adminUserId: string,
    patch: {
      status?: SafetyIncidentStatus;
      severity?: SafetyIncidentSeverity;
      ownerAdminId?: string;
      escalationNote?: string;
    },
    now: Date,
  ): Promise<AdminSafetyIncidentDto | null>;
  updateSafetyRefundReview(
    incidentId: string,
    decision: string,
    notes: string,
  ): Promise<AdminSafetyIncidentDto | null>;
  getAdminControlCenterData(
    filter: {
      status?: SafetyIncidentStatus;
      severity?: SafetyIncidentSeverity;
      incidentType?: SafetyIncidentType;
      page: number;
      pageSize: number;
    },
    staleThresholdSeconds: number,
    now: Date,
  ): Promise<AdminIncidentRawData>;

  // Appeals
  createAppeal(userId: string, reason: string): Promise<SafetyRestrictionAppealDto>;
  listOwnAppeals(userId: string): Promise<SafetyRestrictionAppealDto[]>;
  reviewAppeal(
    appealId: string,
    adminUserId: string,
    status: AppealStatus,
    resolutionNotes: string,
    reactivateAccount: boolean,
    now: Date,
  ): Promise<SafetyRestrictionAppealDto | null>;
}

function parseEscalations(raw: unknown): EscalationEntryDto[] {
  if (!Array.isArray(raw)) return [];
  return raw as EscalationEntryDto[];
}

function mapIncidentDto(
  row: {
    id: string;
    rideBookingId: string | null;
    incidentType: string;
    severity: string;
    status: string;
    reporterRole: string;
    subjectType: string | null;
    notes: string;
    latitude: number | null;
    longitude: number | null;
    ownerAdminId: string | null;
    trustedContactShared: boolean;
    emergencyServicesAutoContacted: boolean;
    isSilent?: boolean;
    deliveryState?: string;
    escalationLevel?: number;
    lastEscalatedAt?: Date | null;
    correlationGroupId?: string | null;
    safeExitRequested?: boolean;
    alternativeRideRequested?: boolean;
    passengerExitedVehicle?: boolean;
    postExitLocationConsent?: boolean;
    safetyRefundStatus: string | null;
    safetyRefundNotes: string | null;
    escalationHistoryJson: unknown;
    createdAt: Date;
    acknowledgedAt: Date | null;
    coordinatingAt?: Date | null;
    resolvedAt: Date | null;
  },
  gpsStale = false,
  hasOverdueCheckIn = false,
  correlatedIncidentCount = 1,
): AdminSafetyIncidentDto {
  const derivedDeliveryState: SosDeliveryState =
    (row.deliveryState as SosDeliveryState | undefined) ??
    (row.status === "RESOLVED"
      ? "RESOLVED"
      : row.status === "ACKNOWLEDGED" || row.status === "INVESTIGATING"
        ? "ACKNOWLEDGED_BY_RESPONDER"
        : "RECEIVED_BY_SERVER");
  return {
    id: row.id,
    rideBookingId: row.rideBookingId,
    incidentType: row.incidentType as SafetyIncidentType,
    severity: row.severity as SafetyIncidentSeverity,
    status: row.status as SafetyIncidentStatus,
    reporterRole: row.reporterRole,
    subjectType: row.subjectType,
    notes: row.notes,
    latitude: row.latitude,
    longitude: row.longitude,
    ownerAdminId: row.ownerAdminId,
    trustedContactShared: row.trustedContactShared,
    emergencyServicesAutoContacted: row.emergencyServicesAutoContacted,
    isSilent: Boolean(row.isSilent),
    deliveryState: derivedDeliveryState,
    escalationLevel: row.escalationLevel ?? 0,
    lastEscalatedAt: row.lastEscalatedAt ? row.lastEscalatedAt.toISOString() : null,
    correlationGroupId: row.correlationGroupId ?? null,
    correlatedIncidentCount,
    safeExitRequested: Boolean(row.safeExitRequested),
    alternativeRideRequested: Boolean(row.alternativeRideRequested),
    passengerExitedVehicle: Boolean(row.passengerExitedVehicle),
    postExitLocationConsent: Boolean(row.postExitLocationConsent),
    safetyRefundStatus: row.safetyRefundStatus,
    safetyRefundNotes: row.safetyRefundNotes,
    escalationHistory: parseEscalations(row.escalationHistoryJson),
    gpsStale,
    hasOverdueCheckIn,
    createdAt: row.createdAt.toISOString(),
    acknowledgedAt: row.acknowledgedAt ? row.acknowledgedAt.toISOString() : null,
    coordinatingAt: row.coordinatingAt ? row.coordinatingAt.toISOString() : null,
    resolvedAt: row.resolvedAt ? row.resolvedAt.toISOString() : null,
  };
}

function mapEmergencyPointDto(row: {
  id: string;
  incidentId: string;
  source: string;
  latitude: number;
  longitude: number;
  accuracyMeters: number | null;
  heading: number | null;
  speedKmh: number | null;
  consentGranted: boolean;
  isPostExit: boolean;
  recordedAt: Date;
}): EmergencyLocationPointDto {
  return {
    id: row.id,
    incidentId: row.incidentId,
    source: row.source as EmergencyLocationSource,
    latitude: row.latitude,
    longitude: row.longitude,
    accuracyMeters: row.accuracyMeters,
    heading: row.heading,
    speedKmh: row.speedKmh,
    consentGranted: row.consentGranted,
    isPostExit: row.isPostExit,
    recordedAt: row.recordedAt.toISOString(),
  };
}

function mapAnomalyDto(row: {
  id: string;
  rideBookingId: string;
  incidentType: string;
  severity: string;
  status: string;
  summary: string;
  metadataJson: unknown;
  acknowledgedAt: Date | null;
  resolvedAt: Date | null;
  createdAt: Date;
}): SafetyAnomalyAlertDto {
  return {
    id: row.id,
    rideBookingId: row.rideBookingId,
    incidentType: row.incidentType as SafetyIncidentType,
    severity: row.severity as SafetyIncidentSeverity,
    status: row.status as SafetyIncidentStatus,
    summary: row.summary,
    metadata: (row.metadataJson as Record<string, unknown> | null) ?? null,
    acknowledgedAt: row.acknowledgedAt ? row.acknowledgedAt.toISOString() : null,
    resolvedAt: row.resolvedAt ? row.resolvedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
  };
}

function mapCheckInDto(row: {
  id: string;
  rideBookingId: string;
  triggerReason: string;
  response: string | null;
  notes: string | null;
  dueAt: Date;
  respondedAt: Date | null;
  createdAt: Date;
}): SafetyCheckInDto {
  return {
    id: row.id,
    rideBookingId: row.rideBookingId,
    triggerReason: row.triggerReason,
    response: (row.response as SafetyCheckInResponse | null) ?? null,
    notes: row.notes,
    dueAt: row.dueAt.toISOString(),
    respondedAt: row.respondedAt ? row.respondedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    nonAccusatoryNote: NON_ACCUSATORY_CHECKIN_NOTE,
  };
}

export function buildManifestDto(
  ctx: BookingManifestContext,
  viewerUserId: string,
): RideManifestDto {
  const viewerMember = ctx.members.find((m) => m.userId === viewerUserId);
  const currentUserConfirmedVersion = viewerMember?.manifestAcceptedVersion ?? null;
  return {
    bookingId: ctx.bookingId,
    manifestVersion: ctx.manifestVersion,
    requiresReconsent:
      Boolean(viewerMember) && currentUserConfirmedVersion !== ctx.manifestVersion,
    safetyPreferences: ctx.safetyPreferences,
    driver: ctx.driver
      ? {
          verified: ctx.driver.verified,
          displayName: maskFirstName(ctx.driver.fullName),
          vehicleCategory: ctx.driver.vehicleCategory,
          vehicleMakeModel: ctx.driver.vehicleMakeModel,
          vehicleColor: ctx.driver.vehicleColor,
          vehiclePlateNumber: ctx.driver.vehiclePlateNumber,
          genderEligibilityStatus: ctx.driver.genderEligibilityStatus,
          codeOfConductAccepted: ctx.driver.codeOfConductAccepted,
        }
      : null,
    passengers: ctx.members
      .filter((m) => ACTIVE_RIDE_MEMBER_STATUSES.includes(m.status as (typeof ACTIVE_RIDE_MEMBER_STATUSES)[number]))
      .sort((a, b) => a.dropOffOrder - b.dropOffOrder)
      .map((m) => {
        const companionsRequired = Math.max(0, m.seatCount - 1);
        return {
          dropOffOrder: m.dropOffOrder,
          maskedFirstName: maskFirstName(m.fullName),
          verificationStatus: m.verificationStatus,
          completedJourneyCount: m.completedJourneyCount,
          seatCount: m.seatCount,
          companionsRequired,
          companionsVerified: m.companionsVerified,
          allCompanionsVerified: m.companionsVerified >= companionsRequired,
          confirmedParticipation: m.status === "ACCEPTED",
          manifestAcceptedVersion: m.manifestAcceptedVersion,
          isCurrentUser: m.userId === viewerUserId,
        };
      }),
    currentUserConfirmedVersion,
    updatedAt: ctx.updatedAt.toISOString(),
  };
}

function isUniqueError(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    (err as { code?: string }).code === "P2002"
  );
}

export class PrismaAeroShieldRepository implements AeroShieldRepository {
  constructor(private readonly prisma: PrismaClient) {}

  public async getUserSafetyFlags(userId: string): Promise<UserSafetyFlags | null> {
    const u = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        role: true,
        fullName: true,
        codeOfConductVersion: true,
        codeOfConductAcceptedAt: true,
        genderEligibilityStatus: true,
        genderEligibilityConsentAt: true,
        genderEligibilityReviewedAt: true,
        genderEligibilityNotes: true,
      },
    });
    if (!u) return null;
    return {
      userId: u.id,
      role: u.role,
      fullName: u.fullName,
      codeOfConductVersion: u.codeOfConductVersion,
      codeOfConductAcceptedAt: u.codeOfConductAcceptedAt,
      genderEligibilityStatus: u.genderEligibilityStatus as GenderEligibilityStatus,
      genderEligibilityConsentAt: u.genderEligibilityConsentAt,
      genderEligibilityReviewedAt: u.genderEligibilityReviewedAt,
      genderEligibilityNotes: u.genderEligibilityNotes,
    };
  }

  public async acceptCodeOfConduct(
    userId: string,
    version: string,
    now: Date,
  ): Promise<UserSafetyFlags> {
    await this.prisma.user.update({
      where: { id: userId },
      data: {
        codeOfConductVersion: version,
        codeOfConductAcceptedAt: now,
      },
    });
    return (await this.getUserSafetyFlags(userId))!;
  }

  public async requestGenderEligibility(
    userId: string,
    notes: string | null,
    now: Date,
  ): Promise<UserSafetyFlags> {
    await this.prisma.user.update({
      where: { id: userId },
      data: {
        genderEligibilityStatus: "PENDING_REVIEW",
        genderEligibilityConsentAt: now,
        genderEligibilityNotes: notes,
      },
    });
    return (await this.getUserSafetyFlags(userId))!;
  }

  public async reviewGenderEligibility(
    targetUserId: string,
    status: "VERIFIED_WOMAN" | "REJECTED",
    notes: string | null,
    now: Date,
  ): Promise<UserSafetyFlags> {
    const existing = await this.prisma.user.findUnique({ where: { id: targetUserId } });
    if (!existing) throw new AppError("User not found.", 404, "NOT_FOUND");
    await this.prisma.user.update({
      where: { id: targetUserId },
      data: {
        genderEligibilityStatus: status,
        genderEligibilityReviewedAt: now,
        genderEligibilityNotes: notes,
      },
    });
    return (await this.getUserSafetyFlags(targetUserId))!;
  }

  public async findActiveVerifiedUserByEmail(email: string): Promise<{
    id: string;
    fullName: string | null;
    verified: boolean;
  } | null> {
    const user = await this.prisma.user.findFirst({
      where: { email: email.toLowerCase(), isActive: true },
      include: {
        passengerProfile: { include: { verification: { select: { status: true } } } },
      },
    });
    if (!user) return null;
    return {
      id: user.id,
      fullName: user.fullName,
      verified: user.passengerProfile?.verification?.status === "VERIFIED",
    };
  }

  public async findUserIdByEmail(email: string): Promise<string | null> {
    const user = await this.prisma.user.findFirst({
      where: { email: email.toLowerCase(), isActive: true },
      select: { id: true },
    });
    return user?.id ?? null;
  }

  public async findTripOwner(tripId: string) {
    const trip = await this.prisma.passengerTripRequest.findUnique({
      where: { id: tripId },
      include: { passengerProfile: { select: { id: true, userId: true } } },
    });
    if (!trip) return null;
    return {
      tripId: trip.id,
      userId: trip.passengerProfile.userId,
      passengerProfileId: trip.passengerProfile.id,
      seatCount: trip.seatCount,
    };
  }

  public async listTripCompanions(tripId: string): Promise<TripCompanionDto[]> {
    const rows = await this.prisma.tripCompanion.findMany({
      where: { tripRequestId: tripId },
      orderBy: { createdAt: "asc" },
    });
    return rows.map((r) => ({
      id: r.id,
      tripRequestId: r.tripRequestId,
      maskedName: r.maskedName,
      isAdult: r.isAdult,
      hasLinkedAccount: Boolean(r.linkedUserId),
      documentType: r.documentType,
      documentReferenceMasked: r.documentReferenceMasked,
      verificationStatus: r.verificationStatus as CompanionVerificationStatus,
      rejectionReason: r.rejectionReason,
      createdAt: r.createdAt.toISOString(),
    }));
  }

  public async getVerifiedCompanionCountsByTripIds(
    tripIds: string[],
  ): Promise<Map<string, number>> {
    const out = new Map<string, number>();
    if (tripIds.length === 0) return out;
    const rows = await this.prisma.tripCompanion.groupBy({
      by: ["tripRequestId"],
      where: {
        tripRequestId: { in: tripIds },
        isAdult: true,
        verificationStatus: "VERIFIED",
      },
      _count: { id: true },
    });
    for (const r of rows) {
      out.set(r.tripRequestId, r._count.id);
    }
    return out;
  }

  public async addTripCompanion(input: {
    tripRequestId: string;
    linkedUserId: string | null;
    fullNameEncrypted: string;
    maskedName: string;
    isAdult: boolean;
    documentType: IdentityDocumentType | null;
    documentReferenceMasked: string | null;
    verificationStatus: CompanionVerificationStatus;
    now: Date;
  }): Promise<TripCompanionDto> {
    const row = await this.prisma.tripCompanion.create({
      data: {
        tripRequestId: input.tripRequestId,
        linkedUserId: input.linkedUserId,
        fullNameEncrypted: input.fullNameEncrypted,
        maskedName: input.maskedName,
        isAdult: input.isAdult,
        documentType: input.documentType,
        documentReferenceMasked: input.documentReferenceMasked,
        verificationStatus: input.verificationStatus,
        consentConfirmedAt: input.now,
      },
    });
    return {
      id: row.id,
      tripRequestId: row.tripRequestId,
      maskedName: row.maskedName,
      isAdult: row.isAdult,
      hasLinkedAccount: Boolean(row.linkedUserId),
      documentType: row.documentType,
      documentReferenceMasked: row.documentReferenceMasked,
      verificationStatus: row.verificationStatus as CompanionVerificationStatus,
      rejectionReason: row.rejectionReason,
      createdAt: row.createdAt.toISOString(),
    };
  }

  public async deleteTripCompanion(companionId: string, ownerUserId: string): Promise<boolean> {
    const existing = await this.prisma.tripCompanion.findUnique({
      where: { id: companionId },
      include: { tripRequest: { include: { passengerProfile: true } } },
    });
    if (!existing || existing.tripRequest.passengerProfile.userId !== ownerUserId) {
      return false;
    }
    await this.prisma.tripCompanion.delete({ where: { id: companionId } });
    return true;
  }

  public async reviewTripCompanion(
    companionId: string,
    status: "VERIFIED" | "REJECTED",
    reviewerId: string,
    rejectionReason: string | null,
    now: Date,
  ): Promise<TripCompanionDto | null> {
    const existing = await this.prisma.tripCompanion.findUnique({ where: { id: companionId } });
    if (!existing) return null;
    const row = await this.prisma.tripCompanion.update({
      where: { id: companionId },
      data: {
        verificationStatus: status,
        rejectionReason: status === "REJECTED" ? rejectionReason : null,
        reviewedById: reviewerId,
        reviewedAt: now,
      },
    });
    return {
      id: row.id,
      tripRequestId: row.tripRequestId,
      maskedName: row.maskedName,
      isAdult: row.isAdult,
      hasLinkedAccount: Boolean(row.linkedUserId),
      documentType: row.documentType,
      documentReferenceMasked: row.documentReferenceMasked,
      verificationStatus: row.verificationStatus as CompanionVerificationStatus,
      rejectionReason: row.rejectionReason,
      createdAt: row.createdAt.toISOString(),
    };
  }

  public async listTrustedContacts(userId: string): Promise<StoredTrustedContactInternal[]> {
    const rows = await this.prisma.trustedContact.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
    });
    return rows.map((r) => ({
      id: r.id,
      userId: r.userId,
      linkedUserId: r.linkedUserId,
      name: r.name,
      relationship: r.relationship,
      phoneMasked: r.phoneMasked,
      emailMasked: r.emailMasked,
      hasLinkedAccount: Boolean(r.linkedUserId),
      consentGrantedAt: r.consentGrantedAt.toISOString(),
      notifyOnBoarding: r.notifyOnBoarding,
      notifyOnStart: r.notifyOnStart,
      notifyOnDelay: r.notifyOnDelay,
      notifyOnSafetyAlert: r.notifyOnSafetyAlert,
      notifyOnDropoff: r.notifyOnDropoff,
      createdAt: r.createdAt.toISOString(),
    }));
  }

  public async createTrustedContact(input: {
    userId: string;
    name: string;
    relationship: string | null;
    phoneEncrypted: string;
    phoneMasked: string;
    emailEncrypted: string | null;
    emailMasked: string | null;
    linkedUserId: string | null;
    notifyOnBoarding: boolean;
    notifyOnStart: boolean;
    notifyOnDelay: boolean;
    notifyOnSafetyAlert: boolean;
    notifyOnDropoff: boolean;
    now: Date;
  }): Promise<TrustedContactDto> {
    const row = await this.prisma.trustedContact.create({
      data: {
        userId: input.userId,
        name: input.name,
        relationship: input.relationship,
        phoneEncrypted: input.phoneEncrypted,
        phoneMasked: input.phoneMasked,
        emailEncrypted: input.emailEncrypted,
        emailMasked: input.emailMasked,
        linkedUserId: input.linkedUserId,
        consentGrantedAt: input.now,
        notifyOnBoarding: input.notifyOnBoarding,
        notifyOnStart: input.notifyOnStart,
        notifyOnDelay: input.notifyOnDelay,
        notifyOnSafetyAlert: input.notifyOnSafetyAlert,
        notifyOnDropoff: input.notifyOnDropoff,
      },
    });
    return {
      id: row.id,
      name: row.name,
      relationship: row.relationship,
      phoneMasked: row.phoneMasked,
      emailMasked: row.emailMasked,
      hasLinkedAccount: Boolean(row.linkedUserId),
      consentGrantedAt: row.consentGrantedAt.toISOString(),
      notifyOnBoarding: row.notifyOnBoarding,
      notifyOnStart: row.notifyOnStart,
      notifyOnDelay: row.notifyOnDelay,
      notifyOnSafetyAlert: row.notifyOnSafetyAlert,
      notifyOnDropoff: row.notifyOnDropoff,
      createdAt: row.createdAt.toISOString(),
    };
  }

  public async updateTrustedContact(
    userId: string,
    contactId: string,
    patch: Partial<{
      name: string;
      relationship: string | null;
      notifyOnBoarding: boolean;
      notifyOnStart: boolean;
      notifyOnDelay: boolean;
      notifyOnSafetyAlert: boolean;
      notifyOnDropoff: boolean;
    }>,
  ): Promise<TrustedContactDto | null> {
    const existing = await this.prisma.trustedContact.findFirst({
      where: { id: contactId, userId },
    });
    if (!existing) return null;
    const row = await this.prisma.trustedContact.update({
      where: { id: contactId },
      data: patch,
    });
    return {
      id: row.id,
      name: row.name,
      relationship: row.relationship,
      phoneMasked: row.phoneMasked,
      emailMasked: row.emailMasked,
      hasLinkedAccount: Boolean(row.linkedUserId),
      consentGrantedAt: row.consentGrantedAt.toISOString(),
      notifyOnBoarding: row.notifyOnBoarding,
      notifyOnStart: row.notifyOnStart,
      notifyOnDelay: row.notifyOnDelay,
      notifyOnSafetyAlert: row.notifyOnSafetyAlert,
      notifyOnDropoff: row.notifyOnDropoff,
      createdAt: row.createdAt.toISOString(),
    };
  }

  public async deleteTrustedContact(userId: string, contactId: string): Promise<boolean> {
    const res = await this.prisma.trustedContact.deleteMany({
      where: { id: contactId, userId },
    });
    return res.count > 0;
  }

  public async recordGuardianNotification(input: {
    rideBookingId: string;
    userId: string;
    trustedContactId: string | null;
    contactName: string;
    eventType: GuardianEventType;
    deliveryStatus: GuardianDeliveryStatus;
    channelUsed: string;
    detailMessage: string;
    dedupeKey?: string;
  }): Promise<GuardianNotificationDto> {
    try {
      const row = await this.prisma.guardianNotificationLog.create({
        data: {
          rideBookingId: input.rideBookingId,
          userId: input.userId,
          trustedContactId: input.trustedContactId,
          contactName: input.contactName,
          eventType: input.eventType,
          deliveryStatus: input.deliveryStatus,
          channelUsed: input.channelUsed,
          detailMessage: input.detailMessage,
          dedupeKey: input.dedupeKey ?? null,
        },
      });
      return {
        id: row.id,
        rideBookingId: row.rideBookingId,
        trustedContactId: row.trustedContactId,
        contactName: row.contactName,
        eventType: row.eventType as GuardianEventType,
        deliveryStatus: row.deliveryStatus as GuardianDeliveryStatus,
        channelUsed: row.channelUsed,
        detailMessage: row.detailMessage,
        createdAt: row.createdAt.toISOString(),
      };
    } catch (err) {
      if (isUniqueError(err) && input.dedupeKey) {
        const existing = await this.prisma.guardianNotificationLog.findUnique({
          where: { dedupeKey: input.dedupeKey },
        });
        if (existing) {
          return {
            id: existing.id,
            rideBookingId: existing.rideBookingId,
            trustedContactId: existing.trustedContactId,
            contactName: existing.contactName,
            eventType: existing.eventType as GuardianEventType,
            deliveryStatus: existing.deliveryStatus as GuardianDeliveryStatus,
            channelUsed: existing.channelUsed,
            detailMessage: existing.detailMessage,
            createdAt: existing.createdAt.toISOString(),
          };
        }
      }
      throw err;
    }
  }

  public async listGuardianNotifications(
    rideBookingId: string,
    userId: string,
  ): Promise<GuardianNotificationDto[]> {
    const rows = await this.prisma.guardianNotificationLog.findMany({
      where: { rideBookingId, userId },
      orderBy: { createdAt: "desc" },
      take: 30,
    });
    return rows.map((r) => ({
      id: r.id,
      rideBookingId: r.rideBookingId,
      trustedContactId: r.trustedContactId,
      contactName: r.contactName,
      eventType: r.eventType as GuardianEventType,
      deliveryStatus: r.deliveryStatus as GuardianDeliveryStatus,
      channelUsed: r.channelUsed,
      detailMessage: r.detailMessage,
      createdAt: r.createdAt.toISOString(),
    }));
  }

  public async createPassengerScopedShareLink(input: {
    rideBookingId: string;
    createdByUserId: string;
    passengerProfileId: string;
    shareOwnAreaOnly: boolean;
    continueOnEmergencyExit?: boolean;
    activeEmergencyIncidentId?: string | null;
    tokenHash: string;
    recipientLabel: string;
    expiresAt: Date;
  }): Promise<{ id: string; expiresAt: Date }> {
    const row = await this.prisma.tripShareLink.create({
      data: {
        rideBookingId: input.rideBookingId,
        createdByUserId: input.createdByUserId,
        passengerProfileId: input.passengerProfileId,
        shareOwnAreaOnly: input.shareOwnAreaOnly,
        continueOnEmergencyExit: Boolean(input.continueOnEmergencyExit),
        activeEmergencyIncidentId: input.activeEmergencyIncidentId ?? null,
        tokenHash: input.tokenHash,
        recipientLabel: input.recipientLabel,
        expiresAt: input.expiresAt,
      },
      select: { id: true, expiresAt: true },
    });
    return row;
  }

  public async revokeShareLinksForPassenger(
    rideBookingId: string,
    passengerProfileId: string,
    now: Date,
  ): Promise<number> {
    // Preserve share links explicitly marked continueOnEmergencyExit while an active post-exit SOS exists.
    const activePostExit = await this.prisma.safetySosAlert.findFirst({
      where: {
        rideBookingId,
        status: { not: "RESOLVED" },
        postExitLocationConsent: true,
        reporterUserId: {
          in: (
            await this.prisma.passengerProfile.findMany({
              where: { id: passengerProfileId },
              select: { userId: true },
            })
          ).map((p) => p.userId),
        },
      },
      select: { id: true },
    });
    const res = await this.prisma.tripShareLink.updateMany({
      where: {
        rideBookingId,
        passengerProfileId,
        revokedAt: null,
        ...(activePostExit ? { continueOnEmergencyExit: false } : {}),
      },
      data: { revokedAt: now },
    });
    return res.count;
  }

  public async markShareLinksForEmergencyContinuity(
    rideBookingId: string,
    passengerProfileId: string,
    incidentId: string,
  ): Promise<number> {
    const res = await this.prisma.tripShareLink.updateMany({
      where: { rideBookingId, passengerProfileId, revokedAt: null },
      data: { continueOnEmergencyExit: true, activeEmergencyIncidentId: incidentId },
    });
    return res.count;
  }

  public async createSafetyBlock(input: {
    blockerUserId: string;
    blockedUserId: string;
    scope: SafetyBlockScope;
    note: string | null;
  }): Promise<SafetyBlockDto> {
    if (input.blockerUserId === input.blockedUserId) {
      throw new AppError("You cannot block yourself.", 400, "VALIDATION_ERROR");
    }
    const row = await this.prisma.safetyBlock.upsert({
      where: {
        blockerUserId_blockedUserId: {
          blockerUserId: input.blockerUserId,
          blockedUserId: input.blockedUserId,
        },
      },
      create: input,
      update: { scope: input.scope, note: input.note },
      include: { blocked: { select: { fullName: true, role: true } } },
    });
    return {
      id: row.id,
      scope: row.scope as SafetyBlockScope,
      counterPartyMaskedName: maskFirstName(row.blocked.fullName),
      counterPartyRole: row.blocked.role,
      note: row.note,
      createdAt: row.createdAt.toISOString(),
    };
  }

  public async listOwnSafetyBlocks(blockerUserId: string): Promise<SafetyBlockDto[]> {
    const rows = await this.prisma.safetyBlock.findMany({
      where: { blockerUserId },
      include: { blocked: { select: { fullName: true, role: true } } },
      orderBy: { createdAt: "desc" },
    });
    return rows.map((r) => ({
      id: r.id,
      scope: r.scope as SafetyBlockScope,
      counterPartyMaskedName: maskFirstName(r.blocked.fullName),
      counterPartyRole: r.blocked.role,
      note: r.note,
      createdAt: r.createdAt.toISOString(),
    }));
  }

  public async revokeSafetyBlock(blockerUserId: string, blockId: string): Promise<boolean> {
    const res = await this.prisma.safetyBlock.deleteMany({
      where: { id: blockId, blockerUserId },
    });
    return res.count > 0;
  }

  public async hasBlockBetween(userA: string, userB: string): Promise<boolean> {
    const found = await this.prisma.safetyBlock.findFirst({
      where: {
        OR: [
          { blockerUserId: userA, blockedUserId: userB },
          { blockerUserId: userB, blockedUserId: userA },
        ],
      },
      select: { id: true },
    });
    return Boolean(found);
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

  public async getBookingManifestContext(bookingId: string): Promise<BookingManifestContext | null> {
    const b = await this.prisma.rideBooking.findUnique({
      where: { id: bookingId },
      include: {
        members: {
          include: {
            tripRequest: {
              select: {
                seatCount: true,
                destinationAddress: true,
                destinationLatitude: true,
                destinationLongitude: true,
                companions: {
                  where: { isAdult: true, verificationStatus: "VERIFIED" },
                  select: { id: true },
                },
              },
            },
            passengerProfile: {
              include: {
                user: { select: { id: true, fullName: true, phone: true } },
                verification: { select: { status: true } },
                bookingMemberships: {
                  where: { rideBooking: { status: "COMPLETED" } },
                  select: { id: true },
                },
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
                user: {
                  select: {
                    id: true,
                    fullName: true,
                    phone: true,
                    genderEligibilityStatus: true,
                    codeOfConductVersion: true,
                  },
                },
                verification: { select: { status: true } },
              },
            },
          },
        },
      },
    });
    if (!b) return null;

    const assigned = b.assignments[0]?.driverProfile ?? null;
    const rawPrefs = (b.safetyPreferencesJson as Partial<BookingManifestContext["safetyPreferences"]> | null) ?? {};

    return {
      bookingId: b.id,
      status: b.status as RideBookingStatus,
      pickupTerminal: b.pickupTerminal as "T1" | "T2",
      manifestVersion: b.manifestVersion,
      safetyPreferences: {
        womenOnlyPassengers: Boolean(rawPrefs.womenOnlyPassengers),
        womanDriverRequired: Boolean(rawPrefs.womanDriverRequired),
        noSoloLegRequired: Boolean(rawPrefs.noSoloLegRequired),
      },
      plannedDropoffSequence: Array.isArray(b.plannedDropoffSequenceJson)
        ? (b.plannedDropoffSequenceJson as string[])
        : [],
      driver: assigned
        ? {
            driverProfileId: assigned.id,
            userId: assigned.user.id,
            fullName: assigned.user.fullName,
            phone: assigned.user.phone,
            verified: assigned.verification?.status === "VERIFIED",
            verificationStatus: (assigned.verification?.status ?? "PENDING") as VerificationStatus,
            vehicleCategory: assigned.vehicleCategory as VehicleCategory,
            vehicleMakeModel: assigned.vehicleMakeModel,
            vehicleColor: assigned.vehicleColor,
            vehiclePlateNumber: assigned.vehiclePlateNumber,
            genderEligibilityStatus: assigned.user.genderEligibilityStatus as GenderEligibilityStatus,
            codeOfConductAccepted:
              assigned.user.codeOfConductVersion === AEROSHIELD_CODE_OF_CONDUCT_VERSION,
          }
        : null,
      members: b.members.map((m) => ({
        bookingMemberId: m.id,
        tripRequestId: m.tripRequestId,
        passengerProfileId: m.passengerProfileId,
        userId: m.passengerProfile.user.id,
        fullName: m.passengerProfile.user.fullName,
        phone: m.passengerProfile.user.phone,
        verificationStatus: (m.passengerProfile.verification?.status ?? "PENDING") as VerificationStatus,
        completedJourneyCount: m.passengerProfile.bookingMemberships.length,
        seatCount: m.tripRequest.seatCount,
        companionsVerified: m.tripRequest.companions.length,
        dropOffOrder: m.dropOffOrder,
        generalArea: m.generalArea,
        destinationAddress: m.tripRequest.destinationAddress,
        latitude: m.tripRequest.destinationLatitude,
        longitude: m.tripRequest.destinationLongitude,
        status: m.status,
        manifestAcceptedVersion: m.manifestAcceptedVersion,
        boardedAt: m.boardedAt,
        droppedOffAt: m.droppedOffAt,
      })),
      updatedAt: b.updatedAt,
    };
  }

  public async confirmBookingManifest(
    bookingId: string,
    userId: string,
    manifestVersion: number,
    now: Date,
  ): Promise<RideManifestDto> {
    const ctx = await this.getBookingManifestContext(bookingId);
    if (!ctx) throw new AppError("Ride booking not found.", 404, "BOOKING_NOT_FOUND");
    if (manifestVersion !== ctx.manifestVersion) {
      throw new AppError(
        "The ride manifest has changed (driver, vehicle, or passengers updated). Please review and confirm the latest manifest.",
        409,
        "MANIFEST_VERSION_STALE",
      );
    }
    const member = ctx.members.find((m) => m.userId === userId);
    if (!member) {
      throw new AppError("Only authorized ride passengers can confirm the manifest.", 403, "FORBIDDEN");
    }
    const companionsRequired = Math.max(0, member.seatCount - 1);
    if (member.companionsVerified < companionsRequired) {
      throw new AppError(
        "All adult accompanying travellers must be individually verified before confirming the boarding manifest.",
        403,
        "UNVERIFIED_COMPANIONS",
      );
    }
    await this.prisma.rideBookingMember.update({
      where: { id: member.bookingMemberId },
      data: { manifestAcceptedVersion: manifestVersion, manifestAcceptedAt: now },
    });
    const refreshed = await this.getBookingManifestContext(bookingId);
    return buildManifestDto(refreshed!, userId);
  }

  public async incrementManifestVersion(bookingId: string): Promise<number> {
    const updated = await this.prisma.rideBooking.update({
      where: { id: bookingId },
      data: { manifestVersion: { increment: 1 } },
      select: { manifestVersion: true },
    });
    return updated.manifestVersion;
  }

  public async confirmSafeArrival(
    bookingId: string,
    userId: string,
    now: Date,
  ): Promise<{ confirmedAt: string }> {
    const ctx = await this.getBookingManifestContext(bookingId);
    if (!ctx) throw new AppError("Ride booking not found.", 404, "BOOKING_NOT_FOUND");
    const member = ctx.members.find((m) => m.userId === userId);
    if (!member) throw new AppError("Forbidden.", 403, "FORBIDDEN");
    await this.prisma.rideBookingMember.update({
      where: { id: member.bookingMemberId },
      data: { arrivalConfirmedAt: now },
    });
    return { confirmedAt: now.toISOString() };
  }

  public async recordAnomalyAlert(input: {
    rideBookingId: string;
    incidentType: SafetyIncidentType;
    severity: SafetyIncidentSeverity;
    summary: string;
    metadata: Record<string, unknown>;
    dedupeKey: string;
  }): Promise<SafetyAnomalyAlertDto | null> {
    try {
      const row = await this.prisma.safetyAnomalyAlert.create({
        data: {
          rideBookingId: input.rideBookingId,
          incidentType: input.incidentType,
          severity: input.severity,
          status: "OPEN",
          summary: input.summary,
          metadataJson: input.metadata as Prisma.InputJsonValue,
          dedupeKey: input.dedupeKey,
        },
      });
      return mapAnomalyDto(row);
    } catch (err) {
      if (isUniqueError(err)) return null;
      throw err;
    }
  }

  public async listAnomaliesForBooking(rideBookingId: string): Promise<SafetyAnomalyAlertDto[]> {
    const rows = await this.prisma.safetyAnomalyAlert.findMany({
      where: { rideBookingId },
      orderBy: { createdAt: "desc" },
      take: 20,
    });
    return rows.map(mapAnomalyDto);
  }

  public async createCheckIn(input: {
    rideBookingId: string;
    userId: string;
    triggerReason: string;
    dueAt: Date;
  }): Promise<SafetyCheckInDto> {
    const row = await this.prisma.safetyCheckIn.create({ data: input });
    return mapCheckInDto(row);
  }

  public async respondToCheckIn(
    checkInId: string,
    userId: string,
    response: SafetyCheckInResponse,
    notes: string | null,
    now: Date,
  ): Promise<SafetyCheckInDto | null> {
    const existing = await this.prisma.safetyCheckIn.findFirst({
      where: { id: checkInId, userId },
    });
    if (!existing) return null;
    const row = await this.prisma.safetyCheckIn.update({
      where: { id: checkInId },
      data: { response, notes, respondedAt: now },
    });
    return mapCheckInDto(row);
  }

  public async listCheckInsForBooking(
    rideBookingId: string,
    userId: string,
  ): Promise<SafetyCheckInDto[]> {
    const rows = await this.prisma.safetyCheckIn.findMany({
      where: { rideBookingId, userId },
      orderBy: { createdAt: "desc" },
      take: 20,
    });
    return rows.map(mapCheckInDto);
  }

  public async listOverdueOpenCheckIns(now: Date) {
    return this.prisma.safetyCheckIn.findMany({
      where: { response: null, dueAt: { lte: now } },
      select: { id: true, rideBookingId: true, userId: true, triggerReason: true, dueAt: true },
      take: 50,
    });
  }

  public async createSafetyIncident(
    input: CreateSafetyIncidentInput,
  ): Promise<AdminSafetyIncidentDto> {
    const initialHistory: EscalationEntryDto[] = [
      {
        at: new Date().toISOString(),
        actorId: input.reporterUserId,
        actorRole: input.reporterRole,
        note: input.isSilent
          ? `Silent SOS received by server (${input.incidentType})`
          : `Incident logged (${input.incidentType})`,
        status: "OPEN",
        severity: input.severity,
      },
    ];
    const row = await this.prisma.safetySosAlert.create({
      data: {
        rideBookingId: input.rideBookingId,
        reporterUserId: input.reporterUserId,
        reporterRole: input.reporterRole,
        incidentType: input.incidentType,
        severity: input.severity,
        subjectType: input.subjectType,
        subjectUserId: input.subjectUserId,
        latitude: input.latitude,
        longitude: input.longitude,
        notes: input.notes,
        trustedContactShared: input.trustedContactShared,
        isConfidential: input.isConfidential,
        isSilent: Boolean(input.isSilent),
        deliveryState:
          input.deliveryState && input.deliveryState !== "NOT_DELIVERED"
            ? input.deliveryState
            : "RECEIVED_BY_SERVER",
        clientIncidentId: input.clientIncidentId ?? null,
        incidentDossierJson: (input.incidentDossier ?? undefined) as Prisma.InputJsonValue | undefined,
        correlationGroupId: input.correlationGroupId ?? null,
        safeExitRequested: Boolean(input.safeExitRequested),
        alternativeRideRequested: Boolean(input.alternativeRideRequested),
        passengerExitedVehicle: Boolean(input.passengerExitedVehicle),
        postExitLocationConsent: Boolean(input.postExitLocationConsent),
        emergencyServicesAutoContacted: false,
        safetyRefundStatus: input.safetyRefundStatus ?? null,
        escalationHistoryJson: initialHistory as unknown as Prisma.InputJsonValue,
        status: "OPEN",
      },
    });
    const correlatedCount = row.correlationGroupId
      ? await this.prisma.safetySosAlert.count({
          where: { correlationGroupId: row.correlationGroupId },
        })
      : 1;
    return mapIncidentDto(row, false, false, correlatedCount);
  }

  public async findIncidentByClientId(
    reporterUserId: string,
    clientIncidentId: string,
  ): Promise<IncidentInternalRecord | null> {
    const row = await this.prisma.safetySosAlert.findUnique({
      where: { clientIncidentId },
    });
    if (!row || row.reporterUserId !== reporterUserId) return null;
    return this.getIncidentDetailInternal(row.id);
  }

  public async listOwnEmergencyIncidents(reporterUserId: string): Promise<IncidentInternalRecord[]> {
    const rows = await this.prisma.safetySosAlert.findMany({
      where: {
        reporterUserId,
        incidentType: {
          in: ["EMERGENCY_SOS", "SILENT_SOS", "SAFE_EXIT_REQUEST", "DISCREET_ASSISTANCE", "POST_RIDE_CONCERN"],
        },
      },
      orderBy: { createdAt: "desc" },
      take: 20,
    });
    return rows.map((r) => ({
      ...mapIncidentDto(r),
      reporterUserId: r.reporterUserId,
      clientIncidentId: r.clientIncidentId,
      dossier: (r.incidentDossierJson as EmergencyIncidentDossierDto | null) ?? null,
      correlatedIncidentIds: [],
      safetyPaymentDisputes: [],
    }));
  }

  public async getIncidentDetailInternal(incidentId: string): Promise<IncidentInternalRecord | null> {
    const row = await this.prisma.safetySosAlert.findUnique({ where: { id: incidentId } });
    if (!row) return null;
    const correlatedRows = row.correlationGroupId
      ? await this.prisma.safetySosAlert.findMany({
          where: { correlationGroupId: row.correlationGroupId },
          select: { id: true },
          orderBy: { createdAt: "asc" },
        })
      : [{ id: row.id }];
    const disputes = row.rideBookingId
      ? await this.prisma.paymentDispute.findMany({
          where: { rideBookingId: row.rideBookingId },
          select: { id: true, status: true, paymentChannel: true, reason: true, createdAt: true },
          orderBy: { createdAt: "desc" },
          take: 10,
        })
      : [];
    return {
      ...mapIncidentDto(row, false, false, correlatedRows.length),
      reporterUserId: row.reporterUserId,
      clientIncidentId: row.clientIncidentId,
      dossier: (row.incidentDossierJson as EmergencyIncidentDossierDto | null) ?? null,
      correlatedIncidentIds: correlatedRows.map((c) => c.id),
      safetyPaymentDisputes: disputes.map((d) => ({
        id: d.id,
        status: d.status,
        paymentChannel: d.paymentChannel,
        reason: d.reason,
        createdAt: d.createdAt.toISOString(),
      })),
    };
  }

  public async listActiveEmergencyIncidentsForBooking(
    rideBookingId: string,
  ): Promise<Array<{ id: string; reporterUserId: string }>> {
    return this.prisma.safetySosAlert.findMany({
      where: {
        rideBookingId,
        status: { not: "RESOLVED" },
        incidentType: { in: ["EMERGENCY_SOS", "SILENT_SOS", "SAFE_EXIT_REQUEST"] },
      },
      select: { id: true, reporterUserId: true },
    });
  }

  public async appendEmergencyLocation(input: {
    incidentId: string;
    rideBookingId: string | null;
    userId: string;
    source: EmergencyLocationSource;
    latitude: number;
    longitude: number;
    accuracyMeters: number | null;
    heading: number | null;
    speedKmh: number | null;
    consentGranted: boolean;
    isPostExit: boolean;
    recordedAt: Date;
  }): Promise<EmergencyLocationPointDto> {
    const row = await this.prisma.emergencyLocationPoint.create({
      data: input,
    });
    return mapEmergencyPointDto(row);
  }

  public async listEmergencyLocations(incidentId: string): Promise<EmergencyLocationPointDto[]> {
    const rows = await this.prisma.emergencyLocationPoint.findMany({
      where: { incidentId },
      orderBy: { recordedAt: "asc" },
      take: 250,
    });
    return rows.map(mapEmergencyPointDto);
  }

  public async updateEmergencyLocationConsent(
    incidentId: string,
    reporterUserId: string,
    patch: { consentGranted: boolean; passengerExitedVehicle?: boolean },
    now: Date,
  ): Promise<IncidentInternalRecord | null> {
    const existing = await this.prisma.safetySosAlert.findUnique({ where: { id: incidentId } });
    if (!existing) return null;
    if (existing.reporterUserId !== reporterUserId) {
      throw new AppError("Only the reporting passenger may update emergency location consent.", 403, "FORBIDDEN");
    }
    const history = parseEscalations(existing.escalationHistoryJson);
    history.push({
      at: now.toISOString(),
      actorId: reporterUserId,
      actorRole: existing.reporterRole,
      note: patch.consentGranted
        ? patch.passengerExitedVehicle
          ? "Passenger marked exited vehicle and consented to post-exit emergency GPS sharing."
          : "Passenger enabled emergency GPS sharing."
        : "Passenger revoked emergency GPS sharing consent.",
    });
    await this.prisma.safetySosAlert.update({
      where: { id: incidentId },
      data: {
        postExitLocationConsent: patch.consentGranted,
        ...(patch.passengerExitedVehicle !== undefined
          ? { passengerExitedVehicle: patch.passengerExitedVehicle }
          : {}),
        escalationHistoryJson: history as unknown as Prisma.InputJsonValue,
      },
    });
    return this.getIncidentDetailInternal(incidentId);
  }

  public async applyAdminEmergencyAction(
    incidentId: string,
    adminUserId: string,
    input: {
      action: AdminEmergencyAction;
      note?: string;
      assignAdminId?: string;
      severity?: SafetyIncidentSeverity;
    },
    now: Date,
  ): Promise<IncidentInternalRecord | null> {
    const existing = await this.prisma.safetySosAlert.findUnique({ where: { id: incidentId } });
    if (!existing) return null;
    const history = parseEscalations(existing.escalationHistoryJson);
    const data: Prisma.SafetySosAlertUpdateInput = {};

    const actionLabels: Record<AdminEmergencyAction, string> = {
      ACKNOWLEDGE: "SOS acknowledged by human safety responder.",
      ASSIGN_RESPONDER: `Assigned responder ${input.assignAdminId ?? adminUserId}.`,
      MARK_CONTACTED_PASSENGER: "Responder recorded passenger contact attempt/call.",
      MARK_CONTACTED_DRIVER: "Responder recorded driver contact (when appropriate).",
      NOTIFY_TRUSTED_CONTACTS: "Responder initiated trusted contact notification.",
      COORDINATE_EMERGENCY_ASSISTANCE: "Human responder began coordinating emergency assistance.",
      ESCALATE: "Incident escalated manually by responder.",
      ADD_INVESTIGATION_NOTE: "Investigation note added.",
      RESOLVE: "Incident resolved after human review.",
    };

    switch (input.action) {
      case "ACKNOWLEDGE":
        data.status = existing.status === "OPEN" ? "ACKNOWLEDGED" : existing.status;
        data.deliveryState =
          existing.deliveryState === "RECEIVED_BY_SERVER"
            ? "ACKNOWLEDGED_BY_RESPONDER"
            : existing.deliveryState;
        data.acknowledgedAt = existing.acknowledgedAt ?? now;
        data.acknowledgedByAdminId = existing.acknowledgedByAdminId ?? adminUserId;
        data.ownerAdminId = existing.ownerAdminId ?? adminUserId;
        break;
      case "ASSIGN_RESPONDER":
        data.ownerAdminId = input.assignAdminId ?? adminUserId;
        if (existing.status === "OPEN") {
          data.status = "ACKNOWLEDGED";
          data.deliveryState = "ACKNOWLEDGED_BY_RESPONDER";
          data.acknowledgedAt = existing.acknowledgedAt ?? now;
          data.acknowledgedByAdminId = existing.acknowledgedByAdminId ?? adminUserId;
        }
        break;
      case "COORDINATE_EMERGENCY_ASSISTANCE":
        data.status = "INVESTIGATING";
        data.deliveryState = "ASSISTANCE_COORDINATING";
        data.acknowledgedAt = existing.acknowledgedAt ?? now;
        data.acknowledgedByAdminId = existing.acknowledgedByAdminId ?? adminUserId;
        data.coordinatingAt = existing.coordinatingAt ?? now;
        data.ownerAdminId = existing.ownerAdminId ?? adminUserId;
        break;
      case "ESCALATE":
        data.escalationLevel = existing.escalationLevel + 1;
        data.lastEscalatedAt = now;
        data.severity = input.severity ?? "CRITICAL";
        break;
      case "RESOLVE":
        data.status = "RESOLVED";
        data.deliveryState = "RESOLVED";
        data.resolvedAt = now;
        data.resolvedById = adminUserId;
        break;
      default:
        break;
    }

    if (input.severity && input.action !== "ESCALATE") {
      data.severity = input.severity;
    }

    history.push({
      at: now.toISOString(),
      actorId: adminUserId,
      actorRole: "ADMIN",
      note: input.note ? `${actionLabels[input.action]} Note: ${input.note}` : actionLabels[input.action],
      status: (data.status as SafetyIncidentStatus | undefined) ?? (existing.status as SafetyIncidentStatus),
      severity: (data.severity as SafetyIncidentSeverity | undefined) ?? (existing.severity as SafetyIncidentSeverity),
    });
    data.escalationHistoryJson = history as unknown as Prisma.InputJsonValue;

    await this.prisma.safetySosAlert.update({ where: { id: incidentId }, data });
    return this.getIncidentDetailInternal(incidentId);
  }

  public async listUnacknowledgedSosForEscalation(): Promise<IncidentInternalRecord[]> {
    const rows = await this.prisma.safetySosAlert.findMany({
      where: {
        status: "OPEN",
        incidentType: { in: ["EMERGENCY_SOS", "SILENT_SOS", "SAFE_EXIT_REQUEST"] },
      },
      orderBy: { createdAt: "asc" },
      take: 50,
    });
    return rows.map((r) => ({
      ...mapIncidentDto(r),
      reporterUserId: r.reporterUserId,
      clientIncidentId: r.clientIncidentId,
      dossier: (r.incidentDossierJson as EmergencyIncidentDossierDto | null) ?? null,
      correlatedIncidentIds: [],
      safetyPaymentDisputes: [],
    }));
  }

  public async recordSosEscalation(
    incidentId: string,
    escalationLevel: number,
    severity: SafetyIncidentSeverity,
    note: string,
    now: Date,
  ): Promise<IncidentInternalRecord | null> {
    const existing = await this.prisma.safetySosAlert.findUnique({ where: { id: incidentId } });
    if (!existing) return null;
    const history = parseEscalations(existing.escalationHistoryJson);
    history.push({
      at: now.toISOString(),
      actorId: "system:aeroshield",
      actorRole: "SYSTEM",
      note,
      status: existing.status as SafetyIncidentStatus,
      severity,
    });
    await this.prisma.safetySosAlert.update({
      where: { id: incidentId },
      data: {
        escalationLevel,
        severity,
        lastEscalatedAt: now,
        escalationHistoryJson: history as unknown as Prisma.InputJsonValue,
      },
    });
    return this.getIncidentDetailInternal(incidentId);
  }

  public async dismissAnomalyAlert(
    anomalyId: string,
    adminUserId: string,
    resolution: "LEGITIMATE_DETOUR" | "RESOLVED",
    note: string,
    now: Date,
  ): Promise<SafetyAnomalyAlertDto | null> {
    const existing = await this.prisma.safetyAnomalyAlert.findUnique({ where: { id: anomalyId } });
    if (!existing) return null;
    const prevMeta = (existing.metadataJson as Record<string, unknown> | null) ?? {};
    const row = await this.prisma.safetyAnomalyAlert.update({
      where: { id: anomalyId },
      data: {
        status: "RESOLVED",
        acknowledgedBy: existing.acknowledgedBy ?? adminUserId,
        acknowledgedAt: existing.acknowledgedAt ?? now,
        resolvedBy: adminUserId,
        resolvedAt: now,
        metadataJson: {
          ...prevMeta,
          resolution,
          resolutionNote: note,
        } as Prisma.InputJsonValue,
      },
    });
    return mapAnomalyDto(row);
  }

  public async listAdminUserIds(): Promise<string[]> {
    const admins = await this.prisma.user.findMany({
      where: { role: "ADMIN", isActive: true },
      select: { id: true },
    });
    return admins.map((a) => a.id);
  }

  public async listOwnSafetyIncidents(reporterUserId: string) {
    const rows = await this.prisma.safetySosAlert.findMany({
      where: { reporterUserId },
      orderBy: { createdAt: "desc" },
      take: 25,
    });
    return rows.map((r) => ({
      id: r.id,
      rideBookingId: r.rideBookingId,
      incidentType: r.incidentType as SafetyIncidentType,
      severity: r.severity as SafetyIncidentSeverity,
      status: r.status as SafetyIncidentStatus,
      notes: r.notes,
      safetyRefundStatus: r.safetyRefundStatus,
      createdAt: r.createdAt.toISOString(),
    }));
  }

  public async getIncidentById(incidentId: string): Promise<AdminSafetyIncidentDto | null> {
    const row = await this.prisma.safetySosAlert.findUnique({ where: { id: incidentId } });
    return row ? mapIncidentDto(row) : null;
  }

  public async updateAdminIncident(
    incidentId: string,
    adminUserId: string,
    patch: {
      status?: SafetyIncidentStatus;
      severity?: SafetyIncidentSeverity;
      ownerAdminId?: string;
      escalationNote?: string;
    },
    now: Date,
  ): Promise<AdminSafetyIncidentDto | null> {
    const existing = await this.prisma.safetySosAlert.findUnique({ where: { id: incidentId } });
    if (!existing) return null;
    const history = parseEscalations(existing.escalationHistoryJson);
    if (patch.status || patch.severity || patch.escalationNote || patch.ownerAdminId) {
      history.push({
        at: now.toISOString(),
        actorId: adminUserId,
        actorRole: "ADMIN",
        note: patch.escalationNote ?? `Updated incident state${patch.status ? ` to ${patch.status}` : ""}`,
        status: patch.status,
        severity: patch.severity,
      });
    }
    const row = await this.prisma.safetySosAlert.update({
      where: { id: incidentId },
      data: {
        ...(patch.status ? { status: patch.status } : {}),
        ...(patch.severity ? { severity: patch.severity } : {}),
        ...(patch.ownerAdminId ? { ownerAdminId: patch.ownerAdminId } : {}),
        acknowledgedAt:
          patch.status === "ACKNOWLEDGED" || patch.status === "INVESTIGATING"
            ? existing.acknowledgedAt ?? now
            : existing.acknowledgedAt,
        resolvedAt: patch.status === "RESOLVED" ? now : existing.resolvedAt,
        resolvedById: patch.status === "RESOLVED" ? adminUserId : existing.resolvedById,
        escalationHistoryJson: history as unknown as Prisma.InputJsonValue,
      },
    });
    return mapIncidentDto(row);
  }

  public async updateSafetyRefundReview(
    incidentId: string,
    decision: string,
    notes: string,
  ): Promise<AdminSafetyIncidentDto | null> {
    const existing = await this.prisma.safetySosAlert.findUnique({ where: { id: incidentId } });
    if (!existing) return null;
    const row = await this.prisma.safetySosAlert.update({
      where: { id: incidentId },
      data: { safetyRefundStatus: decision, safetyRefundNotes: notes },
    });
    return mapIncidentDto(row);
  }

  public async getAdminControlCenterData(
    filter: {
      status?: SafetyIncidentStatus;
      severity?: SafetyIncidentSeverity;
      incidentType?: SafetyIncidentType;
      page: number;
      pageSize: number;
    },
    staleThresholdSeconds: number,
    now: Date,
  ): Promise<AdminIncidentRawData> {
    const where: Prisma.SafetySosAlertWhereInput = {};
    if (filter.status) where.status = filter.status;
    if (filter.severity) where.severity = filter.severity;
    if (filter.incidentType) where.incidentType = filter.incidentType;

    const [incidents, anomalies, genderReqs, companions, appeals, activeRides, overdueCheckIns] =
      await Promise.all([
        this.prisma.safetySosAlert.findMany({
          where,
          orderBy: [{ createdAt: "desc" }],
          skip: (filter.page - 1) * filter.pageSize,
          take: filter.pageSize,
        }),
        this.prisma.safetyAnomalyAlert.findMany({
          orderBy: { createdAt: "desc" },
          take: 40,
        }),
        this.prisma.user.findMany({
          where: { genderEligibilityStatus: "PENDING_REVIEW" },
          select: {
            id: true,
            fullName: true,
            role: true,
            genderEligibilityStatus: true,
            genderEligibilityConsentAt: true,
            genderEligibilityNotes: true,
          },
          take: 50,
        }),
        this.prisma.tripCompanion.findMany({
          where: { verificationStatus: "PENDING" },
          orderBy: { createdAt: "asc" },
          take: 50,
        }),
        this.prisma.safetyRestrictionAppeal.findMany({
          include: { user: { select: { email: true } } },
          orderBy: { createdAt: "desc" },
          take: 50,
        }),
        this.prisma.rideBooking.findMany({
          where: { status: { in: ["DRIVER_ASSIGNED", "PICKUP", "IN_PROGRESS"] } },
          include: { liveLocation: true },
        }),
        this.prisma.safetyCheckIn.findMany({
          where: { response: null, dueAt: { lte: now } },
          select: { rideBookingId: true },
        }),
      ]);

    const staleRideIds = new Set<string>();
    for (const r of activeRides) {
      if (!r.liveLocation) {
        staleRideIds.add(r.id);
        continue;
      }
      const ageSec = (now.getTime() - r.liveLocation.lastPingAt.getTime()) / 1000;
      if (ageSec > staleThresholdSeconds) staleRideIds.add(r.id);
    }
    const overdueRideIds = new Set(overdueCheckIns.map((c) => c.rideBookingId));

    const corrCounts = new Map<string, number>();
    for (const i of incidents) {
      if (i.correlationGroupId) {
        corrCounts.set(i.correlationGroupId, (corrCounts.get(i.correlationGroupId) ?? 0) + 1);
      }
    }

    return {
      incidents: incidents.map((i) =>
        mapIncidentDto(
          i,
          Boolean(i.rideBookingId && staleRideIds.has(i.rideBookingId)),
          Boolean(i.rideBookingId && overdueRideIds.has(i.rideBookingId)),
          i.correlationGroupId ? corrCounts.get(i.correlationGroupId) ?? 1 : 1,
        ),
      ),
      anomalies: anomalies.map(mapAnomalyDto),
      genderEligibilityRequests: genderReqs.map((u) => ({
        userId: u.id,
        maskedFirstName: maskFirstName(u.fullName),
        role: u.role,
        status: u.genderEligibilityStatus as GenderEligibilityStatus,
        consentAt: u.genderEligibilityConsentAt ? u.genderEligibilityConsentAt.toISOString() : null,
        notes: u.genderEligibilityNotes,
      })),
      pendingCompanions: companions.map((c) => ({
        id: c.id,
        tripRequestId: c.tripRequestId,
        maskedName: c.maskedName,
        isAdult: c.isAdult,
        documentType: c.documentType,
        documentReferenceMasked: c.documentReferenceMasked,
        verificationStatus: c.verificationStatus as CompanionVerificationStatus,
        createdAt: c.createdAt.toISOString(),
      })),
      appeals: appeals.map((a) => ({
        id: a.id,
        userId: a.userId,
        userMaskedEmail: maskEmailAddress(a.user.email),
        status: a.status as AppealStatus,
        reason: a.reason,
        resolutionNotes: a.resolutionNotes,
        reviewedAt: a.reviewedAt ? a.reviewedAt.toISOString() : null,
        createdAt: a.createdAt.toISOString(),
      })),
      staleGpsActiveRides: staleRideIds.size,
      overdueCheckIns: overdueCheckIns.length,
    };
  }

  public async createAppeal(userId: string, reason: string): Promise<SafetyRestrictionAppealDto> {
    const row = await this.prisma.safetyRestrictionAppeal.create({
      data: { userId, reason, status: "OPEN" },
    });
    return {
      id: row.id,
      status: row.status as AppealStatus,
      reason: row.reason,
      resolutionNotes: row.resolutionNotes,
      reviewedAt: null,
      createdAt: row.createdAt.toISOString(),
    };
  }

  public async listOwnAppeals(userId: string): Promise<SafetyRestrictionAppealDto[]> {
    const rows = await this.prisma.safetyRestrictionAppeal.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
    });
    return rows.map((r) => ({
      id: r.id,
      status: r.status as AppealStatus,
      reason: r.reason,
      resolutionNotes: r.resolutionNotes,
      reviewedAt: r.reviewedAt ? r.reviewedAt.toISOString() : null,
      createdAt: r.createdAt.toISOString(),
    }));
  }

  public async reviewAppeal(
    appealId: string,
    adminUserId: string,
    status: AppealStatus,
    resolutionNotes: string,
    reactivateAccount: boolean,
    now: Date,
  ): Promise<SafetyRestrictionAppealDto | null> {
    const existing = await this.prisma.safetyRestrictionAppeal.findUnique({
      where: { id: appealId },
    });
    if (!existing) return null;
    const row = await this.prisma.safetyRestrictionAppeal.update({
      where: { id: appealId },
      data: {
        status,
        resolutionNotes,
        reviewedById: adminUserId,
        reviewedAt: now,
      },
    });
    if (status === "APPROVED" && reactivateAccount) {
      await this.prisma.user.update({
        where: { id: existing.userId },
        data: { isActive: true },
      });
    }
    return {
      id: row.id,
      userId: row.userId,
      status: row.status as AppealStatus,
      reason: row.reason,
      resolutionNotes: row.resolutionNotes,
      reviewedAt: row.reviewedAt ? row.reviewedAt.toISOString() : null,
      createdAt: row.createdAt.toISOString(),
    };
  }
}

/**
 * In-memory AeroShieldRepository strictly for deterministic unit & integration tests.
 */
export class InMemoryAeroShieldRepository implements AeroShieldRepository {
  public readonly companions = new Map<
    string,
    TripCompanionDto & { fullNameEncrypted: string; linkedUserId: string | null }
  >();
  public readonly trustedContacts = new Map<
    string,
    StoredTrustedContactInternal & { phoneEncrypted: string; emailEncrypted: string | null }
  >();
  public readonly guardianLogs: Array<GuardianNotificationDto & { userId: string; dedupeKey?: string }> = [];
  public readonly blocks = new Map<
    string,
    { id: string; blockerUserId: string; blockedUserId: string; scope: SafetyBlockScope; note: string | null; createdAt: Date }
  >();
  public readonly checkIns = new Map<
    string,
    { id: string; rideBookingId: string; userId: string; triggerReason: string; response: SafetyCheckInResponse | null; notes: string | null; dueAt: Date; respondedAt: Date | null; createdAt: Date }
  >();
  public readonly anomalies = new Map<
    string,
    SafetyAnomalyAlertDto & { dedupeKey: string }
  >();
  public readonly incidents = new Map<
    string,
    IncidentInternalRecord & { subjectUserId: string | null; isConfidential: boolean }
  >();
  public readonly emergencyLocations = new Map<string, EmergencyLocationPointDto[]>();
  public readonly appeals = new Map<
    string,
    SafetyRestrictionAppealDto & { userId: string }
  >();
  public readonly manifestAccepted = new Map<string, { version: number; at: Date }>();
  public readonly arrivalConfirmed = new Map<string, Date>();

  constructor(
    private readonly authRepo: InMemoryAuthRepository,
    private readonly tripsRepo: InMemoryTripsRepository,
    private readonly bookingsRepo: InMemoryRideBookingsRepository,
    private readonly dispatchRepo: InMemoryDriverDispatchRepository,
    private readonly safetyRepo: InMemorySafetyRepository,
  ) {}

  public async getUserSafetyFlags(userId: string): Promise<UserSafetyFlags | null> {
    const u = this.authRepo.users.get(userId);
    if (!u) return null;
    return {
      userId: u.id,
      role: u.role,
      fullName: u.fullName,
      codeOfConductVersion: u.codeOfConductVersion ?? null,
      codeOfConductAcceptedAt: u.codeOfConductAcceptedAt ?? null,
      genderEligibilityStatus: u.genderEligibilityStatus ?? "NOT_REQUESTED",
      genderEligibilityConsentAt: u.genderEligibilityConsentAt ?? null,
      genderEligibilityReviewedAt: u.genderEligibilityReviewedAt ?? null,
      genderEligibilityNotes: u.genderEligibilityNotes ?? null,
    };
  }

  public async acceptCodeOfConduct(userId: string, version: string, now: Date): Promise<UserSafetyFlags> {
    const u = this.authRepo.users.get(userId);
    if (!u) throw new AppError("User not found.", 404, "NOT_FOUND");
    u.codeOfConductVersion = version;
    u.codeOfConductAcceptedAt = now;
    return (await this.getUserSafetyFlags(userId))!;
  }

  public async requestGenderEligibility(userId: string, notes: string | null, now: Date): Promise<UserSafetyFlags> {
    const u = this.authRepo.users.get(userId);
    if (!u) throw new AppError("User not found.", 404, "NOT_FOUND");
    u.genderEligibilityStatus = "PENDING_REVIEW";
    u.genderEligibilityConsentAt = now;
    u.genderEligibilityNotes = notes;
    return (await this.getUserSafetyFlags(userId))!;
  }

  public async reviewGenderEligibility(
    targetUserId: string,
    status: "VERIFIED_WOMAN" | "REJECTED",
    notes: string | null,
    now: Date,
  ): Promise<UserSafetyFlags> {
    const u = this.authRepo.users.get(targetUserId);
    if (!u) throw new AppError("User not found.", 404, "NOT_FOUND");
    u.genderEligibilityStatus = status;
    u.genderEligibilityReviewedAt = now;
    u.genderEligibilityNotes = notes;
    return (await this.getUserSafetyFlags(targetUserId))!;
  }

  public async findActiveVerifiedUserByEmail(email: string) {
    const u = [...this.authRepo.users.values()].find(
      (item) => item.email?.toLowerCase() === email.toLowerCase() && item.isActive,
    );
    if (!u) return null;
    const prof = [...this.authRepo.passengers.values()].find((p) => p.userId === u.id);
    return {
      id: u.id,
      fullName: u.fullName,
      verified: prof?.verification.status === "VERIFIED",
    };
  }

  public async findUserIdByEmail(email: string): Promise<string | null> {
    const u = [...this.authRepo.users.values()].find(
      (item) => item.email?.toLowerCase() === email.toLowerCase() && item.isActive,
    );
    return u?.id ?? null;
  }

  public async findTripOwner(tripId: string) {
    const trip = this.tripsRepo.trips.get(tripId);
    if (!trip) return null;
    const prof = this.authRepo.passengers.get(trip.passengerProfileId);
    if (!prof) return null;
    return {
      tripId: trip.id,
      userId: prof.userId,
      passengerProfileId: prof.id,
      seatCount: trip.seatCount,
    };
  }

  public async listTripCompanions(tripId: string): Promise<TripCompanionDto[]> {
    return [...this.companions.values()]
      .filter((c) => c.tripRequestId === tripId)
      .map(({ fullNameEncrypted: _enc, linkedUserId: _lnk, ...dto }) => dto);
  }

  public async getVerifiedCompanionCountsByTripIds(tripIds: string[]): Promise<Map<string, number>> {
    const out = new Map<string, number>();
    const set = new Set(tripIds);
    for (const c of this.companions.values()) {
      if (set.has(c.tripRequestId) && c.isAdult && c.verificationStatus === "VERIFIED") {
        out.set(c.tripRequestId, (out.get(c.tripRequestId) ?? 0) + 1);
      }
    }
    return out;
  }

  public async addTripCompanion(input: {
    tripRequestId: string;
    linkedUserId: string | null;
    fullNameEncrypted: string;
    maskedName: string;
    isAdult: boolean;
    documentType: IdentityDocumentType | null;
    documentReferenceMasked: string | null;
    verificationStatus: CompanionVerificationStatus;
    now: Date;
  }): Promise<TripCompanionDto> {
    const id = crypto.randomUUID();
    const record = {
      id,
      tripRequestId: input.tripRequestId,
      linkedUserId: input.linkedUserId,
      fullNameEncrypted: input.fullNameEncrypted,
      maskedName: input.maskedName,
      isAdult: input.isAdult,
      hasLinkedAccount: Boolean(input.linkedUserId),
      documentType: input.documentType,
      documentReferenceMasked: input.documentReferenceMasked,
      verificationStatus: input.verificationStatus,
      rejectionReason: null,
      createdAt: input.now.toISOString(),
    };
    this.companions.set(id, record);
    const { fullNameEncrypted: _enc, linkedUserId: _lnk, ...dto } = record;
    return dto;
  }

  public async deleteTripCompanion(companionId: string, ownerUserId: string): Promise<boolean> {
    const c = this.companions.get(companionId);
    if (!c) return false;
    const owner = await this.findTripOwner(c.tripRequestId);
    if (!owner || owner.userId !== ownerUserId) return false;
    this.companions.delete(companionId);
    return true;
  }

  public async reviewTripCompanion(
    companionId: string,
    status: "VERIFIED" | "REJECTED",
    _reviewerId: string,
    rejectionReason: string | null,
    _now: Date,
  ): Promise<TripCompanionDto | null> {
    const c = this.companions.get(companionId);
    if (!c) return null;
    c.verificationStatus = status;
    c.rejectionReason = status === "REJECTED" ? rejectionReason : null;
    const { fullNameEncrypted: _enc, linkedUserId: _lnk, ...dto } = c;
    return dto;
  }

  public async listTrustedContacts(userId: string): Promise<StoredTrustedContactInternal[]> {
    return [...this.trustedContacts.values()]
      .filter((c) => c.userId === userId)
      .map(({ phoneEncrypted: _pe, emailEncrypted: _ee, ...rest }) => rest);
  }

  public async createTrustedContact(input: {
    userId: string;
    name: string;
    relationship: string | null;
    phoneEncrypted: string;
    phoneMasked: string;
    emailEncrypted: string | null;
    emailMasked: string | null;
    linkedUserId: string | null;
    notifyOnBoarding: boolean;
    notifyOnStart: boolean;
    notifyOnDelay: boolean;
    notifyOnSafetyAlert: boolean;
    notifyOnDropoff: boolean;
    now: Date;
  }): Promise<TrustedContactDto> {
    const id = crypto.randomUUID();
    const record = {
      id,
      userId: input.userId,
      linkedUserId: input.linkedUserId,
      name: input.name,
      relationship: input.relationship,
      phoneEncrypted: input.phoneEncrypted,
      phoneMasked: input.phoneMasked,
      emailEncrypted: input.emailEncrypted,
      emailMasked: input.emailMasked,
      hasLinkedAccount: Boolean(input.linkedUserId),
      consentGrantedAt: input.now.toISOString(),
      notifyOnBoarding: input.notifyOnBoarding,
      notifyOnStart: input.notifyOnStart,
      notifyOnDelay: input.notifyOnDelay,
      notifyOnSafetyAlert: input.notifyOnSafetyAlert,
      notifyOnDropoff: input.notifyOnDropoff,
      createdAt: input.now.toISOString(),
    };
    this.trustedContacts.set(id, record);
    const { phoneEncrypted: _pe, emailEncrypted: _ee, userId: _u, linkedUserId: _lu, ...dto } = record;
    return dto;
  }

  public async updateTrustedContact(
    userId: string,
    contactId: string,
    patch: Partial<{
      name: string;
      relationship: string | null;
      notifyOnBoarding: boolean;
      notifyOnStart: boolean;
      notifyOnDelay: boolean;
      notifyOnSafetyAlert: boolean;
      notifyOnDropoff: boolean;
    }>,
  ): Promise<TrustedContactDto | null> {
    const c = this.trustedContacts.get(contactId);
    if (!c || c.userId !== userId) return null;
    Object.assign(c, patch);
    const { phoneEncrypted: _pe, emailEncrypted: _ee, userId: _u, linkedUserId: _lu, ...dto } = c;
    return dto;
  }

  public async deleteTrustedContact(userId: string, contactId: string): Promise<boolean> {
    const c = this.trustedContacts.get(contactId);
    if (!c || c.userId !== userId) return false;
    this.trustedContacts.delete(contactId);
    return true;
  }

  public async recordGuardianNotification(input: {
    rideBookingId: string;
    userId: string;
    trustedContactId: string | null;
    contactName: string;
    eventType: GuardianEventType;
    deliveryStatus: GuardianDeliveryStatus;
    channelUsed: string;
    detailMessage: string;
    dedupeKey?: string;
  }): Promise<GuardianNotificationDto> {
    if (input.dedupeKey) {
      const existing = this.guardianLogs.find((l) => l.dedupeKey === input.dedupeKey);
      if (existing) {
        const { userId: _u, dedupeKey: _d, ...dto } = existing;
        return dto;
      }
    }
    const row = {
      id: crypto.randomUUID(),
      rideBookingId: input.rideBookingId,
      userId: input.userId,
      trustedContactId: input.trustedContactId,
      contactName: input.contactName,
      eventType: input.eventType,
      deliveryStatus: input.deliveryStatus,
      channelUsed: input.channelUsed,
      detailMessage: input.detailMessage,
      dedupeKey: input.dedupeKey,
      createdAt: new Date().toISOString(),
    };
    this.guardianLogs.unshift(row);
    const { userId: _u, dedupeKey: _d, ...dto } = row;
    return dto;
  }

  public async listGuardianNotifications(
    rideBookingId: string,
    userId: string,
  ): Promise<GuardianNotificationDto[]> {
    return this.guardianLogs
      .filter((l) => l.rideBookingId === rideBookingId && l.userId === userId)
      .map(({ userId: _u, dedupeKey: _d, ...dto }) => dto);
  }

  public async createPassengerScopedShareLink(input: {
    rideBookingId: string;
    createdByUserId: string;
    passengerProfileId: string;
    shareOwnAreaOnly: boolean;
    continueOnEmergencyExit?: boolean;
    activeEmergencyIncidentId?: string | null;
    tokenHash: string;
    recipientLabel: string;
    expiresAt: Date;
  }) {
    const id = crypto.randomUUID();
    const record = {
      id,
      rideBookingId: input.rideBookingId,
      createdByUserId: input.createdByUserId,
      passengerProfileId: input.passengerProfileId,
      shareOwnAreaOnly: input.shareOwnAreaOnly,
      continueOnEmergencyExit: Boolean(input.continueOnEmergencyExit),
      activeEmergencyIncidentId: input.activeEmergencyIncidentId ?? null,
      tokenHash: input.tokenHash,
      recipientLabel: input.recipientLabel,
      expiresAt: input.expiresAt,
      revokedAt: null,
      createdAt: new Date(),
    };
    this.safetyRepo.shareLinks.set(id, record as never);
    return { id, expiresAt: input.expiresAt };
  }

  public async revokeShareLinksForPassenger(
    rideBookingId: string,
    passengerProfileId: string,
    now: Date,
  ): Promise<number> {
    const prof = this.authRepo.passengers.get(passengerProfileId);
    const hasActivePostExitSos = Boolean(
      prof &&
        [...this.incidents.values()].some(
          (i) =>
            i.rideBookingId === rideBookingId &&
            i.reporterUserId === prof.userId &&
            i.status !== "RESOLVED" &&
            i.postExitLocationConsent,
        ),
    );
    let count = 0;
    for (const link of this.safetyRepo.shareLinks.values()) {
      const scoped = link as {
        passengerProfileId?: string | null;
        rideBookingId: string;
        revokedAt: Date | null;
        continueOnEmergencyExit?: boolean;
      };
      if (
        scoped.rideBookingId === rideBookingId &&
        scoped.passengerProfileId === passengerProfileId &&
        !scoped.revokedAt &&
        !(hasActivePostExitSos && scoped.continueOnEmergencyExit)
      ) {
        scoped.revokedAt = now;
        count += 1;
      }
    }
    return count;
  }

  public async markShareLinksForEmergencyContinuity(
    rideBookingId: string,
    passengerProfileId: string,
    incidentId: string,
  ): Promise<number> {
    let count = 0;
    for (const link of this.safetyRepo.shareLinks.values()) {
      const scoped = link as {
        passengerProfileId?: string | null;
        rideBookingId: string;
        revokedAt: Date | null;
        continueOnEmergencyExit?: boolean;
        activeEmergencyIncidentId?: string | null;
      };
      if (
        scoped.rideBookingId === rideBookingId &&
        scoped.passengerProfileId === passengerProfileId &&
        !scoped.revokedAt
      ) {
        scoped.continueOnEmergencyExit = true;
        scoped.activeEmergencyIncidentId = incidentId;
        count += 1;
      }
    }
    return count;
  }

  public async createSafetyBlock(input: {
    blockerUserId: string;
    blockedUserId: string;
    scope: SafetyBlockScope;
    note: string | null;
  }): Promise<SafetyBlockDto> {
    if (input.blockerUserId === input.blockedUserId) {
      throw new AppError("You cannot block yourself.", 400, "VALIDATION_ERROR");
    }
    const key = `${input.blockerUserId}:${input.blockedUserId}`;
    const existing = this.blocks.get(key);
    const record = {
      id: existing?.id ?? crypto.randomUUID(),
      blockerUserId: input.blockerUserId,
      blockedUserId: input.blockedUserId,
      scope: input.scope,
      note: input.note,
      createdAt: existing?.createdAt ?? new Date(),
    };
    this.blocks.set(key, record);
    const blockedUser = this.authRepo.users.get(input.blockedUserId);
    return {
      id: record.id,
      scope: record.scope,
      counterPartyMaskedName: maskFirstName(blockedUser?.fullName),
      counterPartyRole: blockedUser?.role ?? "USER",
      note: record.note,
      createdAt: record.createdAt.toISOString(),
    };
  }

  public async listOwnSafetyBlocks(blockerUserId: string): Promise<SafetyBlockDto[]> {
    return [...this.blocks.values()]
      .filter((b) => b.blockerUserId === blockerUserId)
      .map((b) => {
        const blockedUser = this.authRepo.users.get(b.blockedUserId);
        return {
          id: b.id,
          scope: b.scope,
          counterPartyMaskedName: maskFirstName(blockedUser?.fullName),
          counterPartyRole: blockedUser?.role ?? "USER",
          note: b.note,
          createdAt: b.createdAt.toISOString(),
        };
      });
  }

  public async revokeSafetyBlock(blockerUserId: string, blockId: string): Promise<boolean> {
    for (const [k, b] of this.blocks.entries()) {
      if (b.id === blockId && b.blockerUserId === blockerUserId) {
        this.blocks.delete(k);
        return true;
      }
    }
    return false;
  }

  public async hasBlockBetween(userA: string, userB: string): Promise<boolean> {
    return this.blocks.has(`${userA}:${userB}`) || this.blocks.has(`${userB}:${userA}`);
  }

  public async listBlockedUserIdsForUser(userId: string): Promise<Set<string>> {
    const out = new Set<string>();
    for (const b of this.blocks.values()) {
      if (b.blockerUserId === userId) out.add(b.blockedUserId);
      if (b.blockedUserId === userId) out.add(b.blockerUserId);
    }
    return out;
  }

  public async getBookingManifestContext(bookingId: string): Promise<BookingManifestContext | null> {
    const b = this.bookingsRepo.bookings.get(bookingId) as
      | (ReturnType<typeof this.bookingsRepo.bookings.get> & {
          manifestVersion?: number;
          safetyPreferences?: BookingManifestContext["safetyPreferences"];
          plannedDropoffSequence?: string[];
        })
      | undefined;
    if (!b) return null;

    const assignment = [...this.dispatchRepo.assignments.values()]
      .filter((a) => a.rideBookingId === bookingId && (a.status === "ACCEPTED" || a.status === "COMPLETED"))
      .sort((a, b2) => b2.createdAt.getTime() - a.createdAt.getTime())[0];
    const driverProfile = assignment ? this.authRepo.drivers.get(assignment.driverProfileId) : undefined;
    const driverUser = driverProfile ? this.authRepo.users.get(driverProfile.userId) : undefined;

    return {
      bookingId: b.id,
      status: b.status,
      pickupTerminal: b.pickupTerminal,
      manifestVersion: b.manifestVersion ?? 1,
      safetyPreferences: b.safetyPreferences ?? {
        womenOnlyPassengers: false,
        womanDriverRequired: false,
        noSoloLegRequired: false,
      },
      plannedDropoffSequence: b.plannedDropoffSequence ?? [],
      driver:
        driverProfile && driverUser
          ? {
              driverProfileId: driverProfile.id,
              userId: driverUser.id,
              fullName: driverUser.fullName,
              phone: driverUser.phone,
              verified: driverProfile.verification.status === "VERIFIED",
              verificationStatus: driverProfile.verification.status,
              vehicleCategory: driverProfile.vehicleCategory,
              vehicleMakeModel: driverProfile.vehicleMakeModel,
              vehicleColor: (driverProfile as { vehicleColor?: string | null }).vehicleColor ?? null,
              vehiclePlateNumber: driverProfile.vehiclePlateNumber,
              genderEligibilityStatus: driverUser.genderEligibilityStatus ?? "NOT_REQUESTED",
              codeOfConductAccepted:
                driverUser.codeOfConductVersion === AEROSHIELD_CODE_OF_CONDUCT_VERSION,
            }
          : null,
      members: b.members.map((m) => {
        const prof = this.authRepo.passengers.get(m.passengerProfileId);
        const user = prof ? this.authRepo.users.get(prof.userId) : undefined;
        const trip = this.tripsRepo.trips.get(m.tripRequestId);
        const companionsVerified = [...this.companions.values()].filter(
          (c) => c.tripRequestId === m.tripRequestId && c.isAdult && c.verificationStatus === "VERIFIED",
        ).length;
        const completedCount = [...this.bookingsRepo.bookings.values()].filter(
          (other) =>
            other.status === "COMPLETED" &&
            other.members.some((om) => om.passengerProfileId === m.passengerProfileId),
        ).length;
        const accepted = this.manifestAccepted.get(m.id);
        return {
          bookingMemberId: m.id,
          tripRequestId: m.tripRequestId,
          passengerProfileId: m.passengerProfileId,
          userId: prof?.userId ?? "",
          fullName: user?.fullName ?? null,
          phone: user?.phone ?? null,
          verificationStatus: prof?.verification.status ?? "PENDING",
          completedJourneyCount: completedCount,
          seatCount: trip?.seatCount ?? 1,
          companionsVerified,
          dropOffOrder: m.dropOffOrder,
          generalArea: m.generalArea,
          destinationAddress: trip?.destinationAddress ?? m.generalArea,
          latitude: trip?.destinationLatitude ?? 19.06,
          longitude: trip?.destinationLongitude ?? 72.83,
          status: m.status,
          manifestAcceptedVersion: accepted?.version ?? null,
          boardedAt: m.boardedAt ?? null,
          droppedOffAt: m.droppedOffAt ?? null,
        };
      }),
      updatedAt: b.updatedAt,
    };
  }

  public async confirmBookingManifest(
    bookingId: string,
    userId: string,
    manifestVersion: number,
    now: Date,
  ): Promise<RideManifestDto> {
    const ctx = await this.getBookingManifestContext(bookingId);
    if (!ctx) throw new AppError("Ride booking not found.", 404, "BOOKING_NOT_FOUND");
    if (manifestVersion !== ctx.manifestVersion) {
      throw new AppError(
        "The ride manifest has changed. Please review and confirm the latest manifest.",
        409,
        "MANIFEST_VERSION_STALE",
      );
    }
    const member = ctx.members.find((m) => m.userId === userId);
    if (!member) throw new AppError("Forbidden.", 403, "FORBIDDEN");
    const companionsRequired = Math.max(0, member.seatCount - 1);
    if (member.companionsVerified < companionsRequired) {
      throw new AppError(
        "All adult accompanying travellers must be individually verified before confirming the boarding manifest.",
        403,
        "UNVERIFIED_COMPANIONS",
      );
    }
    this.manifestAccepted.set(member.bookingMemberId, { version: manifestVersion, at: now });
    const refreshed = await this.getBookingManifestContext(bookingId);
    return buildManifestDto(refreshed!, userId);
  }

  public async incrementManifestVersion(bookingId: string): Promise<number> {
    const b = this.bookingsRepo.bookings.get(bookingId) as
      | (ReturnType<typeof this.bookingsRepo.bookings.get> & { manifestVersion?: number })
      | undefined;
    if (!b) return 1;
    b.manifestVersion = (b.manifestVersion ?? 1) + 1;
    return b.manifestVersion;
  }

  public async confirmSafeArrival(bookingId: string, userId: string, now: Date) {
    const ctx = await this.getBookingManifestContext(bookingId);
    if (!ctx) throw new AppError("Ride booking not found.", 404, "BOOKING_NOT_FOUND");
    const member = ctx.members.find((m) => m.userId === userId);
    if (!member) throw new AppError("Forbidden.", 403, "FORBIDDEN");
    this.arrivalConfirmed.set(member.bookingMemberId, now);
    return { confirmedAt: now.toISOString() };
  }

  public async recordAnomalyAlert(input: {
    rideBookingId: string;
    incidentType: SafetyIncidentType;
    severity: SafetyIncidentSeverity;
    summary: string;
    metadata: Record<string, unknown>;
    dedupeKey: string;
  }): Promise<SafetyAnomalyAlertDto | null> {
    for (const a of this.anomalies.values()) {
      if (a.dedupeKey === input.dedupeKey) return null;
    }
    const record: SafetyAnomalyAlertDto & { dedupeKey: string } = {
      id: crypto.randomUUID(),
      rideBookingId: input.rideBookingId,
      incidentType: input.incidentType,
      severity: input.severity,
      status: "OPEN",
      summary: input.summary,
      metadata: input.metadata,
      dedupeKey: input.dedupeKey,
      acknowledgedAt: null,
      resolvedAt: null,
      createdAt: new Date().toISOString(),
    };
    this.anomalies.set(record.id, record);
    const { dedupeKey: _d, ...dto } = record;
    return dto;
  }

  public async listAnomaliesForBooking(rideBookingId: string): Promise<SafetyAnomalyAlertDto[]> {
    return [...this.anomalies.values()]
      .filter((a) => a.rideBookingId === rideBookingId)
      .map(({ dedupeKey: _d, ...dto }) => dto);
  }

  public async createCheckIn(input: {
    rideBookingId: string;
    userId: string;
    triggerReason: string;
    dueAt: Date;
  }): Promise<SafetyCheckInDto> {
    const record = {
      id: crypto.randomUUID(),
      rideBookingId: input.rideBookingId,
      userId: input.userId,
      triggerReason: input.triggerReason,
      response: null,
      notes: null,
      dueAt: input.dueAt,
      respondedAt: null,
      createdAt: new Date(),
    };
    this.checkIns.set(record.id, record);
    return mapCheckInDto(record);
  }

  public async respondToCheckIn(
    checkInId: string,
    userId: string,
    response: SafetyCheckInResponse,
    notes: string | null,
    now: Date,
  ): Promise<SafetyCheckInDto | null> {
    const c = this.checkIns.get(checkInId);
    if (!c || c.userId !== userId) return null;
    c.response = response;
    c.notes = notes;
    c.respondedAt = now;
    return mapCheckInDto(c);
  }

  public async listCheckInsForBooking(rideBookingId: string, userId: string): Promise<SafetyCheckInDto[]> {
    return [...this.checkIns.values()]
      .filter((c) => c.rideBookingId === rideBookingId && c.userId === userId)
      .map(mapCheckInDto);
  }

  public async listOverdueOpenCheckIns(now: Date) {
    return [...this.checkIns.values()]
      .filter((c) => c.response === null && c.dueAt <= now)
      .map((c) => ({
        id: c.id,
        rideBookingId: c.rideBookingId,
        userId: c.userId,
        triggerReason: c.triggerReason,
        dueAt: c.dueAt,
      }));
  }

  public async createSafetyIncident(input: CreateSafetyIncidentInput): Promise<AdminSafetyIncidentDto> {
    const id = crypto.randomUUID();
    const record: IncidentInternalRecord & { subjectUserId: string | null; isConfidential: boolean } = {
      id,
      rideBookingId: input.rideBookingId,
      reporterUserId: input.reporterUserId,
      reporterRole: input.reporterRole,
      incidentType: input.incidentType,
      severity: input.severity,
      subjectType: input.subjectType,
      subjectUserId: input.subjectUserId,
      ownerAdminId: null,
      notes: input.notes,
      latitude: input.latitude,
      longitude: input.longitude,
      trustedContactShared: input.trustedContactShared,
      emergencyServicesAutoContacted: false,
      isSilent: Boolean(input.isSilent),
      deliveryState: input.deliveryState ?? "RECEIVED_BY_SERVER",
      clientIncidentId: input.clientIncidentId ?? null,
      dossier: input.incidentDossier ?? null,
      correlationGroupId: input.correlationGroupId ?? null,
      correlatedIncidentIds: [id],
      correlatedIncidentCount: 1,
      escalationLevel: 0,
      lastEscalatedAt: null,
      safeExitRequested: Boolean(input.safeExitRequested),
      alternativeRideRequested: Boolean(input.alternativeRideRequested),
      passengerExitedVehicle: Boolean(input.passengerExitedVehicle),
      postExitLocationConsent: Boolean(input.postExitLocationConsent),
      safetyRefundStatus: input.safetyRefundStatus ?? null,
      safetyRefundNotes: null,
      safetyPaymentDisputes: [],
      isConfidential: input.isConfidential,
      escalationHistory: [
        {
          at: new Date().toISOString(),
          actorId: input.reporterUserId,
          actorRole: input.reporterRole,
          note: input.isSilent
            ? `Silent SOS received by server (${input.incidentType})`
            : `Incident logged (${input.incidentType})`,
          status: "OPEN" as SafetyIncidentStatus,
          severity: input.severity,
        },
      ],
      status: "OPEN" as SafetyIncidentStatus,
      gpsStale: false,
      hasOverdueCheckIn: false,
      createdAt: new Date().toISOString(),
      acknowledgedAt: null,
      coordinatingAt: null,
      resolvedAt: null,
    };
    this.incidents.set(id, record);
    if (record.correlationGroupId) {
      const group = [...this.incidents.values()].filter(
        (x) => x.correlationGroupId === record.correlationGroupId,
      );
      const ids = group.map((g) => g.id);
      for (const g of group) {
        g.correlatedIncidentIds = ids;
        g.correlatedIncidentCount = ids.length;
      }
    }
    const {
      reporterUserId: _r,
      subjectUserId: _s,
      isConfidential: _c,
      clientIncidentId: _ci,
      dossier: _d,
      correlatedIncidentIds: _corr,
      safetyPaymentDisputes: _disp,
      ...dto
    } = record;
    return dto;
  }

  public async findIncidentByClientId(
    reporterUserId: string,
    clientIncidentId: string,
  ): Promise<IncidentInternalRecord | null> {
    const found = [...this.incidents.values()].find(
      (i) => i.reporterUserId === reporterUserId && i.clientIncidentId === clientIncidentId,
    );
    if (!found) return null;
    const { subjectUserId: _s, isConfidential: _c, ...rec } = found;
    return rec;
  }

  public async listOwnEmergencyIncidents(reporterUserId: string): Promise<IncidentInternalRecord[]> {
    return [...this.incidents.values()]
      .filter(
        (i) =>
          i.reporterUserId === reporterUserId &&
          ["EMERGENCY_SOS", "SILENT_SOS", "SAFE_EXIT_REQUEST", "DISCREET_ASSISTANCE", "POST_RIDE_CONCERN"].includes(
            i.incidentType,
          ),
      )
      .map(({ subjectUserId: _s, isConfidential: _c, ...rec }) => rec);
  }

  public async getIncidentDetailInternal(incidentId: string): Promise<IncidentInternalRecord | null> {
    const i = this.incidents.get(incidentId);
    if (!i) return null;
    const { subjectUserId: _s, isConfidential: _c, ...rec } = i;
    return rec;
  }

  public async listActiveEmergencyIncidentsForBooking(rideBookingId: string) {
    return [...this.incidents.values()]
      .filter(
        (i) =>
          i.rideBookingId === rideBookingId &&
          i.status !== "RESOLVED" &&
          ["EMERGENCY_SOS", "SILENT_SOS", "SAFE_EXIT_REQUEST"].includes(i.incidentType),
      )
      .map((i) => ({ id: i.id, reporterUserId: i.reporterUserId }));
  }

  public async appendEmergencyLocation(input: {
    incidentId: string;
    rideBookingId: string | null;
    userId: string;
    source: EmergencyLocationSource;
    latitude: number;
    longitude: number;
    accuracyMeters: number | null;
    heading: number | null;
    speedKmh: number | null;
    consentGranted: boolean;
    isPostExit: boolean;
    recordedAt: Date;
  }): Promise<EmergencyLocationPointDto> {
    const point: EmergencyLocationPointDto = {
      id: crypto.randomUUID(),
      incidentId: input.incidentId,
      source: input.source,
      latitude: input.latitude,
      longitude: input.longitude,
      accuracyMeters: input.accuracyMeters,
      heading: input.heading,
      speedKmh: input.speedKmh,
      consentGranted: input.consentGranted,
      isPostExit: input.isPostExit,
      recordedAt: input.recordedAt.toISOString(),
    };
    const arr = this.emergencyLocations.get(input.incidentId) ?? [];
    arr.push(point);
    this.emergencyLocations.set(input.incidentId, arr);
    return point;
  }

  public async listEmergencyLocations(incidentId: string): Promise<EmergencyLocationPointDto[]> {
    return [...(this.emergencyLocations.get(incidentId) ?? [])];
  }

  public async updateEmergencyLocationConsent(
    incidentId: string,
    reporterUserId: string,
    patch: { consentGranted: boolean; passengerExitedVehicle?: boolean },
    now: Date,
  ): Promise<IncidentInternalRecord | null> {
    const i = this.incidents.get(incidentId);
    if (!i) return null;
    if (i.reporterUserId !== reporterUserId) {
      throw new AppError("Only the reporting passenger may update emergency location consent.", 403, "FORBIDDEN");
    }
    i.postExitLocationConsent = patch.consentGranted;
    if (patch.passengerExitedVehicle !== undefined) {
      i.passengerExitedVehicle = patch.passengerExitedVehicle;
    }
    i.escalationHistory.push({
      at: now.toISOString(),
      actorId: reporterUserId,
      actorRole: i.reporterRole,
      note: patch.consentGranted
        ? patch.passengerExitedVehicle
          ? "Passenger marked exited vehicle and consented to post-exit emergency GPS sharing."
          : "Passenger enabled emergency GPS sharing."
        : "Passenger revoked emergency GPS sharing consent.",
    });
    const { subjectUserId: _s, isConfidential: _c, ...rec } = i;
    return rec;
  }

  public async applyAdminEmergencyAction(
    incidentId: string,
    adminUserId: string,
    input: {
      action: AdminEmergencyAction;
      note?: string;
      assignAdminId?: string;
      severity?: SafetyIncidentSeverity;
    },
    now: Date,
  ): Promise<IncidentInternalRecord | null> {
    const i = this.incidents.get(incidentId);
    if (!i) return null;
    switch (input.action) {
      case "ACKNOWLEDGE":
        if (i.status === "OPEN") i.status = "ACKNOWLEDGED";
        if (i.deliveryState === "RECEIVED_BY_SERVER") {
          i.deliveryState = "ACKNOWLEDGED_BY_RESPONDER";
        }
        i.acknowledgedAt = i.acknowledgedAt ?? now.toISOString();
        i.ownerAdminId = i.ownerAdminId ?? adminUserId;
        break;
      case "ASSIGN_RESPONDER":
        i.ownerAdminId = input.assignAdminId ?? adminUserId;
        if (i.status === "OPEN") {
          i.status = "ACKNOWLEDGED";
          i.deliveryState = "ACKNOWLEDGED_BY_RESPONDER";
          i.acknowledgedAt = i.acknowledgedAt ?? now.toISOString();
        }
        break;
      case "COORDINATE_EMERGENCY_ASSISTANCE":
        i.status = "INVESTIGATING";
        i.deliveryState = "ASSISTANCE_COORDINATING";
        i.acknowledgedAt = i.acknowledgedAt ?? now.toISOString();
        i.coordinatingAt = i.coordinatingAt ?? now.toISOString();
        i.ownerAdminId = i.ownerAdminId ?? adminUserId;
        break;
      case "ESCALATE":
        i.escalationLevel += 1;
        i.lastEscalatedAt = now.toISOString();
        i.severity = input.severity ?? "CRITICAL";
        break;
      case "RESOLVE":
        i.status = "RESOLVED";
        i.deliveryState = "RESOLVED";
        i.resolvedAt = now.toISOString();
        break;
      default:
        break;
    }
    if (input.severity && input.action !== "ESCALATE") i.severity = input.severity;
    i.escalationHistory.push({
      at: now.toISOString(),
      actorId: adminUserId,
      actorRole: "ADMIN",
      note: input.note ? `${input.action}: ${input.note}` : input.action,
      status: i.status,
      severity: i.severity,
    });
    const { subjectUserId: _s, isConfidential: _c, ...rec } = i;
    return rec;
  }

  public async listUnacknowledgedSosForEscalation(): Promise<IncidentInternalRecord[]> {
    return [...this.incidents.values()]
      .filter(
        (i) =>
          i.status === "OPEN" &&
          ["EMERGENCY_SOS", "SILENT_SOS", "SAFE_EXIT_REQUEST"].includes(i.incidentType),
      )
      .map(({ subjectUserId: _s, isConfidential: _c, ...rec }) => rec);
  }

  public async recordSosEscalation(
    incidentId: string,
    escalationLevel: number,
    severity: SafetyIncidentSeverity,
    note: string,
    now: Date,
  ): Promise<IncidentInternalRecord | null> {
    const i = this.incidents.get(incidentId);
    if (!i) return null;
    i.escalationLevel = escalationLevel;
    i.severity = severity;
    i.lastEscalatedAt = now.toISOString();
    i.escalationHistory.push({
      at: now.toISOString(),
      actorId: "system:aeroshield",
      actorRole: "SYSTEM",
      note,
      status: i.status,
      severity,
    });
    const { subjectUserId: _s, isConfidential: _c, ...rec } = i;
    return rec;
  }

  public async dismissAnomalyAlert(
    anomalyId: string,
    _adminUserId: string,
    resolution: "LEGITIMATE_DETOUR" | "RESOLVED",
    note: string,
    now: Date,
  ): Promise<SafetyAnomalyAlertDto | null> {
    for (const a of this.anomalies.values()) {
      if (a.id === anomalyId) {
        a.status = "RESOLVED";
        a.acknowledgedAt = a.acknowledgedAt ?? now.toISOString();
        a.resolvedAt = now.toISOString();
        a.metadata = { ...(a.metadata ?? {}), resolution, resolutionNote: note };
        const { dedupeKey: _d, ...dto } = a;
        return dto;
      }
    }
    return null;
  }

  public async listAdminUserIds(): Promise<string[]> {
    return [...this.authRepo.users.values()]
      .filter((u) => u.role === "ADMIN" && u.isActive)
      .map((u) => u.id);
  }

  public async listOwnSafetyIncidents(reporterUserId: string) {
    return [...this.incidents.values()]
      .filter((i) => i.reporterUserId === reporterUserId)
      .map((r) => ({
        id: r.id,
        rideBookingId: r.rideBookingId,
        incidentType: r.incidentType,
        severity: r.severity,
        status: r.status,
        notes: r.notes,
        safetyRefundStatus: r.safetyRefundStatus,
        createdAt: r.createdAt,
      }));
  }

  public async getIncidentById(incidentId: string): Promise<AdminSafetyIncidentDto | null> {
    const i = this.incidents.get(incidentId);
    if (!i) return null;
    const { reporterUserId: _r, subjectUserId: _s, isConfidential: _c, ...dto } = i;
    return dto;
  }

  public async updateAdminIncident(
    incidentId: string,
    adminUserId: string,
    patch: {
      status?: SafetyIncidentStatus;
      severity?: SafetyIncidentSeverity;
      ownerAdminId?: string;
      escalationNote?: string;
    },
    now: Date,
  ): Promise<AdminSafetyIncidentDto | null> {
    const i = this.incidents.get(incidentId);
    if (!i) return null;
    if (patch.status) i.status = patch.status;
    if (patch.severity) i.severity = patch.severity;
    if (patch.ownerAdminId) i.ownerAdminId = patch.ownerAdminId;
    if (patch.status === "ACKNOWLEDGED" || patch.status === "INVESTIGATING") {
      i.acknowledgedAt = i.acknowledgedAt ?? now.toISOString();
    }
    if (patch.status === "RESOLVED") i.resolvedAt = now.toISOString();
    i.escalationHistory.push({
      at: now.toISOString(),
      actorId: adminUserId,
      actorRole: "ADMIN",
      note: patch.escalationNote ?? `Updated incident state${patch.status ? ` to ${patch.status}` : ""}`,
      status: patch.status,
      severity: patch.severity,
    });
    const { reporterUserId: _r, subjectUserId: _s, isConfidential: _c, ...dto } = i;
    return dto;
  }

  public async updateSafetyRefundReview(incidentId: string, decision: string, notes: string) {
    const i = this.incidents.get(incidentId);
    if (!i) return null;
    i.safetyRefundStatus = decision;
    i.safetyRefundNotes = notes;
    const { reporterUserId: _r, subjectUserId: _s, isConfidential: _c, ...dto } = i;
    return dto;
  }

  public async getAdminControlCenterData(
    filter: {
      status?: SafetyIncidentStatus;
      severity?: SafetyIncidentSeverity;
      incidentType?: SafetyIncidentType;
      page: number;
      pageSize: number;
    },
    staleThresholdSeconds: number,
    now: Date,
  ): Promise<AdminIncidentRawData> {
    const activeRides = [...this.bookingsRepo.bookings.values()].filter((b) =>
      ["DRIVER_ASSIGNED", "PICKUP", "IN_PROGRESS"].includes(b.status),
    );
    const staleRideIds = new Set<string>();
    for (const r of activeRides) {
      const loc = this.safetyRepo.locations.get(r.id);
      if (!loc || (now.getTime() - loc.lastPingAt.getTime()) / 1000 > staleThresholdSeconds) {
        staleRideIds.add(r.id);
      }
    }
    const overdue = await this.listOverdueOpenCheckIns(now);
    const overdueRideIds = new Set(overdue.map((c) => c.rideBookingId));

    const incidents = [...this.incidents.values()]
      .filter((i) => (!filter.status || i.status === filter.status))
      .filter((i) => (!filter.severity || i.severity === filter.severity))
      .filter((i) => (!filter.incidentType || i.incidentType === filter.incidentType))
      .slice((filter.page - 1) * filter.pageSize, filter.page * filter.pageSize)
      .map(({ reporterUserId: _r, subjectUserId: _s, isConfidential: _c, ...dto }) => ({
        ...dto,
        gpsStale: Boolean(dto.rideBookingId && staleRideIds.has(dto.rideBookingId)),
        hasOverdueCheckIn: Boolean(dto.rideBookingId && overdueRideIds.has(dto.rideBookingId)),
      }));

    return {
      incidents,
      anomalies: [...this.anomalies.values()].map(({ dedupeKey: _d, ...dto }) => dto),
      genderEligibilityRequests: [...this.authRepo.users.values()]
        .filter((u) => u.genderEligibilityStatus === "PENDING_REVIEW")
        .map((u) => ({
          userId: u.id,
          maskedFirstName: maskFirstName(u.fullName),
          role: u.role,
          status: u.genderEligibilityStatus ?? "PENDING_REVIEW",
          consentAt: u.genderEligibilityConsentAt ? u.genderEligibilityConsentAt.toISOString() : null,
          notes: u.genderEligibilityNotes ?? null,
        })),
      pendingCompanions: [...this.companions.values()]
        .filter((c) => c.verificationStatus === "PENDING")
        .map(({ fullNameEncrypted: _enc, linkedUserId: _lnk, ...dto }) => ({
          id: dto.id,
          tripRequestId: dto.tripRequestId,
          maskedName: dto.maskedName,
          isAdult: dto.isAdult,
          documentType: dto.documentType,
          documentReferenceMasked: dto.documentReferenceMasked,
          verificationStatus: dto.verificationStatus,
          createdAt: dto.createdAt,
        })),
      appeals: [...this.appeals.values()].map((a) => ({
        ...a,
        userMaskedEmail: maskEmailAddress(this.authRepo.users.get(a.userId)?.email),
      })),
      staleGpsActiveRides: staleRideIds.size,
      overdueCheckIns: overdue.length,
    };
  }

  public async createAppeal(userId: string, reason: string): Promise<SafetyRestrictionAppealDto> {
    const id = crypto.randomUUID();
    const record = {
      id,
      userId,
      status: "OPEN" as AppealStatus,
      reason,
      resolutionNotes: null,
      reviewedAt: null,
      createdAt: new Date().toISOString(),
    };
    this.appeals.set(id, record);
    return record;
  }

  public async listOwnAppeals(userId: string): Promise<SafetyRestrictionAppealDto[]> {
    return [...this.appeals.values()].filter((a) => a.userId === userId);
  }

  public async reviewAppeal(
    appealId: string,
    _adminUserId: string,
    status: AppealStatus,
    resolutionNotes: string,
    reactivateAccount: boolean,
    now: Date,
  ): Promise<SafetyRestrictionAppealDto | null> {
    const a = this.appeals.get(appealId);
    if (!a) return null;
    a.status = status;
    a.resolutionNotes = resolutionNotes;
    a.reviewedAt = now.toISOString();
    if (status === "APPROVED" && reactivateAccount) {
      const u = this.authRepo.users.get(a.userId);
      if (u) u.isActive = true;
    }
    return { ...a };
  }
}

export function encryptForStorage(text: string): string {
  return encryptSensitiveText(text);
}

export function hashGuardianToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken.trim()).digest("hex");
}

export function maskContactPhone(phone: string): string {
  return maskPhoneNumber(phone);
}
