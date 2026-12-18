import crypto from "node:crypto";
import {
  ProvisionAdminSchema,
  RegisterDriverSchema,
  RegisterPassengerSchema,
  type SessionResponseDto,
} from "@aeropool/shared";
import { Router } from "express";
import type { AppEnv } from "../../config/env.js";
import { AppError } from "../../shared/errors/app-error.js";
import {
  createAuthMiddleware,
  resolveAndLinkUser,
} from "../../shared/middleware/auth.middleware.js";
import { createRateLimiter } from "../../shared/middleware/rate-limiter.js";
import { parseBody } from "../../shared/utils/validate.js";
import type { AuthRepository } from "./auth.repository.js";
import type { AuthIdentityResolver } from "./clerk-verifier.js";

function timingSafeSecretEquals(provided: string | undefined, expected: string | undefined): boolean {
  if (!provided || !expected) return false;
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function createAuthRouter(
  repository: AuthRepository,
  resolver: AuthIdentityResolver,
  env: AppEnv,
): Router {
  const router = Router();
  const { requireClerkIdentity } = createAuthMiddleware(repository, resolver);
  const authRateLimiter = createRateLimiter({
    windowMs: env.AUTH_RATE_LIMIT_WINDOW_MS,
    maxAttempts: env.AUTH_RATE_LIMIT_MAX_ATTEMPTS,
    keyPrefix: "auth",
  });

  router.get("/me", requireClerkIdentity, async (req, res, next) => {
    try {
      const identity = req.clerkIdentity!;
      let user = await resolveAndLinkUser(repository, identity);

      const isProvisionedAdmin =
        (identity.email && env.provisionedAdminEmails.includes(identity.email)) ||
        (identity.phone && env.provisionedAdminPhones.includes(identity.phone));

      if (!user && isProvisionedAdmin) {
        user = await repository.createAdminUser({
          clerkUserId: identity.clerkUserId,
          email: identity.email ?? undefined,
          phone: identity.phone ?? undefined,
          fullName: identity.fullName ?? "Provisioned Administrator",
        });
      }

      if (user && !user.isActive) {
        throw new AppError("Account has been disabled.", 403, "ACCOUNT_DISABLED");
      }

      const payload: SessionResponseDto = {
        success: true,
        authenticated: true,
        needsRegistration: !user,
        authMode: resolver.mode,
        clerkUserId: identity.clerkUserId,
        email: user?.email ?? identity.email,
        fullName: user?.fullName ?? identity.fullName,
        user,
      };
      res.status(200).json(payload);
    } catch (error) {
      next(error);
    }
  });

  router.post("/register/passenger", authRateLimiter, requireClerkIdentity, async (req, res, next) => {
    try {
      const data = parseBody(RegisterPassengerSchema, req.body);
      const identity = req.clerkIdentity!;

      const existing = await resolveAndLinkUser(repository, identity);
      if (existing) {
        throw new AppError("An account is already registered for this Clerk user.", 409, "CONFLICT");
      }

      const user = await repository.createPassengerUser({
        clerkUserId: identity.clerkUserId,
        phone: data.phone || identity.phone || undefined,
        fullName: data.fullName,
        email: data.email || identity.email || undefined,
        emergencyContactName: data.emergencyContactName || undefined,
        emergencyContactPhone: data.emergencyContactPhone || undefined,
        preferredTerminal: data.preferredTerminal,
        documentType: data.documentType,
        documentReference: data.documentReference,
      });

      const payload: SessionResponseDto = {
        success: true,
        authenticated: true,
        needsRegistration: false,
        authMode: resolver.mode,
        clerkUserId: identity.clerkUserId,
        email: user.email,
        fullName: user.fullName,
        user,
      };
      res.status(201).json(payload);
    } catch (error) {
      next(error);
    }
  });

  router.post("/register/driver", authRateLimiter, requireClerkIdentity, async (req, res, next) => {
    try {
      const data = parseBody(RegisterDriverSchema, req.body);
      const identity = req.clerkIdentity!;

      const existing = await resolveAndLinkUser(repository, identity);
      if (existing) {
        throw new AppError("An account is already registered for this Clerk user.", 409, "CONFLICT");
      }

      const user = await repository.createDriverUser({
        clerkUserId: identity.clerkUserId,
        phone: data.phone || identity.phone || undefined,
        fullName: data.fullName,
        email: data.email || identity.email || undefined,
        vehicleMakeModel: data.vehicleMakeModel,
        vehiclePlateNumber: data.vehiclePlateNumber,
        seatCapacity: data.seatCapacity,
        luggageCapacity: data.luggageCapacity,
        licenseNumber: data.licenseNumber,
        licenseExpiryDate: new Date(data.licenseExpiryDate),
        rcNumber: data.rcNumber,
        commercialPermitRef: data.commercialPermitRef || undefined,
      });

      const payload: SessionResponseDto = {
        success: true,
        authenticated: true,
        needsRegistration: false,
        authMode: resolver.mode,
        clerkUserId: identity.clerkUserId,
        email: user.email,
        fullName: user.fullName,
        user,
      };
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
  router.post("/admin/provision", authRateLimiter, requireClerkIdentity, async (req, res, next) => {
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
      const identity = req.clerkIdentity!;

      const existing = await resolveAndLinkUser(repository, identity);
      if (existing) {
        throw new AppError("An account is already registered for this Clerk user.", 409, "CONFLICT");
      }

      const user = await repository.createAdminUser({
        clerkUserId: identity.clerkUserId,
        phone: identity.phone ?? undefined,
        fullName: data.fullName,
        email: data.email || identity.email || undefined,
      });

      const payload: SessionResponseDto = {
        success: true,
        authenticated: true,
        needsRegistration: false,
        authMode: resolver.mode,
        clerkUserId: identity.clerkUserId,
        email: user.email,
        fullName: user.fullName,
        user,
      };
      res.status(201).json(payload);
    } catch (error) {
      next(error);
    }
  });

  return router;
}
