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
  userRole?: AccountRole;
  requiredRole: AccountRole;
}): RouteAccessDecision {
  const intendedPath = getDashboardPathForRole(params.requiredRole);
  const signInWithRedirect = `/sign-in?redirect_url=${encodeURIComponent(intendedPath)}`;

  if (!params.isSignedIn) {
    return { allow: false, redirectTo: signInWithRedirect };
  }

  if (params.meStatusCode === 401) {
    return { allow: false, redirectTo: signInWithRedirect };
  }

  if (params.needsRegistration) {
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
