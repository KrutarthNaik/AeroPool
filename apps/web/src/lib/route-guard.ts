import type { AccountRole } from "@aeropool/shared";

export type RouteAccessDecision =
  | { allow: true }
  | { allow: false; redirectTo: string };

/**
 * Allows only safe relative internal application paths (prevents open redirects).
 */
export function sanitizeInternalRedirect(
  raw: string | undefined | null,
  fallback = "/register",
): string {
  const trimmed = raw?.trim();
  if (!trimmed) return fallback;
  if (!trimmed.startsWith("/") || trimmed.startsWith("//") || trimmed.includes("\\")) {
    return fallback;
  }
  return trimmed;
}

const DATABASE_ERROR_CODES = new Set([
  "DATABASE_UNAVAILABLE",
  "DATABASE_AUTH_FAILED",
  "DATABASE_SCHEMA_OUTDATED",
]);

const DATABASE_CONFIG_ERROR_CODES = new Set([
  "DATABASE_AUTH_FAILED",
  "DATABASE_SCHEMA_OUTDATED",
]);

const TRANSIENT_BACKEND_ERROR_CODES = new Set([
  "API_UNAVAILABLE",
  "API_TIMEOUT",
  "AUTH_VERIFIER_UNAVAILABLE",
]);

function isDatabaseErrorCode(code: string | undefined): boolean {
  return Boolean(code && DATABASE_ERROR_CODES.has(code));
}

function isBackendUnavailable(statusCode: number | undefined, errorCode: string | undefined): boolean {
  return (
    statusCode === 502 ||
    statusCode === 503 ||
    statusCode === 504 ||
    Boolean(errorCode && TRANSIENT_BACKEND_ERROR_CODES.has(errorCode))
  );
}

/**
 * Pure route-protection decision helper for server-side dashboard pages.
 */
export function resolveRoleAccess(params: {
  isSignedIn: boolean;
  meStatusCode?: number;
  meErrorCode?: string;
  needsRegistration?: boolean;
  needsAccountRelink?: boolean;
  userRole?: AccountRole;
  requiredRole: AccountRole;
}): RouteAccessDecision {
  const intendedPath = getDashboardPathForRole(params.requiredRole);
  const signInWithRedirect = `/sign-in?next=${encodeURIComponent(intendedPath)}`;

  if (!params.isSignedIn) {
    return { allow: false, redirectTo: signInWithRedirect };
  }

  if (params.meStatusCode === 401) {
    return { allow: false, redirectTo: signInWithRedirect };
  }

  if (params.meStatusCode === 403 && params.meErrorCode === "DEV_TEST_ACCOUNT_FORBIDDEN") {
    return {
      allow: false,
      redirectTo:
        "/sign-in?error_code=DEV_TEST_ACCOUNT_FORBIDDEN&error=" +
        encodeURIComponent(
          "Development test accounts are disabled in production. Please sign out and sign in with an authorized account.",
        ),
    };
  }

  if (isDatabaseErrorCode(params.meErrorCode)) {
    const message = DATABASE_CONFIG_ERROR_CODES.has(params.meErrorCode ?? "")
      ? "Signed in with Supabase, but AeroPool's database configuration or schema needs attention. Please try again after maintenance."
      : "Signed in with Supabase, but PostgreSQL is temporarily unavailable. Please retry profile verification in a moment.";
    return {
      allow: false,
      redirectTo: `${signInWithRedirect}&error_code=database_unavailable&error=${encodeURIComponent(message)}`,
    };
  }

  if (isBackendUnavailable(params.meStatusCode, params.meErrorCode)) {
    const message =
      params.meErrorCode === "AUTH_VERIFIER_UNAVAILABLE"
        ? "Signed in with Supabase, but the backend could not reach the auth verifier right now. Please retry in a moment."
        : params.meErrorCode === "API_TIMEOUT"
          ? "Signed in with Supabase, but the AeroPool backend timed out while waking up. Please retry profile verification."
          : "Signed in with Supabase, but the AeroPool backend API is temporarily unavailable or waking up. Please retry in a moment.";
    return {
      allow: false,
      redirectTo: `${signInWithRedirect}&error_code=backend_unavailable&error=${encodeURIComponent(message)}`,
    };
  }

  if (params.needsRegistration || params.needsAccountRelink) {
    return { allow: false, redirectTo: "/register" };
  }

  if (!params.userRole || params.meStatusCode !== 200) {
    return { allow: false, redirectTo: signInWithRedirect };
  }

  if (params.userRole !== params.requiredRole) {
    return {
      allow: false,
      redirectTo: `/unauthorized?required=${encodeURIComponent(params.requiredRole)}`,
    };
  }

  return { allow: true };
}

export interface ActiveSessionPresentation {
  title: string;
  badgeLabel: string;
  badgeVariant: "sky" | "warning" | "danger";
  description: string;
  alertMessage: string | null;
  isBlocked: boolean;
  canRetry: boolean;
  primaryAction: { href: string; label: string } | null;
}

/**
 * Pure presentation helper for the Active Session card on /sign-in and /sign-up.
 * Ensures blocked development accounts, suspended accounts, database outages,
 * and backend cold-starts are NEVER mislabeled as "ONBOARDING PENDING".
 */
export function getActiveSessionPresentation(params: {
  statusCode: number;
  errorCode?: string;
  userRole?: AccountRole | null;
  needsRegistration?: boolean;
  needsAccountRelink?: boolean;
  mode?: "sign-in" | "sign-up";
}): ActiveSessionPresentation {
  const isSignUp = params.mode === "sign-up";

  if (params.statusCode === 403 && params.errorCode === "DEV_TEST_ACCOUNT_FORBIDDEN") {
    return {
      title: "Development Test Account Blocked",
      badgeLabel: "BLOCKED IN PRODUCTION",
      badgeVariant: "danger",
      description: isSignUp
        ? "Development test accounts (@example.com / @aeropool.local) are disabled in production. Sign out first to create or access a real account."
        : "Development test accounts (@example.com / @aeropool.local) are disabled in production. Sign out and use an authorized account.",
      alertMessage:
        "This session uses a development test email blocked by production security rules (DEV_TEST_ACCOUNT_FORBIDDEN). Onboarding is unavailable for this account.",
      isBlocked: true,
      canRetry: false,
      primaryAction: null,
    };
  }

  if (params.statusCode === 403) {
    return {
      title: "Account Access Restricted",
      badgeLabel: "ACCOUNT RESTRICTED",
      badgeVariant: "danger",
      description:
        "This AeroPool account is disabled or restricted. Sign out to switch accounts or contact operations support.",
      alertMessage:
        "Access to this account is currently restricted (HTTP 403). Onboarding cannot be completed while restricted.",
      isBlocked: true,
      canRetry: false,
      primaryAction: null,
    };
  }

  if (isDatabaseErrorCode(params.errorCode)) {
    const isConfigIssue = DATABASE_CONFIG_ERROR_CODES.has(params.errorCode ?? "");
    return {
      title: isConfigIssue ? "Database Configuration Error" : "Database Temporarily Unavailable",
      badgeLabel: "DATABASE OUTAGE",
      badgeVariant: isConfigIssue ? "danger" : "warning",
      description:
        "Your Supabase session is preserved, but AeroPool could not verify your profile in PostgreSQL right now.",
      alertMessage: isConfigIssue
        ? `PostgreSQL reported a configuration or schema error (${params.errorCode}). Contact operations or try again after maintenance.`
        : `PostgreSQL is temporarily unavailable (${params.errorCode}). Your sign-in is still active — retry profile verification in a few seconds.`,
      isBlocked: false,
      canRetry: !isConfigIssue,
      primaryAction: null,
    };
  }

  if (params.errorCode === "SUPABASE_NOT_CONFIGURED") {
    return {
      title: "Authentication Service Misconfigured",
      badgeLabel: "CONFIGURATION ERROR",
      badgeVariant: "danger",
      description:
        "Supabase environment variables are missing for this deployment. Contact operations support.",
      alertMessage: "SUPABASE_NOT_CONFIGURED: Profile verification cannot run right now.",
      isBlocked: false,
      canRetry: false,
      primaryAction: null,
    };
  }

  if (isBackendUnavailable(params.statusCode, params.errorCode)) {
    const detail =
      params.errorCode === "AUTH_VERIFIER_UNAVAILABLE"
        ? "The backend could not reach Supabase Auth to verify your session."
        : params.errorCode === "API_TIMEOUT"
          ? "The backend API timed out while responding (it may still be waking up)."
          : "The backend API is temporarily unreachable or waking up from a cold start.";
    return {
      title: "Backend Profile Unavailable",
      badgeLabel: "BACKEND WAKING UP",
      badgeVariant: "warning",
      description:
        "Your Supabase session is active and preserved. Retry profile verification once the API server responds.",
      alertMessage: `${detail} (${params.errorCode ?? `HTTP ${params.statusCode}`})`,
      isBlocked: false,
      canRetry: true,
      primaryAction: null,
    };
  }

  if (params.statusCode >= 500) {
    return {
      title: "Temporary Verification Error",
      badgeLabel: "TEMPORARY ERROR",
      badgeVariant: "warning",
      description:
        "Your Supabase session is active, but AeroPool hit an unexpected server error while verifying your profile.",
      alertMessage: `Unable to load your profile (${params.errorCode ?? `HTTP ${params.statusCode}`}). Retry profile verification or sign out to switch accounts.`,
      isBlocked: false,
      canRetry: true,
      primaryAction: null,
    };
  }

  if (params.userRole) {
    return {
      title: "Active Session Detected",
      badgeLabel: params.userRole,
      badgeVariant: "sky",
      description: isSignUp
        ? "Sign out before creating a separate Passenger or Partner Driver account."
        : "To log in to a different Passenger, Driver, or Administrator account, sign out first so your current session is not reused.",
      alertMessage: null,
      isBlocked: false,
      canRetry: false,
      primaryAction: {
        href: getDashboardPathForRole(params.userRole),
        label: `Continue to ${params.userRole} Dashboard`,
      },
    };
  }

  if (params.needsAccountRelink) {
    return {
      title: "Active Session Detected",
      badgeLabel: "RELINK REQUIRED",
      badgeVariant: "warning",
      description:
        "We found an existing AeroPool profile matching your verified email. Confirm relinking to continue.",
      alertMessage: null,
      isBlocked: false,
      canRetry: false,
      primaryAction: {
        href: "/register",
        label: "Relink Existing Account",
      },
    };
  }

  return {
    title: "Active Session Detected",
    badgeLabel: "ONBOARDING PENDING",
    badgeVariant: "warning",
    description: isSignUp
      ? "Your Supabase login is active, but your AeroPool Passenger or Driver profile is not completed yet."
      : "Your Supabase login is active. Complete onboarding or sign out to switch accounts.",
    alertMessage: null,
    isBlocked: false,
    canRetry: false,
    primaryAction: {
      href: "/register",
      label: "Complete Onboarding",
    },
  };
}

export function getDashboardPathForRole(role: AccountRole): string {
  switch (role) {
    case "PASSENGER":
      return "/passenger";
    case "DRIVER":
      return "/driver";
    case "ADMIN":
      return "/admin";
  }
}

function pathMatchesPrefix(path: string, prefix: string): boolean {
  return path === prefix || path.startsWith(`${prefix}/`) || path.startsWith(`${prefix}?`);
}

/**
 * Resolves the post-authentication destination strictly from the server-verified
 * AeroPool role. Prevents newly signed-in users from bouncing into a mismatched
 * portal (e.g. ADMIN redirected to /driver -> /unauthorized) while preserving
 * intended destinations that match the authenticated role.
 */
export function resolvePostAuthRedirect(params: {
  isSignedIn: boolean;
  meStatusCode?: number;
  meErrorCode?: string;
  needsRegistration?: boolean;
  needsAccountRelink?: boolean;
  userRole?: AccountRole | null;
  requestedNext?: string | null;
}): string {
  if (!params.isSignedIn || params.meStatusCode === 401) {
    return "/sign-in";
  }

  if (isDatabaseErrorCode(params.meErrorCode)) {
    const message = DATABASE_CONFIG_ERROR_CODES.has(params.meErrorCode ?? "")
      ? "Signed in with Supabase, but AeroPool's database configuration or schema needs attention."
      : "Signed in with Supabase, but PostgreSQL is temporarily unavailable. Please retry profile verification in a moment.";
    return `/sign-in?error_code=database_unavailable&error=${encodeURIComponent(message)}`;
  }

  if (isBackendUnavailable(params.meStatusCode, params.meErrorCode)) {
    const message =
      params.meErrorCode === "AUTH_VERIFIER_UNAVAILABLE"
        ? "Signed in with Supabase, but the backend could not reach the auth verifier right now. Please retry."
        : params.meErrorCode === "API_TIMEOUT"
          ? "Signed in with Supabase, but the AeroPool backend timed out while waking up. Please retry profile verification."
          : "Signed in with Supabase, but the AeroPool backend API is temporarily unavailable or waking up. Please try again.";
    return `/sign-in?error_code=backend_unavailable&error=${encodeURIComponent(message)}`;
  }

  if (params.meStatusCode && params.meStatusCode >= 500) {
    return (
      "/sign-in?error_code=provisioning_error&error=" +
      encodeURIComponent(
        "Signed in with Supabase, but AeroPool hit an unexpected error while loading your profile. Please retry.",
      )
    );
  }

  if (params.meStatusCode === 403) {
    const code = params.meErrorCode ?? "account_restricted";
    const message =
      params.meErrorCode === "DEV_TEST_ACCOUNT_FORBIDDEN"
        ? "Development test accounts are disabled in production."
        : "This AeroPool account is disabled or restricted. Please contact support or switch accounts.";
    return `/sign-in?error_code=${encodeURIComponent(code)}&error=${encodeURIComponent(message)}`;
  }

  const safeNext = sanitizeInternalRedirect(params.requestedNext, "");

  if (params.needsRegistration || params.needsAccountRelink) {
    if (safeNext && pathMatchesPrefix(safeNext, "/register")) {
      return safeNext;
    }
    return "/register";
  }

  if (params.userRole) {
    const homePath = getDashboardPathForRole(params.userRole);
    if (
      safeNext &&
      (pathMatchesPrefix(safeNext, homePath) || pathMatchesPrefix(safeNext, "/track"))
    ) {
      return safeNext;
    }
    return homePath;
  }

  return "/sign-in";
}
