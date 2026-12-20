import { createClerkClient, getAuth } from "@clerk/express";
import type { Request } from "express";
import type { AppEnv } from "../../config/env.js";
import { AppError } from "../../shared/errors/app-error.js";

export type AppClerkClient = ReturnType<typeof createClerkClient>;

export interface ClerkIdentity {
  clerkUserId: string;
  email: string | null;
  fullName: string | null;
  phone: string | null;
  isMock: boolean;
}

export interface AuthIdentityResolver {
  readonly mode: "mock" | "live";
  resolveRequestIdentity(req: Request): Promise<ClerkIdentity | null>;
}

/**
 * Live Clerk identity resolver backed by an explicitly configured ClerkClient
 * and @clerk/express clerkMiddleware() + getAuth(req).
 */
export class LiveClerkIdentityResolver implements AuthIdentityResolver {
  public readonly mode = "live" as const;

  constructor(private readonly clerkClient: AppClerkClient) {}

  public async resolveRequestIdentity(req: Request): Promise<ClerkIdentity | null> {
    const auth = getAuth(req);
    const hasAuthorizationHeader = Boolean(req.headers.authorization?.trim());

    if (!auth.userId) {
      if (hasAuthorizationHeader) {
        const reason =
          typeof auth === "object" && auth && "reason" in auth
            ? String((auth as { reason?: unknown }).reason ?? "")
            : "";
        if (reason.toLowerCase().includes("expired")) {
          throw new AppError(
            "Clerk session token has expired. Please refresh or sign in again.",
            401,
            "SESSION_EXPIRED",
          );
        }
        throw new AppError(
          "Invalid or expired Clerk session token.",
          401,
          "INVALID_SESSION",
        );
      }
      return null;
    }

    try {
      const clerkUser = await this.clerkClient.users.getUser(auth.userId);
      const primaryEmail =
        clerkUser.emailAddresses.find((e) => e.id === clerkUser.primaryEmailAddressId)
          ?.emailAddress ??
        clerkUser.emailAddresses[0]?.emailAddress ??
        null;
      const primaryPhone =
        clerkUser.phoneNumbers.find((p) => p.id === clerkUser.primaryPhoneNumberId)
          ?.phoneNumber ??
        clerkUser.phoneNumbers[0]?.phoneNumber ??
        null;
      const fullName =
        [clerkUser.firstName, clerkUser.lastName].filter(Boolean).join(" ").trim() || null;

      return {
        clerkUserId: clerkUser.id,
        email: primaryEmail ? primaryEmail.toLowerCase() : null,
        fullName,
        phone: primaryPhone,
        isMock: false,
      };
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw new AppError(
        "Failed to verify Clerk user profile.",
        401,
        "INVALID_AUTH_TOKEN",
      );
    }
  }
}

/**
 * Explicit development/test mock Clerk resolver used ONLY in non-production tests
 * or when AUTH_PROVIDER_MODE=mock. Identities carry "mock:" prefix and cannot be marked VERIFIED.
 */
export class MockClerkIdentityResolver implements AuthIdentityResolver {
  public readonly mode = "mock" as const;

  public async resolveRequestIdentity(req: Request): Promise<ClerkIdentity | null> {
    const authHeader = req.headers.authorization;
    if (!authHeader) return null;

    if (!authHeader.startsWith("Bearer ")) {
      throw new AppError("Invalid authorization header format.", 401, "INVALID_SESSION");
    }

    const token = authHeader.slice(7).trim();
    if (!token) {
      throw new AppError("Empty authentication token.", 401, "INVALID_SESSION");
    }

    if (token.startsWith("expired:")) {
      throw new AppError("Session has expired. Please sign in again.", 401, "SESSION_EXPIRED");
    }

    if (token.startsWith("eyJ")) {
      throw new AppError(
        "Backend authentication is running in mock mode. Set AUTH_PROVIDER_MODE=live with Clerk keys to verify real session tokens.",
        401,
        "AUTH_MODE_MISMATCH",
      );
    }

    if (!token.startsWith("mock-clerk:")) {
      throw new AppError("Invalid or expired session token.", 401, "INVALID_SESSION");
    }

    const parts = token.split(":");
    const id = parts[1]?.trim();
    const email = parts[2]?.trim().toLowerCase() || null;
    const fullName = parts[3]?.trim() || null;
    if (!id) {
      throw new AppError("Malformed mock Clerk token.", 401, "INVALID_SESSION");
    }

    return {
      clerkUserId: `mock:${id}`,
      email,
      fullName,
      phone: null,
      isMock: true,
    };
  }
}

export function createLiveClerkSetup(env: AppEnv): {
  clerkClient: AppClerkClient;
  resolver: LiveClerkIdentityResolver;
} {
  const clerkClient = createClerkClient({
    publishableKey: env.CLERK_PUBLISHABLE_KEY,
    secretKey: env.CLERK_SECRET_KEY,
    jwtKey: env.CLERK_JWT_KEY || undefined,
  });

  return {
    clerkClient,
    resolver: new LiveClerkIdentityResolver(clerkClient),
  };
}

export function createAuthIdentityResolver(env: AppEnv): AuthIdentityResolver {
  if (env.AUTH_PROVIDER_MODE === "live") {
    return createLiveClerkSetup(env).resolver;
  }
  return new MockClerkIdentityResolver();
}
