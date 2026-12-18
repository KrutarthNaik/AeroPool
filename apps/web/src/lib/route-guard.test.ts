import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { getDashboardPathForRole, resolveRoleAccess } from "./route-guard.js";

describe("@aeropool/web route protection helpers", () => {
  it("redirects unauthenticated users to Clerk sign-in", () => {
    const res = resolveRoleAccess({
      isSignedIn: false,
      requiredRole: "PASSENGER",
    });
    assert.deepEqual(res, { allow: false, redirectTo: "/sign-in" });
  });

  it("redirects invalid/expired Clerk tokens to sign-in and unregistered users to /register", () => {
    assert.deepEqual(
      resolveRoleAccess({
        isSignedIn: true,
        meStatusCode: 401,
        meErrorCode: "INVALID_SESSION",
        requiredRole: "DRIVER",
      }),
      { allow: false, redirectTo: "/sign-in" },
    );

    assert.deepEqual(
      resolveRoleAccess({
        isSignedIn: true,
        meStatusCode: 200,
        needsRegistration: true,
        requiredRole: "PASSENGER",
      }),
      { allow: false, redirectTo: "/register" },
    );
  });

  it("blocks cross-role access with /unauthorized and allows matching role", () => {
    assert.deepEqual(
      resolveRoleAccess({
        isSignedIn: true,
        meStatusCode: 200,
        needsRegistration: false,
        userRole: "PASSENGER",
        requiredRole: "ADMIN",
      }),
      { allow: false, redirectTo: "/unauthorized" },
    );

    assert.deepEqual(
      resolveRoleAccess({
        isSignedIn: true,
        meStatusCode: 200,
        needsRegistration: false,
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
