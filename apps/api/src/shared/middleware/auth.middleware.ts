import type { AccountRole, AuthUserDto, RelinkCandidateDto } from "@aeropool/shared";
import type { NextFunction, Request, Response } from "express";
import type { AuthRepository } from "../../modules/auth/auth.repository.js";
import type {
  AuthIdentity,
  AuthIdentityResolver,
} from "../../modules/auth/supabase-verifier.js";
import { AppError } from "../errors/app-error.js";

export interface AuthenticatedContext {
  user: AuthUserDto;
  authIdentity: AuthIdentity;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      authIdentity?: AuthIdentity;
      aeroAuth?: AuthenticatedContext;
    }
  }
}

export function isDevelopmentTestAccountEmail(email: string | null | undefined): boolean {
  const normalized = email?.trim().toLowerCase();
  if (!normalized) return false;
  return (
    normalized.endsWith("@example.com") ||
    normalized.endsWith("@aeropool.local")
  );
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

export async function resolveUserOrRelinkCandidate(
  repository: AuthRepository,
  identity: AuthIdentity,
): Promise<{
  user: AuthUserDto | null;
  relinkCandidate: RelinkCandidateDto | null;
}> {
  const bySupabase = await repository.findUserBySupabaseUserId(identity.supabaseUserId);
  if (bySupabase) {
    return { user: bySupabase, relinkCandidate: null };
  }

  if (identity.email && identity.emailVerified) {
    const byEmail = await repository.findUserByEmail(identity.email);
    if (byEmail && !byEmail.supabaseUserId) {
      // Safe auto-link only for unlinked or legacy mock records; never silently bind
      // a live Clerk account without explicit user confirmation on /register.
      if (!byEmail.clerkUserId || byEmail.clerkUserId.startsWith("mock:")) {
        const linked = await repository.linkSupabaseUserId(byEmail.id, identity.supabaseUserId);
        return { user: linked, relinkCandidate: null };
      }

      return {
        user: null,
        relinkCandidate: {
          email: byEmail.email ?? identity.email,
          role: byEmail.role,
          hasLegacyAccount: true,
        },
      };
    }
  }

  return { user: null, relinkCandidate: null };
}

export async function resolveAndLinkUser(
  repository: AuthRepository,
  identity: AuthIdentity,
): Promise<AuthUserDto | null> {
  const { user } = await resolveUserOrRelinkCandidate(repository, identity);
  return user;
}

export function createAuthMiddleware(
  repository: AuthRepository,
  resolver?: AuthIdentityResolver,
) {
  async function requireSupabaseIdentity(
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
      req.authIdentity = identity;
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
      const identity = req.authIdentity ?? (await resolver.resolveRequestIdentity(req));
      if (!identity) {
        throw new AppError("Authentication required.", 401, "AUTH_REQUIRED");
      }
      assertTestAccountAllowedInEnv(identity.email);
      req.authIdentity = identity;

      const user = await resolveAndLinkUser(repository, identity);
      if (!user) {
        throw new AppError(
          "AeroPool registration or account relinking is required before accessing role portals.",
          403,
          "REGISTRATION_REQUIRED",
        );
      }

      if (!user.isActive) {
        throw new AppError("Account has been disabled.", 403, "ACCOUNT_DISABLED");
      }

      req.aeroAuth = { user, authIdentity: identity };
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

  async function requireAuthAllowSuspended(
    req: Request,
    _res: Response,
    next: NextFunction,
  ): Promise<void> {
    try {
      if (!resolver) {
        throw new AppError("Authentication resolver is not configured.", 500, "INTERNAL_ERROR");
      }
      const identity = req.authIdentity ?? (await resolver.resolveRequestIdentity(req));
      if (!identity) {
        throw new AppError("Authentication required.", 401, "AUTH_REQUIRED");
      }
      assertTestAccountAllowedInEnv(identity.email);
      req.authIdentity = identity;

      const user = await resolveAndLinkUser(repository, identity);
      if (!user) {
        throw new AppError(
          "AeroPool registration or account relinking is required before accessing appeals.",
          403,
          "REGISTRATION_REQUIRED",
        );
      }

      req.aeroAuth = { user, authIdentity: identity };
      next();
    } catch (error) {
      next(error);
    }
  }

  return { requireSupabaseIdentity, requireAuth, requireAuthAllowSuspended, requireRole };
}
