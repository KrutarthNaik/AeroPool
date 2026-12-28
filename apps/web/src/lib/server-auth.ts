import type { AccountRole, AuthUserDto, RelinkCandidateDto, SessionResponseDto } from "@aeropool/shared";
import { redirect } from "next/navigation";
import { resolveApiInternalTarget, webEnv, type ApiInternalTarget } from "./env";
import { resolveRoleAccess } from "./route-guard";
import { createSupabaseServerClient } from "./supabase/server";

export interface ServerSessionState {
  isSignedIn: boolean;
  needsRegistration: boolean;
  needsAccountRelink: boolean;
  relinkCandidate: RelinkCandidateDto | null;
  user: AuthUserDto | null;
  authEmail: string | null;
  authFullName: string | null;
  statusCode: number;
  errorCode?: string;
  token: string | null;
}

export interface ServerApiFetchOptions {
  maxRetries?: number;
  timeoutMs?: number;
  baseDelayMs?: number;
  fetchImpl?: typeof fetch;
  sleepImpl?: (ms: number) => Promise<void>;
  logger?: Pick<Console, "warn" | "error">;
  envSource?: Record<string, string | undefined>;
}

export interface ServerApiFetchResult {
  response: Response | null;
  statusCode: number;
  errorCode?: "API_UNAVAILABLE" | "API_TIMEOUT";
  target: ApiInternalTarget;
  attempts: number;
  elapsedMs: number;
}

const RETRYABLE_HTTP_STATUSES = new Set([502, 503, 504]);
const NON_RETRYABLE_503_CODES = new Set(["DATABASE_AUTH_FAILED", "DATABASE_SCHEMA_OUTDATED"]);

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function sanitizePathForLog(apiPath: string): string {
  const withoutQuery = apiPath.split("?")[0] ?? "/";
  return withoutQuery.startsWith("/") ? withoutQuery : `/${withoutQuery}`;
}

/**
 * Fetches an internal server-side API route with bounded timeouts and exponential
 * backoff retries for Render cold starts, temporary network failures, and
 * retryable 502/503/504 responses. Logs strictly sanitized metadata (never
 * headers, credentials, tokens, emails, or query parameters).
 */
export async function fetchServerApiWithRetry(
  apiPath: string,
  init: RequestInit,
  options: ServerApiFetchOptions = {},
): Promise<ServerApiFetchResult> {
  const maxRetries = Math.max(0, options.maxRetries ?? 3);
  const timeoutMs = Math.max(100, options.timeoutMs ?? 8000);
  const baseDelayMs = Math.max(0, options.baseDelayMs ?? 500);
  const fetchImpl = options.fetchImpl ?? fetch;
  const sleepImpl = options.sleepImpl ?? defaultSleep;
  const logger = options.logger ?? console;
  const target = resolveApiInternalTarget(apiPath, options.envSource ?? process.env);
  const logPath = sanitizePathForLog(apiPath);
  const maxAttempts = maxRetries + 1;
  const startedAt = Date.now();

  if (target.warning) {
    logger.warn("[server-auth] API target configuration warning", {
      event: "server_api_target_warning",
      path: logPath,
      targetHost: target.host,
      targetSource: target.source,
      isLocalhostInProd: target.isLocalhostInProd,
      warning: target.warning,
    });
  }

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetchImpl(target.url, {
        ...init,
        signal: controller.signal,
      });

      if (!RETRYABLE_HTTP_STATUSES.has(response.status)) {
        return {
          response,
          statusCode: response.status,
          target,
          attempts: attempt + 1,
          elapsedMs: Date.now() - startedAt,
        };
      }

      // Inspect cloned 503 payload so persistent DB auth/schema errors fail fast.
      let responseErrorCode: string | undefined;
      if (response.status === 503) {
        const cloned = (await response
          .clone()
          .json()
          .catch(() => null)) as { error?: { code?: string } } | null;
        if (typeof cloned?.error?.code === "string") {
          responseErrorCode = cloned.error.code;
        }
      }

      if (responseErrorCode && NON_RETRYABLE_503_CODES.has(responseErrorCode)) {
        logger.warn("[server-auth] Non-retryable backend configuration error", {
          event: "server_api_non_retryable_503",
          path: logPath,
          targetHost: target.host,
          targetSource: target.source,
          attempt: attempt + 1,
          maxAttempts,
          status: response.status,
          errorCode: responseErrorCode,
          elapsedMs: Date.now() - startedAt,
        });
        return {
          response,
          statusCode: response.status,
          target,
          attempts: attempt + 1,
          elapsedMs: Date.now() - startedAt,
        };
      }

      const willRetry = attempt < maxRetries;
      logger.warn("[server-auth] Retryable backend HTTP response", {
        event: willRetry ? "server_api_retry" : "server_api_exhausted",
        path: logPath,
        targetHost: target.host,
        targetSource: target.source,
        attempt: attempt + 1,
        maxAttempts,
        status: response.status,
        errorCode: responseErrorCode ?? "HTTP_TRANSIENT",
        elapsedMs: Date.now() - startedAt,
      });

      if (!willRetry) {
        return {
          response,
          statusCode: response.status,
          target,
          attempts: attempt + 1,
          elapsedMs: Date.now() - startedAt,
        };
      }
    } catch (error) {
      const isTimeout = error instanceof Error && error.name === "AbortError";
      const errorCode: "API_TIMEOUT" | "API_UNAVAILABLE" = isTimeout
        ? "API_TIMEOUT"
        : "API_UNAVAILABLE";
      const willRetry = attempt < maxRetries;

      logger.warn("[server-auth] Backend API fetch failure", {
        event: willRetry ? "server_api_retry" : "server_api_exhausted",
        path: logPath,
        targetHost: target.host,
        targetSource: target.source,
        attempt: attempt + 1,
        maxAttempts,
        status: isTimeout ? 504 : 503,
        errorCode,
        elapsedMs: Date.now() - startedAt,
      });

      if (!willRetry) {
        return {
          response: null,
          statusCode: isTimeout ? 504 : 503,
          errorCode,
          target,
          attempts: attempt + 1,
          elapsedMs: Date.now() - startedAt,
        };
      }
    } finally {
      clearTimeout(timer);
    }

    const delayMs = baseDelayMs * 2 ** attempt;
    if (delayMs > 0) {
      await sleepImpl(delayMs);
    }
  }

  return {
    response: null,
    statusCode: 503,
    errorCode: "API_UNAVAILABLE",
    target,
    attempts: maxAttempts,
    elapsedMs: Date.now() - startedAt,
  };
}

export async function getServerSession(): Promise<ServerSessionState> {
  if (!webEnv.supabaseUrl || !webEnv.supabasePublishableKey) {
    return {
      isSignedIn: false,
      needsRegistration: false,
      needsAccountRelink: false,
      relinkCandidate: null,
      user: null,
      authEmail: null,
      authFullName: null,
      statusCode: 503,
      errorCode: "SUPABASE_NOT_CONFIGURED",
      token: null,
    };
  }

  const supabase = await createSupabaseServerClient();
  // Always validate authenticity server-side via getUser() before trusting session tokens.
  const { data: userData, error: userError } = await supabase.auth.getUser();
  if (userError || !userData?.user) {
    return {
      isSignedIn: false,
      needsRegistration: false,
      needsAccountRelink: false,
      relinkCandidate: null,
      user: null,
      authEmail: null,
      authFullName: null,
      statusCode: 401,
      errorCode: "AUTH_REQUIRED",
      token: null,
    };
  }

  const { data: sessionData } = await supabase.auth.getSession();
  const token = sessionData?.session?.access_token ?? null;
  const authEmail = userData.user.email ?? null;
  const meta = (userData.user.user_metadata ?? {}) as Record<string, unknown>;
  const authFullName =
    (typeof meta.full_name === "string" && meta.full_name.trim()) ||
    (typeof meta.name === "string" && meta.name.trim()) ||
    null;

  if (!token) {
    return {
      isSignedIn: false,
      needsRegistration: false,
      needsAccountRelink: false,
      relinkCandidate: null,
      user: null,
      authEmail,
      authFullName,
      statusCode: 401,
      errorCode: "AUTH_REQUIRED",
      token: null,
    };
  }

  const result = await fetchServerApiWithRetry(
    "/auth/me",
    {
      method: "GET",
      headers: { Authorization: `Bearer ${token}` },
      cache: "no-store",
    },
    { maxRetries: 3, timeoutMs: 8000, baseDelayMs: 500 },
  );

  if (!result.response) {
    return {
      isSignedIn: true,
      needsRegistration: false,
      needsAccountRelink: false,
      relinkCandidate: null,
      user: null,
      authEmail,
      authFullName,
      statusCode: result.statusCode,
      errorCode: result.errorCode ?? "API_UNAVAILABLE",
      token: null,
    };
  }

  const response = result.response;
  const data = (await response.json().catch(() => null)) as
    | (SessionResponseDto & { error?: { code?: string } })
    | null;

  if (!response.ok || !data) {
    const fallbackErrorCode = RETRYABLE_HTTP_STATUSES.has(response.status)
      ? "API_UNAVAILABLE"
      : response.status >= 500
        ? "INTERNAL_ERROR"
        : undefined;
    return {
      isSignedIn: true,
      needsRegistration: false,
      needsAccountRelink: false,
      relinkCandidate: null,
      user: null,
      authEmail,
      authFullName,
      statusCode: response.status,
      errorCode: data?.error?.code ?? fallbackErrorCode,
      token: null,
    };
  }

  return {
    isSignedIn: true,
    needsRegistration: Boolean(data.needsRegistration),
    needsAccountRelink: Boolean(data.needsAccountRelink),
    relinkCandidate: data.relinkCandidate ?? null,
    user: data.user ?? null,
    authEmail: data.email ?? authEmail,
    authFullName: data.fullName ?? authFullName,
    statusCode: 200,
    token,
  };
}

export async function fetchProtectedJson<T>(path: string, token: string): Promise<T | null> {
  const result = await fetchServerApiWithRetry(
    path,
    {
      method: "GET",
      headers: { Authorization: `Bearer ${token}` },
      cache: "no-store",
    },
    { maxRetries: 2, timeoutMs: 8000, baseDelayMs: 500 },
  );
  if (!result.response || !result.response.ok) return null;
  return (await result.response.json().catch(() => null)) as T | null;
}

export async function requireServerRole(requiredRole: AccountRole): Promise<{
  user: AuthUserDto;
  token: string;
}> {
  const session = await getServerSession();
  const decision = resolveRoleAccess({
    isSignedIn: session.isSignedIn,
    meStatusCode: session.statusCode,
    meErrorCode: session.errorCode,
    needsRegistration: session.needsRegistration,
    needsAccountRelink: session.needsAccountRelink,
    userRole: session.user?.role,
    requiredRole,
  });

  if (!decision.allow) {
    redirect(decision.redirectTo);
  }

  return {
    user: session.user!,
    token: session.token!,
  };
}
