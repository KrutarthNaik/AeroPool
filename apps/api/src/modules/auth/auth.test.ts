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
import type { Request } from "express";
import { createApp } from "../../app.js";
import { loadEnv } from "../../config/env.js";
import { AppError } from "../../shared/errors/app-error.js";
import {
  isDevelopmentTestAccountEmail,
  resolveAndLinkUser,
} from "../../shared/middleware/auth.middleware.js";
import { provisionAdminByClerkUserId } from "./admin-provisioning.js";
import {
  assertSafeDevSeedingEnvironment,
  generateSecureRandomPassword,
  seedDevelopmentTestAccounts,
  type SeedDevAccountsDeps,
} from "./dev-accounts-seeder.js";
import { InMemoryAuthRepository } from "./auth.repository.js";
import {
  LiveClerkIdentityResolver,
  MockClerkIdentityResolver,
  type AppClerkClient,
  type AuthIdentityResolver,
  type ClerkIdentity,
} from "./clerk-verifier.js";

const ADMIN_SECRET = "test-admin-provisioning-secret-1234";

class StubLiveClerkResolver implements AuthIdentityResolver {
  public readonly mode = "live" as const;

  public async resolveRequestIdentity(req: Request): Promise<ClerkIdentity | null> {
    const authHeader = req.headers.authorization;
    if (!authHeader) return null;
    if (!authHeader.startsWith("Bearer live-clerk:")) {
      throw new AppError("Invalid or expired Clerk session token.", 401, "INVALID_SESSION");
    }
    const [, userId, email] = authHeader.slice(7).split(":");
    if (!userId) {
      throw new AppError("Invalid or expired Clerk session token.", 401, "INVALID_SESSION");
    }
    return {
      clerkUserId: userId,
      email: email?.toLowerCase() ?? null,
      fullName: "Live Clerk User",
      phone: null,
      isMock: false,
    };
  }
}

describe("@aeropool/api Clerk authentication, RBAC & verification", () => {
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
    const resolver = live ? new StubLiveClerkResolver() : new MockClerkIdentityResolver();
    const app = createApp(env, { authRepository: repo, identityResolver: resolver });
    const server = createServer(app);
    servers.push(server);

    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => resolve());
    });

    const address = server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${address.port}/api/v1`;
    return { baseUrl, repo, env };
  }

  it("prompts unregistered Clerk user -> registers Passenger with PENDING verification", async () => {
    const { baseUrl } = await startTestServer();
    const token = "mock-clerk:user_pass_1:asha@example.com";

    const meRes = await fetch(`${baseUrl}/auth/me`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(meRes.status, 200);
    assert.equal(meRes.headers.get("cache-control"), "no-store, private");
    const meBody = (await meRes.json()) as SessionResponseDto;
    assert.equal(meBody.authenticated, true);
    assert.equal(meBody.needsRegistration, true);
    assert.equal(meBody.email, "asha@example.com");

    const regRes = await fetch(`${baseUrl}/auth/register/passenger`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        fullName: "Asha Mehta",
        phone: "+919820000001",
        preferredTerminal: "T2",
        documentType: "PASSPORT",
        documentReference: "Z9988776",
      }),
    });
    assert.equal(regRes.status, 201);

    // Retrying registration for the same Clerk user + same role is idempotent (200)
    const retryRes = await fetch(`${baseUrl}/auth/register/passenger`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        fullName: "Asha Mehta",
        phone: "+919820000001",
        preferredTerminal: "T2",
        documentType: "PASSPORT",
        documentReference: "Z9988776",
      }),
    });
    assert.equal(retryRes.status, 200);

    // Cross-role switch attempt is rejected with 409 ROLE_ALREADY_ASSIGNED
    const crossRoleRes = await fetch(`${baseUrl}/auth/register/driver`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        fullName: "Asha Mehta",
        vehicleMakeModel: "Toyota Innova",
        vehiclePlateNumber: "MH02ZZ9999",
        licenseNumber: "MH02-2020-9999999",
        licenseExpiryDate: "2031-05-01",
        rcNumber: "RC99999999",
      }),
    });
    assert.equal(crossRoleRes.status, 409);

    // Another user claiming the same phone number receives 409 CONFLICT
    const dupPhoneRes = await fetch(`${baseUrl}/auth/register/passenger`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer mock-clerk:user_pass_dup:dup@example.com",
      },
      body: JSON.stringify({
        fullName: "Duplicate Phone",
        phone: "+919820000001",
        documentType: "PASSPORT",
        documentReference: "Z0000001",
      }),
    });
    assert.equal(dupPhoneRes.status, 409);

    const dashRes = await fetch(`${baseUrl}/passenger/dashboard`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(dashRes.status, 200);
    const dashBody = (await dashRes.json()) as PassengerDashboardDto;
    assert.equal(dashBody.user.role, "PASSENGER");
    assert.equal(dashBody.user.isMockIdentity, true);
    assert.equal(dashBody.verification.status, "PENDING");
    assert.equal(dashBody.bookingEnabled, false);
  });

  it("registers Driver with PENDING documents and enforces server-side RBAC", async () => {
    const { baseUrl } = await startTestServer();
    const driverToken = "mock-clerk:user_drv_1:rohan@example.com";

    const regRes = await fetch(`${baseUrl}/auth/register/driver`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${driverToken}`,
      },
      body: JSON.stringify({
        fullName: "Rohan Patil",
        phone: "+919820000002",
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

    const driverDash = await fetch(`${baseUrl}/driver/dashboard`, {
      headers: { Authorization: `Bearer ${driverToken}` },
    });
    assert.equal(driverDash.status, 200);
    const driverBody = (await driverDash.json()) as DriverDashboardDto;
    assert.equal(driverBody.verification.status, "PENDING");
    assert.equal(driverBody.dispatchEnabled, false);

    // Cross-role access blocked
    const forbiddenPassenger = await fetch(`${baseUrl}/passenger/dashboard`, {
      headers: { Authorization: `Bearer ${driverToken}` },
    });
    assert.equal(forbiddenPassenger.status, 403);

    const forbiddenAdmin = await fetch(`${baseUrl}/admin/dashboard`, {
      headers: { Authorization: `Bearer ${driverToken}` },
    });
    assert.equal(forbiddenAdmin.status, 403);

    // Missing auth rejected
    const unauth = await fetch(`${baseUrl}/driver/dashboard`);
    assert.equal(unauth.status, 401);
  });

  it("links pre-existing PostgreSQL user by email when signing in via Clerk", async () => {
    const { baseUrl, repo } = await startTestServer({}, true);

    // Pre-existing Firebase/legacy user without clerkUserId
    const legacyId = "legacy-user-1";
    repo.users.set(legacyId, {
      id: legacyId,
      clerkUserId: null,
      firebaseUid: "firebase-legacy-uid",
      phone: "+919820000044",
      email: "legacy@example.com",
      fullName: "Legacy Passenger",
      role: "PASSENGER",
      isActive: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    repo.passengers.set("legacy-profile-1", {
      id: "legacy-profile-1",
      userId: legacyId,
      preferredTerminal: "T1",
      emergencyContactName: null,
      emergencyContactPhone: null,
      verification: {
        status: "VERIFIED",
        documentType: "PASSPORT",
        documentReference: "L998877",
        rejectionReason: null,
        submittedAt: new Date(),
        reviewedAt: new Date(),
        reviewedById: null,
      },
    });

    const liveToken = "live-clerk:user_2abcXYZ:legacy@example.com";
    const meRes = await fetch(`${baseUrl}/auth/me`, {
      headers: { Authorization: `Bearer ${liveToken}` },
    });
    assert.equal(meRes.status, 200);
    assert.equal(meRes.headers.get("cache-control"), "no-store, private");
    const meBody = (await meRes.json()) as SessionResponseDto;
    assert.equal(meBody.needsRegistration, false);
    assert.equal(meBody.user?.id, legacyId);
    assert.equal(meBody.user?.clerkUserId, "user_2abcXYZ");
    assert.equal(meBody.user?.verificationStatus, "VERIFIED");
  });

  it("restricts admin creation to authorized provisioning and enforces verification rules", async () => {
    const { baseUrl } = await startTestServer({}, true);
    const adminToken = "live-clerk:user_admin_1:admin@aeropool.in";

    // Public admin self-registration forbidden
    const selfReg = await fetch(`${baseUrl}/auth/register/admin`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ fullName: "Fake Admin" }),
    });
    assert.equal(selfReg.status, 403);

    // Wrong provisioning secret forbidden
    const wrongSecret = await fetch(`${baseUrl}/auth/admin/provision`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${adminToken}`,
        "x-admin-provision-secret": "wrong-secret",
      },
      body: JSON.stringify({ fullName: "Real Admin" }),
    });
    assert.equal(wrongSecret.status, 403);

    // Authorized admin provisioning succeeds
    const validAdmin = await fetch(`${baseUrl}/auth/admin/provision`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${adminToken}`,
        "x-admin-provision-secret": ADMIN_SECRET,
      },
      body: JSON.stringify({ fullName: "BOM Ops Admin" }),
    });
    assert.equal(validAdmin.status, 201);

    // Register a live passenger and verify admin can approve
    const passengerToken = "live-clerk:user_pass_live:live@example.com";
    const passengerReg = await fetch(`${baseUrl}/auth/register/passenger`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${passengerToken}`,
      },
      body: JSON.stringify({
        fullName: "Live Passenger",
        documentType: "PASSPORT",
        documentReference: "L1234567",
      }),
    });
    assert.equal(passengerReg.status, 201);

    const adminDashRes = await fetch(`${baseUrl}/admin/dashboard`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(adminDashRes.status, 200);
    const adminDash = (await adminDashRes.json()) as AdminDashboardDto;
    const profileId = adminDash.passengers[0]!.profileId;

    const verifyRes = await fetch(`${baseUrl}/admin/verifications/passenger/${profileId}`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ status: "VERIFIED" }),
    });
    assert.equal(verifyRes.status, 200);
  });

  it("never marks mock identities as VERIFIED and enforces invalid/expired tokens & rate limits", async () => {
    const { baseUrl } = await startTestServer({
      PROVISIONED_ADMIN_EMAILS: "ops@aeropool.in",
      AUTH_RATE_LIMIT_MAX_ATTEMPTS: "3",
      AUTH_RATE_LIMIT_WINDOW_MS: "60000",
    });

    const passengerToken = "mock-clerk:user_mock_1:mock@example.com";
    await fetch(`${baseUrl}/auth/register/passenger`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${passengerToken}`,
      },
      body: JSON.stringify({
        fullName: "Mock Passenger",
        documentType: "PAN",
        documentReference: "ABCDE1234F",
      }),
    });

    const adminToken = "mock-clerk:user_admin_mock:ops@aeropool.in";
    const adminMe = await fetch(`${baseUrl}/auth/me`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(adminMe.status, 200);

    const dashRes = await fetch(`${baseUrl}/admin/dashboard`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    const dash = (await dashRes.json()) as AdminDashboardDto;
    const mockProfileId = dash.passengers[0]!.profileId;

    const attemptVerify = await fetch(`${baseUrl}/admin/verifications/passenger/${mockProfileId}`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ status: "VERIFIED" }),
    });
    assert.equal(attemptVerify.status, 400);

    // Invalid & expired tokens rejected with 401
    const invalidRes = await fetch(`${baseUrl}/auth/me`, {
      headers: { Authorization: "Bearer invalid-token" },
    });
    assert.equal(invalidRes.status, 401);

    const expiredRes = await fetch(`${baseUrl}/auth/me`, {
      headers: { Authorization: "Bearer expired:token" },
    });
    assert.equal(expiredRes.status, 401);
    const expiredBody = (await expiredRes.json()) as { error: { code: string } };
    assert.equal(expiredBody.error.code, "SESSION_EXPIRED");

    // Rate limit triggered after exceeding max attempts on auth endpoints
    await fetch(`${baseUrl}/auth/register/passenger`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${passengerToken}`,
      },
      body: JSON.stringify({}),
    });
    await fetch(`${baseUrl}/auth/register/passenger`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${passengerToken}`,
      },
      body: JSON.stringify({}),
    });
    const rateLimited = await fetch(`${baseUrl}/auth/register/passenger`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${passengerToken}`,
      },
      body: JSON.stringify({}),
    });
    assert.equal(rateLimited.status, 429);
    assert.ok(rateLimited.headers.get("retry-after"));
  });

  it("verifies raw Bearer tokens for Socket.IO, blocks account takeover on email match, and disables mock auth in production", async () => {
    // 1. LiveClerkIdentityResolver handles non-Express handshake requests via authenticateRequest
    let expiredMode = false;
    const fakeClerkClient = {
      authenticateRequest: async () =>
        expiredMode
          ? {
              isAuthenticated: false,
              reason: "session-token-expired",
              toAuth: () => ({ userId: null }),
            }
          : {
              isAuthenticated: true,
              reason: null,
              toAuth: () => ({ userId: "user_socket_1" }),
            },
      users: {
        getUser: async (id: string) => ({
          id,
          primaryEmailAddressId: "email_1",
          emailAddresses: [
            {
              id: "email_1",
              emailAddress: "verified@example.com",
              verification: { status: "verified" },
            },
          ],
          primaryPhoneNumberId: null,
          phoneNumbers: [],
          firstName: "Socket",
          lastName: "User",
        }),
      },
    } as unknown as AppClerkClient;

    const liveResolver = new LiveClerkIdentityResolver(fakeClerkClient, [
      "https://app.aeropool.example",
    ]);
    const validIdentity = await liveResolver.resolveRequestIdentity({
      headers: { authorization: "Bearer eyJ.socket.token" },
    } as Request);
    assert.equal(validIdentity?.clerkUserId, "user_socket_1");
    assert.equal(validIdentity?.email, "verified@example.com");
    assert.equal(validIdentity?.emailVerified, true);

    expiredMode = true;
    await assert.rejects(
      () =>
        liveResolver.resolveRequestIdentity({
          headers: { authorization: "Bearer eyJ.expired.token" },
        } as Request),
      (err: unknown) =>
        err instanceof AppError && err.statusCode === 401 && err.code === "SESSION_EXPIRED",
    );

    // 2. resolveAndLinkUser never overwrites a distinct live clerkUserId or links unverified emails
    const repo = new InMemoryAuthRepository();
    await repo.createPassengerUser({
      clerkUserId: "user_original_live",
      email: "victim@example.com",
      fullName: "Original User",
      documentType: "PASSPORT",
      documentReference: "V112233",
    });

    const unverifiedMatch = await resolveAndLinkUser(repo, {
      clerkUserId: "user_attacker",
      email: "victim@example.com",
      emailVerified: false,
      fullName: "Attacker",
      phone: null,
      isMock: false,
    });
    assert.equal(unverifiedMatch, null);

    const overwriteAttempt = await resolveAndLinkUser(repo, {
      clerkUserId: "user_attacker_verified",
      email: "victim@example.com",
      emailVerified: true,
      fullName: "Other User",
      phone: null,
      isMock: false,
    });
    assert.equal(overwriteAttempt, null);
    assert.equal(
      (await repo.findUserByEmail("victim@example.com"))?.clerkUserId,
      "user_original_live",
    );

    // 3. Unverified email cannot auto-provision ADMIN via PROVISIONED_ADMIN_EMAILS
    const unverifiedEnv = loadEnv({
      NODE_ENV: "test",
      AUTH_PROVIDER_MODE: "mock",
      PROVISIONED_ADMIN_EMAILS: "unverified-admin@aeropool.in",
    });
    const unverifiedAdminApp = createApp(unverifiedEnv, {
      authRepository: new InMemoryAuthRepository(),
      identityResolver: {
        mode: "live",
        resolveRequestIdentity: async () => ({
          clerkUserId: "user_unverified_admin",
          email: "unverified-admin@aeropool.in",
          emailVerified: false,
          fullName: "Unverified User",
          phone: null,
          isMock: false,
        }),
      },
    });
    const unverifiedServer = createServer(unverifiedAdminApp);
    servers.push(unverifiedServer);
    await new Promise<void>((resolve) => {
      unverifiedServer.listen(0, "127.0.0.1", () => resolve());
    });
    const unverifiedAddr = unverifiedServer.address() as AddressInfo;
    const unverifiedAdminMe = await fetch(
      `http://127.0.0.1:${unverifiedAddr.port}/api/v1/auth/me`,
      { headers: { Authorization: "Bearer live-clerk:ignored" } },
    );
    assert.equal(unverifiedAdminMe.status, 200);
    const unverifiedAdminBody = (await unverifiedAdminMe.json()) as SessionResponseDto;
    assert.equal(unverifiedAdminBody.needsRegistration, true);
    assert.equal(unverifiedAdminBody.user, null);

    // 4. MockClerkIdentityResolver refuses to run when NODE_ENV === "production"
    const prevNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    try {
      const mockResolver = new MockClerkIdentityResolver();
      await assert.rejects(
        () =>
          mockResolver.resolveRequestIdentity({
            headers: { authorization: "Bearer mock-clerk:u1:a@b.com" },
          } as Request),
        (err: unknown) =>
          err instanceof AppError && err.statusCode === 500 && err.code === "AUTH_CONFIG_ERROR",
      );
    } finally {
      process.env.NODE_ENV = prevNodeEnv;
    }
  });

  it("provisions admins idempotently by Clerk user ID, protects existing roles, and preserves roles on repeat login", async () => {
    const repo = new InMemoryAuthRepository();
    const deps = {
      getClerkUser: async (id: string) => ({
        id,
        primaryEmailAddressId: "e1",
        emailAddresses: [
          {
            id: "e1",
            emailAddress: id === "user_new_admin" ? "boss@aeropool.in" : "existing@aeropool.in",
            verification: { status: "verified" },
          },
        ],
        primaryPhoneNumberId: null,
        phoneNumbers: [],
        firstName: "Ops",
        lastName: "Admin",
      }),
      findUserByClerkUserId: async (id: string) => {
        const u = [...repo.users.values()].find((x) => x.clerkUserId === id);
        return u
          ? { id: u.id, clerkUserId: u.clerkUserId, email: u.email, role: u.role, isActive: u.isActive }
          : null;
      },
      findUserByEmail: async (email: string) => {
        const u = [...repo.users.values()].find((x) => x.email === email.toLowerCase());
        return u
          ? { id: u.id, clerkUserId: u.clerkUserId, email: u.email, role: u.role, isActive: u.isActive }
          : null;
      },
      createAdminUser: (input: { clerkUserId: string; email?: string; phone?: string; fullName: string }) =>
        repo.createAdminUser(input),
      updateUserRoleAndStatus: async (
        userId: string,
        data: { role: "PASSENGER" | "DRIVER" | "ADMIN"; isActive: boolean; clerkUserId?: string },
      ) => {
        const u = repo.users.get(userId)!;
        u.role = data.role;
        u.isActive = data.isActive;
        if (data.clerkUserId) u.clerkUserId = data.clerkUserId;
        return { id: u.id, clerkUserId: u.clerkUserId, email: u.email, role: u.role, isActive: u.isActive };
      },
    };

    // Rejects mock or malformed Clerk IDs
    await assert.rejects(
      () => provisionAdminByClerkUserId(deps, { clerkUserId: "mock:admin_1" }),
      (err: unknown) => err instanceof AppError && err.code === "INVALID_CLERK_USER_ID",
    );

    // Creates new ADMIN
    const created = await provisionAdminByClerkUserId(deps, { clerkUserId: "user_new_admin" });
    assert.equal(created.action, "created");
    assert.equal(created.role, "ADMIN");

    // Idempotent repeat call
    const repeat = await provisionAdminByClerkUserId(deps, { clerkUserId: "user_new_admin" });
    assert.equal(repeat.action, "already_admin");
    assert.equal(repeat.userId, created.userId);

    // Refuses to silently overwrite existing PASSENGER role
    const existingPassenger = await repo.createPassengerUser({
      clerkUserId: "user_existing_pass",
      email: "existing@aeropool.in",
      fullName: "Existing Passenger",
      documentType: "PASSPORT",
      documentReference: "EX123456",
    });
    await assert.rejects(
      () => provisionAdminByClerkUserId(deps, { clerkUserId: "user_existing_pass" }),
      (err: unknown) => err instanceof AppError && err.statusCode === 409 && err.code === "ROLE_CONFLICT",
    );

    // Explicit promoteExisting preserves user ID & updates role to ADMIN
    const promoted = await provisionAdminByClerkUserId(deps, {
      clerkUserId: "user_existing_pass",
      promoteExisting: true,
    });
    assert.equal(promoted.action, "promoted");
    assert.equal(promoted.userId, existingPassenger.id);
    assert.equal(promoted.role, "ADMIN");

    // Repeated /auth/me preserves ADMIN and DRIVER roles without overwriting & emits no-store header
    const { baseUrl, repo: serverRepo } = await startTestServer({}, true);
    await serverRepo.createAdminUser({
      clerkUserId: "user_google_admin",
      email: "gadmin@aeropool.in",
      fullName: "Google Admin",
    });
    await serverRepo.createDriverUser({
      clerkUserId: "user_google_driver",
      email: "gdrive@aeropool.in",
      fullName: "Google Driver",
      vehicleMakeModel: "Innova",
      vehiclePlateNumber: "MH02GD0001",
      seatCapacity: 4,
      luggageCapacity: 4,
      licenseNumber: "MH02-GD-0001",
      licenseExpiryDate: new Date("2031-01-01"),
      rcNumber: "RC-GD-0001",
    });

    const adminMe1 = await fetch(`${baseUrl}/auth/me`, {
      headers: { Authorization: "Bearer live-clerk:user_google_admin:gadmin@aeropool.in" },
    });
    assert.equal(adminMe1.headers.get("cache-control"), "no-store, private");
    assert.equal(((await adminMe1.json()) as SessionResponseDto).user?.role, "ADMIN");

    const adminMe2 = await fetch(`${baseUrl}/auth/me`, {
      headers: { Authorization: "Bearer live-clerk:user_google_admin:gadmin@aeropool.in" },
    });
    assert.equal(((await adminMe2.json()) as SessionResponseDto).user?.role, "ADMIN");

    const driverMe = await fetch(`${baseUrl}/auth/me`, {
      headers: { Authorization: "Bearer live-clerk:user_google_driver:gdrive@aeropool.in" },
    });
    assert.equal(((await driverMe.json()) as SessionResponseDto).user?.role, "DRIVER");

    // Cross-role access blocked (403)
    const driverHitsAdmin = await fetch(`${baseUrl}/admin/dashboard`, {
      headers: { Authorization: "Bearer live-clerk:user_google_driver:gdrive@aeropool.in" },
    });
    assert.equal(driverHitsAdmin.status, 403);
  });

  it("handles all 6 account-switching combinations cleanly and blocks dev test accounts in production", async () => {
    const { baseUrl, repo } = await startTestServer({}, true);

    await repo.createPassengerUser({
      clerkUserId: "user_sw_pass",
      email: "passenger+clerk_test@example.com",
      fullName: "Switch Passenger",
      documentType: "PASSPORT",
      documentReference: "SW-PASS-01",
    });
    await repo.createDriverUser({
      clerkUserId: "user_sw_drv",
      email: "driver+clerk_test@example.com",
      fullName: "Switch Driver",
      vehicleMakeModel: "Toyota Innova",
      vehiclePlateNumber: "MH02SW1002",
      seatCapacity: 4,
      luggageCapacity: 4,
      licenseNumber: "MH02-SW-1002",
      licenseExpiryDate: new Date("2030-12-31"),
      rcNumber: "RC-SW-1002",
    });
    await repo.createAdminUser({
      clerkUserId: "user_sw_adm",
      email: "admin+clerk_test@example.com",
      fullName: "Switch Admin",
    });

    const accounts = [
      {
        role: "PASSENGER",
        token: "live-clerk:user_sw_pass:passenger+clerk_test@example.com",
        allowed: "/passenger/dashboard",
        forbidden: ["/driver/dashboard", "/admin/dashboard"],
      },
      {
        role: "DRIVER",
        token: "live-clerk:user_sw_drv:driver+clerk_test@example.com",
        allowed: "/driver/dashboard",
        forbidden: ["/passenger/dashboard", "/admin/dashboard"],
      },
      {
        role: "ADMIN",
        token: "live-clerk:user_sw_adm:admin+clerk_test@example.com",
        allowed: "/admin/dashboard",
        forbidden: ["/passenger/dashboard", "/driver/dashboard"],
      },
    ] as const;

    // Exercise all 6 directed transitions: P->D, P->A, D->P, D->A, A->P, A->D
    for (const from of accounts) {
      for (const to of accounts) {
        if (from.role === to.role) continue;
        const meFrom = await fetch(`${baseUrl}/auth/me`, {
          headers: { Authorization: `Bearer ${from.token}` },
        });
        assert.equal(meFrom.status, 200);
        assert.equal(meFrom.headers.get("cache-control"), "no-store, private");
        assert.equal(((await meFrom.json()) as SessionResponseDto).user?.role, from.role);

        const meTo = await fetch(`${baseUrl}/auth/me`, {
          headers: { Authorization: `Bearer ${to.token}` },
        });
        assert.equal(meTo.status, 200);
        assert.equal(meTo.headers.get("cache-control"), "no-store, private");
        assert.equal(((await meTo.json()) as SessionResponseDto).user?.role, to.role);

        const okDash = await fetch(`${baseUrl}${to.allowed}`, {
          headers: { Authorization: `Bearer ${to.token}` },
        });
        assert.equal(okDash.status, 200, `${to.role} should access ${to.allowed}`);

        for (const denied of to.forbidden) {
          const deniedRes = await fetch(`${baseUrl}${denied}`, {
            headers: { Authorization: `Bearer ${to.token}` },
          });
          assert.equal(deniedRes.status, 403, `${to.role} must be blocked from ${denied}`);
        }
      }
    }

    // Production guard blocks +clerk_test@example.com and @aeropool.local accounts
    assert.equal(isDevelopmentTestAccountEmail("passenger+clerk_test@example.com"), true);
    assert.equal(isDevelopmentTestAccountEmail("driver.dev@aeropool.local"), true);
    assert.equal(isDevelopmentTestAccountEmail("real.user@gmail.com"), false);

    const prevNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    try {
      const blockedRes = await fetch(`${baseUrl}/auth/me`, {
        headers: { Authorization: "Bearer live-clerk:user_sw_pass:passenger+clerk_test@example.com" },
      });
      assert.equal(blockedRes.status, 403);
      const blockedBody = (await blockedRes.json()) as { error: { code: string } };
      assert.equal(blockedBody.error.code, "DEV_TEST_ACCOUNT_FORBIDDEN");
    } finally {
      process.env.NODE_ENV = prevNodeEnv;
    }
  });

  it("refuses unsafe dev seeding environments and seeds all 3 dev accounts idempotently", async () => {
    const safeEnv = {
      NODE_ENV: "development",
      CLERK_PUBLISHABLE_KEY: "pk_test_example",
      CLERK_SECRET_KEY: "sk_test_example",
      DATABASE_URL: "postgresql://user:pass@ep-cool-dev.us-east-1.aws.neon.tech/neondb",
    };

    assert.doesNotThrow(() => assertSafeDevSeedingEnvironment(safeEnv, { confirmDev: true }));
    assert.throws(
      () => assertSafeDevSeedingEnvironment(safeEnv, { confirmDev: false }),
      /confirm-dev/i,
    );
    assert.throws(
      () =>
        assertSafeDevSeedingEnvironment(
          { ...safeEnv, NODE_ENV: "production" },
          { confirmDev: true },
        ),
      /production/i,
    );
    assert.throws(
      () =>
        assertSafeDevSeedingEnvironment(
          { ...safeEnv, CLERK_SECRET_KEY: "sk_live_danger" },
          { confirmDev: true },
        ),
      /test-mode/i,
    );
    assert.throws(
      () =>
        assertSafeDevSeedingEnvironment(
          { ...safeEnv, DATABASE_URL: "postgresql://user:pass@ep-prod-db.neon.tech/aeropool" },
          { confirmDev: true },
        ),
      /production database/i,
    );

    const pw = generateSecureRandomPassword();
    assert.ok(pw.length >= 18);

    const repo = new InMemoryAuthRepository();
    const clerkUsers = new Map<string, { id: string; email: string; firstName: string; lastName: string }>();
    const passwordUpdates: string[] = [];
    let nextId = 1;

    // Seed an existing real user that must remain untouched
    const realUser = await repo.createAdminUser({
      clerkUserId: "user_real_owner",
      email: "owner@real-domain.com",
      fullName: "Real Owner",
    });

    const deps: SeedDevAccountsDeps = {
      findClerkUserByEmail: async (email) => {
        const found = clerkUsers.get(email.toLowerCase());
        if (!found) return null;
        return {
          id: found.id,
          primaryEmailAddressId: `e_${found.id}`,
          emailAddresses: [
            { id: `e_${found.id}`, emailAddress: found.email, verification: { status: "verified" } },
          ],
          primaryPhoneNumberId: null,
          phoneNumbers: [],
          firstName: found.firstName,
          lastName: found.lastName,
        };
      },
      createClerkUser: async (input) => {
        const id = `user_dev_${nextId++}`;
        const rec = { id, email: input.email.toLowerCase(), firstName: input.firstName, lastName: input.lastName };
        clerkUsers.set(rec.email, rec);
        return {
          id,
          primaryEmailAddressId: `e_${id}`,
          emailAddresses: [{ id: `e_${id}`, emailAddress: rec.email, verification: { status: "verified" } }],
          primaryPhoneNumberId: null,
          phoneNumbers: [],
          firstName: rec.firstName,
          lastName: rec.lastName,
        };
      },
      updateClerkUserPassword: async (id) => {
        passwordUpdates.push(id);
      },
      adminProvisioning: {
        getClerkUser: async (id) => {
          const found = [...clerkUsers.values()].find((u) => u.id === id)!;
          return {
            id: found.id,
            primaryEmailAddressId: `e_${found.id}`,
            emailAddresses: [{ id: `e_${found.id}`, emailAddress: found.email, verification: { status: "verified" } }],
            primaryPhoneNumberId: null,
            phoneNumbers: [],
            firstName: found.firstName,
            lastName: found.lastName,
          };
        },
        findUserByClerkUserId: async (id) => {
          const u = [...repo.users.values()].find((x) => x.clerkUserId === id);
          return u ? { id: u.id, clerkUserId: u.clerkUserId, email: u.email, role: u.role, isActive: u.isActive } : null;
        },
        findUserByEmail: async (email) => {
          const u = [...repo.users.values()].find((x) => x.email === email.toLowerCase());
          return u ? { id: u.id, clerkUserId: u.clerkUserId, email: u.email, role: u.role, isActive: u.isActive } : null;
        },
        createAdminUser: (input) => repo.createAdminUser(input),
        updateUserRoleAndStatus: async (userId, data) => {
          const u = repo.users.get(userId)!;
          u.role = data.role;
          u.isActive = data.isActive;
          if (data.clerkUserId) u.clerkUserId = data.clerkUserId;
          return { id: u.id, clerkUserId: u.clerkUserId, email: u.email, role: u.role, isActive: u.isActive };
        },
      },
      upsertVerifiedPassenger: async (input) => {
        const existing = await repo.findUserByClerkUserId(input.clerkUserId);
        if (existing) return { userId: existing.id, verificationStatus: "VERIFIED" };
        const created = await repo.createPassengerUser({
          clerkUserId: input.clerkUserId,
          email: input.email,
          fullName: input.fullName,
          preferredTerminal: input.preferredTerminal,
          documentType: input.documentType,
          documentReference: input.documentReference,
        });
        return { userId: created.id, verificationStatus: "VERIFIED" };
      },
      upsertApprovedDriver: async (input) => {
        const existing = await repo.findUserByClerkUserId(input.clerkUserId);
        if (existing) {
          return {
            userId: existing.id,
            verificationStatus: "VERIFIED",
            vehiclePlateNumber: input.vehiclePlateNumber,
          };
        }
        const created = await repo.createDriverUser({
          clerkUserId: input.clerkUserId,
          email: input.email,
          fullName: input.fullName,
          vehicleMakeModel: input.vehicleMakeModel,
          vehiclePlateNumber: input.vehiclePlateNumber,
          seatCapacity: input.seatCapacity,
          luggageCapacity: input.luggageCapacity,
          licenseNumber: input.licenseNumber,
          licenseExpiryDate: input.licenseExpiryDate,
          rcNumber: input.rcNumber,
          commercialPermitRef: input.commercialPermitRef,
        });
        return {
          userId: created.id,
          verificationStatus: "VERIFIED",
          vehiclePlateNumber: input.vehiclePlateNumber,
        };
      },
    };

    const run1 = await seedDevelopmentTestAccounts(deps);
    assert.equal(run1.summaries.length, 3);
    assert.equal(run1.summaries.every((s) => s.clerkAction === "created"), true);
    assert.equal(passwordUpdates.length, 0);

    // Repeat run is fully idempotent — preserves passwords, creates zero duplicates, preserves real user
    const run2 = await seedDevelopmentTestAccounts(deps, {
      existingCredentials: run1.credentialsFile,
    });
    assert.equal(run2.summaries.every((s) => s.clerkAction === "existing"), true);
    assert.equal(run2.summaries.every((s) => s.passwordStatus === "preserved"), true);
    assert.equal(clerkUsers.size, 3);
    assert.equal(repo.users.size, 4);
    assert.equal(repo.users.get(realUser.id)?.role, "ADMIN");
  });
});
