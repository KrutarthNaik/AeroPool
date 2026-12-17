import type { AccountRole } from "@aeropool/shared";

export type RouteAccessDecision =
  | { allow: true }
  | { allow: false; redirectTo: string };

/**
 * Pure route-protection decision helper for server-side dashboard pages.
 */
export function resolveRoleAccess(params: {
  hasSessionCookie: boolean;
  meStatusCode?: number;
  meErrorCode?: string;
  userRole?: AccountRole;
  requiredRole: AccountRole;
}): RouteAccessDecision {
  if (!params.hasSessionCookie) {
    return { allow: false, redirectTo: "/login?reason=auth_required" };
  }

  if (params.meStatusCode === 401) {
    if (params.meErrorCode === "SESSION_EXPIRED") {
      return { allow: false, redirectTo: "/login?reason=expired" };
    }
    return { allow: false, redirectTo: "/login?reason=invalid" };
  }

  if (!params.userRole || params.meStatusCode !== 200) {
    return { allow: false, redirectTo: "/login?reason=invalid" };
  }

  if (params.userRole !== params.requiredRole) {
    return { allow: false, redirectTo: "/unauthorized" };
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
