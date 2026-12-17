import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, it } from "node:test";
import type {
  AdminDashboardDto,
  DriverDashboardDto,
  PassengerDashboardDto,
  SessionResponseDto,
} from "@aeropool/shared";
import { createApp } from "../../app.js";
import { loadEnv } from "../../config/env.js";
import { InMemoryAuthRepository } from "./auth.repository.js";
import {
  MockPhoneTokenVerifier,
  type IdentityTokenVerifier,
  type VerifiedPhoneIdentity,
} from "./firebase-verifier.js";

const ADMIN_SECRET = "test-admin-provisioning-secret-1234";

function extractCookieValue(setCookieHeader: string | null, name: string): string | null {
  if (!setCookieHeader) return null;
  const match = new RegExp(`${name}=([^;]+)`).exec(setCookieHeader);
  return match?.[1] ? decodeURIComponent(match[1]) : null;
}

class StubLiveVerifier implements IdentityTokenVerifier {
  public readonly mode = "live" as const;

  public async verifyPhoneIdToken(idToken: string): Promise<VerifiedPhoneIdentity> {
    if (!idToken.startsWith("live:")) {
      throw new Error("Invalid live token");
    }
    const phone = idToken.slice(5);
    return {
      firebaseUid: `firebase-live-uid:${phone}`,
      phone,
      isMock: false,
    };
  }
}

describe("@aeropool/api authentication, RBAC, session & verification", () => {
  const servers: Server[] = [];

  afterEach(async () => {
    while (servers.length > 0) {
      const server = servers.pop();
      if (!server) continue;
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    }
  });

  async function startTestServer(overrides: Record<string, string | undefined> = {}, live = false) {
    const env = loadEnv({
      NODE_ENV: "test",
      AUTH_PROVIDER_MODE: "mock",
      ADMIN_PROVISIONING_SECRET: ADMIN_SECRET,
      AUTH_RATE_LIMIT_MAX_ATTEMPTS: "20",
      AUTH_RATE_LIMIT_WINDOW_MS: "60000",
      ...overrides,
    });
    const repo = new InMemoryAuthRepository();
    const verifier = live ? new StubLiveVerifier() : new MockPhoneTokenVerifier("test-signing-key");
    const app = createApp(env, { authRepository: repo, tokenVerifier: verifier });
    const server = createServer(app);
    servers.push(server);

    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => resolve());
    });

    const address = server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${address.port}/api/v1`;
    return { baseUrl, repo, env };
  }

  async function obtainMockIdToken(baseUrl: string, phone: string): Promise<string> {
    const reqRes = await fetch(`${baseUrl}/auth/mock/request-otp`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ phone }),
    });
    assert.equal(reqRes.status, 200);
    const reqBody = (await reqRes.json()) as { challengeId: string; devOtpHint: string };

    const verRes = await fetch(`${baseUrl}/auth/mock/verify-otp`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ phone, otp: reqBody.devOtpHint, challengeId: reqBody.challengeId }),
    });
    assert.equal(verRes.status, 200);
    const verBody = (await verRes.json()) as { idToken: string };
    return verBody.idToken;
  }

  it("handles mock OTP -> unregistered prompt -> passenger registration with PENDING verification", async () => {
    const { baseUrl } = await startTestServer();
    const idToken = await obtainMockIdToken(baseUrl, "+919820000001");

    const sessionRes = await fetch(`${baseUrl}/auth/session`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ idToken }),
    });
    assert.equal(sessionRes.status, 200);
    const sessionBody = (await sessionRes.json()) as SessionResponseDto;
    assert.equal(sessionBody.authenticated, false);
    assert.equal(sessionBody.needsRegistration, true);

    const regRes = await fetch(`${baseUrl}/auth/register/passenger`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        idToken,
        fullName: "Asha Mehta",
        preferredTerminal: "T2",
        documentType: "PASSPORT",
        documentReference: "Z9988776",
      }),
    });
    assert.equal(regRes.status, 201);
    const cookie = extractCookieValue(regRes.headers.get("set-cookie"), "aeropool_session");
    assert.ok(cookie);
    assert.match(regRes.headers.get("set-cookie") ?? "", /HttpOnly/i);

    const dashRes = await fetch(`${baseUrl}/passenger/dashboard`, {
      headers: { Cookie: `aeropool_session=${cookie}` },
    });
    assert.equal(dashRes.status, 200);
    const dashBody = (await dashRes.json()) as PassengerDashboardDto;
    assert.equal(dashBody.user.role, "PASSENGER");
    assert.equal(dashBody.user.isMockIdentity, true);
    assert.equal(dashBody.verification.status, "PENDING");
    assert.equal(dashBody.bookingEnabled, false);
  });

  it("registers a driver with PENDING document verification and enforces cross-role RBAC", async () => {
    const { baseUrl } = await startTestServer();
    const driverToken = await obtainMockIdToken(baseUrl, "+919820000002");

    const regRes = await fetch(`${baseUrl}/auth/register/driver`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        idToken: driverToken,
        fullName: "Rohan Patil",
        vehicleMakeModel: "Toyota Innova Crysta",
        vehiclePlateNumber: "MH02AB1234",
        seatCapacity: 4,
        luggageCapacity: 4,
        licenseNumber: "MH02-2020-1234567",
        licenseExpiryDate: "2031-05-01",
        rcNumber: "RC12345678",
      }),
    });
    assert.equal(regRes.status, 201);
    const driverCookie = extractCookieValue(regRes.headers.get("set-cookie"), "aeropool_session");
    assert.ok(driverCookie);

    const driverDash = await fetch(`${baseUrl}/driver/dashboard`, {
      headers: { Cookie: `aeropool_session=${driverCookie}` },
    });
    assert.equal(driverDash.status, 200);
    const driverBody = (await driverDash.json()) as DriverDashboardDto;
    assert.equal(driverBody.verification.status, "PENDING");
    assert.equal(driverBody.dispatchEnabled, false);

    // Driver cannot access passenger or admin routes
    const forbiddenPassenger = await fetch(`${baseUrl}/passenger/dashboard`, {
      headers: { Cookie: `aeropool_session=${driverCookie}` },
    });
    assert.equal(forbiddenPassenger.status, 403);

    const forbiddenAdmin = await fetch(`${baseUrl}/admin/dashboard`, {
      headers: { Cookie: `aeropool_session=${driverCookie}` },
    });
    assert.equal(forbiddenAdmin.status, 403);

    // Unauthenticated access is rejected with 401
    const unauth = await fetch(`${baseUrl}/driver/dashboard`);
    assert.equal(unauth.status, 401);
  });

  it("restricts admin creation to authorized provisioning and enforces verification rules", async () => {
    const { baseUrl } = await startTestServer({}, true);

    // Public admin self-registration is forbidden
    const selfReg = await fetch(`${baseUrl}/auth/register/admin`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ idToken: "live:+919820000099", fullName: "Fake Admin" }),
    });
    assert.equal(selfReg.status, 403);

    // Missing/wrong provisioning secret is rejected
    const wrongSecret = await fetch(`${baseUrl}/auth/admin/provision`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-admin-provision-secret": "wrong-secret",
      },
      body: JSON.stringify({ idToken: "live:+919820000099", fullName: "Real Admin" }),
    });
    assert.equal(wrongSecret.status, 403);

    // Authorized admin provisioning succeeds
    const validAdmin = await fetch(`${baseUrl}/auth/admin/provision`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-admin-provision-secret": ADMIN_SECRET,
      },
      body: JSON.stringify({ idToken: "live:+919820000099", fullName: "BOM Ops Admin" }),
    });
    assert.equal(validAdmin.status, 201);
    const adminCookie = extractCookieValue(validAdmin.headers.get("set-cookie"), "aeropool_session");
    assert.ok(adminCookie);

    // Register a live passenger and verify admin can approve/reject
    const passengerReg = await fetch(`${baseUrl}/auth/register/passenger`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        idToken: "live:+919820000010",
        fullName: "Live Passenger",
        documentType: "PASSPORT",
        documentReference: "L1234567",
      }),
    });
    assert.equal(passengerReg.status, 201);

    const adminDashRes = await fetch(`${baseUrl}/admin/dashboard`, {
      headers: { Cookie: `aeropool_session=${adminCookie}` },
    });
    assert.equal(adminDashRes.status, 200);
    const adminDash = (await adminDashRes.json()) as AdminDashboardDto;
    assert.equal(adminDash.passengers.length, 1);
    const profileId = adminDash.passengers[0]!.profileId;

    const verifyRes = await fetch(`${baseUrl}/admin/verifications/passenger/${profileId}`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Cookie: `aeropool_session=${adminCookie}`,
      },
      body: JSON.stringify({ status: "VERIFIED" }),
    });
    assert.equal(verifyRes.status, 200);
  });

  it("never marks mock identities as VERIFIED even when reviewed by an admin", async () => {
    const { baseUrl } = await startTestServer({
      PROVISIONED_ADMIN_PHONES: "+919820000088",
    });

    const passengerToken = await obtainMockIdToken(baseUrl, "+919820000011");
    await fetch(`${baseUrl}/auth/register/passenger`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        idToken: passengerToken,
        fullName: "Mock Passenger",
        documentType: "PAN",
        documentReference: "ABCDE1234F",
      }),
    });

    const adminToken = await obtainMockIdToken(baseUrl, "+919820000088");
    const adminSessionRes = await fetch(`${baseUrl}/auth/session`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ idToken: adminToken }),
    });
    assert.equal(adminSessionRes.status, 200);
    const adminCookie = extractCookieValue(
      adminSessionRes.headers.get("set-cookie"),
      "aeropool_session",
    );
    assert.ok(adminCookie);

    const dashRes = await fetch(`${baseUrl}/admin/dashboard`, {
      headers: { Cookie: `aeropool_session=${adminCookie}` },
    });
    const dash = (await dashRes.json()) as AdminDashboardDto;
    const mockProfileId = dash.passengers[0]!.profileId;

    const attemptVerify = await fetch(`${baseUrl}/admin/verifications/passenger/${mockProfileId}`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Cookie: `aeropool_session=${adminCookie}`,
      },
      body: JSON.stringify({ status: "VERIFIED" }),
    });
    assert.equal(attemptVerify.status, 400);

    const rejectRes = await fetch(`${baseUrl}/admin/verifications/passenger/${mockProfileId}`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Cookie: `aeropool_session=${adminCookie}`,
      },
      body: JSON.stringify({
        status: "REJECTED",
        rejectionReason: "Mock identity cannot be approved.",
      }),
    });
    assert.equal(rejectRes.status, 200);
  });

  it("handles logout, invalid sessions, session expiration, and login rate limiting", async () => {
    const { baseUrl, repo } = await startTestServer({
      AUTH_RATE_LIMIT_MAX_ATTEMPTS: "4",
      AUTH_RATE_LIMIT_WINDOW_MS: "60000",
    });

    const token = await obtainMockIdToken(baseUrl, "+919820000055");
    const regRes = await fetch(`${baseUrl}/auth/register/passenger`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        idToken: token,
        fullName: "Session Test User",
        documentType: "PASSPORT",
        documentReference: "P5555555",
      }),
    });
    assert.equal(regRes.status, 201);
    const cookie = extractCookieValue(regRes.headers.get("set-cookie"), "aeropool_session");
    assert.ok(cookie);

    // Invalid cookie rejected
    const invalidRes = await fetch(`${baseUrl}/auth/me`, {
      headers: { Cookie: "aeropool_session=tampered-token" },
    });
    assert.equal(invalidRes.status, 401);

    // Force session expiration and verify 401 SESSION_EXPIRED
    for (const session of repo.sessions.values()) {
      session.expiresAt = new Date(Date.now() - 10_000);
    }
    const expiredRes = await fetch(`${baseUrl}/auth/me`, {
      headers: { Cookie: `aeropool_session=${cookie}` },
    });
    assert.equal(expiredRes.status, 401);
    const expiredBody = (await expiredRes.json()) as { error: { code: string } };
    assert.equal(expiredBody.error.code, "SESSION_EXPIRED");

    // Re-authenticate for logout test (note: 3 auth requests used so far; 4th succeeds, 5th hits 429)
    const loginRes = await fetch(`${baseUrl}/auth/session`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ idToken: token }),
    });
    assert.equal(loginRes.status, 200);
    const activeCookie = extractCookieValue(loginRes.headers.get("set-cookie"), "aeropool_session");
    assert.ok(activeCookie);

    const logoutRes = await fetch(`${baseUrl}/auth/logout`, {
      method: "POST",
      headers: { Cookie: `aeropool_session=${activeCookie}` },
    });
    assert.equal(logoutRes.status, 200);

    const afterLogout = await fetch(`${baseUrl}/auth/me`, {
      headers: { Cookie: `aeropool_session=${activeCookie}` },
    });
    assert.equal(afterLogout.status, 401);

    // Rate limit triggered on exceeding configured attempts
    const rateLimited = await fetch(`${baseUrl}/auth/session`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ idToken: token }),
    });
    assert.equal(rateLimited.status, 429);
    assert.ok(rateLimited.headers.get("retry-after"));
  });
});
