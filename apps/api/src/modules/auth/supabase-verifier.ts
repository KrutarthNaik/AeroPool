import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Request } from "express";
import type { AppEnv } from "../../config/env.js";
import { AppError } from "../../shared/errors/app-error.js";

export interface AuthIdentity {
  supabaseUserId: string;
  email: string | null;
  emailVerified: boolean;
  fullName: string | null;
  phone: string | null;
  isMock: boolean;
}

export interface AuthIdentityResolver {
  readonly mode: "mock" | "live";
  resolveRequestIdentity(req: Request): Promise<AuthIdentity | null>;
}

/**
 * Detects transient upstream Supabase Auth failures (timeouts, DNS/socket
 * errors, or 5xx gateway responses) that should be retried once and mapped to
 * 503 AUTH_VERIFIER_UNAVAILABLE instead of misclassifying as 401.
 */
export function isTransientSupabaseAuthError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const err = error as { name?: string; status?: number; code?: string; message?: string };

  if (typeof err.status === "number" && err.status >= 500 && err.status <= 599) {
    return true;
  }
  if (err.status === 0) return true;

  const name = String(err.name ?? "");
  if (name === "AuthRetryableFetchError" || name === "AbortError" || name === "TimeoutError") {
    return true;
  }

  const message = String(err.message ?? "").toLowerCase();
  return (
    message.includes("fetch failed") ||
    message.includes("network") ||
    message.includes("econnreset") ||
    message.includes("etimedout") ||
    message.includes("enotfound") ||
    message.includes("socket hang up") ||
    message.includes("timed out") ||
    message.includes("timeout") ||
    message.includes("bad gateway") ||
    message.includes("service unavailable") ||
    message.includes("gateway timeout")
  );
}

/**
 * Live Supabase Auth token verifier backed by a server-only Supabase admin client
 * (sb_secret_... or legacy service_role key). Calls auth.getUser(jwt) on every
 * request so signature, expiration, and revocation are always verified server-side.
 */
export class LiveSupabaseIdentityResolver implements AuthIdentityResolver {
  public readonly mode = "live" as const;

  constructor(
    private readonly supabaseAdmin: SupabaseClient,
    private readonly options: { retryDelayMs?: number } = {},
  ) {}

  public async resolveRequestIdentity(req: Request): Promise<AuthIdentity | null> {
    const authHeader = req.headers.authorization;
    if (!authHeader) return null;

    if (!authHeader.startsWith("Bearer ")) {
      throw new AppError("Invalid authorization header format.", 401, "INVALID_SESSION");
    }

    const token = authHeader.slice(7).trim();
    if (!token) {
      throw new AppError("Empty authentication token.", 401, "INVALID_SESSION");
    }

    const retryDelayMs = this.options.retryDelayMs ?? 300;
    const maxAttempts = 2;

    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      try {
        const { data, error } = await this.supabaseAdmin.auth.getUser(token);
        if (error) {
          if (isTransientSupabaseAuthError(error)) {
            if (attempt < maxAttempts - 1) {
              if (retryDelayMs > 0) {
                await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
              }
              continue;
            }
            console.warn("[auth-verifier] Supabase Auth upstream unavailable", {
              event: "supabase_verifier_unavailable",
              status: typeof (error as { status?: number }).status === "number"
                ? (error as { status?: number }).status
                : null,
              attempts: attempt + 1,
            });
            throw new AppError(
              "Authentication verification service is temporarily unavailable. Please try again.",
              503,
              "AUTH_VERIFIER_UNAVAILABLE",
            );
          }

          const message = String(error.message ?? "").toLowerCase();
          if (message.includes("expired") || message.includes("jwt expired")) {
            throw new AppError(
              "Supabase session token has expired. Please refresh or sign in again.",
              401,
              "SESSION_EXPIRED",
            );
          }
          throw new AppError(
            "Invalid or expired Supabase session token.",
            401,
            "INVALID_SESSION",
          );
        }

        if (!data?.user) {
          throw new AppError(
            "Invalid or expired Supabase session token.",
            401,
            "INVALID_SESSION",
          );
        }

        const user = data.user;
        const meta = (user.user_metadata ?? {}) as Record<string, unknown>;
        const rawName =
          (typeof meta.full_name === "string" && meta.full_name.trim()) ||
          (typeof meta.name === "string" && meta.name.trim()) ||
          null;

        return {
          supabaseUserId: user.id,
          email: user.email ? user.email.toLowerCase() : null,
          emailVerified: Boolean(user.email_confirmed_at),
          fullName: rawName,
          phone: user.phone?.trim() || null,
          isMock: false,
        };
      } catch (error) {
        if (error instanceof AppError) throw error;
        if (isTransientSupabaseAuthError(error)) {
          if (attempt < maxAttempts - 1) {
            if (retryDelayMs > 0) {
              await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
            }
            continue;
          }
          console.warn("[auth-verifier] Supabase Auth upstream request failed", {
            event: "supabase_verifier_unavailable",
            errorName: error instanceof Error ? error.name : "UnknownError",
            attempts: attempt + 1,
          });
          throw new AppError(
            "Authentication verification service is temporarily unavailable. Please try again.",
            503,
            "AUTH_VERIFIER_UNAVAILABLE",
          );
        }
        throw new AppError(
          "Failed to verify Supabase access token.",
          401,
          "INVALID_AUTH_TOKEN",
        );
      }
    }

    throw new AppError(
      "Authentication verification service is temporarily unavailable. Please try again.",
      503,
      "AUTH_VERIFIER_UNAVAILABLE",
    );
  }
}

/**
 * Explicit development/test mock identity resolver used ONLY in non-production tests
 * or when AUTH_PROVIDER_MODE=mock. Identities carry "mock:" prefix and cannot be marked VERIFIED.
 */
export class MockAuthIdentityResolver implements AuthIdentityResolver {
  public readonly mode = "mock" as const;

  public async resolveRequestIdentity(req: Request): Promise<AuthIdentity | null> {
    if (process.env.NODE_ENV === "production") {
      throw new AppError(
        "Mock authentication is disabled in production.",
        500,
        "AUTH_CONFIG_ERROR",
      );
    }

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
        "Backend authentication is running in mock mode. Set AUTH_PROVIDER_MODE=live with Supabase keys to verify real session tokens.",
        401,
        "AUTH_MODE_MISMATCH",
      );
    }

    if (!token.startsWith("mock-auth:")) {
      throw new AppError("Invalid or expired session token.", 401, "INVALID_SESSION");
    }

    const parts = token.split(":");
    const id = parts[1]?.trim();
    const email = parts[2]?.trim().toLowerCase() || null;
    const fullName = parts[3]?.trim() || null;
    if (!id) {
      throw new AppError("Malformed mock auth token.", 401, "INVALID_SESSION");
    }

    return {
      supabaseUserId: `mock:${id}`,
      email,
      emailVerified: true,
      fullName,
      phone: null,
      isMock: true,
    };
  }
}

export function createSupabaseAdminClient(supabaseUrl: string, supabaseSecretKey: string): SupabaseClient {
  return createClient(supabaseUrl, supabaseSecretKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
      detectSessionInUrl: false,
    },
  });
}

export function createAuthIdentityResolver(env: AppEnv): AuthIdentityResolver {
  if (env.AUTH_PROVIDER_MODE === "live") {
    const supabaseAdmin = createSupabaseAdminClient(env.supabaseUrl, env.supabaseSecretKey);
    return new LiveSupabaseIdentityResolver(supabaseAdmin);
  }
  return new MockAuthIdentityResolver();
}
