import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { getDashboardPathForRole, resolveRoleAccess } from "./route-guard.js";

describe("@aeropool/web route protection helpers", () => {
  it("redirects unauthenticated users to login", () => {
    const res = resolveRoleAccess({
      hasSessionCookie: false,
      requiredRole: "PASSENGER",
    });
    assert.deepEqual(res, { allow: false, redirectTo: "/login?reason=auth_required" });
  });

  it("redirects expired and invalid sessions to login with reason", () => {
    assert.deepEqual(
      resolveRoleAccess({
        hasSessionCookie: true,
        meStatusCode: 401,
        meErrorCode: "SESSION_EXPIRED",
        requiredRole: "DRIVER",
      }),
      { allow: false, redirectTo: "/login?reason=expired" },
    );

    assert.deepEqual(
      resolveRoleAccess({
        hasSessionCookie: true,
        meStatusCode: 401,
        meErrorCode: "INVALID_SESSION",
        requiredRole: "ADMIN",
      }),
      { allow: false, redirectTo: "/login?reason=invalid" },
    );
  });

  it("blocks cross-role access with /unauthorized and allows matching role", () => {
    assert.deepEqual(
      resolveRoleAccess({
        hasSessionCookie: true,
        meStatusCode: 200,
        userRole: "PASSENGER",
        requiredRole: "ADMIN",
      }),
      { allow: false, redirectTo: "/unauthorized" },
    );

    assert.deepEqual(
      resolveRoleAccess({
        hasSessionCookie: true,
        meStatusCode: 200,
        userRole: "DRIVER",
        requiredRole: "DRIVER",
      }),
      { allow: true },
    );

    assert.equal(getDashboardPathForRole("PASSENGER"), "/passenger");
    assert.equal(getDashboardPathForRole("DRIVER"), "/driver");
    assert.equal(getDashboardPathForRole("ADMIN"), "/admin");
  });
});
