import crypto from "node:crypto";
import {
  ProvisionAdminSchema,
  RegisterDriverSchema,
  RegisterPassengerSchema,
  type AccountRole,
  type AuthUserDto,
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
import type { AuthIdentityResolver, ClerkIdentity } from "./clerk-verifier.js";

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

  function toSessionResponse(
    identity: ClerkIdentity,
    user: AuthUserDto | null,
  ): SessionResponseDto {
    return {
      success: true,
      authenticated: true,
      needsRegistration: !user,
      authMode: resolver.mode,
      clerkUserId: identity.clerkUserId,
      email: user?.email ?? identity.email,
      fullName: user?.fullName ?? identity.fullName,
      user,
    };
  }

  async function assertUniqueContacts(
    phone: string | undefined,
    email: string | undefined,
  ): Promise<void> {
    if (phone) {
      const phoneOwner = await repository.findUserByPhone(phone);
      if (phoneOwner) {
        throw new AppError(
          "This phone number is already associated with another account.",
          409,
          "CONFLICT",
        );
      }
    }

    if (email) {
      const emailOwner = await repository.findUserByEmail(email);
      if (emailOwner) {
        throw new AppError(
          "This email address is already associated with another account.",
          409,
          "CONFLICT",
        );
      }
    }
  }

  function handleExistingRegistration(
    identity: ClerkIdentity,
    existing: AuthUserDto,
    expectedRole: AccountRole,
  ): SessionResponseDto {
    if (!existing.isActive) {
      throw new AppError("Account has been disabled.", 403, "ACCOUNT_DISABLED");
    }
    if (existing.role !== expectedRole) {
      throw new AppError(
        `Account is already registered with role ${existing.role}.`,
        409,
        "ROLE_ALREADY_ASSIGNED",
      );
    }
    return toSessionResponse(identity, existing);
  }

  router.get("/me", requireClerkIdentity, async (req, res, next) => {
    try {
      res.setHeader("Cache-Control", "no-store, private");
      const identity = req.clerkIdentity!;
      let user = await resolveAndLinkUser(repository, identity);

      const isProvisionedAdmin =
        (identity.email &&
          identity.emailVerified !== false &&
          env.provisionedAdminEmails.includes(identity.email)) ||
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

      res.status(200).json(toSessionResponse(identity, user));
    } catch (error) {
      next(error);
    }
  });

  router.post("/register/passenger", authRateLimiter, requireClerkIdentity, async (req, res, next) => {
    try {
      res.setHeader("Cache-Control", "no-store, private");
      const data = parseBody(RegisterPassengerSchema, req.body);
      const identity = req.clerkIdentity!;

      const existing = await resolveAndLinkUser(repository, identity);
      if (existing) {
        res.status(200).json(handleExistingRegistration(identity, existing, "PASSENGER"));
        return;
      }

      const resolvedPhone = data.phone || identity.phone || undefined;
      const resolvedEmail = data.email || identity.email || undefined;
      await assertUniqueContacts(resolvedPhone, resolvedEmail);

      const user = await repository.createPassengerUser({
        clerkUserId: identity.clerkUserId,
        phone: resolvedPhone,
        fullName: data.fullName,
        email: resolvedEmail,
        emergencyContactName: data.emergencyContactName || undefined,
        emergencyContactPhone: data.emergencyContactPhone || undefined,
        preferredTerminal: data.preferredTerminal,
        documentType: data.documentType,
        documentReference: data.documentReference,
      });

      res.status(201).json(toSessionResponse(identity, user));
    } catch (error) {
      next(error);
    }
  });

  router.post("/register/driver", authRateLimiter, requireClerkIdentity, async (req, res, next) => {
    try {
      res.setHeader("Cache-Control", "no-store, private");
      const data = parseBody(RegisterDriverSchema, req.body);
      const identity = req.clerkIdentity!;

      const existing = await resolveAndLinkUser(repository, identity);
      if (existing) {
        res.status(200).json(handleExistingRegistration(identity, existing, "DRIVER"));
        return;
      }

      const resolvedPhone = data.phone || identity.phone || undefined;
      const resolvedEmail = data.email || identity.email || undefined;
      await assertUniqueContacts(resolvedPhone, resolvedEmail);

      const user = await repository.createDriverUser({
        clerkUserId: identity.clerkUserId,
        phone: resolvedPhone,
        fullName: data.fullName,
        email: resolvedEmail,
        vehicleMakeModel: data.vehicleMakeModel,
        vehiclePlateNumber: data.vehiclePlateNumber,
        seatCapacity: data.seatCapacity,
        luggageCapacity: data.luggageCapacity,
        licenseNumber: data.licenseNumber,
        licenseExpiryDate: new Date(data.licenseExpiryDate),
        rcNumber: data.rcNumber,
        commercialPermitRef: data.commercialPermitRef || undefined,
      });

      res.status(201).json(toSessionResponse(identity, user));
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
      res.setHeader("Cache-Control", "no-store, private");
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

      res.status(201).json(toSessionResponse(identity, user));
    } catch (error) {
      next(error);
    }
  });

  return router;
}
