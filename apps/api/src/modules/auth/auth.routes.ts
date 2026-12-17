import crypto from "node:crypto";
import {
  CreateSessionSchema,
  MockOtpRequestSchema,
  MockOtpVerifySchema,
  ProvisionAdminSchema,
  RegisterDriverSchema,
  RegisterPassengerSchema,
  type AuthUserDto,
  type SessionResponseDto,
} from "@aeropool/shared";
import { Router, type Request, type Response } from "express";
import type { AppEnv } from "../../config/env.js";
import { AppError } from "../../shared/errors/app-error.js";
import {
  clearSessionCookie,
  createAuthMiddleware,
  extractSessionToken,
} from "../../shared/middleware/auth.middleware.js";
import { createRateLimiter } from "../../shared/middleware/rate-limiter.js";
import { serializeCookie } from "../../shared/utils/cookies.js";
import { parseBody } from "../../shared/utils/validate.js";
import { hashSessionToken, type AuthRepository } from "./auth.repository.js";
import { MockPhoneTokenVerifier, type IdentityTokenVerifier } from "./firebase-verifier.js";

function timingSafeSecretEquals(provided: string | undefined, expected: string | undefined): boolean {
  if (!provided || !expected) return false;
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function createAuthRouter(
  repository: AuthRepository,
  verifier: IdentityTokenVerifier,
  env: AppEnv,
): Router {
  const router = Router();
  const { requireAuth } = createAuthMiddleware(repository, env);
  const authRateLimiter = createRateLimiter({
    windowMs: env.AUTH_RATE_LIMIT_WINDOW_MS,
    maxAttempts: env.AUTH_RATE_LIMIT_MAX_ATTEMPTS,
    keyPrefix: "auth",
  });

  async function issueSession(
    req: Request,
    res: Response,
    user: AuthUserDto,
  ): Promise<SessionResponseDto> {
    if (!user.isActive) {
      throw new AppError("Account has been disabled.", 403, "ACCOUNT_DISABLED");
    }

    const rawToken = crypto.randomBytes(32).toString("base64url");
    const tokenHash = hashSessionToken(rawToken);
    const maxAgeSeconds = env.SESSION_TTL_HOURS * 3600;
    const expiresAt = new Date(Date.now() + maxAgeSeconds * 1000);

    await repository.createSession({
      userId: user.id,
      tokenHash,
      expiresAt,
      ipAddress: req.ip,
      userAgent: req.headers["user-agent"],
    });

    res.setHeader(
      "Set-Cookie",
      serializeCookie(env.SESSION_COOKIE_NAME, rawToken, {
        httpOnly: true,
        path: "/",
        sameSite: "Lax",
        secure: env.NODE_ENV === "production",
        maxAgeSeconds,
      }),
    );

    return {
      success: true,
      authenticated: true,
      needsRegistration: false,
      authMode: verifier.mode,
      phone: user.phone,
      sessionExpiresAt: expiresAt.toISOString(),
      user,
    };
  }

  // Mock OTP endpoints exist strictly when AUTH_PROVIDER_MODE=mock
  router.post("/mock/request-otp", authRateLimiter, (req, res, next) => {
    try {
      if (!(verifier instanceof MockPhoneTokenVerifier)) {
        throw new AppError("Mock OTP endpoint is disabled in live mode.", 404, "NOT_FOUND");
      }
      const { phone } = parseBody(MockOtpRequestSchema, req.body);
      const challenge = verifier.createOtpChallenge(phone);
      res.status(200).json({
        success: true,
        authMode: "mock",
        notice: "MOCK AUTH MODE: No SMS was dispatched. Use devOtpHint for local testing.",
        ...challenge,
      });
    } catch (error) {
      next(error);
    }
  });

  router.post("/mock/verify-otp", authRateLimiter, (req, res, next) => {
    try {
      if (!(verifier instanceof MockPhoneTokenVerifier)) {
        throw new AppError("Mock OTP endpoint is disabled in live mode.", 404, "NOT_FOUND");
      }
      const { phone, otp, challengeId } = parseBody(MockOtpVerifySchema, req.body);
      const idToken = verifier.verifyOtpChallenge(phone, otp, challengeId);
      res.status(200).json({
        success: true,
        authMode: "mock",
        idToken,
        phone,
      });
    } catch (error) {
      next(error);
    }
  });

  router.post("/session", authRateLimiter, async (req, res, next) => {
    try {
      const { idToken } = parseBody(CreateSessionSchema, req.body);
      const identity = await verifier.verifyPhoneIdToken(idToken);

      let user =
        (await repository.findUserByFirebaseUid(identity.firebaseUid)) ??
        (await repository.findUserByPhone(identity.phone));

      if (!user && env.provisionedAdminPhones.includes(identity.phone)) {
        user = await repository.createAdminUser({
          firebaseUid: identity.firebaseUid,
          phone: identity.phone,
          fullName: "Provisioned Administrator",
        });
      }

      if (!user) {
        const unregPayload: SessionResponseDto = {
          success: true,
          authenticated: false,
          needsRegistration: true,
          authMode: verifier.mode,
          phone: identity.phone,
          sessionExpiresAt: null,
          user: null,
        };
        res.status(200).json(unregPayload);
        return;
      }

      const payload = await issueSession(req, res, user);
      res.status(200).json(payload);
    } catch (error) {
      next(error);
    }
  });

  router.post("/register/passenger", authRateLimiter, async (req, res, next) => {
    try {
      const data = parseBody(RegisterPassengerSchema, req.body);
      const identity = await verifier.verifyPhoneIdToken(data.idToken);

      const existing =
        (await repository.findUserByFirebaseUid(identity.firebaseUid)) ??
        (await repository.findUserByPhone(identity.phone));
      if (existing) {
        throw new AppError("An account is already registered for this phone number.", 409, "CONFLICT");
      }

      const user = await repository.createPassengerUser({
        firebaseUid: identity.firebaseUid,
        phone: identity.phone,
        fullName: data.fullName,
        email: data.email || undefined,
        emergencyContactName: data.emergencyContactName || undefined,
        emergencyContactPhone: data.emergencyContactPhone || undefined,
        preferredTerminal: data.preferredTerminal,
        documentType: data.documentType,
        documentReference: data.documentReference,
      });

      const payload = await issueSession(req, res, user);
      res.status(201).json(payload);
    } catch (error) {
      next(error);
    }
  });

  router.post("/register/driver", authRateLimiter, async (req, res, next) => {
    try {
      const data = parseBody(RegisterDriverSchema, req.body);
      const identity = await verifier.verifyPhoneIdToken(data.idToken);

      const existing =
        (await repository.findUserByFirebaseUid(identity.firebaseUid)) ??
        (await repository.findUserByPhone(identity.phone));
      if (existing) {
        throw new AppError("An account is already registered for this phone number.", 409, "CONFLICT");
      }

      const user = await repository.createDriverUser({
        firebaseUid: identity.firebaseUid,
        phone: identity.phone,
        fullName: data.fullName,
        email: data.email || undefined,
        vehicleMakeModel: data.vehicleMakeModel,
        vehiclePlateNumber: data.vehiclePlateNumber,
        seatCapacity: data.seatCapacity,
        luggageCapacity: data.luggageCapacity,
        licenseNumber: data.licenseNumber,
        licenseExpiryDate: new Date(data.licenseExpiryDate),
        rcNumber: data.rcNumber,
        commercialPermitRef: data.commercialPermitRef || undefined,
      });

      const payload = await issueSession(req, res, user);
      res.status(201).json(payload);
    } catch (error) {
      next(error);
    }
  });

  // Explicitly block public self-registration as ADMIN
  router.post("/register/admin", (_req, _res, next) => {
    next(
      new AppError(
        "Administrator accounts cannot be self-registered. Authorized provisioning is required.",
        403,
        "ADMIN_REGISTRATION_FORBIDDEN",
      ),
    );
  });

  // Restricted administrator provisioning requiring server-configured secret header
  router.post("/admin/provision", authRateLimiter, async (req, res, next) => {
    try {
      const providedSecret = req.header("x-admin-provision-secret");
      if (!timingSafeSecretEquals(providedSecret, env.ADMIN_PROVISIONING_SECRET)) {
        throw new AppError(
          "Administrator provisioning is restricted to authorized provisioning credentials.",
          403,
          "ADMIN_PROVISIONING_FORBIDDEN",
        );
      }

      const data = parseBody(ProvisionAdminSchema, req.body);
      const identity = await verifier.verifyPhoneIdToken(data.idToken);

      const existing =
        (await repository.findUserByFirebaseUid(identity.firebaseUid)) ??
        (await repository.findUserByPhone(identity.phone));
      if (existing) {
        throw new AppError("An account is already registered for this phone number.", 409, "CONFLICT");
      }

      const user = await repository.createAdminUser({
        firebaseUid: identity.firebaseUid,
        phone: identity.phone,
        fullName: data.fullName,
        email: data.email || undefined,
      });

      const payload = await issueSession(req, res, user);
      res.status(201).json(payload);
    } catch (error) {
      next(error);
    }
  });

  router.get("/me", requireAuth, (req, res) => {
    const auth = req.auth!;
    const payload: SessionResponseDto = {
      success: true,
      authenticated: true,
      needsRegistration: false,
      authMode: verifier.mode,
      phone: auth.user.phone,
      sessionExpiresAt: auth.sessionExpiresAt,
      user: auth.user,
    };
    res.status(200).json(payload);
  });

  router.post("/logout", async (req, res, next) => {
    try {
      const rawToken = extractSessionToken(req, env.SESSION_COOKIE_NAME);
      if (rawToken) {
        const result = await repository.findSessionWithUserByTokenHash(hashSessionToken(rawToken));
        if (result && result.session.revokedAt === null) {
          await repository.revokeSession(result.session.id);
        }
      }
      clearSessionCookie(res, env);
      res.status(200).json({ success: true });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
