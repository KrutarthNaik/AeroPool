import crypto from "node:crypto";
import {
  RegisterPushTokenSchema,
  type NotificationEventType,
  type NotificationLogDto,
} from "@aeropool/shared";
import type { PrismaClient } from "@prisma/client";
import { Router } from "express";
import type { AppEnv } from "../../config/env.js";
import type { RealtimeHub } from "../../realtime/socket.js";
import { AppError } from "../../shared/errors/app-error.js";
import { createAuthMiddleware } from "../../shared/middleware/auth.middleware.js";
import { parseBody } from "../../shared/utils/validate.js";
import type { AuthRepository } from "../auth/auth.repository.js";
import type { AuthIdentityResolver } from "../auth/clerk-verifier.js";

export interface PushDeliveryResult {
  delivered: boolean;
  status: "SENT" | "SKIPPED_MOCK" | "NO_TOKENS" | "DELIVERY_FAILED";
}

export interface PushProvider {
  readonly mode: "mock" | "live";
  readonly providerName: "MOCK" | "FCM" | "ONESIGNAL";
  sendToTokens(params: {
    tokens: string[];
    title: string;
    body: string;
    data?: Record<string, string>;
  }): Promise<PushDeliveryResult>;
}

/**
 * Honest mock push provider — never fabricates live push delivery.
 */
export class MockPushProvider implements PushProvider {
  public readonly mode = "mock" as const;
  public readonly providerName = "MOCK" as const;
  public async sendToTokens(): Promise<PushDeliveryResult> {
    return { delivered: false, status: "SKIPPED_MOCK" };
  }
}

/**
 * Firebase Cloud Messaging HTTP v1 REST push provider.
 */
export class FcmRestPushProvider implements PushProvider {
  public readonly mode = "live" as const;
  public readonly providerName = "FCM" as const;
  private readonly fetchImpl: typeof fetch;

  constructor(
    private readonly projectId: string,
    private readonly accessToken: string,
    fetchImpl?: typeof fetch,
  ) {
    this.fetchImpl = fetchImpl ?? fetch;
  }

  public async sendToTokens(params: {
    tokens: string[];
    title: string;
    body: string;
    data?: Record<string, string>;
  }): Promise<PushDeliveryResult> {
    if (params.tokens.length === 0) {
      return { delivered: false, status: "NO_TOKENS" };
    }
    try {
      let anySent = false;
      for (const token of params.tokens) {
        const res = await this.fetchImpl(
          `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(this.projectId)}/messages:send`,
          {
            method: "POST",
            headers: {
              Authorization: `Bearer ${this.accessToken}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              message: {
                token,
                notification: { title: params.title, body: params.body },
                data: params.data ?? {},
              },
            }),
            signal: AbortSignal.timeout(8_000),
          },
        );
        if (res.ok) anySent = true;
      }
      return anySent
        ? { delivered: true, status: "SENT" }
        : { delivered: false, status: "DELIVERY_FAILED" };
    } catch {
      return { delivered: false, status: "DELIVERY_FAILED" };
    }
  }
}

/**
 * OneSignal REST push provider (fallback when ONESIGNAL_* is configured instead of FCM).
 */
export class OneSignalPushProvider implements PushProvider {
  public readonly mode = "live" as const;
  public readonly providerName = "ONESIGNAL" as const;
  private readonly fetchImpl: typeof fetch;

  constructor(
    private readonly appId: string,
    private readonly restApiKey: string,
    fetchImpl?: typeof fetch,
  ) {
    this.fetchImpl = fetchImpl ?? fetch;
  }

  public async sendToTokens(params: {
    tokens: string[];
    title: string;
    body: string;
    data?: Record<string, string>;
  }): Promise<PushDeliveryResult> {
    if (params.tokens.length === 0) {
      return { delivered: false, status: "NO_TOKENS" };
    }
    try {
      const res = await this.fetchImpl("https://onesignal.com/api/v1/notifications", {
        method: "POST",
        headers: {
          Authorization: `Basic ${this.restApiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          app_id: this.appId,
          include_subscription_ids: params.tokens,
          headings: { en: params.title },
          contents: { en: params.body },
          data: params.data ?? {},
        }),
        signal: AbortSignal.timeout(8_000),
      });
      return res.ok
        ? { delivered: true, status: "SENT" }
        : { delivered: false, status: "DELIVERY_FAILED" };
    } catch {
      return { delivered: false, status: "DELIVERY_FAILED" };
    }
  }
}

export function createPushProvider(env: AppEnv): PushProvider {
  if (env.NOTIFICATIONS_PROVIDER_MODE !== "live") {
    return new MockPushProvider();
  }
  if (env.FCM_PROJECT_ID && env.FCM_ACCESS_TOKEN) {
    return new FcmRestPushProvider(env.FCM_PROJECT_ID, env.FCM_ACCESS_TOKEN);
  }
  if (env.ONESIGNAL_APP_ID && env.ONESIGNAL_REST_API_KEY) {
    return new OneSignalPushProvider(env.ONESIGNAL_APP_ID, env.ONESIGNAL_REST_API_KEY);
  }
  return new MockPushProvider();
}

export interface NotificationsRepository {
  registerToken(input: {
    userId: string;
    provider: "FCM" | "ONESIGNAL";
    token: string;
    platform: "WEB" | "ANDROID" | "IOS";
  }): Promise<{ id: string; provider: string; platform: string }>;
  revokeToken(userId: string, tokenId: string): Promise<void>;
  listActiveTokensForUser(userId: string): Promise<string[]>;
  createLog(input: {
    userId: string;
    rideBookingId?: string | null;
    eventType: NotificationEventType;
    title: string;
    body: string;
    providerMode: string;
    deliveryStatus: string;
  }): Promise<NotificationLogDto>;
  listLogsForUser(userId: string, limit?: number): Promise<NotificationLogDto[]>;
}

function mapLogDto(row: {
  id: string;
  rideBookingId: string | null;
  eventType: string;
  title: string;
  body: string;
  providerMode: string;
  deliveryStatus: string;
  createdAt: Date;
}): NotificationLogDto {
  return {
    id: row.id,
    rideBookingId: row.rideBookingId,
    eventType: row.eventType as NotificationEventType,
    title: row.title,
    body: row.body,
    providerMode: row.providerMode,
    deliveryStatus: row.deliveryStatus,
    createdAt: row.createdAt.toISOString(),
  };
}

export class PrismaNotificationsRepository implements NotificationsRepository {
  constructor(private readonly prisma: PrismaClient) {}

  public async registerToken(input: {
    userId: string;
    provider: "FCM" | "ONESIGNAL";
    token: string;
    platform: "WEB" | "ANDROID" | "IOS";
  }): Promise<{ id: string; provider: string; platform: string }> {
    const row = await this.prisma.notificationDeviceToken.upsert({
      where: { token: input.token },
      create: {
        userId: input.userId,
        provider: input.provider,
        token: input.token,
        platform: input.platform,
        revokedAt: null,
      },
      update: {
        userId: input.userId,
        provider: input.provider,
        platform: input.platform,
        revokedAt: null,
      },
    });
    return { id: row.id, provider: row.provider, platform: row.platform };
  }

  public async revokeToken(userId: string, tokenId: string): Promise<void> {
    await this.prisma.notificationDeviceToken.updateMany({
      where: { id: tokenId, userId },
      data: { revokedAt: new Date() },
    });
  }

  public async listActiveTokensForUser(userId: string): Promise<string[]> {
    const rows = await this.prisma.notificationDeviceToken.findMany({
      where: { userId, revokedAt: null },
      select: { token: true },
    });
    return rows.map((r) => r.token);
  }

  public async createLog(input: {
    userId: string;
    rideBookingId?: string | null;
    eventType: NotificationEventType;
    title: string;
    body: string;
    providerMode: string;
    deliveryStatus: string;
  }): Promise<NotificationLogDto> {
    const row = await this.prisma.notificationLog.create({
      data: {
        userId: input.userId,
        rideBookingId: input.rideBookingId ?? null,
        eventType: input.eventType,
        title: input.title,
        body: input.body,
        providerMode: input.providerMode,
        deliveryStatus: input.deliveryStatus,
      },
    });
    return mapLogDto(row);
  }

  public async listLogsForUser(userId: string, limit = 25): Promise<NotificationLogDto[]> {
    const rows = await this.prisma.notificationLog.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
      take: limit,
    });
    return rows.map(mapLogDto);
  }
}

export class InMemoryNotificationsRepository implements NotificationsRepository {
  public readonly tokens = new Map<
    string,
    { id: string; userId: string; provider: string; token: string; platform: string; revokedAt: Date | null }
  >();
  public readonly logs: Array<NotificationLogDto & { userId: string }> = [];

  public async registerToken(input: {
    userId: string;
    provider: "FCM" | "ONESIGNAL";
    token: string;
    platform: "WEB" | "ANDROID" | "IOS";
  }): Promise<{ id: string; provider: string; platform: string }> {
    const existing = [...this.tokens.values()].find((t) => t.token === input.token);
    if (existing) {
      existing.userId = input.userId;
      existing.provider = input.provider;
      existing.platform = input.platform;
      existing.revokedAt = null;
      return { id: existing.id, provider: existing.provider, platform: existing.platform };
    }
    const id = crypto.randomUUID();
    this.tokens.set(id, { id, ...input, revokedAt: null });
    return { id, provider: input.provider, platform: input.platform };
  }

  public async revokeToken(userId: string, tokenId: string): Promise<void> {
    const existing = this.tokens.get(tokenId);
    if (existing && existing.userId === userId) existing.revokedAt = new Date();
  }

  public async listActiveTokensForUser(userId: string): Promise<string[]> {
    return [...this.tokens.values()]
      .filter((t) => t.userId === userId && !t.revokedAt)
      .map((t) => t.token);
  }

  public async createLog(input: {
    userId: string;
    rideBookingId?: string | null;
    eventType: NotificationEventType;
    title: string;
    body: string;
    providerMode: string;
    deliveryStatus: string;
  }): Promise<NotificationLogDto> {
    const dto: NotificationLogDto = {
      id: crypto.randomUUID(),
      rideBookingId: input.rideBookingId ?? null,
      eventType: input.eventType,
      title: input.title,
      body: input.body,
      providerMode: input.providerMode,
      deliveryStatus: input.deliveryStatus,
      createdAt: new Date().toISOString(),
    };
    this.logs.unshift({ ...dto, userId: input.userId });
    return dto;
  }

  public async listLogsForUser(userId: string, limit = 25): Promise<NotificationLogDto[]> {
    return this.logs
      .filter((l) => l.userId === userId)
      .slice(0, limit)
      .map(({ userId: _uid, ...rest }) => rest);
  }
}

export class NotificationsService {
  constructor(
    private readonly repository: NotificationsRepository,
    private readonly pushProvider: PushProvider,
    private readonly realtimeHub: RealtimeHub,
  ) {}

  public async notifyUsers(params: {
    userIds: string[];
    rideBookingId?: string | null;
    eventType: NotificationEventType;
    title: string;
    body: string;
  }): Promise<NotificationLogDto[]> {
    const uniqueUserIds = [...new Set(params.userIds.filter(Boolean))];
    const created: NotificationLogDto[] = [];

    for (const userId of uniqueUserIds) {
      let deliveryStatus = "SKIPPED_MOCK";
      try {
        if (this.pushProvider.mode === "live") {
          const tokens = await this.repository.listActiveTokensForUser(userId);
          const result = await this.pushProvider.sendToTokens({
            tokens,
            title: params.title,
            body: params.body,
            data: {
              eventType: params.eventType,
              ...(params.rideBookingId ? { rideBookingId: params.rideBookingId } : {}),
            },
          });
          deliveryStatus = result.status;
        }
      } catch {
        deliveryStatus = "DELIVERY_FAILED";
      }

      const log = await this.repository.createLog({
        userId,
        rideBookingId: params.rideBookingId ?? null,
        eventType: params.eventType,
        title: params.title,
        body: params.body,
        providerMode: this.pushProvider.mode,
        deliveryStatus,
      });
      this.realtimeHub.emitUserNotification(userId, log);
      created.push(log);
    }

    return created;
  }

  public registerDevice(
    userId: string,
    input: { provider: "FCM" | "ONESIGNAL"; token: string; platform: "WEB" | "ANDROID" | "IOS" },
  ) {
    return this.repository.registerToken({ userId, ...input });
  }

  public revokeDevice(userId: string, tokenId: string) {
    return this.repository.revokeToken(userId, tokenId);
  }

  public listMyNotifications(userId: string) {
    return this.repository.listLogsForUser(userId, 30);
  }
}

export function createNotificationsRouter(
  authRepository: AuthRepository,
  resolver: AuthIdentityResolver,
  notificationsService: NotificationsService,
): Router {
  const router = Router();
  const { requireAuth } = createAuthMiddleware(authRepository, resolver);
  router.use(requireAuth);

  router.get("/my", async (req, res, next) => {
    try {
      const notifications = await notificationsService.listMyNotifications(req.aeroAuth!.user.id);
      res.status(200).json({ success: true, notifications });
    } catch (error) {
      next(error);
    }
  });

  router.post("/devices", async (req, res, next) => {
    try {
      const body = parseBody(RegisterPushTokenSchema, req.body);
      const device = await notificationsService.registerDevice(req.aeroAuth!.user.id, body);
      res.status(201).json({ success: true, device });
    } catch (error) {
      next(error);
    }
  });

  router.delete("/devices/:tokenId", async (req, res, next) => {
    try {
      const tokenId = req.params.tokenId;
      if (typeof tokenId !== "string" || !tokenId) {
        throw new AppError("Token ID is required.", 400, "VALIDATION_ERROR");
      }
      await notificationsService.revokeDevice(req.aeroAuth!.user.id, tokenId);
      res.status(200).json({ success: true });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
