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

  if (params.meStatusCode === 503 || params.meErrorCode === "API_UNAVAILABLE") {
    return (
      "/sign-in?error_code=backend_unavailable&error=" +
      encodeURIComponent(
        "Signed in with Supabase, but the AeroPool backend API is unavailable. Please ensure the API server is running and try again.",
      )
    );
  }

  if (params.meStatusCode && params.meStatusCode >= 500) {
    return (
      "/sign-in?error_code=provisioning_error&error=" +
      encodeURIComponent(
        "Signed in with Supabase, but AeroPool could not load your profile from PostgreSQL. Please try again.",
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
