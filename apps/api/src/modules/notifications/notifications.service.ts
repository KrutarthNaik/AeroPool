import crypto from "node:crypto";
import {
  RegisterPushTokenSchema,
  type NotificationEventType,
  type NotificationLogDto,
  type OneSignalIdentityDto,
} from "@aeropool/shared";
import type { PrismaClient } from "@prisma/client";
import { Router } from "express";
import type { AppEnv } from "../../config/env.js";
import type { RealtimeHub } from "../../realtime/socket.js";
import { AppError } from "../../shared/errors/app-error.js";
import { createAuthMiddleware } from "../../shared/middleware/auth.middleware.js";
import { parseBody } from "../../shared/utils/validate.js";
import type { AuthRepository } from "../auth/auth.repository.js";
import type { AuthIdentityResolver } from "../auth/supabase-verifier.js";

export type PushDeliveryStatus =
  | "SENT"
  | "SKIPPED_MOCK"
  | "SKIPPED_UNCONFIGURED"
  | "NO_TOKENS"
  | "NO_RECIPIENTS"
  | "DELIVERY_FAILED";

export interface PushDeliveryResult {
  delivered: boolean;
  status: PushDeliveryStatus;
  providerMessageId?: string;
}

export interface PushProvider {
  readonly mode: "mock" | "live";
  readonly providerName: "MOCK" | "FCM" | "ONESIGNAL";
  sendToTokens(params: {
    tokens: string[];
    title: string;
    body: string;
    data?: Record<string, string>;
    url?: string;
  }): Promise<PushDeliveryResult>;
  sendToExternalUsers?(params: {
    externalUserIds: string[];
    title: string;
    body: string;
    data?: Record<string, string>;
    url?: string;
    idempotencyKey?: string;
  }): Promise<PushDeliveryResult>;
}

export interface OneSignalClientConfig {
  appId: string | null;
  identityVerificationEnabled: boolean;
  jwtSecret: string | null;
}

function isRealSecret(value: string | undefined): value is string {
  const trimmed = value?.trim();
  if (!trimmed) return false;
  return !trimmed.includes("REPLACE_WITH") && !trimmed.includes("PASTE_YOUR");
}

function isUniqueConstraintError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: string }).code === "P2002"
  );
}

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input).toString("base64url");
}

/**
 * Derives a deterministic RFC 9562 UUID (version 5 layout from SHA-256)
 * so OneSignal REST idempotency_key reliably deduplicates retries.
 */
export function deriveUuidFromKey(seed: string): string {
  const hex = crypto.createHash("sha256").update(seed).digest("hex");
  const variant = ((parseInt(hex[16]!, 16) & 0x3) | 0x8).toString(16);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/**
 * Signs a short-lived HS256 Identity Verification JWT for OneSignal Web SDK v16+
 * (`OneSignal.login(externalId, jwt)`). Uses only Node's built-in crypto module.
 */
export function signOneSignalIdentityJwt(
  appId: string,
  externalId: string,
  secret: string,
  ttlSeconds = 3600,
): string {
  const nowSec = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const payload = base64UrlEncode(
    JSON.stringify({
      iss: "aeropool",
      app_id: appId,
      identity: { external_id: externalId },
      iat: nowSec,
      exp: nowSec + ttlSeconds,
    }),
  );
  const signingInput = `${header}.${payload}`;
  const signature = crypto
    .createHmac("sha256", secret)
    .update(signingInput)
    .digest("base64url");
  return `${signingInput}.${signature}`;
}

/**
 * Honest mock/unconfigured push provider — never fabricates live push delivery.
 */
export class MockPushProvider implements PushProvider {
  public readonly mode = "mock" as const;
  public readonly providerName = "MOCK" as const;

  constructor(
    private readonly skipStatus: "SKIPPED_MOCK" | "SKIPPED_UNCONFIGURED" = "SKIPPED_MOCK",
  ) {}

  public async sendToTokens(): Promise<PushDeliveryResult> {
    return { delivered: false, status: this.skipStatus };
  }
}

/**
 * Firebase Cloud Messaging HTTP v1 REST push provider (fallback when OneSignal is absent).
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
 * Official OneSignal REST API push provider.
 * Uses `Authorization: Key <REST_API_KEY>`, `include_aliases.external_id`,
 * `target_channel: "push"`, and RFC 9562 UUID `idempotency_key`.
 * Never uses `included_segments` / broadcasts for private transactional events.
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
    url?: string;
  }): Promise<PushDeliveryResult> {
    if (params.tokens.length === 0) {
      return { delivered: false, status: "NO_TOKENS" };
    }
    try {
      const payload: Record<string, unknown> = {
        app_id: this.appId,
        include_subscription_ids: [...new Set(params.tokens)],
        target_channel: "push",
        headings: { en: params.title },
        contents: { en: params.body },
        data: params.data ?? {},
      };
      if (params.url) {
        payload.url = params.url;
      }
      const res = await this.fetchImpl("https://api.onesignal.com/notifications", {
        method: "POST",
        headers: {
          Authorization: `Key ${this.restApiKey}`,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(8_000),
      });
      if (!res.ok) {
        return { delivered: false, status: "DELIVERY_FAILED" };
      }
      const body = (await res.json().catch(() => null)) as { id?: string } | null;
      return { delivered: true, status: "SENT", providerMessageId: body?.id };
    } catch {
      return { delivered: false, status: "DELIVERY_FAILED" };
    }
  }

  public async sendToExternalUsers(params: {
    externalUserIds: string[];
    title: string;
    body: string;
    data?: Record<string, string>;
    url?: string;
    idempotencyKey?: string;
  }): Promise<PushDeliveryResult> {
    const recipients = [...new Set(params.externalUserIds.map((id) => id.trim()).filter(Boolean))];
    if (recipients.length === 0) {
      return { delivered: false, status: "NO_RECIPIENTS" };
    }

    try {
      const payload: Record<string, unknown> = {
        app_id: this.appId,
        include_aliases: {
          external_id: recipients,
        },
        target_channel: "push",
        headings: { en: params.title },
        contents: { en: params.body },
        data: params.data ?? {},
      };
      if (params.url) {
        payload.url = params.url;
      }
      if (params.idempotencyKey) {
        payload.idempotency_key = params.idempotencyKey;
      }

      const res = await this.fetchImpl("https://api.onesignal.com/notifications", {
        method: "POST",
        headers: {
          Authorization: `Key ${this.restApiKey}`,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(8_000),
      });
      if (!res.ok) {
        return { delivered: false, status: "DELIVERY_FAILED" };
      }
      const body = (await res.json().catch(() => null)) as { id?: string } | null;
      return { delivered: true, status: "SENT", providerMessageId: body?.id };
    } catch {
      return { delivered: false, status: "DELIVERY_FAILED" };
    }
  }
}

export function createPushProvider(env: AppEnv): PushProvider {
  if (env.NOTIFICATIONS_PROVIDER_MODE !== "live") {
    return new MockPushProvider("SKIPPED_MOCK");
  }
  if (isRealSecret(env.ONESIGNAL_APP_ID) && isRealSecret(env.ONESIGNAL_REST_API_KEY)) {
    return new OneSignalPushProvider(
      env.ONESIGNAL_APP_ID.trim(),
      env.ONESIGNAL_REST_API_KEY.trim(),
    );
  }
  if (isRealSecret(env.FCM_PROJECT_ID) && isRealSecret(env.FCM_ACCESS_TOKEN)) {
    return new FcmRestPushProvider(env.FCM_PROJECT_ID.trim(), env.FCM_ACCESS_TOKEN.trim());
  }
  return new MockPushProvider("SKIPPED_UNCONFIGURED");
}

export function buildOneSignalClientConfig(env: AppEnv): OneSignalClientConfig {
  const appId = isRealSecret(env.ONESIGNAL_APP_ID) ? env.ONESIGNAL_APP_ID.trim() : null;
  const jwtSecret = isRealSecret(env.ONESIGNAL_JWT_SECRET)
    ? env.ONESIGNAL_JWT_SECRET.trim()
    : null;
  return {
    appId,
    identityVerificationEnabled: Boolean(env.ONESIGNAL_IDENTITY_VERIFICATION_ENABLED && jwtSecret),
    jwtSecret,
  };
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
  hasDedupeKey?(dedupeKey: string): Promise<boolean>;
  createLog(input: {
    userId: string;
    rideBookingId?: string | null;
    eventType: NotificationEventType;
    title: string;
    body: string;
    providerMode: string;
    deliveryStatus: string;
    dedupeKey?: string | null;
  }): Promise<NotificationLogDto>;
  listLogsForUser(userId: string, limit?: number): Promise<NotificationLogDto[]>;
  getUserIdsByPassengerProfileIds?(profileIds: string[]): Promise<string[]>;
  getUserIdByDriverProfileId?(driverProfileId: string): Promise<string | null>;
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

  public async hasDedupeKey(dedupeKey: string): Promise<boolean> {
    const existing = await this.prisma.notificationLog.findUnique({
      where: { dedupeKey },
      select: { id: true },
    });
    return Boolean(existing);
  }

  public async createLog(input: {
    userId: string;
    rideBookingId?: string | null;
    eventType: NotificationEventType;
    title: string;
    body: string;
    providerMode: string;
    deliveryStatus: string;
    dedupeKey?: string | null;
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
        dedupeKey: input.dedupeKey ?? null,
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

  public async getUserIdsByPassengerProfileIds(profileIds: string[]): Promise<string[]> {
    const unique = [...new Set(profileIds.filter(Boolean))];
    if (unique.length === 0) return [];
    const rows = await this.prisma.passengerProfile.findMany({
      where: { id: { in: unique } },
      select: { userId: true },
    });
    return [...new Set(rows.map((r) => r.userId))];
  }

  public async getUserIdByDriverProfileId(driverProfileId: string): Promise<string | null> {
    if (!driverProfileId) return null;
    const row = await this.prisma.driverProfile.findUnique({
      where: { id: driverProfileId },
      select: { userId: true },
    });
    return row?.userId ?? null;
  }
}

export class InMemoryNotificationsRepository implements NotificationsRepository {
  public readonly tokens = new Map<
    string,
    {
      id: string;
      userId: string;
      provider: string;
      token: string;
      platform: string;
      revokedAt: Date | null;
    }
  >();
  public readonly logs: Array<NotificationLogDto & { userId: string; dedupeKey: string | null }> =
    [];
  public readonly passengerUserIds = new Map<string, string>();
  public readonly driverUserIds = new Map<string, string>();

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

  public async hasDedupeKey(dedupeKey: string): Promise<boolean> {
    return this.logs.some((l) => l.dedupeKey === dedupeKey);
  }

  public async createLog(input: {
    userId: string;
    rideBookingId?: string | null;
    eventType: NotificationEventType;
    title: string;
    body: string;
    providerMode: string;
    deliveryStatus: string;
    dedupeKey?: string | null;
  }): Promise<NotificationLogDto> {
    if (input.dedupeKey && this.logs.some((l) => l.dedupeKey === input.dedupeKey)) {
      const err = new Error("Duplicate dedupeKey") as Error & { code?: string };
      err.code = "P2002";
      throw err;
    }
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
    this.logs.unshift({ ...dto, userId: input.userId, dedupeKey: input.dedupeKey ?? null });
    return dto;
  }

  public async listLogsForUser(userId: string, limit = 25): Promise<NotificationLogDto[]> {
    return this.logs
      .filter((l) => l.userId === userId)
      .slice(0, limit)
      .map(({ userId: _uid, dedupeKey: _dk, ...rest }) => rest);
  }

  public async getUserIdsByPassengerProfileIds(profileIds: string[]): Promise<string[]> {
    const out: string[] = [];
    for (const pid of profileIds) {
      const uid = this.passengerUserIds.get(pid);
      if (uid) out.push(uid);
    }
    return [...new Set(out)];
  }

  public async getUserIdByDriverProfileId(driverProfileId: string): Promise<string | null> {
    return this.driverUserIds.get(driverProfileId) ?? null;
  }
}

export class NotificationsService {
  private readonly oneSignalConfig: OneSignalClientConfig;

  constructor(
    private readonly repository: NotificationsRepository,
    private readonly pushProvider: PushProvider,
    private readonly realtimeHub: RealtimeHub,
    oneSignalConfig?: OneSignalClientConfig,
  ) {
    this.oneSignalConfig = oneSignalConfig ?? {
      appId: null,
      identityVerificationEnabled: false,
      jwtSecret: null,
    };
  }

  public getOneSignalIdentityForUser(userId: string): OneSignalIdentityDto {
    const appId = this.oneSignalConfig.appId;
    const enabled = Boolean(appId);
    const identityVerificationEnabled = Boolean(
      enabled && this.oneSignalConfig.identityVerificationEnabled && this.oneSignalConfig.jwtSecret,
    );
    const identityJwt =
      identityVerificationEnabled && appId && this.oneSignalConfig.jwtSecret
        ? signOneSignalIdentityJwt(appId, userId, this.oneSignalConfig.jwtSecret)
        : null;

    return {
      enabled,
      appId,
      externalId: userId,
      identityVerificationEnabled,
      identityJwt,
    };
  }

  public async resolvePassengerUserIds(profileIds: string[]): Promise<string[]> {
    if (!this.repository.getUserIdsByPassengerProfileIds) return [];
    return this.repository.getUserIdsByPassengerProfileIds(profileIds).catch(() => []);
  }

  public async resolveDriverUserId(driverProfileId: string): Promise<string | null> {
    if (!this.repository.getUserIdByDriverProfileId) return null;
    return this.repository.getUserIdByDriverProfileId(driverProfileId).catch(() => null);
  }

  public async notifyUsers(params: {
    userIds: string[];
    rideBookingId?: string | null;
    eventType: NotificationEventType;
    title: string;
    body: string;
    dedupeKey?: string;
    url?: string;
  }): Promise<NotificationLogDto[]> {
    const uniqueUserIds = [...new Set(params.userIds.filter(Boolean))];
    const created: NotificationLogDto[] = [];

    for (const userId of uniqueUserIds) {
      const perUserDedupeKey = params.dedupeKey ? `${params.dedupeKey}:${userId}` : null;
      if (perUserDedupeKey && this.repository.hasDedupeKey) {
        const exists = await this.repository.hasDedupeKey(perUserDedupeKey).catch(() => false);
        if (exists) {
          continue;
        }
      }

      let deliveryStatus: PushDeliveryStatus =
        this.pushProvider.mode === "mock" ? "SKIPPED_MOCK" : "DELIVERY_FAILED";
      try {
        if (this.pushProvider.mode === "live") {
          const data: Record<string, string> = {
            eventType: params.eventType,
            ...(params.rideBookingId ? { rideBookingId: params.rideBookingId } : {}),
          };
          if (this.pushProvider.sendToExternalUsers) {
            const result = await this.pushProvider.sendToExternalUsers({
              externalUserIds: [userId],
              title: params.title,
              body: params.body,
              data,
              url: params.url,
              idempotencyKey: perUserDedupeKey ? deriveUuidFromKey(perUserDedupeKey) : undefined,
            });
            deliveryStatus = result.status;
          } else {
            const tokens = await this.repository.listActiveTokensForUser(userId);
            const result = await this.pushProvider.sendToTokens({
              tokens,
              title: params.title,
              body: params.body,
              data,
              url: params.url,
            });
            deliveryStatus = result.status;
          }
        } else {
          const result = await this.pushProvider.sendToTokens({
            tokens: [],
            title: params.title,
            body: params.body,
          });
          deliveryStatus = result.status;
        }
      } catch {
        deliveryStatus = "DELIVERY_FAILED";
      }

      try {
        const log = await this.repository.createLog({
          userId,
          rideBookingId: params.rideBookingId ?? null,
          eventType: params.eventType,
          title: params.title,
          body: params.body,
          providerMode: this.pushProvider.mode,
          deliveryStatus,
          dedupeKey: perUserDedupeKey,
        });
        this.realtimeHub.emitUserNotification(userId, log);
        created.push(log);
      } catch (err) {
        if (isUniqueConstraintError(err)) {
          continue;
        }
        // Gracefully swallow notification persistence failures so core transactions never break.
      }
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

  router.get("/onesignal/identity", (req, res) => {
    const identity = notificationsService.getOneSignalIdentityForUser(req.aeroAuth!.user.id);
    res.status(200).json({ success: true, ...identity });
  });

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
