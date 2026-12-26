import crypto from "node:crypto";
import {
  AEROSHIELD_CODE_OF_CONDUCT_CLAUSES,
  AEROSHIELD_CODE_OF_CONDUCT_VERSION,
  detectJourneyAnomalies,
  getSosDeliveryStateLabel,
  haversineDistanceMeters,
  maskFirstName,
  MUMBAI_AIRPORT,
  SAFE_EXIT_GUIDANCE,
  SAFE_EXIT_NON_GUARANTEE_DISCLAIMER,
  SAFE_EXIT_PUBLIC_LANDMARKS_BOM,
  type AdminEmergencyAction,
  type AdminEmergencyIncidentDetailDto,
  type AdminSafetyControlCenterDto,
  type AdminSafetyIncidentDto,
  type AeroShieldProfileDto,
  type AppealStatus,
  type AuthUserDto,
  type EmergencyIncidentDossierDto,
  type EmergencyLocationPointDto,
  type EmergencyTrackSnapshotDto,
  type GpsTrackPoint,
  type GuardianActivationResponseDto,
  type GuardianDeliveryStatus,
  type GuardianEventType,
  type IdentityDocumentType,
  type PassengerEmergencyIncidentDto,
  type RideManifestDto,
  type RideMonitoringDto,
  type SafeExitLandmark,
  type SafetyBlockDto,
  type SafetyBlockScope,
  type SafetyCenterAction,
  type SafetyCheckInDto,
  type SafetyCheckInResponse,
  type SafetyIncidentSeverity,
  type SafetyIncidentStatus,
  type SafetyIncidentType,
  type SafetyRestrictionAppealDto,
  type TripCompanionDto,
  type TrustedContactDto,
} from "@aeropool/shared";
import type { RealtimeHub } from "../../realtime/socket.js";
import { AppError } from "../../shared/errors/app-error.js";
import { maskEmailAddress } from "../../shared/security/crypto.js";
import type { NotificationsService } from "../notifications/notifications.service.js";
import type { PaymentsService } from "../payments/payments.service.js";
import type { RideBookingsService } from "../rides/bookings.service.js";
import {
  buildManifestDto,
  encryptForStorage,
  hashGuardianToken,
  maskContactPhone,
  type AeroShieldRepository,
} from "./aeroshield.repository.js";

const MAX_RECENT_GPS_PINGS = 40;
const MONITORING_HONESTY_NOTICE =
  "AeroShield evaluates modeled route durations and active browser GPS pings. Live traffic feeds are not connected, and continuous monitoring pauses whenever GPS updates become stale.";

export interface AeroShieldConfig {
  humanResponderAvailable: boolean;
  responderHoursNote: string;
  routeDeviationMeters: number;
  prolongedStopSeconds: number;
  delayThresholdMinutes: number;
  anomalyCooldownSeconds: number;
  staleGpsThresholdSeconds: number;
  sosEscalationReminderSeconds?: number;
  sosEscalationCriticalSeconds?: number;
}

const DEFAULT_CONFIG: AeroShieldConfig = {
  humanResponderAvailable: false,
  responderHoursNote: "Scheduled operations review only (not 24/7 human monitoring)",
  routeDeviationMeters: 800,
  prolongedStopSeconds: 480,
  delayThresholdMinutes: 20,
  anomalyCooldownSeconds: 300,
  staleGpsThresholdSeconds: 45,
  sosEscalationReminderSeconds: 120,
  sosEscalationCriticalSeconds: 300,
};

export interface SafetyCenterActionResult {
  incident: AdminSafetyIncidentDto;
  safeExitLandmarks?: SafeExitLandmark[];
  safeExitGuidance?: readonly string[];
  cancellation?: {
    bookingId: string;
    cancelled: boolean;
    refundInitiated: boolean;
    refundAmountPaise: number;
    feeWaived: boolean;
    note: string;
  };
  guardianNotificationsSent: number;
  emergencyNote: string;
}

export class AeroShieldService {
  private readonly trackBuffers = new Map<string, GpsTrackPoint[]>();
  private readonly tripStartedAt = new Map<string, number>();

  constructor(
    private readonly repository: AeroShieldRepository,
    private readonly deps: {
      realtimeHub?: RealtimeHub;
      notificationsService?: NotificationsService;
      bookingsService?: RideBookingsService;
      paymentsService?: PaymentsService;
      listAdminUserIds?: () => Promise<string[]>;
    } = {},
    private readonly config: AeroShieldConfig = DEFAULT_CONFIG,
    private readonly nowFn: () => Date = () => new Date(),
  ) {}

  private isParticipant(
    user: AuthUserDto,
    ctx: { driver: { userId: string } | null; members: Array<{ userId: string }> },
  ): boolean {
    if (user.role === "ADMIN") return true;
    if (ctx.driver?.userId === user.id) return true;
    return ctx.members.some((m) => m.userId === user.id);
  }

  private pickNearestSafeExitLandmarks(
    lat: number | null,
    lng: number | null,
    terminal: "T1" | "T2",
  ): SafeExitLandmark[] {
    const termCoords =
      MUMBAI_AIRPORT.terminals.find((t) => t.code === terminal) ?? MUMBAI_AIRPORT.terminals[0]!;
    const refLat = lat ?? termCoords.latitude;
    const refLng = lng ?? termCoords.longitude;
    return [...SAFE_EXIT_PUBLIC_LANDMARKS_BOM]
      .sort(
        (a, b) =>
          haversineDistanceMeters(refLat, refLng, a.latitude, a.longitude) -
          haversineDistanceMeters(refLat, refLng, b.latitude, b.longitude),
      )
      .slice(0, 3);
  }

  // -------------------------------------------------------------------------
  // Profile, Code of Conduct & Gender Eligibility
  // -------------------------------------------------------------------------

  public async getProfile(user: AuthUserDto): Promise<AeroShieldProfileDto> {
    const [flags, contacts, blocks] = await Promise.all([
      this.repository.getUserSafetyFlags(user.id),
      this.repository.listTrustedContacts(user.id),
      this.repository.listOwnSafetyBlocks(user.id),
    ]);
    return {
      codeOfConductVersion: flags?.codeOfConductVersion ?? null,
      codeOfConductAcceptedAt: flags?.codeOfConductAcceptedAt
        ? flags.codeOfConductAcceptedAt.toISOString()
        : null,
      codeOfConductRequiredVersion: AEROSHIELD_CODE_OF_CONDUCT_VERSION,
      codeOfConductAccepted:
        flags?.codeOfConductVersion === AEROSHIELD_CODE_OF_CONDUCT_VERSION,
      clauses: AEROSHIELD_CODE_OF_CONDUCT_CLAUSES,
      genderEligibilityStatus: flags?.genderEligibilityStatus ?? "NOT_REQUESTED",
      genderEligibilityConsentAt: flags?.genderEligibilityConsentAt
        ? flags.genderEligibilityConsentAt.toISOString()
        : null,
      genderEligibilityReviewedAt: flags?.genderEligibilityReviewedAt
        ? flags.genderEligibilityReviewedAt.toISOString()
        : null,
      genderEligibilityNotes: flags?.genderEligibilityNotes ?? null,
      genderEligibilityPrivacyNote:
        "AeroPool never infers gender from names, photos, or AI. Eligibility is strictly consent-based and human-reviewed.",
      trustedContactsCount: contacts.length,
      activeBlocksCount: blocks.length,
    };
  }

  public async acceptCodeOfConduct(user: AuthUserDto, version: string): Promise<AeroShieldProfileDto> {
    if (version !== AEROSHIELD_CODE_OF_CONDUCT_VERSION) {
      throw new AppError("Unsupported code of conduct version.", 400, "VALIDATION_ERROR");
    }
    await this.repository.acceptCodeOfConduct(user.id, version, this.nowFn());
    return this.getProfile(user);
  }

  public async requestGenderEligibility(
    user: AuthUserDto,
    notes?: string,
  ): Promise<AeroShieldProfileDto> {
    await this.repository.requestGenderEligibility(
      user.id,
      notes ?? "Explicit consent submitted for human-reviewed women's safety eligibility.",
      this.nowFn(),
    );
    return this.getProfile(user);
  }

  public async reviewGenderEligibility(
    targetUserId: string,
    status: "VERIFIED_WOMAN" | "REJECTED",
    notes?: string,
  ) {
    return this.repository.reviewGenderEligibility(
      targetUserId,
      status,
      notes ?? null,
      this.nowFn(),
    );
  }

  // -------------------------------------------------------------------------
  // Accompanying Travellers (Trip Companions)
  // -------------------------------------------------------------------------

  public async listTripCompanions(user: AuthUserDto, tripId: string): Promise<TripCompanionDto[]> {
    const owner = await this.repository.findTripOwner(tripId);
    if (!owner) throw new AppError("Trip request not found.", 404, "TRIP_NOT_FOUND");
    if (user.role !== "ADMIN" && owner.userId !== user.id) {
      throw new AppError("Forbidden.", 403, "FORBIDDEN");
    }
    return this.repository.listTripCompanions(tripId);
  }

  public async addTripCompanion(
    user: AuthUserDto,
    tripId: string,
    input: {
      fullName: string;
      isAdult: boolean;
      linkedUserEmail?: string;
      documentType?: IdentityDocumentType;
      documentReferenceMasked?: string;
    },
  ): Promise<TripCompanionDto> {
    const owner = await this.repository.findTripOwner(tripId);
    if (!owner) throw new AppError("Trip request not found.", 404, "TRIP_NOT_FOUND");
    if (owner.userId !== user.id) {
      throw new AppError("Only the trip owner can register accompanying travellers.", 403, "FORBIDDEN");
    }

    const existing = await this.repository.listTripCompanions(tripId);
    if (existing.length >= Math.max(0, owner.seatCount - 1)) {
      throw new AppError(
        `This trip reserves ${owner.seatCount} seat(s) and allows at most ${Math.max(0, owner.seatCount - 1)} accompanying traveller(s).`,
        409,
        "COMPANION_LIMIT_EXCEEDED",
      );
    }

    let linkedUserId: string | null = null;
    let verificationStatus: "PENDING" | "VERIFIED" = "PENDING";
    if (input.linkedUserEmail) {
      const matched = await this.repository.findActiveVerifiedUserByEmail(input.linkedUserEmail);
      if (matched && matched.id !== user.id) {
        linkedUserId = matched.id;
        // Only treat linked AeroPool accounts as verified when their account KYC is actually VERIFIED.
        if (matched.verified) {
          verificationStatus = "VERIFIED";
        }
      }
    }

    return this.repository.addTripCompanion({
      tripRequestId: tripId,
      linkedUserId,
      fullNameEncrypted: encryptForStorage(input.fullName),
      maskedName: maskFirstName(input.fullName),
      isAdult: input.isAdult,
      documentType: input.documentType ?? null,
      documentReferenceMasked: input.documentReferenceMasked || null,
      verificationStatus,
      now: this.nowFn(),
    });
  }

  public async deleteTripCompanion(user: AuthUserDto, companionId: string): Promise<void> {
    const deleted = await this.repository.deleteTripCompanion(companionId, user.id);
    if (!deleted) {
      throw new AppError("Companion record not found or forbidden.", 404, "NOT_FOUND");
    }
  }

  public async reviewTripCompanion(
    companionId: string,
    adminUserId: string,
    status: "VERIFIED" | "REJECTED",
    rejectionReason?: string,
  ): Promise<TripCompanionDto> {
    const updated = await this.repository.reviewTripCompanion(
      companionId,
      status,
      adminUserId,
      rejectionReason ?? null,
      this.nowFn(),
    );
    if (!updated) throw new AppError("Companion record not found.", 404, "NOT_FOUND");
    return updated;
  }

  // -------------------------------------------------------------------------
  // Guardian Safety Mode & Trusted Contacts
  // -------------------------------------------------------------------------

  public async listTrustedContacts(user: AuthUserDto): Promise<TrustedContactDto[]> {
    const rows = await this.repository.listTrustedContacts(user.id);
    return rows.map(({ userId: _u, linkedUserId: _l, ...dto }) => dto);
  }

  public async createTrustedContact(
    user: AuthUserDto,
    input: {
      name: string;
      relationship?: string;
      phone: string;
      email?: string;
      notifyOnBoarding: boolean;
      notifyOnStart: boolean;
      notifyOnDelay: boolean;
      notifyOnSafetyAlert: boolean;
      notifyOnDropoff: boolean;
    },
  ): Promise<TrustedContactDto> {
    const existing = await this.repository.listTrustedContacts(user.id);
    if (existing.length >= 5) {
      throw new AppError("You can register up to 5 trusted contacts.", 400, "CONTACT_LIMIT_REACHED");
    }
    const emailClean = input.email?.trim().toLowerCase() || null;
    const linkedUserId = emailClean ? await this.repository.findUserIdByEmail(emailClean) : null;
    return this.repository.createTrustedContact({
      userId: user.id,
      name: input.name,
      relationship: input.relationship ?? null,
      phoneEncrypted: encryptForStorage(input.phone),
      phoneMasked: maskContactPhone(input.phone),
      emailEncrypted: emailClean ? encryptForStorage(emailClean) : null,
      emailMasked: emailClean ? maskEmailAddress(emailClean) : null,
      linkedUserId,
      notifyOnBoarding: input.notifyOnBoarding,
      notifyOnStart: input.notifyOnStart,
      notifyOnDelay: input.notifyOnDelay,
      notifyOnSafetyAlert: input.notifyOnSafetyAlert,
      notifyOnDropoff: input.notifyOnDropoff,
      now: this.nowFn(),
    });
  }

  public async updateTrustedContact(
    user: AuthUserDto,
    contactId: string,
    patch: Partial<{
      name: string;
      relationship: string;
      notifyOnBoarding: boolean;
      notifyOnStart: boolean;
      notifyOnDelay: boolean;
      notifyOnSafetyAlert: boolean;
      notifyOnDropoff: boolean;
    }>,
  ): Promise<TrustedContactDto> {
    const updated = await this.repository.updateTrustedContact(user.id, contactId, patch);
    if (!updated) throw new AppError("Trusted contact not found.", 404, "NOT_FOUND");
    return updated;
  }

  public async deleteTrustedContact(user: AuthUserDto, contactId: string): Promise<void> {
    const deleted = await this.repository.deleteTrustedContact(user.id, contactId);
    if (!deleted) throw new AppError("Trusted contact not found.", 404, "NOT_FOUND");
  }

  public async activateGuardianMode(
    user: AuthUserDto,
    bookingId: string,
    input: {
      trustedContactIds?: string[];
      expiresInMinutes: number;
      shareOwnAreaOnly: boolean;
      continueOnEmergencyExit?: boolean;
    },
  ): Promise<GuardianActivationResponseDto> {
    const ctx = await this.repository.getBookingManifestContext(bookingId);
    if (!ctx) throw new AppError("Ride booking not found.", 404, "BOOKING_NOT_FOUND");
    const member = ctx.members.find((m) => m.userId === user.id);
    if (!member) {
      throw new AppError("Only a passenger in this booking can activate Guardian Mode.", 403, "FORBIDDEN");
    }

    const contacts = await this.repository.listTrustedContacts(user.id);
    const selected = input.trustedContactIds?.length
      ? contacts.filter((c) => input.trustedContactIds!.includes(c.id))
      : contacts;

    const rawToken = crypto.randomBytes(24).toString("base64url");
    const expiresAt = new Date(this.nowFn().getTime() + input.expiresInMinutes * 60_000);
    const link = await this.repository.createPassengerScopedShareLink({
      rideBookingId: bookingId,
      createdByUserId: user.id,
      passengerProfileId: member.passengerProfileId,
      shareOwnAreaOnly: input.shareOwnAreaOnly,
      continueOnEmergencyExit: Boolean(input.continueOnEmergencyExit),
      tokenHash: hashGuardianToken(rawToken),
      recipientLabel:
        selected.length > 0
          ? `Guardian Mode (${selected.map((c) => c.name).join(", ").slice(0, 60)})`
          : "Guardian Mode Share Link",
      expiresAt,
    });
    const shareUrl = `/track/${rawToken}`;

    const notifications = [];
    for (const c of selected) {
      const outcome = await this.deliverToGuardianContact({
        rideBookingId: bookingId,
        ownerUserId: user.id,
        contact: c,
        eventType: "GUARDIAN_TRIP_STARTED",
        title: "AeroShield Guardian Mode active",
        body: `Track this BOM airport ride (stops automatically on drop-off): ${shareUrl}`,
        dedupeKey: `guardian_activate:${bookingId}:${c.id}:${link.id}`,
      });
      notifications.push(outcome);
    }

    return {
      shareLink: {
        id: link.id,
        expiresAt: link.expiresAt.toISOString(),
        shareUrl,
        shareOwnAreaOnly: input.shareOwnAreaOnly,
      },
      notifications,
      manualShareMessage: `AeroShield Guardian Link (BOM ${ctx.pickupTerminal}): Share this time-limited link with your trusted contact. It hides other passengers' destinations and stops automatically after drop-off. Link path: ${shareUrl}`,
      emergencyNote:
        "SMS/WhatsApp auto-messaging is not connected; automated push uses OneSignal only for contacts with a linked AeroPool account. Use manual share or call controls otherwise.",
    };
  }

  private async deliverToGuardianContact(params: {
    rideBookingId: string;
    ownerUserId: string;
    contact: { id: string; name: string; linkedUserId: string | null };
    eventType: GuardianEventType;
    title: string;
    body: string;
    dedupeKey: string;
  }) {
    let deliveryStatus: GuardianDeliveryStatus = "MANUAL_SHARE_ONLY";
    let channelUsed = "MANUAL_SHARE";
    let detailMessage =
      "Contact does not have a linked AeroPool account. Use manual share or call to notify them.";

    if (params.contact.linkedUserId && this.deps.notificationsService) {
      const results = await this.deps.notificationsService.notifyUsers({
        userIds: [params.contact.linkedUserId],
        rideBookingId: params.rideBookingId,
        eventType: params.eventType,
        title: params.title,
        body: params.body,
        dedupeKey: params.dedupeKey,
      });
      const first = results[0];
      if (!first) {
        deliveryStatus = "NOT_CONFIGURED";
        channelUsed = "ONESIGNAL";
        detailMessage = "Notification channel returned no delivery result.";
      } else if (first.deliveryStatus === "SENT") {
        deliveryStatus = "SENT";
        channelUsed = first.providerMode;
        detailMessage = "Delivered via push notification.";
      } else if (
        first.deliveryStatus === "SKIPPED_MOCK" ||
        first.deliveryStatus === "SKIPPED_UNCONFIGURED"
      ) {
        deliveryStatus = "NOT_CONFIGURED";
        channelUsed = first.providerMode;
        detailMessage = "Automated push notifications are not configured in this environment.";
      } else {
        deliveryStatus = "FAILED";
        channelUsed = first.providerMode;
        detailMessage = `Push delivery status: ${first.deliveryStatus}. Use manual share or call fallback.`;
      }
    }

    return this.repository.recordGuardianNotification({
      rideBookingId: params.rideBookingId,
      userId: params.ownerUserId,
      trustedContactId: params.contact.id,
      contactName: params.contact.name,
      eventType: params.eventType,
      deliveryStatus,
      channelUsed,
      detailMessage,
      dedupeKey: params.dedupeKey,
    });
  }

  public async notifyGuardiansForBookingEvent(
    bookingId: string,
    eventType: GuardianEventType,
    detail: string,
    targetPassengerProfileId?: string,
  ): Promise<void> {
    const ctx = await this.repository.getBookingManifestContext(bookingId);
    if (!ctx) return;

    const members = targetPassengerProfileId
      ? ctx.members.filter((m) => m.passengerProfileId === targetPassengerProfileId)
      : ctx.members;

    for (const m of members) {
      if (eventType === "GUARDIAN_DROPPED_OFF") {
        await this.repository.revokeShareLinksForPassenger(
          bookingId,
          m.passengerProfileId,
          this.nowFn(),
        );
      }

      const contacts = await this.repository.listTrustedContacts(m.userId);
      for (const c of contacts) {
        const shouldSend =
          (eventType === "GUARDIAN_BOARDED" && c.notifyOnBoarding) ||
          (eventType === "GUARDIAN_TRIP_STARTED" && c.notifyOnStart) ||
          (eventType === "GUARDIAN_DELAY" && c.notifyOnDelay) ||
          (eventType === "GUARDIAN_SAFETY_ALERT" && c.notifyOnSafetyAlert) ||
          (eventType === "GUARDIAN_DROPPED_OFF" && c.notifyOnDropoff);
        if (!shouldSend) continue;

        await this.deliverToGuardianContact({
          rideBookingId: bookingId,
          ownerUserId: m.userId,
          contact: c,
          eventType,
          title: `AeroShield update: ${eventType.replace("GUARDIAN_", "").replace(/_/g, " ")}`,
          body: detail,
          dedupeKey: `guardian_evt:${bookingId}:${m.userId}:${c.id}:${eventType}:${detail.slice(0, 24)}`,
        }).catch(() => undefined);
      }
    }
  }

  // -------------------------------------------------------------------------
  // Mutual Boarding Manifest & Safe Arrival
  // -------------------------------------------------------------------------

  public async getBookingManifest(user: AuthUserDto, bookingId: string): Promise<RideManifestDto> {
    const ctx = await this.repository.getBookingManifestContext(bookingId);
    if (!ctx) throw new AppError("Ride booking not found.", 404, "BOOKING_NOT_FOUND");
    if (!this.isParticipant(user, ctx)) {
      throw new AppError("Forbidden.", 403, "FORBIDDEN");
    }
    return buildManifestDto(ctx, user.id);
  }

  public async confirmBookingManifest(
    user: AuthUserDto,
    bookingId: string,
    manifestVersion: number,
  ): Promise<RideManifestDto> {
    return this.repository.confirmBookingManifest(bookingId, user.id, manifestVersion, this.nowFn());
  }

  public async handleDriverOrCompositionChange(bookingId: string, reason: string): Promise<number> {
    const newVersion = await this.repository.incrementManifestVersion(bookingId);
    const ctx = await this.repository.getBookingManifestContext(bookingId);
    if (ctx && this.deps.notificationsService) {
      const userIds = ctx.members.map((m) => m.userId);
      await this.deps.notificationsService
        .notifyUsers({
          userIds,
          rideBookingId: bookingId,
          eventType: "MANIFEST_CHANGED",
          title: "Review updated ride manifest",
          body: `${reason} Please re-confirm the updated AeroShield boarding manifest.`,
          dedupeKey: `manifest_changed:${bookingId}:v${newVersion}`,
        })
        .catch(() => undefined);
    }
    return newVersion;
  }

  public async confirmSafeArrival(
    user: AuthUserDto,
    bookingId: string,
    input?: {
      reachedSafely?: boolean;
      experiencedUncomfortableBehavior?: boolean;
      reportConcern?: boolean;
      concernNotes?: string;
      blockDriver?: boolean;
      blockCoPassengerDropOffOrder?: number;
      notifyTrustedContacts?: boolean;
    },
  ) {
    const base = await this.repository.confirmSafeArrival(bookingId, user.id, this.nowFn());
    let incidentCreatedId: string | null = null;
    const ctx = await this.repository.getBookingManifestContext(bookingId);

    if (
      input &&
      (input.reachedSafely === false || input.experiencedUncomfortableBehavior || input.reportConcern)
    ) {
      const incident = await this.repository.createSafetyIncident({
        rideBookingId: bookingId,
        reporterUserId: user.id,
        reporterRole: user.role,
        incidentType: input.reachedSafely === false ? "EMERGENCY_SOS" : "POST_RIDE_CONCERN",
        severity: input.reachedSafely === false ? "CRITICAL" : "HIGH",
        subjectType: "UNKNOWN",
        subjectUserId: null,
        latitude: null,
        longitude: null,
        notes:
          input.concernNotes?.trim() ||
          (input.reachedSafely === false
            ? "Passenger indicated they did not reach safely during post-ride arrival check."
            : "Passenger reported uncomfortable behaviour during post-ride arrival check."),
        trustedContactShared: Boolean(input.notifyTrustedContacts),
        isConfidential: true,
        isSilent: true,
        correlationGroupId: `ride_sos:${bookingId}`,
      });
      incidentCreatedId = incident.id;
      this.deps.realtimeHub?.emitAdminSosAlert?.(incident);
    }

    if (input?.blockDriver && ctx?.driver) {
      await this.repository
        .createSafetyBlock({
          blockerUserId: user.id,
          blockedUserId: ctx.driver.userId,
          scope: "DRIVER",
          note: "Private block requested during post-ride safety check-in",
        })
        .catch(() => undefined);
    }
    if (input?.blockCoPassengerDropOffOrder && ctx) {
      const target = ctx.members.find(
        (m) => m.dropOffOrder === input.blockCoPassengerDropOffOrder && m.userId !== user.id,
      );
      if (target) {
        await this.repository
          .createSafetyBlock({
            blockerUserId: user.id,
            blockedUserId: target.userId,
            scope: "CO_PASSENGER",
            note: "Private block requested during post-ride safety check-in",
          })
          .catch(() => undefined);
      }
    }
    if (input?.notifyTrustedContacts && ctx) {
      const member = ctx.members.find((m) => m.userId === user.id);
      await this.notifyGuardiansForBookingEvent(
        bookingId,
        input.reachedSafely === false ? "GUARDIAN_SAFETY_ALERT" : "GUARDIAN_DROPPED_OFF",
        input.reachedSafely === false
          ? "Post-ride arrival check-in flagged that assistance may be needed."
          : "Passenger confirmed reaching their destination safely.",
        member?.passengerProfileId,
      ).catch(() => undefined);
    }

    return {
      ...base,
      incidentCreatedId,
      paymentBlocked: false as const,
    };
  }

  public async handleDriverOrVehicleChange(
    bookingId: string,
    reason: string,
    vehicleColorChanged = false,
  ): Promise<{ manifestVersion: number; preferenceViolation: string | null }> {
    const newVersion = await this.handleDriverOrCompositionChange(bookingId, reason);
    const ctx = await this.repository.getBookingManifestContext(bookingId);
    let preferenceViolation: string | null = null;
    if (ctx?.driver) {
      if (
        ctx.safetyPreferences.womanDriverRequired &&
        ctx.driver.genderEligibilityStatus !== "VERIFIED_WOMAN"
      ) {
        preferenceViolation =
          "Assigned driver does not hold verified woman-driver eligibility required by this ride.";
      }
      if (!ctx.driver.verified) {
        preferenceViolation = "Assigned driver verification is not VERIFIED.";
      }
      const alert = await this.repository.recordAnomalyAlert({
        rideBookingId: bookingId,
        incidentType: "VEHICLE_CHANGE_ALERT",
        severity: preferenceViolation ? "CRITICAL" : "HIGH",
        summary: preferenceViolation
          ? `${preferenceViolation} (${reason})`
          : `${reason} Updated vehicle: ${ctx.driver.vehicleMakeModel}${ctx.driver.vehicleColor ? ` (${ctx.driver.vehicleColor})` : ""} • ${ctx.driver.vehiclePlateNumber}.`,
        metadata: {
          manifestVersion: newVersion,
          vehicleColorChanged,
          vehiclePlateNumber: ctx.driver.vehiclePlateNumber,
          vehicleColor: ctx.driver.vehicleColor,
          preferenceViolation,
        },
        dedupeKey: `vehicle_change:${bookingId}:v${newVersion}`,
      });
      if (alert) {
        this.deps.realtimeHub?.emitSafetyAnomaly?.(bookingId, alert);
      }
    }
    return { manifestVersion: newVersion, preferenceViolation };
  }

  // -------------------------------------------------------------------------
  // Proactive Journey Monitoring & Private Check-Ins
  // -------------------------------------------------------------------------

  public markTripStarted(bookingId: string, atMs = this.nowFn().getTime()): void {
    this.tripStartedAt.set(bookingId, atMs);
  }

  public clearRideBuffer(bookingId: string): void {
    this.trackBuffers.delete(bookingId);
    this.tripStartedAt.delete(bookingId);
  }

  public async evaluateDriverLocationPing(
    bookingId: string,
    ping: {
      latitude: number;
      longitude: number;
      accuracyMeters?: number | null;
      speedKmh?: number | null;
      recordedAtMs?: number;
    },
    plannedDurationSeconds = 1800,
  ) {
    const ctx = await this.repository.getBookingManifestContext(bookingId);
    if (!ctx) return [];
    const nowMs = ping.recordedAtMs ?? this.nowFn().getTime();

    const buf = this.trackBuffers.get(bookingId) ?? [];
    buf.push({
      latitude: ping.latitude,
      longitude: ping.longitude,
      accuracyMeters: ping.accuracyMeters ?? null,
      speedKmh: ping.speedKmh ?? null,
      recordedAtMs: nowMs,
    });
    if (buf.length > MAX_RECENT_GPS_PINGS) buf.shift();
    this.trackBuffers.set(bookingId, buf);

    const terminal =
      MUMBAI_AIRPORT.terminals.find((t) => t.code === ctx.pickupTerminal) ??
      MUMBAI_AIRPORT.terminals[0]!;

    const detected = detectJourneyAnomalies({
      bookingStatus: ctx.status,
      airportOrigin: { latitude: terminal.latitude, longitude: terminal.longitude },
      plannedStops: ctx.members.map((m) => ({ latitude: m.latitude, longitude: m.longitude })),
      totalPlannedDurationSeconds: plannedDurationSeconds,
      tripStartedAtMs: this.tripStartedAt.get(bookingId) ?? null,
      recentPings: buf,
      nowMs,
      lastPingAgeSeconds: 0,
      config: {
        routeDeviationMeters: this.config.routeDeviationMeters,
        prolongedStopSeconds: this.config.prolongedStopSeconds,
        delayThresholdMinutes: this.config.delayThresholdMinutes,
        staleGpsAnomalySeconds: Math.max(90, this.config.staleGpsThresholdSeconds * 2),
      },
    });

    const created = [];
    const bucket = Math.floor(nowMs / (this.config.anomalyCooldownSeconds * 1000));
    for (const candidate of detected) {
      const alert = await this.repository.recordAnomalyAlert({
        rideBookingId: bookingId,
        incidentType: candidate.type,
        severity: candidate.severity,
        summary: candidate.summary,
        metadata: candidate.metadata,
        dedupeKey: `anomaly:${bookingId}:${candidate.type}:${bucket}`,
      });
      if (!alert) continue;
      created.push(alert);

      this.deps.realtimeHub?.emitSafetyAnomaly?.(bookingId, alert);

      // Prompt private non-accusatory passenger check-in on significant anomalies
      if (candidate.type === "ROUTE_DEVIATION" || candidate.type === "UNEXPECTED_STOP") {
        const dueAt = new Date(nowMs + 5 * 60_000);
        for (const m of ctx.members) {
          if (m.droppedOffAt) continue;
          const checkIn = await this.repository.createCheckIn({
            rideBookingId: bookingId,
            userId: m.userId,
            triggerReason: candidate.summary,
            dueAt,
          });
          this.deps.realtimeHub?.emitCheckInPrompt?.(m.userId, checkIn);
        }
      }
      if (candidate.type === "SIGNIFICANT_DELAY") {
        void this.notifyGuardiansForBookingEvent(
          bookingId,
          "GUARDIAN_DELAY",
          candidate.summary,
        ).catch(() => undefined);
      }
    }

    return created;
  }

  public async handleDropoffSequenceCheck(
    bookingId: string,
    droppedBookingMemberId: string,
  ): Promise<void> {
    const ctx = await this.repository.getBookingManifestContext(bookingId);
    if (!ctx) return;
    const dropped = ctx.members.find((m) => m.bookingMemberId === droppedBookingMemberId);
    if (!dropped) return;

    const remainingBefore = ctx.members.filter(
      (m) => !m.droppedOffAt && m.bookingMemberId !== droppedBookingMemberId,
    );
    if (remainingBefore.length > 0) {
      const expectedMinOrder = Math.min(...remainingBefore.map((m) => m.dropOffOrder));
      if (dropped.dropOffOrder > expectedMinOrder) {
        const alert = await this.repository.recordAnomalyAlert({
          rideBookingId: bookingId,
          incidentType: "DROPOFF_ORDER_CHANGE",
          severity: "HIGH",
          summary: `Unplanned drop-off sequence change detected (stop #${dropped.dropOffOrder} completed before stop #${expectedMinOrder}).`,
          metadata: { droppedOrder: dropped.dropOffOrder, expectedMinOrder },
          dedupeKey: `anomaly:${bookingId}:DROPOFF_ORDER_CHANGE:${dropped.dropOffOrder}`,
        });
        if (alert) {
          this.deps.realtimeHub?.emitSafetyAnomaly?.(bookingId, alert);
        }
      }
    }

    await this.notifyGuardiansForBookingEvent(
      bookingId,
      "GUARDIAN_DROPPED_OFF",
      `Passenger completed drop-off at ${dropped.generalArea}. Live tracking for this passenger has stopped.`,
      dropped.passengerProfileId,
    );
  }

  public async checkOverdueCheckIns(): Promise<number> {
    const now = this.nowFn();
    const overdue = await this.repository.listOverdueOpenCheckIns(now);
    let flagged = 0;
    for (const item of overdue) {
      const alert = await this.repository.recordAnomalyAlert({
        rideBookingId: item.rideBookingId,
        incidentType: "MISSED_CHECKIN",
        severity: "MEDIUM",
        summary:
          "A passenger check-in has not received a response yet. Please review gently — a missed check-in does not automatically indicate danger or fault.",
        metadata: { checkInId: item.id, dueAt: item.dueAt.toISOString(), nonAccusatory: true },
        dedupeKey: `missed_checkin:${item.id}`,
      });
      if (alert) flagged += 1;
    }
    return flagged;
  }

  public async getRideMonitoring(user: AuthUserDto, bookingId: string): Promise<RideMonitoringDto> {
    const ctx = await this.repository.getBookingManifestContext(bookingId);
    if (!ctx) throw new AppError("Ride booking not found.", 404, "BOOKING_NOT_FOUND");
    if (!this.isParticipant(user, ctx)) {
      throw new AppError("Forbidden.", 403, "FORBIDDEN");
    }
    const [anomalies, checkIns] = await Promise.all([
      this.repository.listAnomaliesForBooking(bookingId),
      this.repository.listCheckInsForBooking(bookingId, user.id),
    ]);
    const buf = this.trackBuffers.get(bookingId) ?? [];
    const last = buf[buf.length - 1] ?? null;
    const gpsAgeSec = last ? (this.nowFn().getTime() - last.recordedAtMs) / 1000 : null;
    const isActive =
      ctx.status === "DRIVER_ASSIGNED" ||
      ctx.status === "PICKUP" ||
      ctx.status === "IN_PROGRESS";

    return {
      bookingId,
      monitoringHonestyNotice: MONITORING_HONESTY_NOTICE,
      liveTrafficAvailable: false,
      gpsActive: Boolean(isActive && last),
      isGpsStale: Boolean(isActive && (gpsAgeSec === null || gpsAgeSec > this.config.staleGpsThresholdSeconds)),
      anomalies,
      checkIns,
      safeExitLandmarks: this.pickNearestSafeExitLandmarks(
        last?.latitude ?? null,
        last?.longitude ?? null,
        ctx.pickupTerminal,
      ),
      safeExitGuidance: SAFE_EXIT_GUIDANCE,
    };
  }

  public async createUserCheckIn(
    user: AuthUserDto,
    bookingId: string,
    response: SafetyCheckInResponse,
    notes?: string,
  ): Promise<SafetyCheckInDto> {
    const ctx = await this.repository.getBookingManifestContext(bookingId);
    if (!ctx) throw new AppError("Ride booking not found.", 404, "BOOKING_NOT_FOUND");
    if (!this.isParticipant(user, ctx)) throw new AppError("Forbidden.", 403, "FORBIDDEN");
    const now = this.nowFn();
    const created = await this.repository.createCheckIn({
      rideBookingId: bookingId,
      userId: user.id,
      triggerReason: "Passenger-initiated AeroShield check-in",
      dueAt: now,
    });
    const responded = await this.repository.respondToCheckIn(
      created.id,
      user.id,
      response,
      notes ?? null,
      now,
    );
    if (response === "UNCOMFORTABLE" || response === "NEED_ASSISTANCE" || response === "EMERGENCY") {
      const incident = await this.repository.createSafetyIncident({
        rideBookingId: bookingId,
        reporterUserId: user.id,
        reporterRole: user.role,
        incidentType: response === "EMERGENCY" ? "EMERGENCY_SOS" : "DISCREET_ASSISTANCE",
        severity: response === "EMERGENCY" ? "CRITICAL" : "HIGH",
        subjectType: "UNKNOWN",
        subjectUserId: null,
        latitude: null,
        longitude: null,
        notes: notes || `Passenger responded ${response} to private AeroShield check-in.`,
        trustedContactShared: response === "EMERGENCY",
        isConfidential: true,
        isSilent: response !== "EMERGENCY",
        correlationGroupId: `ride_sos:${bookingId}`,
      });
      this.deps.realtimeHub?.emitAdminSosAlert?.(incident);
      if (response === "EMERGENCY") {
        void this.notifyGuardiansForBookingEvent(
          bookingId,
          "GUARDIAN_SAFETY_ALERT",
          "Passenger pressed emergency help during private AeroShield check-in.",
        ).catch(() => undefined);
      }
    }
    return responded!;
  }

  public async respondToCheckIn(
    user: AuthUserDto,
    checkInId: string,
    response: SafetyCheckInResponse,
    notes?: string,
  ): Promise<SafetyCheckInDto> {
    const updated = await this.repository.respondToCheckIn(
      checkInId,
      user.id,
      response,
      notes ?? null,
      this.nowFn(),
    );
    if (!updated) throw new AppError("Check-in not found.", 404, "NOT_FOUND");
    if (response === "NEED_ASSISTANCE" || response === "EMERGENCY") {
      await this.repository.createSafetyIncident({
        rideBookingId: updated.rideBookingId,
        reporterUserId: user.id,
        reporterRole: user.role,
        incidentType: response === "EMERGENCY" ? "EMERGENCY_SOS" : "DISCREET_ASSISTANCE",
        severity: response === "EMERGENCY" ? "CRITICAL" : "HIGH",
        subjectType: "UNKNOWN",
        subjectUserId: null,
        latitude: null,
        longitude: null,
        notes: notes || `Passenger responded ${response} to safety check-in.`,
        trustedContactShared: response === "EMERGENCY",
        isConfidential: true,
      });
    }
    return updated;
  }

  // -------------------------------------------------------------------------
  // Discreet Safety Center Actions & Safe Exit
  // -------------------------------------------------------------------------

  public async handleSafetyCenterAction(
    user: AuthUserDto,
    input: {
      action: SafetyCenterAction;
      rideBookingId: string;
      subjectType: "DRIVER" | "CO_PASSENGER" | "UNKNOWN";
      subjectMemberDropOffOrder?: number;
      latitude?: number;
      longitude?: number;
      notes: string;
      notifyGuardians: boolean;
      discreet: boolean;
    },
  ): Promise<SafetyCenterActionResult> {
    const ctx = await this.repository.getBookingManifestContext(input.rideBookingId);
    if (!ctx) throw new AppError("Ride booking not found.", 404, "BOOKING_NOT_FOUND");
    if (!this.isParticipant(user, ctx)) {
      throw new AppError("Forbidden.", 403, "FORBIDDEN");
    }

    let subjectUserId: string | null = null;
    if (input.subjectType === "DRIVER" && ctx.driver) {
      subjectUserId = ctx.driver.userId;
    } else if (input.subjectType === "CO_PASSENGER" && input.subjectMemberDropOffOrder) {
      const targetMember = ctx.members.find(
        (m) => m.dropOffOrder === input.subjectMemberDropOffOrder && m.userId !== user.id,
      );
      subjectUserId = targetMember?.userId ?? null;
    }

    const typeMap: Record<SafetyCenterAction, { type: SafetyIncidentType; severity: SafetyIncidentSeverity }> = {
      DISCREET_ASSISTANCE: { type: "DISCREET_ASSISTANCE", severity: "HIGH" },
      REPORT_UNSAFE_DRIVING: { type: "UNSAFE_DRIVING", severity: "HIGH" },
      REPORT_HARASSMENT: {
        type:
          input.subjectType === "DRIVER" ? "HARASSMENT_DRIVER" : "HARASSMENT_CO_PASSENGER",
        severity: "CRITICAL",
      },
      REQUEST_SAFE_EXIT: { type: "SAFE_EXIT_REQUEST", severity: "CRITICAL" },
      REQUEST_ALTERNATIVE_RIDE: { type: "SAFE_EXIT_REQUEST", severity: "HIGH" },
      REPORT_DRIVER_SUBSTITUTION: { type: "DRIVER_SUBSTITUTION_REPORT", severity: "HIGH" },
      SAFETY_CANCEL_AND_REFUND: { type: "SAFE_EXIT_REQUEST", severity: "HIGH" },
    };

    const meta = typeMap[input.action];
    const isCancelAction = input.action === "SAFETY_CANCEL_AND_REFUND";

    const incident = await this.repository.createSafetyIncident({
      rideBookingId: input.rideBookingId,
      reporterUserId: user.id,
      reporterRole: user.role,
      incidentType: meta.type,
      severity: meta.severity,
      subjectType: input.subjectType,
      subjectUserId,
      latitude: input.latitude ?? null,
      longitude: input.longitude ?? null,
      notes: input.notes,
      trustedContactShared: input.notifyGuardians,
      isConfidential: true,
      safetyRefundStatus: isCancelAction ? "PENDING_REVIEW" : null,
    });

    // If driver/vehicle substitution is reported, bump manifest version to require renewed consent
    if (input.action === "REPORT_DRIVER_SUBSTITUTION") {
      await this.handleDriverOrCompositionChange(
        input.rideBookingId,
        "A potential driver/vehicle mismatch was flagged for review.",
      );
    }

    let cancellation: SafetyCenterActionResult["cancellation"];
    if (isCancelAction && user.role === "PASSENGER") {
      const member = ctx.members.find((m) => m.userId === user.id);
      if (member) {
        if (ctx.status === "IN_PROGRESS") {
          cancellation = {
            bookingId: ctx.bookingId,
            cancelled: false,
            refundInitiated: false,
            refundAmountPaise: 0,
            feeWaived: true,
            note: "Ride is already IN_PROGRESS. Safety refund review has been opened with zero penalty — please use Safe Exit guidance or call 112 if in danger.",
          };
        } else if (this.deps.paymentsService && this.deps.bookingsService) {
          try {
            const res = await this.deps.paymentsService.cancelBookingAndRefund({
              bookingId: ctx.bookingId,
              passengerProfileId: member.passengerProfileId,
              userId: user.id,
              bookingsService: this.deps.bookingsService,
              reason: `AeroShield safety cancellation: ${input.notes.slice(0, 120)}`,
              waiveCancellationFee: true,
            });
            const ownRefunds = res.refunds ?? [];
            const refundedTotal = ownRefunds.reduce((sum, r) => sum + r.amountPaise, 0);
            cancellation = {
              bookingId: ctx.bookingId,
              cancelled: true,
              refundInitiated: ownRefunds.length > 0,
              refundAmountPaise: refundedTotal,
              feeWaived: true,
              note:
                ownRefunds.length > 0
                  ? "Safety cancellation completed with zero penalty. Refund initiated for your captured payment without increasing co-passengers' locked fares."
                  : "Safety cancellation completed with zero penalty. No captured payment was found, so no refund was initiated.",
            };
            await this.repository.updateSafetyRefundReview(
              incident.id,
              ownRefunds.length > 0 ? "AUTO_REFUNDED_ZERO_PENALTY" : "NO_PAYMENT_CAPTURED",
              cancellation.note,
            );
          } catch {
            // Fall back to zero-penalty booking release if payment cancellation isn't applicable
            await this.deps.bookingsService
              .cancelBookingMember({
                bookingId: ctx.bookingId,
                passengerProfileId: member.passengerProfileId,
                reason: `AeroShield safety cancellation: ${input.notes.slice(0, 120)}`,
              })
              .catch(() => undefined);
            cancellation = {
              bookingId: ctx.bookingId,
              cancelled: true,
              refundInitiated: false,
              refundAmountPaise: 0,
              feeWaived: true,
              note: "Safety cancellation logged for manual refund review. No penalty applied.",
            };
          }
        }
      }
    }

    // Notify operations admins confidentially (never notifying reported co-passenger or driver!)
    if (this.deps.notificationsService && this.deps.listAdminUserIds) {
      const adminIds = await this.deps.listAdminUserIds();
      if (adminIds.length > 0) {
        await this.deps.notificationsService
          .notifyUsers({
            userIds: adminIds,
            rideBookingId: input.rideBookingId,
            eventType: "SOS_ALERT",
            title: `AeroShield ${meta.severity}: ${meta.type.replace(/_/g, " ")}`,
            body: `Confidential safety report received for booking ${input.rideBookingId.slice(-6)}.`,
          })
          .catch(() => undefined);
      }
    }

    let guardianNotificationsSent = 0;
    if (input.notifyGuardians) {
      const member = ctx.members.find((m) => m.userId === user.id);
      await this.notifyGuardiansForBookingEvent(
        input.rideBookingId,
        "GUARDIAN_SAFETY_ALERT",
        "Your trusted contact requested safety assistance on an AeroPool ride.",
        member?.passengerProfileId,
      );
      const logs = await this.repository.listGuardianNotifications(input.rideBookingId, user.id);
      guardianNotificationsSent = logs.filter((l) => l.eventType === "GUARDIAN_SAFETY_ALERT").length;
    }

    return {
      incident,
      ...(input.action === "REQUEST_SAFE_EXIT" || input.action === "REQUEST_ALTERNATIVE_RIDE"
        ? {
            safeExitLandmarks: this.pickNearestSafeExitLandmarks(
              input.latitude ?? null,
              input.longitude ?? null,
              ctx.pickupTerminal,
            ),
            safeExitGuidance: SAFE_EXIT_GUIDANCE,
          }
        : {}),
      ...(cancellation ? { cancellation } : {}),
      guardianNotificationsSent,
      emergencyNote:
        "Confidentially logged for AeroPool review. Police/112 were NOT automatically contacted — please dial 112 directly if you are in immediate danger.",
    };
  }

  public async listOwnSafetyReports(user: AuthUserDto) {
    return this.repository.listOwnSafetyIncidents(user.id);
  }

  // -------------------------------------------------------------------------
  // Never Match Again (Private Blocks)
  // -------------------------------------------------------------------------

  public async blockUser(
    user: AuthUserDto,
    input: {
      blockedUserId?: string;
      rideBookingId?: string;
      targetRole?: "DRIVER" | "CO_PASSENGER";
      targetDropOffOrder?: number;
      scope: SafetyBlockScope;
      note?: string;
    },
  ): Promise<SafetyBlockDto> {
    let targetUserId = input.blockedUserId ?? null;
    if (!targetUserId && input.rideBookingId && input.targetRole) {
      const ctx = await this.repository.getBookingManifestContext(input.rideBookingId);
      if (!ctx) throw new AppError("Ride booking not found.", 404, "BOOKING_NOT_FOUND");
      if (!this.isParticipant(user, ctx)) throw new AppError("Forbidden.", 403, "FORBIDDEN");
      if (input.targetRole === "DRIVER" && ctx.driver) {
        targetUserId = ctx.driver.userId;
      } else if (input.targetRole === "CO_PASSENGER") {
        const candidate = input.targetDropOffOrder
          ? ctx.members.find((m) => m.dropOffOrder === input.targetDropOffOrder && m.userId !== user.id)
          : ctx.members.find((m) => m.userId !== user.id);
        targetUserId = candidate?.userId ?? null;
      }
    }
    if (!targetUserId) {
      throw new AppError("Target account could not be resolved for private block.", 404, "NOT_FOUND");
    }
    return this.repository.createSafetyBlock({
      blockerUserId: user.id,
      blockedUserId: targetUserId,
      scope: input.scope,
      note: input.note ?? null,
    });
  }

  public async listOwnBlocks(user: AuthUserDto): Promise<SafetyBlockDto[]> {
    return this.repository.listOwnSafetyBlocks(user.id);
  }

  public async revokeBlock(user: AuthUserDto, blockId: string): Promise<void> {
    const ok = await this.repository.revokeSafetyBlock(user.id, blockId);
    if (!ok) throw new AppError("Block record not found.", 404, "NOT_FOUND");
  }

  // -------------------------------------------------------------------------
  // Restriction Appeals
  // -------------------------------------------------------------------------

  public async createAppeal(user: AuthUserDto, reason: string): Promise<SafetyRestrictionAppealDto> {
    return this.repository.createAppeal(user.id, reason);
  }

  public async listOwnAppeals(user: AuthUserDto): Promise<SafetyRestrictionAppealDto[]> {
    return this.repository.listOwnAppeals(user.id);
  }

  public async reviewAppeal(
    appealId: string,
    adminUserId: string,
    status: AppealStatus,
    resolutionNotes: string,
    reactivateAccount = false,
  ): Promise<SafetyRestrictionAppealDto> {
    const updated = await this.repository.reviewAppeal(
      appealId,
      adminUserId,
      status,
      resolutionNotes,
      reactivateAccount,
      this.nowFn(),
    );
    if (!updated) throw new AppError("Appeal not found.", 404, "NOT_FOUND");
    return updated;
  }

  // -------------------------------------------------------------------------
  // Admin Safety Control Center
  // -------------------------------------------------------------------------

  public async getAdminControlCenter(filter: {
    status?: SafetyIncidentStatus;
    severity?: SafetyIncidentSeverity;
    incidentType?: SafetyIncidentType;
    page: number;
    pageSize: number;
  }): Promise<AdminSafetyControlCenterDto> {
    const now = this.nowFn();
    const raw = await this.repository.getAdminControlCenterData(
      filter,
      this.config.staleGpsThresholdSeconds,
      now,
    );

    const openIncidents = raw.incidents.filter((i) => i.status === "OPEN").length;
    const acknowledgedIncidents = raw.incidents.filter((i) => i.status === "ACKNOWLEDGED").length;
    const investigatingIncidents = raw.incidents.filter((i) => i.status === "INVESTIGATING").length;
    const resolvedIncidents = raw.incidents.filter((i) => i.status === "RESOLVED").length;
    const criticalOpenCount = raw.incidents.filter(
      (i) => i.status !== "RESOLVED" && i.severity === "CRITICAL",
    ).length;

    const ackDurations = raw.incidents
      .filter((i) => i.acknowledgedAt)
      .map((i) => (new Date(i.acknowledgedAt!).getTime() - new Date(i.createdAt).getTime()) / 60_000)
      .filter((v) => v >= 0);
    const resDurations = raw.incidents
      .filter((i) => i.resolvedAt)
      .map((i) => (new Date(i.resolvedAt!).getTime() - new Date(i.createdAt).getTime()) / 60_000)
      .filter((v) => v >= 0);

    const avg = (arr: number[]) =>
      arr.length > 0 ? Math.round((arr.reduce((s, v) => s + v, 0) / arr.length) * 10) / 10 : null;

    return {
      success: true,
      responderAvailability: {
        humanResponderAvailable: this.config.humanResponderAvailable,
        hoursNote: this.config.responderHoursNote,
        is24x7Monitored: false,
      },
      onlineRespondersCount: this.deps.realtimeHub?.getOnlineAdminCount?.() ?? 0,
      analytics: {
        openIncidents,
        unacknowledgedSosCount: raw.incidents.filter(
          (i) =>
            i.status === "OPEN" &&
            ["EMERGENCY_SOS", "SILENT_SOS", "SAFE_EXIT_REQUEST"].includes(i.incidentType),
        ).length,
        multiPassengerSosRides: new Set(
          raw.incidents
            .filter((i) => i.correlationGroupId && i.correlatedIncidentCount >= 2)
            .map((i) => i.correlationGroupId),
        ).size,
        acknowledgedIncidents,
        investigatingIncidents,
        resolvedIncidents,
        criticalOpenCount,
        staleGpsActiveRides: raw.staleGpsActiveRides,
        overdueCheckIns: raw.overdueCheckIns,
        safetyPaymentDisputesCount: raw.incidents.filter(
          (i) => i.safetyRefundStatus === "PENDING_REVIEW",
        ).length,
        avgAcknowledgeMinutes: avg(ackDurations),
        avgResolveMinutes: avg(resDurations),
      },
      incidents: raw.incidents,
      anomalies: raw.anomalies,
      genderEligibilityRequests: raw.genderEligibilityRequests,
      pendingCompanions: raw.pendingCompanions,
      appeals: raw.appeals,
    };
  }

  // -------------------------------------------------------------------------
  // AeroShield 2.0: Advanced Emergency SOS, Silent SOS, Dual GPS & Command
  // -------------------------------------------------------------------------

  private buildResponderAvailability() {
    return {
      humanResponderAvailable: this.config.humanResponderAvailable,
      hoursNote: this.config.responderHoursNote,
      is24x7Monitored: false as const,
    };
  }

  private toPassengerEmergencyDto(
    inc: AdminSafetyIncidentDto & { clientIncidentId?: string | null },
    pickupTerminal: "T1" | "T2" = "T2",
    guardianNotifications?: Awaited<ReturnType<AeroShieldRepository["listGuardianNotifications"]>>,
  ): PassengerEmergencyIncidentDto {
    const responder = this.buildResponderAvailability();
    const deliveryLabel = getSosDeliveryStateLabel(inc.deliveryState);
    const emergencyNote = inc.isSilent
      ? "Silent SOS received by AeroPool server — no alarm will sound inside the cab, and the driver/co-passengers are not notified. Police/112 were NOT automatically contacted."
      : responder.humanResponderAvailable
        ? "SOS received by AeroPool server. Human responders have been alerted — police/112 were NOT automatically contacted."
        : "SOS received by AeroPool server. No 24/7 responder is currently on duty — please dial 112 directly if in immediate danger.";

    return {
      id: inc.id,
      rideBookingId: inc.rideBookingId,
      clientIncidentId: inc.clientIncidentId ?? null,
      incidentType: inc.incidentType,
      severity: inc.severity,
      status: inc.status,
      isSilent: inc.isSilent,
      deliveryState: inc.deliveryState,
      deliveryStateLabel: deliveryLabel,
      escalationLevel: inc.escalationLevel,
      safeExitRequested: inc.safeExitRequested,
      alternativeRideRequested: inc.alternativeRideRequested,
      passengerExitedVehicle: inc.passengerExitedVehicle,
      postExitLocationConsent: inc.postExitLocationConsent,
      trustedContactShared: inc.trustedContactShared,
      emergencyServicesAutoContacted: false,
      latitude: inc.latitude,
      longitude: inc.longitude,
      acknowledgedAt: inc.acknowledgedAt,
      coordinatingAt: inc.coordinatingAt,
      resolvedAt: inc.resolvedAt,
      createdAt: inc.createdAt,
      responderAvailability: responder,
      safeExitLandmarks: this.pickNearestSafeExitLandmarks(
        inc.latitude,
        inc.longitude,
        pickupTerminal,
      ),
      safeExitNonGuaranteeDisclaimer: SAFE_EXIT_NON_GUARANTEE_DISCLAIMER,
      emergencyNote,
      ...(guardianNotifications ? { guardianNotifications } : {}),
    };
  }

  public async triggerAdvancedSos(
    user: AuthUserDto,
    input: {
      rideBookingId?: string;
      mode: "EMERGENCY_SOS" | "SILENT_SOS";
      clientIncidentId?: string;
      notes?: string;
      latitude?: number;
      longitude?: number;
      accuracyMeters?: number;
      heading?: number;
      speedKmh?: number;
      gpsUnavailableReason?: string;
      notifyTrustedContacts: boolean;
      safeExitRequested: boolean;
      alternativeRideRequested: boolean;
      passengerExitedVehicle: boolean;
      postExitLocationConsent: boolean;
    },
  ): Promise<PassengerEmergencyIncidentDto> {
    const now = this.nowFn();

    // Idempotent offline retry check — never duplicate incidents for the same clientIncidentId.
    if (input.clientIncidentId) {
      const existing = await this.repository.findIncidentByClientId(user.id, input.clientIncidentId);
      if (existing) {
        return this.toPassengerEmergencyDto(existing);
      }
    }

    let ctx = null;
    if (input.rideBookingId) {
      ctx = await this.repository.getBookingManifestContext(input.rideBookingId);
      if (!ctx) throw new AppError("Ride booking not found.", 404, "BOOKING_NOT_FOUND");
      if (!this.isParticipant(user, ctx)) {
        throw new AppError("Forbidden.", 403, "FORBIDDEN");
      }
    }

    const member = ctx?.members.find((m) => m.userId === user.id) ?? null;
    const recentAnomalies = input.rideBookingId
      ? await this.repository.listAnomaliesForBooking(input.rideBookingId)
      : [];

    const terminalCode = ctx?.pickupTerminal ?? "T2";
    const terminalMeta =
      MUMBAI_AIRPORT.terminals.find((t) => t.code === terminalCode) ??
      MUMBAI_AIRPORT.terminals[0]!;

    const dossier: EmergencyIncidentDossierDto = {
      capturedAt: now.toISOString(),
      passenger: {
        userId: user.id,
        passengerProfileId: member?.passengerProfileId ?? null,
        fullName: member?.fullName ?? user.fullName,
        verifiedPhone: member?.phone ?? user.phone,
        verificationStatus: member?.verificationStatus ?? "PENDING",
        bookingId: ctx?.bookingId ?? null,
        individualDestination: member?.destinationAddress ?? member?.generalArea ?? null,
        generalArea: member?.generalArea ?? null,
      },
      driver: ctx?.driver
        ? {
            userId: ctx.driver.userId,
            driverProfileId: ctx.driver.driverProfileId,
            fullName: ctx.driver.fullName,
            verifiedPhone: ctx.driver.phone,
            verificationStatus: ctx.driver.verificationStatus,
          }
        : null,
      vehicle: ctx?.driver
        ? {
            registrationNumber: ctx.driver.vehiclePlateNumber,
            makeModel: ctx.driver.vehicleMakeModel,
            color: ctx.driver.vehicleColor,
            category: ctx.driver.vehicleCategory,
            verificationStatus: ctx.driver.verificationStatus,
          }
        : null,
      journey: ctx
        ? {
            rideBookingId: ctx.bookingId,
            status: ctx.status,
            pickupTerminal: ctx.pickupTerminal,
            pickupLocationLabel: terminalMeta.pickupZoneLabel,
            pickupCoordinates: {
              latitude: terminalMeta.latitude,
              longitude: terminalMeta.longitude,
            },
            approvedRoutePoints: [
              { latitude: terminalMeta.latitude, longitude: terminalMeta.longitude },
              ...ctx.members.map((m) => ({ latitude: m.latitude, longitude: m.longitude })),
            ],
            dropOffSequence: ctx.members
              .slice()
              .sort((a, b) => a.dropOffOrder - b.dropOffOrder)
              .map((m) => ({
                dropOffOrder: m.dropOffOrder,
                generalArea: m.generalArea,
                status: m.status,
                boardedAt: m.boardedAt ? m.boardedAt.toISOString() : null,
                droppedOffAt: m.droppedOffAt ? m.droppedOffAt.toISOString() : null,
              })),
            authorizedManifest: ctx.members
              .slice()
              .sort((a, b) => a.dropOffOrder - b.dropOffOrder)
              .map((m) => ({
                userId: m.userId,
                maskedFirstName: maskFirstName(m.fullName),
                verificationStatus: m.verificationStatus,
                seatCount: m.seatCount,
                companionsVerified: m.companionsVerified,
                dropOffOrder: m.dropOffOrder,
              })),
            sosActivatedAt: now.toISOString(),
            recentAnomalies: recentAnomalies.slice(0, 10).map((a) => ({
              id: a.id,
              incidentType: a.incidentType,
              severity: a.severity,
              summary: a.summary,
              createdAt: a.createdAt,
            })),
          }
        : null,
    };

    const isSilent = input.mode === "SILENT_SOS";
    const baseNote =
      input.notes?.trim() ||
      (isSilent
        ? "Passenger activated Silent SOS (discreet — no alarm sounded)."
        : "Passenger activated Emergency SOS.");
    const noteWithGps =
      input.latitude === undefined && input.gpsUnavailableReason
        ? `${baseNote} [GPS unavailable at activation: ${input.gpsUnavailableReason}]`
        : baseNote;

    // Never delay SOS waiting for GPS — persist immediately even without coordinates.
    const created = await this.repository.createSafetyIncident({
      rideBookingId: input.rideBookingId ?? null,
      reporterUserId: user.id,
      reporterRole: user.role,
      incidentType: isSilent ? "SILENT_SOS" : "EMERGENCY_SOS",
      severity: "CRITICAL",
      subjectType: "UNKNOWN",
      subjectUserId: null,
      latitude: input.latitude ?? null,
      longitude: input.longitude ?? null,
      notes: noteWithGps,
      trustedContactShared: input.notifyTrustedContacts,
      isConfidential: true,
      isSilent,
      deliveryState: "RECEIVED_BY_SERVER",
      clientIncidentId: input.clientIncidentId ?? null,
      incidentDossier: dossier,
      correlationGroupId: input.rideBookingId ? `ride_sos:${input.rideBookingId}` : null,
      safeExitRequested: input.safeExitRequested,
      alternativeRideRequested: input.alternativeRideRequested,
      passengerExitedVehicle: input.passengerExitedVehicle,
      postExitLocationConsent: input.postExitLocationConsent,
    });

    if (input.latitude !== undefined && input.longitude !== undefined) {
      await this.repository.appendEmergencyLocation({
        incidentId: created.id,
        rideBookingId: input.rideBookingId ?? null,
        userId: user.id,
        source: "PASSENGER",
        latitude: input.latitude,
        longitude: input.longitude,
        accuracyMeters: input.accuracyMeters ?? null,
        heading: input.heading ?? null,
        speedKmh: input.speedKmh ?? null,
        consentGranted: true,
        isPostExit: input.passengerExitedVehicle,
        recordedAt: now,
      });
    }

    if (input.postExitLocationConsent && member && input.rideBookingId) {
      await this.repository.markShareLinksForEmergencyContinuity(
        input.rideBookingId,
        member.passengerProfileId,
        created.id,
      );
    }

    // Auto-notify all authorized safety admins immediately via Socket.IO + OneSignal push.
    // Never notify driver or co-passengers!
    this.deps.realtimeHub?.emitAdminSosAlert?.(created);
    if (this.deps.notificationsService) {
      const adminIds = await this.repository.listAdminUserIds();
      if (adminIds.length > 0) {
        await this.deps.notificationsService
          .notifyUsers({
            userIds: adminIds,
            rideBookingId: input.rideBookingId ?? null,
            eventType: "SOS_ALERT",
            title: isSilent ? "CRITICAL: Silent SOS Activated" : "CRITICAL: Emergency SOS Activated",
            body: `Incident ${created.id.slice(-6)}${created.correlatedIncidentCount >= 2 ? " (MULTI-PASSENGER SOS)" : ""} — open Admin Command Center immediately.`,
            dedupeKey: `sos_admin:${created.id}`,
            url: "/admin",
          })
          .catch(() => undefined);
      }
    }

    let guardianLogs;
    if (input.notifyTrustedContacts && input.rideBookingId) {
      await this.notifyGuardiansForBookingEvent(
        input.rideBookingId,
        "GUARDIAN_SAFETY_ALERT",
        isSilent
          ? "Your trusted contact discreetly requested safety assistance on an AeroPool ride."
          : "Your trusted contact pressed Emergency SOS on an AeroPool ride.",
        member?.passengerProfileId,
      ).catch(() => undefined);
      guardianLogs = await this.repository.listGuardianNotifications(input.rideBookingId, user.id);
    }

    const dto = this.toPassengerEmergencyDto(
      { ...created, clientIncidentId: input.clientIncidentId ?? null },
      terminalCode,
      guardianLogs,
    );
    this.deps.realtimeHub?.emitPassengerSosStatus?.(user.id, dto);
    return dto;
  }

  public async listOwnEmergencyIncidents(user: AuthUserDto): Promise<PassengerEmergencyIncidentDto[]> {
    const rows = await this.repository.listOwnEmergencyIncidents(user.id);
    return rows.map((r) => this.toPassengerEmergencyDto(r));
  }

  public async recordPassengerEmergencyLocation(
    user: AuthUserDto,
    incidentId: string,
    input: {
      latitude: number;
      longitude: number;
      accuracyMeters?: number;
      heading?: number;
      speedKmh?: number;
      consentGranted: true;
      isPostExit: boolean;
    },
  ): Promise<EmergencyLocationPointDto> {
    const inc = await this.repository.getIncidentDetailInternal(incidentId);
    if (!inc) throw new AppError("Emergency incident not found.", 404, "NOT_FOUND");
    if (inc.reporterUserId !== user.id) {
      throw new AppError("Only the reporting passenger may stream emergency GPS.", 403, "FORBIDDEN");
    }
    const point = await this.repository.appendEmergencyLocation({
      incidentId,
      rideBookingId: inc.rideBookingId,
      userId: user.id,
      source: "PASSENGER",
      latitude: input.latitude,
      longitude: input.longitude,
      accuracyMeters: input.accuracyMeters ?? null,
      heading: input.heading ?? null,
      speedKmh: input.speedKmh ?? null,
      consentGranted: true,
      isPostExit: input.isPostExit,
      recordedAt: this.nowFn(),
    });
    this.deps.realtimeHub?.emitAdminEmergencyLocation?.({
      incidentId,
      rideBookingId: inc.rideBookingId,
      point,
    });
    return point;
  }

  public async updateEmergencyLocationConsent(
    user: AuthUserDto,
    incidentId: string,
    patch: { consentGranted: boolean; passengerExitedVehicle?: boolean },
  ): Promise<PassengerEmergencyIncidentDto> {
    const updated = await this.repository.updateEmergencyLocationConsent(
      incidentId,
      user.id,
      patch,
      this.nowFn(),
    );
    if (!updated) throw new AppError("Emergency incident not found.", 404, "NOT_FOUND");
    if (patch.consentGranted && updated.rideBookingId) {
      const ctx = await this.repository.getBookingManifestContext(updated.rideBookingId);
      const member = ctx?.members.find((m) => m.userId === user.id);
      if (member) {
        await this.repository.markShareLinksForEmergencyContinuity(
          updated.rideBookingId,
          member.passengerProfileId,
          updated.id,
        );
      }
    }
    const dto = this.toPassengerEmergencyDto(updated);
    this.deps.realtimeHub?.emitPassengerSosStatus?.(user.id, dto);
    return dto;
  }

  public async mirrorCabLocationToActiveEmergencies(
    bookingId: string,
    ping: {
      latitude: number;
      longitude: number;
      accuracyMeters?: number | null;
      speedKmh?: number | null;
      heading?: number | null;
      driverUserId?: string;
    },
  ): Promise<void> {
    const active = await this.repository.listActiveEmergencyIncidentsForBooking(bookingId);
    if (active.length === 0) return;
    const now = this.nowFn();
    for (const inc of active) {
      const point = await this.repository.appendEmergencyLocation({
        incidentId: inc.id,
        rideBookingId: bookingId,
        userId: ping.driverUserId ?? "driver",
        source: "CAB",
        latitude: ping.latitude,
        longitude: ping.longitude,
        accuracyMeters: ping.accuracyMeters ?? null,
        heading: ping.heading ?? null,
        speedKmh: ping.speedKmh ?? null,
        consentGranted: true,
        isPostExit: false,
        recordedAt: now,
      });
      this.deps.realtimeHub?.emitAdminEmergencyLocation?.({
        incidentId: inc.id,
        rideBookingId: bookingId,
        point,
      });
    }
  }

  public async runSosEscalationCheck(): Promise<number> {
    const now = this.nowFn();
    const reminderSec = this.config.sosEscalationReminderSeconds ?? 120;
    const criticalSec = this.config.sosEscalationCriticalSeconds ?? 300;
    const open = await this.repository.listUnacknowledgedSosForEscalation();
    let escalated = 0;

    for (const inc of open) {
      const ageSec = (now.getTime() - new Date(inc.createdAt).getTime()) / 1000;
      const targetLevel = ageSec >= criticalSec ? 2 : ageSec >= reminderSec ? 1 : 0;
      if (targetLevel <= inc.escalationLevel) continue;

      const note =
        targetLevel >= 2
          ? `Unacknowledged after ${Math.round(ageSec)}s — escalated to Level ${targetLevel} (CRITICAL) and re-alerting all authorized responders.`
          : `Unacknowledged after ${Math.round(ageSec)}s — reminder escalation Level 1 sent to safety responders.`;

      const updated = await this.repository.recordSosEscalation(
        inc.id,
        targetLevel,
        "CRITICAL",
        note,
        now,
      );
      if (!updated) continue;
      escalated += 1;

      this.deps.realtimeHub?.emitAdminSosEscalated?.(updated);
      this.deps.realtimeHub?.emitPassengerSosStatus?.(
        updated.reporterUserId,
        this.toPassengerEmergencyDto(updated),
      );
      if (this.deps.notificationsService) {
        const adminIds = await this.repository.listAdminUserIds();
        if (adminIds.length > 0) {
          await this.deps.notificationsService
            .notifyUsers({
              userIds: adminIds,
              rideBookingId: updated.rideBookingId,
              eventType: "SOS_ALERT",
              title: `ESCALATED L${targetLevel}: Unacknowledged SOS`,
              body: note,
              dedupeKey: `sos_escalate:${updated.id}:L${targetLevel}`,
              url: "/admin",
            })
            .catch(() => undefined);
        }
      }
    }
    return escalated;
  }

  public async getAdminCommandSnapshot() {
    const data = await this.repository.getAdminControlCenterData(
      { page: 1, pageSize: 50 },
      this.config.staleGpsThresholdSeconds,
      this.nowFn(),
    );
    const activeSos = data.incidents.filter(
      (i) =>
        i.status !== "RESOLVED" &&
        ["EMERGENCY_SOS", "SILENT_SOS", "SAFE_EXIT_REQUEST"].includes(i.incidentType),
    );
    return {
      activeSosCount: activeSos.length,
      unacknowledgedSosCount: activeSos.filter((i) => i.status === "OPEN").length,
      incidents: data.incidents,
    };
  }

  public async getAdminEmergencyIncidentDetail(
    incidentId: string,
  ): Promise<AdminEmergencyIncidentDetailDto> {
    const rec = await this.repository.getIncidentDetailInternal(incidentId);
    if (!rec) throw new AppError("Safety incident not found.", 404, "NOT_FOUND");
    const points = await this.repository.listEmergencyLocations(incidentId);
    const now = this.nowFn();
    const buildTrack = (source: "PASSENGER" | "CAB"): EmergencyTrackSnapshotDto => {
      const history = points.filter((p) => p.source === source);
      const latest = history[history.length - 1] ?? null;
      const ageSeconds = latest
        ? Math.max(0, Math.round((now.getTime() - new Date(latest.recordedAt).getTime()) / 1000))
        : null;
      return {
        source,
        latest,
        ageSeconds,
        isStale: ageSeconds === null || ageSeconds > this.config.staleGpsThresholdSeconds,
        history,
      };
    };

    const { reporterUserId: _r, clientIncidentId: _c, dossier, correlatedIncidentIds, safetyPaymentDisputes, ...base } = rec;
    const correlatedPassengerCount = correlatedIncidentIds.length;
    return {
      ...base,
      dossier,
      passengerTrack: buildTrack("PASSENGER"),
      cabTrack: buildTrack("CAB"),
      sosActivationLocation: {
        latitude: rec.latitude,
        longitude: rec.longitude,
        recordedAt: rec.createdAt,
      },
      correlatedIncidentIds,
      correlatedPassengerCount,
      multiPassengerReviewNote:
        correlatedPassengerCount >= 2
          ? `${correlatedPassengerCount} independent SOS/safety reports are linked to this journey. Review all individual evidence carefully — correlation does not automatically establish fault.`
          : null,
      safetyPaymentDisputes,
    };
  }

  public async handleAdminEmergencyAction(
    incidentId: string,
    adminUserId: string,
    input: {
      action: AdminEmergencyAction;
      note?: string;
      assignAdminId?: string;
      severity?: SafetyIncidentSeverity;
    },
  ): Promise<AdminEmergencyIncidentDetailDto> {
    const updated = await this.repository.applyAdminEmergencyAction(
      incidentId,
      adminUserId,
      input,
      this.nowFn(),
    );
    if (!updated) throw new AppError("Safety incident not found.", 404, "NOT_FOUND");

    if (input.action === "NOTIFY_TRUSTED_CONTACTS" && updated.rideBookingId) {
      const ctx = await this.repository.getBookingManifestContext(updated.rideBookingId);
      const member = ctx?.members.find((m) => m.userId === updated.reporterUserId);
      await this.notifyGuardiansForBookingEvent(
        updated.rideBookingId,
        "GUARDIAN_SAFETY_ALERT",
        "AeroPool safety operations notified you regarding an active emergency incident.",
        member?.passengerProfileId,
      ).catch(() => undefined);
    }

    this.deps.realtimeHub?.emitPassengerSosStatus?.(
      updated.reporterUserId,
      this.toPassengerEmergencyDto(updated),
    );
    this.deps.realtimeHub?.emitAdminSosAlert?.(updated);
    return this.getAdminEmergencyIncidentDetail(incidentId);
  }

  public async dismissAnomalyAlert(
    anomalyId: string,
    adminUserId: string,
    resolution: "LEGITIMATE_DETOUR" | "RESOLVED",
    note: string,
  ) {
    const updated = await this.repository.dismissAnomalyAlert(
      anomalyId,
      adminUserId,
      resolution,
      note,
      this.nowFn(),
    );
    if (!updated) throw new AppError("Anomaly alert not found.", 404, "NOT_FOUND");
    return updated;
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
  ): Promise<AdminSafetyIncidentDto> {
    const updated = await this.repository.updateAdminIncident(
      incidentId,
      adminUserId,
      patch,
      this.nowFn(),
    );
    if (!updated) throw new AppError("Safety incident not found.", 404, "NOT_FOUND");
    return updated;
  }

  public async reviewSafetyRefund(
    incidentId: string,
    adminUserId: string,
    input: {
      decision: "APPROVED_FULL" | "APPROVED_PARTIAL" | "DENIED";
      refundAmountPaise?: number;
      notes: string;
    },
  ): Promise<AdminSafetyIncidentDto> {
    const existing = await this.repository.getIncidentById(incidentId);
    if (!existing) throw new AppError("Safety incident not found.", 404, "NOT_FOUND");

    if (
      (input.decision === "APPROVED_FULL" || input.decision === "APPROVED_PARTIAL") &&
      existing.rideBookingId &&
      this.deps.paymentsService
    ) {
      const recon = await this.deps.paymentsService.getAdminReconciliation();
      const targetPayment = recon.payments.find(
        (p) =>
          p.rideBookingId === existing.rideBookingId &&
          (p.status === "CAPTURED" || p.status === "PARTIALLY_REFUNDED"),
      );
      if (targetPayment) {
        const netRemaining = targetPayment.amountPaise - targetPayment.refundedAmountPaise;
        const amountPaise =
          input.decision === "APPROVED_FULL"
            ? netRemaining
            : Math.min(netRemaining, input.refundAmountPaise ?? netRemaining);
        if (amountPaise > 0) {
          await this.deps.paymentsService.initiateRefund({
            paymentId: targetPayment.id,
            initiatedByUserId: adminUserId,
            amountPaise,
            reason: `AeroShield safety refund review (${incidentId}): ${input.notes}`,
            idempotencyKey: `aeroshield_refund_${incidentId}_${amountPaise}`,
          });
        }
      }
    }

    const updated = await this.repository.updateSafetyRefundReview(
      incidentId,
      input.decision,
      input.notes,
    );
    return updated!;
  }
}
