import type { AccountRole } from "@aeropool/shared";

export type RouteAccessDecision =
  | { allow: true }
  | { allow: false; redirectTo: string };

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
  if (!params.isSignedIn) {
    return { allow: false, redirectTo: "/sign-in" };
  }

  if (params.meStatusCode === 401) {
    return { allow: false, redirectTo: "/sign-in" };
  }

  if (params.needsRegistration) {
    return { allow: false, redirectTo: "/register" };
  }

  if (!params.userRole || params.meStatusCode !== 200) {
    return { allow: false, redirectTo: "/sign-in" };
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
