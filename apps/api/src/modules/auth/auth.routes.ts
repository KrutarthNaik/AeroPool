import crypto from "node:crypto";
import {
  ProvisionAdminSchema,
  RegisterDriverSchema,
  RegisterPassengerSchema,
  RelinkAccountSchema,
  type AccountRole,
  type AuthUserDto,
  type RelinkCandidateDto,
  type SessionResponseDto,
} from "@aeropool/shared";
import { Router } from "express";
import type { AppEnv } from "../../config/env.js";
import { AppError } from "../../shared/errors/app-error.js";
import {
  createAuthMiddleware,
  resolveAndLinkUser,
  resolveUserOrRelinkCandidate,
} from "../../shared/middleware/auth.middleware.js";
import { createRateLimiter } from "../../shared/middleware/rate-limiter.js";
import { parseBody } from "../../shared/utils/validate.js";
import type { AuthRepository } from "./auth.repository.js";
import type { AuthIdentity, AuthIdentityResolver } from "./supabase-verifier.js";

function timingSafeSecretEquals(provided: string | undefined, expected: string | undefined): boolean {
  if (!provided || !expected) return false;
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

const TRANSIENT_DB_ERROR_CODES = new Set(["P1001", "P1002", "P1008", "P1017", "P2024"]);

function isTransientDbError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const err = error as { name?: string; code?: string };
  return (
    err.name === "PrismaClientInitializationError" ||
    (typeof err.code === "string" && TRANSIENT_DB_ERROR_CODES.has(err.code))
  );
}

async function resolveProfileWithTransientRetry(
  repository: AuthRepository,
  identity: AuthIdentity,
) {
  try {
    return await resolveUserOrRelinkCandidate(repository, identity);
  } catch (error) {
    if (!isTransientDbError(error)) {
      throw error;
    }
    const errObj = error as { name?: string; code?: string };
    console.warn("[auth] Transient database error during /auth/me; retrying once", {
      event: "auth_me_db_retry",
      errorName: errObj.name ?? "UnknownError",
      errorCode: errObj.code ?? null,
    });
    await new Promise((resolve) => setTimeout(resolve, 300));
    return resolveUserOrRelinkCandidate(repository, identity);
  }
}

export function createAuthRouter(
  repository: AuthRepository,
  resolver: AuthIdentityResolver,
  env: AppEnv,
): Router {
  const router = Router();
  const { requireSupabaseIdentity } = createAuthMiddleware(repository, resolver);
  const authRateLimiter = createRateLimiter({
    windowMs: env.AUTH_RATE_LIMIT_WINDOW_MS,
    maxAttempts: env.AUTH_RATE_LIMIT_MAX_ATTEMPTS,
    keyPrefix: "auth",
  });

  function toSessionResponse(
    identity: AuthIdentity,
    user: AuthUserDto | null,
    relinkCandidate: RelinkCandidateDto | null = null,
  ): SessionResponseDto {
    return {
      success: true,
      authenticated: true,
      needsRegistration: !user && !relinkCandidate,
      needsAccountRelink: Boolean(relinkCandidate && !user),
      relinkCandidate,
      authMode: resolver.mode,
      authUserId: identity.supabaseUserId,
      supabaseUserId: identity.supabaseUserId,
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
    identity: AuthIdentity,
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

  router.get("/me", requireSupabaseIdentity, async (req, res, next) => {
    try {
      res.setHeader("Cache-Control", "no-store, private");
      const identity = req.authIdentity!;
      const resolved = await resolveProfileWithTransientRetry(repository, identity);
      let user = resolved.user;
      const relinkCandidate = resolved.relinkCandidate;

      const isProvisionedAdmin =
        (identity.email &&
          identity.emailVerified &&
          env.provisionedAdminEmails.includes(identity.email)) ||
        (identity.phone && env.provisionedAdminPhones.includes(identity.phone));

      if (!user && !relinkCandidate && isProvisionedAdmin) {
        user = await repository.createAdminUser({
          supabaseUserId: identity.supabaseUserId,
          email: identity.email ?? undefined,
          phone: identity.phone ?? undefined,
          fullName: identity.fullName ?? "Provisioned Administrator",
        });
      }

      if (user && !user.isActive) {
        throw new AppError("Account has been disabled.", 403, "ACCOUNT_DISABLED");
      }

      res.status(200).json(toSessionResponse(identity, user, relinkCandidate));
    } catch (error) {
      next(error);
    }
  });

  // Explicit, verified-email confirmation endpoint to relink legacy Clerk/unlinked accounts
  // to a Supabase Auth user ID without deleting existing bookings, payments, roles, or clerkUserId.
  router.post("/relink", authRateLimiter, requireSupabaseIdentity, async (req, res, next) => {
    try {
      res.setHeader("Cache-Control", "no-store, private");
      const data = parseBody(RelinkAccountSchema, req.body);
      const identity = req.authIdentity!;

      if (!identity.email || !identity.emailVerified) {
        throw new AppError(
          "Your Supabase email address must be verified before relinking an existing AeroPool account.",
          400,
          "EMAIL_VERIFICATION_REQUIRED",
        );
      }

      if (data.confirmEmail.toLowerCase() !== identity.email.toLowerCase()) {
        throw new AppError(
          "Confirmed email does not match your authenticated Supabase account.",
          400,
          "EMAIL_MISMATCH",
        );
      }

      const existingBySupabase = await repository.findUserBySupabaseUserId(identity.supabaseUserId);
      if (existingBySupabase) {
        if (!existingBySupabase.isActive) {
          throw new AppError("Account has been disabled.", 403, "ACCOUNT_DISABLED");
        }
        res.status(200).json(toSessionResponse(identity, existingBySupabase));
        return;
      }

      const existingByEmail = await repository.findUserByEmail(identity.email);
      if (!existingByEmail) {
        throw new AppError(
          "No existing AeroPool account was found for that verified email.",
          404,
          "ACCOUNT_NOT_FOUND",
        );
      }

      if (existingByEmail.supabaseUserId && existingByEmail.supabaseUserId !== identity.supabaseUserId) {
        throw new AppError(
          "This AeroPool account is already linked to a different Supabase user.",
          409,
          "CONFLICT",
        );
      }

      if (!existingByEmail.isActive) {
        throw new AppError("Account has been disabled.", 403, "ACCOUNT_DISABLED");
      }

      const linked = await repository.linkSupabaseUserId(existingByEmail.id, identity.supabaseUserId);
      res.status(200).json(toSessionResponse(identity, linked));
    } catch (error) {
      next(error);
    }
  });

  router.post(
    "/register/passenger",
    authRateLimiter,
    requireSupabaseIdentity,
    async (req, res, next) => {
      try {
        res.setHeader("Cache-Control", "no-store, private");
        const data = parseBody(RegisterPassengerSchema, req.body);
        const identity = req.authIdentity!;

        const existing = await resolveAndLinkUser(repository, identity);
        if (existing) {
          res.status(200).json(handleExistingRegistration(identity, existing, "PASSENGER"));
          return;
        }

        const resolvedPhone = data.phone || identity.phone || undefined;
        const resolvedEmail = data.email || identity.email || undefined;
        await assertUniqueContacts(resolvedPhone, resolvedEmail);

        const user = await repository.createPassengerUser({
          supabaseUserId: identity.supabaseUserId,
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
    },
  );

  router.post(
    "/register/driver",
    authRateLimiter,
    requireSupabaseIdentity,
    async (req, res, next) => {
      try {
        res.setHeader("Cache-Control", "no-store, private");
        const data = parseBody(RegisterDriverSchema, req.body);
        const identity = req.authIdentity!;

        const existing = await resolveAndLinkUser(repository, identity);
        if (existing) {
          res.status(200).json(handleExistingRegistration(identity, existing, "DRIVER"));
          return;
        }

        const resolvedPhone = data.phone || identity.phone || undefined;
        const resolvedEmail = data.email || identity.email || undefined;
        await assertUniqueContacts(resolvedPhone, resolvedEmail);

        const user = await repository.createDriverUser({
          supabaseUserId: identity.supabaseUserId,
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
    },
  );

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
  router.post(
    "/admin/provision",
    authRateLimiter,
    requireSupabaseIdentity,
    async (req, res, next) => {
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
        const identity = req.authIdentity!;

        const existing = await resolveAndLinkUser(repository, identity);
        if (existing) {
          throw new AppError(
            "An account is already registered for this Supabase user.",
            409,
            "CONFLICT",
          );
        }

        const user = await repository.createAdminUser({
          supabaseUserId: identity.supabaseUserId,
          phone: identity.phone ?? undefined,
          fullName: data.fullName,
          email: data.email || identity.email || undefined,
        });

        res.status(201).json(toSessionResponse(identity, user));
      } catch (error) {
        next(error);
      }
    },
  );

  return router;
}
