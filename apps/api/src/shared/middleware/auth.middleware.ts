import type { AccountRole, AuthUserDto } from "@aeropool/shared";
import type { NextFunction, Request, Response } from "express";
import type { AppEnv } from "../../config/env.js";
import { hashSessionToken, type AuthRepository } from "../../modules/auth/auth.repository.js";
import { AppError } from "../errors/app-error.js";
import { parseCookies, serializeCookie } from "../utils/cookies.js";

export interface AuthenticatedContext {
  user: AuthUserDto;
  sessionId: string;
  sessionExpiresAt: string;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      auth?: AuthenticatedContext;
    }
  }
}

export function extractSessionToken(req: Request, cookieName: string): string | null {
  const authHeader = req.headers.authorization;
  if (authHeader?.startsWith("Bearer ")) {
    const bearer = authHeader.slice(7).trim();
    if (bearer.length > 0) return bearer;
  }

  const cookies = parseCookies(req.headers.cookie);
  const cookieToken = cookies[cookieName];
  return cookieToken && cookieToken.length > 0 ? cookieToken : null;
}

export function clearSessionCookie(res: Response, env: AppEnv): void {
  res.setHeader(
    "Set-Cookie",
    serializeCookie(env.SESSION_COOKIE_NAME, "", {
      httpOnly: true,
      path: "/",
      sameSite: "Lax",
      secure: env.NODE_ENV === "production",
      maxAgeSeconds: 0,
    }),
  );
}

export function createAuthMiddleware(repository: AuthRepository, env: AppEnv) {
  async function requireAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const rawToken = extractSessionToken(req, env.SESSION_COOKIE_NAME);
      if (!rawToken) {
        throw new AppError("Authentication required.", 401, "AUTH_REQUIRED");
      }

      const tokenHash = hashSessionToken(rawToken);
      const result = await repository.findSessionWithUserByTokenHash(tokenHash);
      if (!result || result.session.revokedAt !== null) {
        clearSessionCookie(res, env);
        throw new AppError("Session is invalid or has been signed out.", 401, "INVALID_SESSION");
      }

      if (result.session.expiresAt.getTime() <= Date.now()) {
        clearSessionCookie(res, env);
        throw new AppError("Session has expired. Please sign in again.", 401, "SESSION_EXPIRED");
      }

      if (!result.user.isActive) {
        clearSessionCookie(res, env);
        throw new AppError("Account has been disabled.", 403, "ACCOUNT_DISABLED");
      }

      req.auth = {
        user: result.user,
        sessionId: result.session.id,
        sessionExpiresAt: result.session.expiresAt.toISOString(),
      };

      next();
    } catch (error) {
      next(error);
    }
  }

  function requireRole(...allowedRoles: AccountRole[]) {
    return function roleGuard(req: Request, _res: Response, next: NextFunction): void {
      if (!req.auth) {
        next(new AppError("Authentication required.", 401, "AUTH_REQUIRED"));
        return;
      }

      if (!allowedRoles.includes(req.auth.user.role)) {
        next(
          new AppError(
            `Access denied for role ${req.auth.user.role}.`,
            403,
            "FORBIDDEN_ROLE",
          ),
        );
        return;
      }

      next();
    };
  }

  return { requireAuth, requireRole };
}
