import type { Server as HttpServer } from "node:http";
import {
  DriverLocationPingSchema,
  type AuthUserDto,
  type LiveRideTrackingDto,
  type NotificationLogDto,
  type PublicSharedTripDto,
  type SafetyAnomalyAlertDto,
  type SafetyCheckInDto,
} from "@aeropool/shared";
import type { Request } from "express";
import { Server as SocketIOServer } from "socket.io";
import type { AuthRepository } from "../modules/auth/auth.repository.js";
import type { AuthIdentityResolver } from "../modules/auth/supabase-verifier.js";

export interface SocketSafetyBridge {
  getLiveTrackingSnapshot(user: AuthUserDto, bookingId: string): Promise<LiveRideTrackingDto>;
  recordDriverLocation(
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
  ): Promise<LiveRideTrackingDto>;
  getPublicSharedTrip(rawToken: string): Promise<PublicSharedTripDto>;
}

export interface SocketServerDeps {
  corsOrigins: string[];
  authRepository: AuthRepository;
  identityResolver: AuthIdentityResolver;
  safetyService: SocketSafetyBridge;
}

/**
 * In-process Socket.IO hub supporting authenticated ride tracking rooms,
 * consent-based driver GPS broadcasts, public time-limited share rooms,
 * user notification pushes, and safe reconnect resync.
 */
export class RealtimeHub {
  private io: SocketIOServer | null = null;

  public attach(httpServer: HttpServer, deps: SocketServerDeps): SocketIOServer {
    const io = new SocketIOServer(httpServer, {
      cors: {
        origin: deps.corsOrigins,
        credentials: true,
      },
    });

    io.use(async (socket, next) => {
      try {
        const authPayload = socket.handshake.auth as {
          token?: string;
          shareToken?: string;
        };
        const bearerHeader =
          typeof socket.handshake.headers.authorization === "string"
            ? socket.handshake.headers.authorization
            : authPayload.token
              ? `Bearer ${authPayload.token}`
              : undefined;

        if (bearerHeader) {
          const fakeReq = {
            headers: { authorization: bearerHeader },
          } as Request;
          const identity = await deps.identityResolver.resolveRequestIdentity(fakeReq);
          if (!identity) {
            next(new Error("UNAUTHORIZED"));
            return;
          }
          const user = await deps.authRepository.findUserBySupabaseUserId(identity.supabaseUserId);
          if (!user || !user.isActive) {
            next(new Error("UNAUTHORIZED"));
            return;
          }
          socket.data.user = user;
          socket.data.shareOnly = false;
          next();
          return;
        }

        if (typeof authPayload.shareToken === "string" && authPayload.shareToken.trim()) {
          // Validate share token up-front so expired/revoked links cannot establish anonymous rooms.
          await deps.safetyService.getPublicSharedTrip(authPayload.shareToken.trim());
          socket.data.shareToken = authPayload.shareToken.trim();
          socket.data.shareOnly = true;
          next();
          return;
        }

        next(new Error("UNAUTHORIZED"));
      } catch (err) {
        const code =
          typeof err === "object" && err && "code" in err
            ? String((err as { code?: unknown }).code ?? "UNAUTHORIZED")
            : "UNAUTHORIZED";
        next(new Error(code));
      }
    });

    io.on("connection", (socket) => {
      const user = socket.data.user as AuthUserDto | undefined;
      if (user) {
        void socket.join(`user:${user.id}`);
      }

      socket.emit("system:connected", {
        service: "aeropool-realtime",
        status: "connected",
        mode: socket.data.shareOnly ? "share" : "authenticated",
      });

      socket.on(
        "ride:join",
        async (
          payload: { bookingId?: string },
          ack?: (resp: { ok: boolean; code?: string; message?: string; snapshot?: LiveRideTrackingDto }) => void,
        ) => {
          if (!user || !payload?.bookingId) {
            ack?.({ ok: false, code: "FORBIDDEN", message: "Unauthorized ride room access." });
            return;
          }
          try {
            const snapshot = await deps.safetyService.getLiveTrackingSnapshot(
              user,
              payload.bookingId,
            );
            await socket.join(`ride:${payload.bookingId}`);
            ack?.({ ok: true, snapshot });
          } catch (err) {
            const code =
              typeof err === "object" && err && "code" in err
                ? String((err as { code?: unknown }).code ?? "FORBIDDEN")
                : "FORBIDDEN";
            const message = err instanceof Error ? err.message : "Unauthorized ride access.";
            ack?.({ ok: false, code, message });
          }
        },
      );

      socket.on("ride:leave", (payload: { bookingId?: string }) => {
        if (payload?.bookingId) {
          void socket.leave(`ride:${payload.bookingId}`);
        }
      });

      socket.on(
        "driver:location:update",
        async (
          payload: {
            bookingId?: string;
            latitude?: number;
            longitude?: number;
            heading?: number;
            speedKmh?: number;
            accuracyMeters?: number;
            consentGranted?: boolean;
          },
          ack?: (resp: { ok: boolean; code?: string; message?: string; snapshot?: LiveRideTrackingDto }) => void,
        ) => {
          if (!user || user.role !== "DRIVER" || !payload?.bookingId) {
            ack?.({ ok: false, code: "FORBIDDEN", message: "Only assigned drivers may broadcast location." });
            return;
          }
          const parsed = DriverLocationPingSchema.safeParse({
            latitude: payload.latitude,
            longitude: payload.longitude,
            heading: payload.heading,
            speedKmh: payload.speedKmh,
            accuracyMeters: payload.accuracyMeters,
            consentGranted: payload.consentGranted,
          });
          if (!parsed.success) {
            ack?.({
              ok: false,
              code: "VALIDATION_ERROR",
              message: parsed.error.issues[0]?.message ?? "Invalid GPS ping payload.",
            });
            return;
          }
          try {
            const snapshot = await deps.safetyService.recordDriverLocation(
              user,
              payload.bookingId,
              parsed.data,
            );
            ack?.({ ok: true, snapshot });
          } catch (err) {
            const code =
              typeof err === "object" && err && "code" in err
                ? String((err as { code?: unknown }).code ?? "FORBIDDEN")
                : "FORBIDDEN";
            ack?.({ ok: false, code, message: err instanceof Error ? err.message : "GPS update rejected." });
          }
        },
      );

      socket.on(
        "share:join",
        async (
          payload: { token?: string },
          ack?: (resp: { ok: boolean; code?: string; message?: string; trip?: PublicSharedTripDto }) => void,
        ) => {
          const token = payload?.token?.trim() || (socket.data.shareToken as string | undefined);
          if (!token) {
            ack?.({ ok: false, code: "SHARE_LINK_INVALID", message: "Share token is required." });
            return;
          }
          try {
            const trip = await deps.safetyService.getPublicSharedTrip(token);
            await socket.join(`share:${trip.bookingId}`);
            ack?.({ ok: true, trip });
          } catch (err) {
            const code =
              typeof err === "object" && err && "code" in err
                ? String((err as { code?: unknown }).code ?? "SHARE_LINK_INVALID")
                : "SHARE_LINK_INVALID";
            ack?.({ ok: false, code, message: err instanceof Error ? err.message : "Share link unavailable." });
          }
        },
      );
    });

    this.io = io;
    return io;
  }

  public emitRideStatus(bookingId: string, payload: { bookingId: string; status: string; event: string; timestamp?: string }): void {
    const body = { ...payload, timestamp: payload.timestamp ?? new Date().toISOString() };
    this.io?.to(`ride:${bookingId}`).emit("ride:status", body);
    this.io?.to(`share:${bookingId}`).emit("ride:status", body);
  }

  public emitRideLocation(bookingId: string, snapshot: LiveRideTrackingDto): void {
    this.io?.to(`ride:${bookingId}`).emit("ride:location", snapshot);
    if (snapshot.trackingActive && snapshot.lastLocation) {
      this.io?.to(`share:${bookingId}`).emit("ride:location", {
        bookingId,
        trackingActive: snapshot.trackingActive,
        gpsAgeSeconds: snapshot.gpsAgeSeconds,
        isGpsStale: snapshot.isGpsStale,
        estimatedEtaMinutes: snapshot.estimatedEtaMinutes,
        lastLocation: snapshot.lastLocation,
      });
    }
  }

  public emitTrackingStopped(bookingId: string, reason: string): void {
    const payload = { bookingId, trackingActive: false, reason, stoppedAt: new Date().toISOString() };
    this.io?.to(`ride:${bookingId}`).emit("ride:tracking_stopped", payload);
    this.io?.to(`share:${bookingId}`).emit("ride:tracking_stopped", payload);
  }

  public emitUserNotification(userId: string, notification: NotificationLogDto): void {
    this.io?.to(`user:${userId}`).emit("notification:new", notification);
  }

  public emitSafetyAnomaly(bookingId: string, anomaly: SafetyAnomalyAlertDto): void {
    this.io?.to(`ride:${bookingId}`).emit("safety:anomaly", anomaly);
  }

  public emitCheckInPrompt(userId: string, checkIn: SafetyCheckInDto): void {
    this.io?.to(`user:${userId}`).emit("safety:checkin_prompt", checkIn);
  }
}

export function createSocketServer(
  httpServer: HttpServer,
  deps: SocketServerDeps,
  existingHub?: RealtimeHub,
): SocketIOServer {
  const hub = existingHub ?? new RealtimeHub();
  return hub.attach(httpServer, deps);
}
