import crypto from "node:crypto";
import {
  maskPersonName,
  maskPhoneNumber,
  MUMBAI_AIRPORT,
  type AdminSafetyOverviewDto,
  type AuthUserDto,
  type LiveRideTrackingDto,
  type PublicSharedTripDto,
  type RideFeedbackDto,
  type SafetyIncidentCategory,
  type SafetySosAlertDto,
  type TripShareLinkDto,
} from "@aeropool/shared";
import type { RealtimeHub } from "../../realtime/socket.js";
import { AppError } from "../../shared/errors/app-error.js";
import { haversineMeters } from "../driver/dispatch.repository.js";
import type { NotificationsService } from "../notifications/notifications.service.js";
import type { RideTrackingContext, SafetyRepository } from "./safety.repository.js";

const ACTIVE_TRACKING_STATUSES: ReadonlySet<string> = new Set([
  "DRIVER_ASSIGNED",
  "PICKUP",
  "IN_PROGRESS",
]);

const BACKGROUND_GPS_NOTICE =
  "Live location updates run while this browser tab is active and GPS consent is granted. Mobile browsers may pause GPS when locked or backgrounded.";

function hashShareToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken.trim()).digest("hex");
}

function estimateEtaMinutes(
  fromLat: number,
  fromLng: number,
  ctx: RideTrackingContext,
): number | null {
  if (ctx.status === "DRIVER_ASSIGNED" || ctx.status === "PICKUP") {
    const terminal =
      MUMBAI_AIRPORT.terminals.find((t) => t.code === ctx.pickupTerminal) ??
      MUMBAI_AIRPORT.terminals[0]!;
    const dist = haversineMeters(fromLat, fromLng, terminal.latitude, terminal.longitude);
    return Math.max(1, Math.round((dist / 1000 / 24) * 60));
  }
  if (ctx.status === "IN_PROGRESS") {
    const nextStop = ctx.members.find((m) => !m.droppedOffAt);
    if (!nextStop) return 0;
    const dist = haversineMeters(
      fromLat,
      fromLng,
      nextStop.destinationLatitude,
      nextStop.destinationLongitude,
    );
    return Math.max(1, Math.round((dist / 1000 / 26) * 60));
  }
  return null;
}

export class SafetyTrackingService {
  constructor(
    private readonly repository: SafetyRepository,
    private readonly realtimeHub: RealtimeHub,
    private readonly notificationsService: NotificationsService,
    private readonly staleThresholdSeconds = 45,
    private readonly nowFn: () => Date = () => new Date(),
  ) {}

  private isParticipant(user: AuthUserDto, ctx: RideTrackingContext): boolean {
    if (user.role === "ADMIN") return true;
    if (ctx.driver && ctx.driver.userId === user.id) return true;
    return ctx.members.some((m) => m.userId === user.id);
  }

  private buildTrackingDto(
    ctx: RideTrackingContext,
    viewerUserId: string,
    now: Date,
  ): LiveRideTrackingDto {
    const isRideActive = ACTIVE_TRACKING_STATUSES.has(ctx.status);
    const loc = ctx.liveLocation;
    const trackingActive = Boolean(isRideActive && loc?.trackingActive && loc?.driverConsentGranted);
    const gpsAgeSeconds = loc
      ? Math.max(0, Math.round((now.getTime() - loc.lastPingAt.getTime()) / 1000))
      : null;
    const isGpsStale = Boolean(
      isRideActive && (gpsAgeSeconds === null || gpsAgeSeconds > this.staleThresholdSeconds),
    );

    return {
      bookingId: ctx.bookingId,
      bookingStatus: ctx.status,
      airportCode: "BOM",
      pickupTerminal: ctx.pickupTerminal,
      vehicleCategory: ctx.vehicleCategory,
      vehicleLabel: ctx.vehicleLabel,
      vehicleMakeModel: ctx.driver?.vehicleMakeModel ?? null,
      vehiclePlateNumber: ctx.driver?.vehiclePlateNumber ?? null,
      driverVerified: Boolean(ctx.driver?.verified),
      driverDisplayName: ctx.driver ? maskPersonName(ctx.driver.fullName) : null,
      driverPhoneMasked: ctx.driver ? maskPhoneNumber(ctx.driver.phone) : null,
      trackingActive,
      driverConsentGranted: Boolean(loc?.driverConsentGranted),
      gpsAgeSeconds,
      isGpsStale,
      staleThresholdSeconds: this.staleThresholdSeconds,
      estimatedEtaMinutes: trackingActive ? loc?.estimatedEtaMinutes ?? null : null,
      // Stop exposing live coordinates after trip completion/cancellation.
      lastLocation:
        trackingActive && loc
          ? {
              latitude: loc.latitude,
              longitude: loc.longitude,
              heading: loc.heading,
              speedKmh: loc.speedKmh,
              accuracyMeters: loc.accuracyMeters,
              estimatedEtaMinutes: loc.estimatedEtaMinutes,
              lastPingAt: loc.lastPingAt.toISOString(),
            }
          : null,
      passengers: ctx.members.map((m) => ({
        dropOffOrder: m.dropOffOrder,
        displayName: maskPersonName(m.fullName),
        generalArea: m.generalArea,
        verificationStatus: m.verificationStatus,
        memberStatus: m.memberStatus,
        boardedAt: m.boardedAt ? m.boardedAt.toISOString() : null,
        droppedOffAt: m.droppedOffAt ? m.droppedOffAt.toISOString() : null,
        isCurrentUser: m.userId === viewerUserId,
      })),
      backgroundGpsNotice: BACKGROUND_GPS_NOTICE,
      stoppedAt: loc?.stoppedAt ? loc.stoppedAt.toISOString() : null,
    };
  }

  public async getLiveTrackingSnapshot(
    user: AuthUserDto,
    bookingId: string,
  ): Promise<LiveRideTrackingDto> {
    const ctx = await this.repository.getRideTrackingContext(bookingId);
    if (!ctx) {
      throw new AppError("Ride booking not found.", 404, "BOOKING_NOT_FOUND");
    }
    if (!this.isParticipant(user, ctx)) {
      throw new AppError(
        "Live tracking is restricted to authorized active-trip participants.",
        403,
        "FORBIDDEN",
      );
    }
    return this.buildTrackingDto(ctx, user.id, this.nowFn());
  }

  public async recordDriverLocation(
    user: AuthUserDto,
    bookingId: string,
    input: {
      latitude: number;
      longitude: number;
      heading?: number;
      speedKmh?: number;
      accuracyMeters?: number;
      consentGranted: true;
    },
  ): Promise<LiveRideTrackingDto> {
    const ctx = await this.repository.getRideTrackingContext(bookingId);
    if (!ctx) {
      throw new AppError("Ride booking not found.", 404, "BOOKING_NOT_FOUND");
    }
    if (!ctx.driver || ctx.driver.userId !== user.id) {
      throw new AppError(
        "Only the assigned driver may share live GPS for this ride.",
        403,
        "FORBIDDEN",
      );
    }
    if (!ACTIVE_TRACKING_STATUSES.has(ctx.status)) {
      throw new AppError(
        `Live GPS tracking has stopped because ride status is ${ctx.status}.`,
        409,
        "TRACKING_STOPPED",
      );
    }

    const now = this.nowFn();
    const eta = estimateEtaMinutes(input.latitude, input.longitude, ctx);
    const updatedLoc = await this.repository.upsertDriverLiveLocation({
      rideBookingId: bookingId,
      driverProfileId: ctx.driver.driverProfileId,
      latitude: input.latitude,
      longitude: input.longitude,
      heading: input.heading ?? null,
      speedKmh: input.speedKmh ?? null,
      accuracyMeters: input.accuracyMeters ?? null,
      estimatedEtaMinutes: eta,
      now,
    });

    const snapshot = this.buildTrackingDto({ ...ctx, liveLocation: updatedLoc }, user.id, now);
    this.realtimeHub.emitRideLocation(bookingId, snapshot);
    if (this.onLocationRecordedHook) {
      await this.onLocationRecordedHook(bookingId, {
        latitude: input.latitude,
        longitude: input.longitude,
        accuracyMeters: input.accuracyMeters ?? null,
        speedKmh: input.speedKmh ?? null,
      }).catch(() => undefined);
    }
    return snapshot;
  }

  public async stopTrackingForRide(bookingId: string, reason: string): Promise<void> {
    await this.repository.stopRideTracking(bookingId, this.nowFn());
    this.realtimeHub.emitTrackingStopped(bookingId, reason);
  }

  private onLocationRecordedHook?: (
    bookingId: string,
    ping: { latitude: number; longitude: number; accuracyMeters?: number | null; speedKmh?: number | null },
    totalDurationSeconds?: number,
  ) => Promise<unknown>;

  public setLocationRecordedHook(
    hook: (
      bookingId: string,
      ping: { latitude: number; longitude: number; accuracyMeters?: number | null; speedKmh?: number | null },
      totalDurationSeconds?: number,
    ) => Promise<unknown>,
  ): void {
    this.onLocationRecordedHook = hook;
  }

  public async getParticipantUserIds(bookingId: string): Promise<string[]> {
    const ctx = await this.repository.getRideTrackingContext(bookingId);
    if (!ctx) return [];
    const ids = ctx.members.map((m) => m.userId);
    if (ctx.driver?.userId) ids.push(ctx.driver.userId);
    return [...new Set(ids.filter(Boolean))];
  }

  public async createTripShareLink(
    user: AuthUserDto,
    bookingId: string,
    input: { expiresInMinutes: number; recipientLabel?: string },
  ): Promise<TripShareLinkDto> {
    const ctx = await this.repository.getRideTrackingContext(bookingId);
    if (!ctx) throw new AppError("Ride booking not found.", 404, "BOOKING_NOT_FOUND");
    if (!this.isParticipant(user, ctx)) {
      throw new AppError("Only trip participants can create share links.", 403, "FORBIDDEN");
    }

    const rawToken = crypto.randomBytes(24).toString("base64url");
    const expiresAt = new Date(this.nowFn().getTime() + input.expiresInMinutes * 60_000);
    const saved = await this.repository.createShareLink({
      rideBookingId: bookingId,
      createdByUserId: user.id,
      tokenHash: hashShareToken(rawToken),
      recipientLabel: input.recipientLabel ?? null,
      expiresAt,
    });

    return {
      id: saved.id,
      rideBookingId: saved.rideBookingId,
      recipientLabel: saved.recipientLabel,
      expiresAt: saved.expiresAt.toISOString(),
      revokedAt: null,
      createdAt: saved.createdAt.toISOString(),
      shareUrl: `/track/${rawToken}`,
    };
  }

  public async listShareLinks(user: AuthUserDto, bookingId: string): Promise<TripShareLinkDto[]> {
    const ctx = await this.repository.getRideTrackingContext(bookingId);
    if (!ctx) throw new AppError("Ride booking not found.", 404, "BOOKING_NOT_FOUND");
    if (!this.isParticipant(user, ctx)) {
      throw new AppError("Forbidden.", 403, "FORBIDDEN");
    }
    return this.repository.listShareLinksForBooking(bookingId);
  }

  public async revokeShareLink(user: AuthUserDto, linkId: string): Promise<TripShareLinkDto> {
    const existing = await this.repository.findShareLinkById(linkId);
    if (!existing) throw new AppError("Share link not found.", 404, "SHARE_LINK_NOT_FOUND");
    if (user.role !== "ADMIN" && existing.createdByUserId !== user.id) {
      throw new AppError("Only the creator or an admin can revoke this link.", 403, "FORBIDDEN");
    }
    const revoked = await this.repository.revokeShareLink(linkId, this.nowFn());
    if (!revoked) throw new AppError("Share link not found.", 404, "SHARE_LINK_NOT_FOUND");
    return revoked;
  }

  public async getPublicSharedTrip(rawToken: string): Promise<PublicSharedTripDto> {
    const link = await this.repository.findShareLinkByTokenHash(hashShareToken(rawToken));
    if (!link) {
      throw new AppError("Trip share link not found.", 404, "SHARE_LINK_NOT_FOUND");
    }
    if (link.revokedAt) {
      throw new AppError("Trip share link has been revoked.", 410, "SHARE_LINK_REVOKED");
    }
    const now = this.nowFn();
    if (link.expiresAt <= now) {
      throw new AppError("Trip share link has expired.", 410, "SHARE_LINK_EXPIRED");
    }

    const ctx = await this.repository.getRideTrackingContext(link.rideBookingId);
    if (!ctx) {
      throw new AppError("Ride booking no longer exists.", 404, "BOOKING_NOT_FOUND");
    }

    const isRideActive = ACTIVE_TRACKING_STATUSES.has(ctx.status);
    const loc = ctx.liveLocation;
    const scopedPassengerId = link.passengerProfileId ?? null;
    const scopedMember = scopedPassengerId
      ? ctx.members.find((m) => m.passengerProfileId === scopedPassengerId)
      : null;
    const passengerJourneyEnded = Boolean(scopedMember?.droppedOffAt);
    const trackingActive = Boolean(
      isRideActive &&
        !passengerJourneyEnded &&
        loc?.trackingActive &&
        loc?.driverConsentGranted,
    );
    const gpsAgeSeconds = loc
      ? Math.max(0, Math.round((now.getTime() - loc.lastPingAt.getTime()) / 1000))
      : null;
    const dropOffAreas =
      link.shareOwnAreaOnly && scopedMember
        ? [scopedMember.generalArea]
        : [...new Set(ctx.members.map((m) => m.generalArea))];

    return {
      bookingId: ctx.bookingId,
      bookingStatus: ctx.status,
      airportCode: "BOM",
      pickupTerminal: ctx.pickupTerminal,
      vehicleLabel: ctx.vehicleLabel,
      vehiclePlateNumber: ctx.driver?.vehiclePlateNumber ?? null,
      driverVerified: Boolean(ctx.driver?.verified),
      driverDisplayName: ctx.driver ? maskPersonName(ctx.driver.fullName) : null,
      trackingActive,
      gpsAgeSeconds,
      isGpsStale: Boolean(
        isRideActive &&
          !passengerJourneyEnded &&
          (gpsAgeSeconds === null || gpsAgeSeconds > this.staleThresholdSeconds),
      ),
      estimatedEtaMinutes: trackingActive ? loc?.estimatedEtaMinutes ?? null : null,
      lastLocation:
        trackingActive && loc
          ? {
              latitude: loc.latitude,
              longitude: loc.longitude,
              heading: loc.heading,
              speedKmh: loc.speedKmh,
              accuracyMeters: loc.accuracyMeters,
              estimatedEtaMinutes: loc.estimatedEtaMinutes,
              lastPingAt: loc.lastPingAt.toISOString(),
            }
          : null,
      dropOffAreas,
      passengerJourneyEnded,
      expiresAt: link.expiresAt.toISOString(),
    };
  }

  public async triggerSosAlert(
    user: AuthUserDto,
    input: {
      rideBookingId?: string;
      latitude?: number;
      longitude?: number;
      notes: string;
      trustedContactShared: boolean;
    },
  ): Promise<SafetySosAlertDto> {
    const alert = await this.repository.createSosAlert({
      rideBookingId: input.rideBookingId ?? null,
      reporterUserId: user.id,
      reporterRole: user.role,
      latitude: input.latitude ?? null,
      longitude: input.longitude ?? null,
      notes: input.notes,
      trustedContactShared: input.trustedContactShared,
    });

    const adminIds = await this.repository.listAdminUserIds();
    await this.notificationsService.notifyUsers({
      userIds: adminIds,
      rideBookingId: input.rideBookingId ?? null,
      eventType: "SOS_ALERT",
      title: `SOS Alert Raised (${user.role})`,
      body: input.notes.slice(0, 140),
    });

    return alert;
  }

  public async updateSosAlertStatus(
    alertId: string,
    status: "ACKNOWLEDGED" | "RESOLVED",
    adminUserId: string,
  ): Promise<SafetySosAlertDto> {
    const updated = await this.repository.updateSosAlertStatus(
      alertId,
      status,
      adminUserId,
      this.nowFn(),
    );
    if (!updated) throw new AppError("SOS alert not found.", 404, "NOT_FOUND");
    return updated;
  }

  public async getAdminSafetyOverview(): Promise<AdminSafetyOverviewDto> {
    return this.repository.listAdminSafetyOverview();
  }

  public async submitRideFeedback(
    user: AuthUserDto,
    bookingId: string,
    input: {
      targetUserId?: string;
      rating: number;
      safetyCategory: SafetyIncidentCategory;
      comment?: string;
    },
  ): Promise<RideFeedbackDto> {
    const ctx = await this.repository.getRideTrackingContext(bookingId);
    if (!ctx) throw new AppError("Ride booking not found.", 404, "BOOKING_NOT_FOUND");
    if (!this.isParticipant(user, ctx)) {
      throw new AppError("Only ride participants may submit feedback.", 403, "FORBIDDEN");
    }
    if (ctx.status !== "COMPLETED" && ctx.status !== "CANCELLED") {
      throw new AppError(
        "Feedback can be submitted once the ride is COMPLETED or CANCELLED.",
        409,
        "INVALID_STATE_TRANSITION",
      );
    }

    const defaultTarget =
      user.role === "PASSENGER"
        ? ctx.driver?.userId
        : ctx.members.find((m) => m.userId !== user.id)?.userId;
    const targetUserId = input.targetUserId ?? defaultTarget;
    if (!targetUserId || targetUserId === user.id) {
      throw new AppError("A valid counter-party user is required for feedback.", 400, "VALIDATION_ERROR");
    }

    return this.repository.upsertRideFeedback({
      rideBookingId: bookingId,
      raterUserId: user.id,
      targetUserId,
      rating: input.rating,
      safetyCategory: input.safetyCategory,
      comment: input.comment ?? null,
    });
  }

  public async listRideFeedback(user: AuthUserDto, bookingId: string): Promise<RideFeedbackDto[]> {
    const ctx = await this.repository.getRideTrackingContext(bookingId);
    if (!ctx) throw new AppError("Ride booking not found.", 404, "BOOKING_NOT_FOUND");
    if (!this.isParticipant(user, ctx)) {
      throw new AppError("Forbidden.", 403, "FORBIDDEN");
    }
    return this.repository.listFeedbackForBooking(bookingId);
  }
}
