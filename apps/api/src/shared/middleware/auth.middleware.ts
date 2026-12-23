import type { AccountRole, AuthUserDto } from "@aeropool/shared";
import type { NextFunction, Request, Response } from "express";
import type { AuthRepository } from "../../modules/auth/auth.repository.js";
import type {
  AuthIdentityResolver,
  ClerkIdentity,
} from "../../modules/auth/clerk-verifier.js";
import { AppError } from "../errors/app-error.js";

export interface AuthenticatedContext {
  user: AuthUserDto;
  clerkIdentity: ClerkIdentity;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      clerkIdentity?: ClerkIdentity;
      aeroAuth?: AuthenticatedContext;
    }
  }
}

export function isDevelopmentTestAccountEmail(email: string | null | undefined): boolean {
  const normalized = email?.trim().toLowerCase();
  if (!normalized) return false;
  return normalized.endsWith("+clerk_test@example.com") || normalized.endsWith("@aeropool.local");
}

function assertTestAccountAllowedInEnv(email: string | null | undefined): void {
  if (process.env.NODE_ENV === "production" && isDevelopmentTestAccountEmail(email)) {
    throw new AppError(
      "Development test accounts are disabled in production environments.",
      403,
      "DEV_TEST_ACCOUNT_FORBIDDEN",
    );
  }
}

export async function resolveAndLinkUser(
  repository: AuthRepository,
  identity: ClerkIdentity,
): Promise<AuthUserDto | null> {
  const byClerk = await repository.findUserByClerkUserId(identity.clerkUserId);
  if (byClerk) return byClerk;

  if (identity.email && identity.emailVerified !== false) {
    const byEmail = await repository.findUserByEmail(identity.email);
    if (byEmail) {
      // Only link unlinked or legacy mock accounts; never overwrite a distinct live Clerk user ID.
      if (!byEmail.clerkUserId || byEmail.clerkUserId.startsWith("mock:")) {
        return repository.linkClerkUserId(byEmail.id, identity.clerkUserId);
      }
      return null;
    }
  }

  return null;
}

export function createAuthMiddleware(
  repository: AuthRepository,
  resolver?: AuthIdentityResolver,
) {
  async function requireClerkIdentity(
    req: Request,
    _res: Response,
    next: NextFunction,
  ): Promise<void> {
    try {
      if (!resolver) {
        throw new AppError("Authentication resolver is not configured.", 500, "INTERNAL_ERROR");
      }
      const identity = await resolver.resolveRequestIdentity(req);
      if (!identity) {
        throw new AppError("Authentication required.", 401, "AUTH_REQUIRED");
      }
      assertTestAccountAllowedInEnv(identity.email);
      req.clerkIdentity = identity;
      next();
    } catch (error) {
      next(error);
    }
  }

  async function requireAuth(req: Request, _res: Response, next: NextFunction): Promise<void> {
    try {
      if (!resolver) {
        throw new AppError("Authentication resolver is not configured.", 500, "INTERNAL_ERROR");
      }
      const identity = req.clerkIdentity ?? (await resolver.resolveRequestIdentity(req));
      if (!identity) {
        throw new AppError("Authentication required.", 401, "AUTH_REQUIRED");
      }
      assertTestAccountAllowedInEnv(identity.email);
      req.clerkIdentity = identity;

      const user = await resolveAndLinkUser(repository, identity);
      if (!user) {
        throw new AppError(
          "AeroPool registration is required before accessing role portals.",
          403,
          "REGISTRATION_REQUIRED",
        );
      }

      if (!user.isActive) {
        throw new AppError("Account has been disabled.", 403, "ACCOUNT_DISABLED");
      }

      req.aeroAuth = { user, clerkIdentity: identity };
      next();
    } catch (error) {
      next(error);
    }
  }

  function requireRole(...allowedRoles: AccountRole[]) {
    return function roleGuard(req: Request, _res: Response, next: NextFunction): void {
      if (!req.aeroAuth) {
        next(new AppError("Authentication required.", 401, "AUTH_REQUIRED"));
        return;
      }

      if (!allowedRoles.includes(req.aeroAuth.user.role)) {
        next(
          new AppError(
            `Access denied for role ${req.aeroAuth.user.role}.`,
            403,
            "FORBIDDEN_ROLE",
          ),
        );
        return;
      }

      next();
    };
  }

  return { requireClerkIdentity, requireAuth, requireRole };
}
