export interface CallbackErrorClassification {
  code: string;
  userMessage: string;
}

function sanitizeMessage(raw: string | null | undefined, fallback: string): string {
  const cleaned = (raw ?? "")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return fallback;
  return cleaned.length > 180 ? `${cleaned.slice(0, 177)}...` : cleaned;
}

/**
 * Resolves the external frontend origin for post-callback redirects.
 * Preserves actual localhost ports (3000, 3001, etc.) in development and
 * respects reverse-proxy headers (Vercel) in production.
 */
export function resolveCallbackOrigin(
  request: { url: string; headers: { get(name: string): string | null } },
  isDev: boolean,
): string {
  const fallbackOrigin = new URL(request.url).origin;
  if (isDev) {
    return fallbackOrigin;
  }

  const forwardedHost = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim();
  const forwardedProto =
    request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() || "https";

  if (
    forwardedHost &&
    /^[a-zA-Z0-9.-]+(?::\d{1,5})?$/.test(forwardedHost) &&
    (forwardedProto === "https" || forwardedProto === "http")
  ) {
    return `${forwardedProto}://${forwardedHost}`;
  }

  return fallbackOrigin;
}

/**
 * Resolves the internal destination path after a successful PKCE or OTP exchange.
 */
export function resolveCallbackDestination(params: {
  type?: string | null;
  safeNext: string;
}): string {
  if (params.type === "recovery" || params.safeNext === "/reset-password") {
    return "/reset-password";
  }
  if (params.safeNext) {
    return `/auth/redirect?next=${encodeURIComponent(params.safeNext)}`;
  }
  return "/auth/redirect";
}

/**
 * Classifies Supabase OAuth/PKCE callback failures into safe, user-facing
 * messages and stable error codes without exposing secrets or raw tokens.
 */
export function classifyAuthCallbackError(params: {
  providerError?: string | null;
  providerDescription?: string | null;
  errorCode?: string | null;
  errorMessage?: string | null;
  errorStatus?: number | null;
  hasCode: boolean;
  hasVerifierCookie: boolean;
}): CallbackErrorClassification {
  const providerError = params.providerError?.trim().toLowerCase() ?? "";
  if (providerError) {
    if (providerError === "access_denied") {
      return {
        code: "oauth_access_denied",
        userMessage: "Google Sign-In was cancelled. Please try again.",
      };
    }
    return {
      code: "oauth_provider_error",
      userMessage: sanitizeMessage(
        params.providerDescription,
        "OAuth sign-in failed at the identity provider. Please try again.",
      ),
    };
  }

  const normalizedCode = params.errorCode?.trim().toLowerCase() ?? "";
  const normalizedMsg = params.errorMessage?.trim().toLowerCase() ?? "";
  const combined = `${normalizedCode} ${normalizedMsg}`;

  if (
    params.errorStatus === 401 ||
    normalizedCode.includes("invalid_api_key") ||
    normalizedMsg.includes("invalid api key")
  ) {
    return {
      code: "supabase_config_error",
      userMessage:
        "Supabase Auth configuration is invalid (API key rejected). Please verify your Supabase publishable key and restart the app.",
    };
  }

  if (
    (params.hasCode && !params.hasVerifierCookie) ||
    /pkce|code verifier|code_verifier/.test(combined)
  ) {
    return {
      code: "pkce_verifier_missing",
      userMessage:
        "Sign-in verification cookie was missing or opened on a different origin/port. Please start Google Sign-In again from this address.",
    };
  }

  if (
    /expired|already used|invalid_grant|flow_state_not_found|bad_oauth_state|otp_expired/.test(
      combined,
    )
  ) {
    return {
      code: "auth_code_expired",
      userMessage: "Authentication link or code expired. Please sign in again.",
    };
  }

  if (!params.hasCode) {
    return {
      code: "missing_auth_code",
      userMessage: "Missing authentication callback parameters. Please start sign-in again.",
    };
  }

  return {
    code: "auth_callback_failed",
    userMessage: "Authentication callback failed. Please try again.",
  };
}
