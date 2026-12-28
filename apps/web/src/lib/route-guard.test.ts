import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  getActiveSessionPresentation,
  getDashboardPathForRole,
  resolvePostAuthRedirect,
  resolveRoleAccess,
  sanitizeInternalRedirect,
} from "./route-guard.js";

describe("@aeropool/web route protection helpers", () => {
  it("redirects unauthenticated users to sign-in preserving target portal", () => {
    const res = resolveRoleAccess({
      isSignedIn: false,
      requiredRole: "PASSENGER",
    });
    assert.deepEqual(res, {
      allow: false,
      redirectTo: "/sign-in?next=%2Fpassenger",
    });
  });

  it("redirects invalid/expired tokens to sign-in with portal redirect and unregistered/relink users to /register", () => {
    assert.deepEqual(
      resolveRoleAccess({
        isSignedIn: true,
        meStatusCode: 401,
        meErrorCode: "INVALID_SESSION",
        requiredRole: "DRIVER",
      }),
      { allow: false, redirectTo: "/sign-in?next=%2Fdriver" },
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

    assert.deepEqual(
      resolveRoleAccess({
        isSignedIn: true,
        meStatusCode: 200,
        needsAccountRelink: true,
        requiredRole: "ADMIN",
      }),
      { allow: false, redirectTo: "/register" },
    );
  });

  it("blocks cross-role access with /unauthorized?required=... and allows matching role", () => {
    assert.deepEqual(
      resolveRoleAccess({
        isSignedIn: true,
        meStatusCode: 200,
        needsRegistration: false,
        userRole: "PASSENGER",
        requiredRole: "ADMIN",
      }),
      { allow: false, redirectTo: "/unauthorized?required=ADMIN" },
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

  it("sanitizes internal redirects and blocks open redirects", () => {
    assert.equal(sanitizeInternalRedirect("/driver"), "/driver");
    assert.equal(sanitizeInternalRedirect("/register?role=driver"), "/register?role=driver");
    assert.equal(sanitizeInternalRedirect("https://evil.example"), "/register");
    assert.equal(sanitizeInternalRedirect("//evil.example"), "/register");
    assert.equal(sanitizeInternalRedirect("javascript:alert(1)"), "/register");
    assert.equal(sanitizeInternalRedirect(undefined, "/admin"), "/admin");
  });

  it("routes post-auth redirects strictly to the server-verified role dashboard across all 6 transitions", () => {
    const roles = ["PASSENGER", "DRIVER", "ADMIN"] as const;
    for (const activeRole of roles) {
      for (const requestedRole of roles) {
        if (activeRole === requestedRole) continue;
        const requestedPath = getDashboardPathForRole(requestedRole);
        const expectedHome = getDashboardPathForRole(activeRole);
        assert.equal(
          resolvePostAuthRedirect({
            isSignedIn: true,
            meStatusCode: 200,
            needsRegistration: false,
            userRole: activeRole,
            requestedNext: requestedPath,
          }),
          expectedHome,
          `${activeRole} requesting ${requestedPath} must land on ${expectedHome}, not /unauthorized`,
        );
      }
    }

    // Preserves intended path when it matches the authenticated role or /track/
    assert.equal(
      resolvePostAuthRedirect({
        isSignedIn: true,
        meStatusCode: 200,
        userRole: "DRIVER",
        requestedNext: "/driver?tab=offers",
      }),
      "/driver?tab=offers",
    );
    assert.equal(
      resolvePostAuthRedirect({
        isSignedIn: true,
        meStatusCode: 200,
        userRole: "PASSENGER",
        requestedNext: "/track/abc123",
      }),
      "/track/abc123",
    );

    // Unregistered users go to /register (preserving /register?role=driver)
    assert.equal(
      resolvePostAuthRedirect({
        isSignedIn: true,
        meStatusCode: 200,
        needsRegistration: true,
        requestedNext: "/register?role=driver",
      }),
      "/register?role=driver",
    );
    assert.equal(
      resolvePostAuthRedirect({
        isSignedIn: true,
        meStatusCode: 200,
        needsRegistration: true,
        requestedNext: "/driver",
      }),
      "/register",
    );

    assert.equal(
      resolvePostAuthRedirect({
        isSignedIn: true,
        meStatusCode: 200,
        needsAccountRelink: true,
        requestedNext: "/admin",
      }),
      "/register",
    );

    // Unauthenticated or expired session redirects to /sign-in
    assert.equal(
      resolvePostAuthRedirect({
        isSignedIn: false,
        meStatusCode: 401,
        requestedNext: "/admin",
      }),
      "/sign-in",
    );

    // Distinct backend/database/provisioning/account errors surface error_code on /sign-in
    const backendDown = resolvePostAuthRedirect({
      isSignedIn: true,
      meStatusCode: 503,
      meErrorCode: "API_UNAVAILABLE",
      requestedNext: "/passenger",
    });
    assert.match(backendDown, /^\/sign-in\?error_code=backend_unavailable&error=/);

    const badGateway = resolvePostAuthRedirect({
      isSignedIn: true,
      meStatusCode: 502,
      requestedNext: "/passenger",
    });
    assert.match(badGateway, /^\/sign-in\?error_code=backend_unavailable&error=/);

    const gatewayTimeout = resolvePostAuthRedirect({
      isSignedIn: true,
      meStatusCode: 504,
      meErrorCode: "API_TIMEOUT",
      requestedNext: "/driver",
    });
    assert.match(gatewayTimeout, /^\/sign-in\?error_code=backend_unavailable&error=/);

    const verifierDown = resolvePostAuthRedirect({
      isSignedIn: true,
      meStatusCode: 503,
      meErrorCode: "AUTH_VERIFIER_UNAVAILABLE",
      requestedNext: "/admin",
    });
    assert.match(verifierDown, /^\/sign-in\?error_code=backend_unavailable&error=/);

    const dbOutage = resolvePostAuthRedirect({
      isSignedIn: true,
      meStatusCode: 503,
      meErrorCode: "DATABASE_UNAVAILABLE",
      requestedNext: "/passenger",
    });
    assert.match(dbOutage, /^\/sign-in\?error_code=database_unavailable&error=/);

    const provisioningErr = resolvePostAuthRedirect({
      isSignedIn: true,
      meStatusCode: 500,
      requestedNext: "/passenger",
    });
    assert.match(provisioningErr, /^\/sign-in\?error_code=provisioning_error&error=/);

    const disabledErr = resolvePostAuthRedirect({
      isSignedIn: true,
      meStatusCode: 403,
      meErrorCode: "ACCOUNT_DISABLED",
      requestedNext: "/driver",
    });
    assert.match(disabledErr, /^\/sign-in\?error_code=ACCOUNT_DISABLED&error=/);

    const devBlocked = resolvePostAuthRedirect({
      isSignedIn: true,
      meStatusCode: 403,
      meErrorCode: "DEV_TEST_ACCOUNT_FORBIDDEN",
      requestedNext: "/admin",
    });
    assert.match(devBlocked, /^\/sign-in\?error_code=DEV_TEST_ACCOUNT_FORBIDDEN&error=/);
  });

  it("never shows ONBOARDING PENDING for blocked dev accounts, restricted accounts, or backend outages", () => {
    const devBlockedRole = resolveRoleAccess({
      isSignedIn: true,
      meStatusCode: 403,
      meErrorCode: "DEV_TEST_ACCOUNT_FORBIDDEN",
      requiredRole: "PASSENGER",
    });
    assert.equal(devBlockedRole.allow, false);
    if (!devBlockedRole.allow) {
      assert.match(devBlockedRole.redirectTo, /error_code=DEV_TEST_ACCOUNT_FORBIDDEN/);
    }

    const transientRole = resolveRoleAccess({
      isSignedIn: true,
      meStatusCode: 504,
      meErrorCode: "API_TIMEOUT",
      requiredRole: "DRIVER",
    });
    assert.equal(transientRole.allow, false);
    if (!transientRole.allow) {
      assert.match(transientRole.redirectTo, /next=%2Fdriver/);
      assert.match(transientRole.redirectTo, /error_code=backend_unavailable/);
    }

    const dbOutageRole = resolveRoleAccess({
      isSignedIn: true,
      meStatusCode: 503,
      meErrorCode: "DATABASE_UNAVAILABLE",
      requiredRole: "ADMIN",
    });
    assert.equal(dbOutageRole.allow, false);
    if (!dbOutageRole.allow) {
      assert.match(dbOutageRole.redirectTo, /next=%2Fadmin/);
      assert.match(dbOutageRole.redirectTo, /error_code=database_unavailable/);
    }

    const devBlocked = getActiveSessionPresentation({
      statusCode: 403,
      errorCode: "DEV_TEST_ACCOUNT_FORBIDDEN",
      mode: "sign-in",
    });
    assert.equal(devBlocked.badgeLabel, "BLOCKED IN PRODUCTION");
    assert.equal(devBlocked.badgeVariant, "danger");
    assert.equal(devBlocked.isBlocked, true);
    assert.equal(devBlocked.canRetry, false);
    assert.equal(devBlocked.primaryAction, null);
    assert.ok(devBlocked.alertMessage?.includes("DEV_TEST_ACCOUNT_FORBIDDEN"));

    const restricted = getActiveSessionPresentation({
      statusCode: 403,
      errorCode: "ACCOUNT_DISABLED",
    });
    assert.equal(restricted.badgeLabel, "ACCOUNT RESTRICTED");
    assert.equal(restricted.canRetry, false);
    assert.equal(restricted.primaryAction, null);

    const backendDown = getActiveSessionPresentation({
      statusCode: 503,
      errorCode: "API_UNAVAILABLE",
    });
    assert.equal(backendDown.badgeLabel, "BACKEND WAKING UP");
    assert.equal(backendDown.canRetry, true);
    assert.equal(backendDown.primaryAction, null);

    const dbUnavailable = getActiveSessionPresentation({
      statusCode: 503,
      errorCode: "DATABASE_UNAVAILABLE",
    });
    assert.equal(dbUnavailable.badgeLabel, "DATABASE OUTAGE");
    assert.equal(dbUnavailable.canRetry, true);
    assert.equal(dbUnavailable.primaryAction, null);

    const dbAuthErr = getActiveSessionPresentation({
      statusCode: 503,
      errorCode: "DATABASE_AUTH_FAILED",
    });
    assert.equal(dbAuthErr.badgeLabel, "DATABASE OUTAGE");
    assert.equal(dbAuthErr.badgeVariant, "danger");
    assert.equal(dbAuthErr.canRetry, false);

    const unexpected500 = getActiveSessionPresentation({
      statusCode: 500,
      errorCode: "INTERNAL_ERROR",
    });
    assert.equal(unexpected500.badgeLabel, "TEMPORARY ERROR");
    assert.equal(unexpected500.canRetry, true);

    const activeDriver = getActiveSessionPresentation({
      statusCode: 200,
      userRole: "DRIVER",
    });
    assert.equal(activeDriver.badgeLabel, "DRIVER");
    assert.equal(activeDriver.canRetry, false);
    assert.deepEqual(activeDriver.primaryAction, {
      href: "/driver",
      label: "Continue to DRIVER Dashboard",
    });

    const relink = getActiveSessionPresentation({
      statusCode: 200,
      needsAccountRelink: true,
    });
    assert.equal(relink.badgeLabel, "RELINK REQUIRED");
    assert.equal(relink.canRetry, false);
    assert.equal(relink.primaryAction?.href, "/register");

    const onboarding = getActiveSessionPresentation({
      statusCode: 200,
      needsRegistration: true,
    });
    assert.equal(onboarding.badgeLabel, "ONBOARDING PENDING");
    assert.equal(onboarding.canRetry, false);
    assert.equal(onboarding.primaryAction?.href, "/register");
  });
});
