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
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Request } from "express";
import { createApp } from "../../app.js";
import { loadEnv } from "../../config/env.js";
import { AppError } from "../../shared/errors/app-error.js";
import {
  isDevelopmentTestAccountEmail,
  resolveAndLinkUser,
  resolveUserOrRelinkCandidate,
} from "../../shared/middleware/auth.middleware.js";
import { provisionAdminBySupabaseUserId } from "./admin-provisioning.js";
import { InMemoryAuthRepository } from "./auth.repository.js";
import {
  assertSafeDevSeedingEnvironment,
  generateSecureRandomPassword,
  seedDevelopmentTestAccounts,
  type SeedDevAccountsDeps,
} from "./dev-accounts-seeder.js";
import {
  assertValidProductionProvisioningRequest,
  provisionProductionTestAccounts,
  type ProvisionProdAccountsDeps,
} from "./prod-accounts-provisioning.js";
import {
  LiveSupabaseIdentityResolver,
  MockAuthIdentityResolver,
  type AuthIdentity,
  type AuthIdentityResolver,
} from "./supabase-verifier.js";

const ADMIN_SECRET = "test-admin-provisioning-secret-1234";

class StubLiveSupabaseResolver implements AuthIdentityResolver {
  public readonly mode = "live" as const;

  public async resolveRequestIdentity(req: Request): Promise<AuthIdentity | null> {
    const authHeader = req.headers.authorization;
    if (!authHeader) return null;
    if (!authHeader.startsWith("Bearer live-supa:")) {
      throw new AppError("Invalid or expired Supabase session token.", 401, "INVALID_SESSION");
    }
    const [, userId, email, verifiedFlag] = authHeader.slice(7).split(":");
    if (!userId) {
      throw new AppError("Invalid or expired Supabase session token.", 401, "INVALID_SESSION");
    }
    return {
      supabaseUserId: userId,
      email: email?.toLowerCase() ?? null,
      emailVerified: verifiedFlag !== "unverified",
      fullName: "Live Supabase User",
      phone: null,
      isMock: false,
    };
  }
}

describe("@aeropool/api Supabase authentication, RBAC, relinking & verification", () => {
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
    const resolver = live ? new StubLiveSupabaseResolver() : new MockAuthIdentityResolver();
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

  it("prompts unregistered Supabase user -> registers Passenger with PENDING verification", async () => {
    const { baseUrl } = await startTestServer();
    const token = "mock-auth:supa_pass_1:asha@aeropool-test.in";

    const meRes = await fetch(`${baseUrl}/auth/me`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(meRes.status, 200);
    assert.equal(meRes.headers.get("cache-control"), "no-store, private");
    const meBody = (await meRes.json()) as SessionResponseDto;
    assert.equal(meBody.authenticated, true);
    assert.equal(meBody.needsRegistration, true);
    assert.equal(meBody.email, "asha@aeropool-test.in");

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

    // Retrying registration for the same user + same role is idempotent (200)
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

    // Duplicate phone number receives 409 CONFLICT
    const dupPhoneRes = await fetch(`${baseUrl}/auth/register/passenger`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer mock-auth:supa_pass_dup:dup@aeropool-test.in",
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
    const driverToken = "mock-auth:supa_drv_1:rohan@aeropool-test.in";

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

    assert.equal(
      (await fetch(`${baseUrl}/passenger/dashboard`, { headers: { Authorization: `Bearer ${driverToken}` } })).status,
      403,
    );
    assert.equal(
      (await fetch(`${baseUrl}/admin/dashboard`, { headers: { Authorization: `Bearer ${driverToken}` } })).status,
      403,
    );
    assert.equal((await fetch(`${baseUrl}/driver/dashboard`)).status, 401);
  });

  it("requires explicit verified-email relinking for legacy Clerk accounts and preserves clerkUserId & role", async () => {
    const { baseUrl, repo } = await startTestServer({}, true);

    const legacyId = "legacy-clerk-user-1";
    repo.users.set(legacyId, {
      id: legacyId,
      supabaseUserId: null,
      clerkUserId: "user_legacyClerk123",
      firebaseUid: null,
      phone: "+919820000044",
      email: "legacy@aeropool.in",
      fullName: "Legacy Admin",
      role: "ADMIN",
      isActive: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    // Unverified email cannot see relink candidate or auto-link
    const unverifiedMe = await fetch(`${baseUrl}/auth/me`, {
      headers: { Authorization: "Bearer live-supa:11111111-1111-1111-1111-111111111111:legacy@aeropool.in:unverified" },
    });
    const unverifiedBody = (await unverifiedMe.json()) as SessionResponseDto;
    assert.equal(unverifiedBody.needsAccountRelink, false);
    assert.equal(unverifiedBody.user, null);

    // Unverified email rejected at /auth/relink
    const unverifiedRelink = await fetch(`${baseUrl}/auth/relink`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer live-supa:11111111-1111-1111-1111-111111111111:legacy@aeropool.in:unverified",
      },
      body: JSON.stringify({ confirmEmail: "legacy@aeropool.in" }),
    });
    assert.equal(unverifiedRelink.status, 400);

    // Verified email returns needsAccountRelink=true without silently overwriting clerkUserId
    const verifiedToken = "live-supa:22222222-2222-2222-2222-222222222222:legacy@aeropool.in:verified";
    const meRes = await fetch(`${baseUrl}/auth/me`, {
      headers: { Authorization: `Bearer ${verifiedToken}` },
    });
    assert.equal(meRes.status, 200);
    assert.equal(meRes.headers.get("cache-control"), "no-store, private");
    const meBody = (await meRes.json()) as SessionResponseDto;
    assert.equal(meBody.needsAccountRelink, true);
    assert.equal(meBody.relinkCandidate?.role, "ADMIN");
    assert.equal(meBody.user, null);
    assert.equal(repo.users.get(legacyId)?.supabaseUserId, null);

    // Explicit confirmation links supabaseUserId while preserving clerkUserId and ADMIN role
    const relinkRes = await fetch(`${baseUrl}/auth/relink`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${verifiedToken}`,
      },
      body: JSON.stringify({ confirmEmail: "legacy@aeropool.in" }),
    });
    assert.equal(relinkRes.status, 200);
    const relinkBody = (await relinkRes.json()) as SessionResponseDto;
    assert.equal(relinkBody.user?.id, legacyId);
    assert.equal(relinkBody.user?.role, "ADMIN");
    assert.equal(relinkBody.user?.clerkUserId, "user_legacyClerk123");
    assert.equal(relinkBody.user?.supabaseUserId, "22222222-2222-2222-2222-222222222222");

    // Different Supabase user cannot steal an already-linked account
    const hijackRes = await fetch(`${baseUrl}/auth/relink`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer live-supa:33333333-3333-3333-3333-333333333333:legacy@aeropool.in:verified",
      },
      body: JSON.stringify({ confirmEmail: "legacy@aeropool.in" }),
    });
    assert.equal(hijackRes.status, 409);
  });

  it("restricts admin creation to authorized provisioning and enforces verification rules", async () => {
    const { baseUrl } = await startTestServer({}, true);
    const adminToken = "live-supa:aaaa1111-1111-1111-1111-111111111111:admin@aeropool.in:verified";

    assert.equal(
      (
        await fetch(`${baseUrl}/auth/register/admin`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${adminToken}` },
          body: JSON.stringify({ fullName: "Fake Admin" }),
        })
      ).status,
      403,
    );

    assert.equal(
      (
        await fetch(`${baseUrl}/auth/admin/provision`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${adminToken}`,
            "x-admin-provision-secret": "wrong-secret",
          },
          body: JSON.stringify({ fullName: "Real Admin" }),
        })
      ).status,
      403,
    );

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

    const passengerToken = "live-supa:bbbb1111-1111-1111-1111-111111111111:live@aeropool.in:verified";
    const passengerReg = await fetch(`${baseUrl}/auth/register/passenger`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${passengerToken}` },
      body: JSON.stringify({
        fullName: "Live Passenger",
        documentType: "PASSPORT",
        documentReference: "L1234567",
      }),
    });
    assert.equal(passengerReg.status, 201);

    const adminDash = (await (
      await fetch(`${baseUrl}/admin/dashboard`, { headers: { Authorization: `Bearer ${adminToken}` } })
    ).json()) as AdminDashboardDto;
    const profileId = adminDash.passengers[0]!.profileId;

    const verifyRes = await fetch(`${baseUrl}/admin/verifications/passenger/${profileId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${adminToken}` },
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

    const passengerToken = "mock-auth:user_mock_1:mock@aeropool-test.in";
    await fetch(`${baseUrl}/auth/register/passenger`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${passengerToken}` },
      body: JSON.stringify({
        fullName: "Mock Passenger",
        documentType: "PAN",
        documentReference: "ABCDE1234F",
      }),
    });

    const adminToken = "mock-auth:user_admin_mock:ops@aeropool.in";
    assert.equal(
      (await fetch(`${baseUrl}/auth/me`, { headers: { Authorization: `Bearer ${adminToken}` } })).status,
      200,
    );
    const dash = (await (
      await fetch(`${baseUrl}/admin/dashboard`, { headers: { Authorization: `Bearer ${adminToken}` } })
    ).json()) as AdminDashboardDto;
    const mockProfileId = dash.passengers[0]!.profileId;

    assert.equal(
      (
        await fetch(`${baseUrl}/admin/verifications/passenger/${mockProfileId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${adminToken}` },
          body: JSON.stringify({ status: "VERIFIED" }),
        })
      ).status,
      400,
    );

    assert.equal(
      (await fetch(`${baseUrl}/auth/me`, { headers: { Authorization: "Bearer invalid-token" } })).status,
      401,
    );

    const expiredRes = await fetch(`${baseUrl}/auth/me`, {
      headers: { Authorization: "Bearer expired:token" },
    });
    assert.equal(expiredRes.status, 401);
    assert.equal(((await expiredRes.json()) as { error: { code: string } }).error.code, "SESSION_EXPIRED");

    await fetch(`${baseUrl}/auth/register/passenger`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${passengerToken}` },
      body: JSON.stringify({}),
    });
    await fetch(`${baseUrl}/auth/register/passenger`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${passengerToken}` },
      body: JSON.stringify({}),
    });
    const rateLimited = await fetch(`${baseUrl}/auth/register/passenger`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${passengerToken}` },
      body: JSON.stringify({}),
    });
    assert.equal(rateLimited.status, 429);
    assert.ok(rateLimited.headers.get("retry-after"));
  });

  it("verifies Supabase Bearer JWTs via auth.getUser, blocks account takeover, and disables mock auth in production", async () => {
    let expiredMode = false;
    const fakeSupabaseAdmin = {
      auth: {
        getUser: async (jwt: string) => {
          if (expiredMode) {
            return { data: { user: null }, error: { message: "JWT expired" } };
          }
          if (jwt !== "eyJ.valid.token") {
            return { data: { user: null }, error: { message: "invalid jwt" } };
          }
          return {
            data: {
              user: {
                id: "11111111-2222-3333-4444-555555555555",
                email: "verified@aeropool.in",
                email_confirmed_at: "2026-12-23T00:00:00Z",
                phone: "",
                user_metadata: { full_name: "Verified Rider" },
              },
            },
            error: null,
          };
        },
      },
    } as unknown as SupabaseClient;

    const liveResolver = new LiveSupabaseIdentityResolver(fakeSupabaseAdmin);
    const validIdentity = await liveResolver.resolveRequestIdentity({
      headers: { authorization: "Bearer eyJ.valid.token" },
    } as Request);
    assert.equal(validIdentity?.supabaseUserId, "11111111-2222-3333-4444-555555555555");
    assert.equal(validIdentity?.email, "verified@aeropool.in");
    assert.equal(validIdentity?.emailVerified, true);
    assert.equal(validIdentity?.fullName, "Verified Rider");

    expiredMode = true;
    await assert.rejects(
      () =>
        liveResolver.resolveRequestIdentity({
          headers: { authorization: "Bearer eyJ.expired.token" },
        } as Request),
      (err: unknown) =>
        err instanceof AppError && err.statusCode === 401 && err.code === "SESSION_EXPIRED",
    );

    const repo = new InMemoryAuthRepository();
    await repo.createPassengerUser({
      supabaseUserId: "99999999-2222-3333-4444-555555555555",
      email: "victim@aeropool.in",
      fullName: "Original User",
      documentType: "PASSPORT",
      documentReference: "V112233",
    });

    assert.equal(
      await resolveAndLinkUser(repo, {
        supabaseUserId: "88888888-2222-3333-4444-555555555555",
        email: "victim@aeropool.in",
        emailVerified: false,
        fullName: "Attacker",
        phone: null,
        isMock: false,
      }),
      null,
    );

    const resLegacy = await resolveUserOrRelinkCandidate(repo, {
      supabaseUserId: "77777777-2222-3333-4444-555555555555",
      email: "victim@aeropool.in",
      emailVerified: true,
      fullName: "Other User",
      phone: null,
      isMock: false,
    });
    assert.equal(resLegacy.user, null);
    assert.equal(resLegacy.relinkCandidate, null);

    const prevNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    try {
      const mockResolver = new MockAuthIdentityResolver();
      await assert.rejects(
        () =>
          mockResolver.resolveRequestIdentity({
            headers: { authorization: "Bearer mock-auth:u1:a@b.com" },
          } as Request),
        (err: unknown) =>
          err instanceof AppError && err.statusCode === 500 && err.code === "AUTH_CONFIG_ERROR",
      );
    } finally {
      process.env.NODE_ENV = prevNodeEnv;
    }
  });

  it("provisions admins idempotently by Supabase UUID and handles all 6 account-switching combinations", async () => {
    const repo = new InMemoryAuthRepository();
    const adminUuid = "10000000-0000-4000-8000-000000000001";
    const passUuid = "10000000-0000-4000-8000-000000000002";
    const deps = {
      getSupabaseUser: async (id: string) => ({
        id,
        email: id === adminUuid ? "boss@aeropool.in" : "existing@aeropool.in",
        emailVerified: true,
        phone: null,
        fullName: "Ops Admin",
      }),
      findUserBySupabaseUserId: async (id: string) => {
        const u = [...repo.users.values()].find((x) => x.supabaseUserId === id);
        return u
          ? { id: u.id, supabaseUserId: u.supabaseUserId, clerkUserId: u.clerkUserId, email: u.email, role: u.role, isActive: u.isActive }
          : null;
      },
      findUserByEmail: async (email: string) => {
        const u = [...repo.users.values()].find((x) => x.email === email.toLowerCase());
        return u
          ? { id: u.id, supabaseUserId: u.supabaseUserId, clerkUserId: u.clerkUserId, email: u.email, role: u.role, isActive: u.isActive }
          : null;
      },
      createAdminUser: (input: { supabaseUserId: string; email?: string; phone?: string; fullName: string }) =>
        repo.createAdminUser(input),
      updateUserRoleAndStatus: async (
        userId: string,
        data: { role: "PASSENGER" | "DRIVER" | "ADMIN"; isActive: boolean; supabaseUserId?: string },
      ) => {
        const u = repo.users.get(userId)!;
        u.role = data.role;
        u.isActive = data.isActive;
        if (data.supabaseUserId) u.supabaseUserId = data.supabaseUserId;
        return { id: u.id, supabaseUserId: u.supabaseUserId, clerkUserId: u.clerkUserId, email: u.email, role: u.role, isActive: u.isActive };
      },
    };

    await assert.rejects(
      () => provisionAdminBySupabaseUserId(deps, { supabaseUserId: "not-a-uuid" }),
      (err: unknown) => err instanceof AppError && err.code === "INVALID_SUPABASE_USER_ID",
    );

    const created = await provisionAdminBySupabaseUserId(deps, { supabaseUserId: adminUuid });
    assert.equal(created.action, "created");
    const repeat = await provisionAdminBySupabaseUserId(deps, { supabaseUserId: adminUuid });
    assert.equal(repeat.action, "already_admin");

    const existingPassenger = await repo.createPassengerUser({
      supabaseUserId: passUuid,
      email: "existing@aeropool.in",
      fullName: "Existing Passenger",
      documentType: "PASSPORT",
      documentReference: "EX123456",
    });
    await assert.rejects(
      () => provisionAdminBySupabaseUserId(deps, { supabaseUserId: passUuid }),
      (err: unknown) => err instanceof AppError && err.statusCode === 409 && err.code === "ROLE_CONFLICT",
    );
    const promoted = await provisionAdminBySupabaseUserId(deps, {
      supabaseUserId: passUuid,
      promoteExisting: true,
    });
    assert.equal(promoted.action, "promoted");
    assert.equal(promoted.userId, existingPassenger.id);

    // 6-way account switching + production test-account block
    const { baseUrl, repo: swRepo } = await startTestServer({}, true);
    await swRepo.createPassengerUser({
      supabaseUserId: "20000000-0000-4000-8000-000000000001",
      email: "passenger@example.com",
      fullName: "Switch Passenger",
      documentType: "PASSPORT",
      documentReference: "SW-PASS-01",
    });
    await swRepo.createDriverUser({
      supabaseUserId: "20000000-0000-4000-8000-000000000002",
      email: "driver@example.com",
      fullName: "Switch Driver",
      vehicleMakeModel: "Toyota Innova",
      vehiclePlateNumber: "MH02SW1002",
      seatCapacity: 4,
      luggageCapacity: 4,
      licenseNumber: "MH02-SW-1002",
      licenseExpiryDate: new Date("2030-12-31"),
      rcNumber: "RC-SW-1002",
    });
    await swRepo.createAdminUser({
      supabaseUserId: "20000000-0000-4000-8000-000000000003",
      email: "admin@example.com",
      fullName: "Switch Admin",
    });

    const accounts = [
      { role: "PASSENGER", token: "live-supa:20000000-0000-4000-8000-000000000001:passenger@example.com:verified", allowed: "/passenger/dashboard", forbidden: ["/driver/dashboard", "/admin/dashboard"] },
      { role: "DRIVER", token: "live-supa:20000000-0000-4000-8000-000000000002:driver@example.com:verified", allowed: "/driver/dashboard", forbidden: ["/passenger/dashboard", "/admin/dashboard"] },
      { role: "ADMIN", token: "live-supa:20000000-0000-4000-8000-000000000003:admin@example.com:verified", allowed: "/admin/dashboard", forbidden: ["/passenger/dashboard", "/driver/dashboard"] },
    ] as const;

    for (const from of accounts) {
      for (const to of accounts) {
        if (from.role === to.role) continue;
        assert.equal(
          ((await (await fetch(`${baseUrl}/auth/me`, { headers: { Authorization: `Bearer ${from.token}` } })).json()) as SessionResponseDto).user?.role,
          from.role,
        );
        const meToRes = await fetch(`${baseUrl}/auth/me`, { headers: { Authorization: `Bearer ${to.token}` } });
        assert.equal(meToRes.headers.get("cache-control"), "no-store, private");
        assert.equal(((await meToRes.json()) as SessionResponseDto).user?.role, to.role);
        assert.equal((await fetch(`${baseUrl}${to.allowed}`, { headers: { Authorization: `Bearer ${to.token}` } })).status, 200);
        for (const denied of to.forbidden) {
          assert.equal((await fetch(`${baseUrl}${denied}`, { headers: { Authorization: `Bearer ${to.token}` } })).status, 403);
        }
      }
    }

    assert.equal(isDevelopmentTestAccountEmail("passenger@example.com"), true);
    assert.equal(isDevelopmentTestAccountEmail("driver.dev@aeropool.local"), true);
    assert.equal(isDevelopmentTestAccountEmail("real.user@gmail.com"), false);

    const prevEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    try {
      const blocked = await fetch(`${baseUrl}/auth/me`, {
        headers: { Authorization: "Bearer live-supa:20000000-0000-4000-8000-000000000001:passenger@example.com:verified" },
      });
      assert.equal(blocked.status, 403);
      assert.equal(((await blocked.json()) as { error: { code: string } }).error.code, "DEV_TEST_ACCOUNT_FORBIDDEN");
    } finally {
      process.env.NODE_ENV = prevEnv;
    }
  });

  it("refuses unsafe Supabase dev seeding environments and seeds 3 accounts idempotently", async () => {
    const safeEnv = {
      NODE_ENV: "development",
      SUPABASE_URL: "https://demo.supabase.co",
      SUPABASE_SECRET_KEY: "sb_secret_test_value",
      DATABASE_URL: "postgresql://user:pass@ep-cool-dev.us-east-1.aws.neon.tech/neondb",
    };

    assert.doesNotThrow(() => assertSafeDevSeedingEnvironment(safeEnv, { confirmDev: true }));
    assert.throws(() => assertSafeDevSeedingEnvironment(safeEnv, { confirmDev: false }), /confirm-dev/i);
    assert.throws(() => assertSafeDevSeedingEnvironment({ ...safeEnv, NODE_ENV: "production" }, { confirmDev: true }), /production/i);
    assert.throws(() => assertSafeDevSeedingEnvironment({ ...safeEnv, SUPABASE_SECRET_KEY: "REPLACE_WITH_KEY" }, { confirmDev: true }), /SUPABASE_SECRET_KEY/i);
    assert.throws(() => assertSafeDevSeedingEnvironment({ ...safeEnv, DATABASE_URL: "postgresql://user:pass@ep-prod-db.neon.tech/aeropool" }, { confirmDev: true }), /production database/i);

    assert.ok(generateSecureRandomPassword().length >= 18);

    const repo = new InMemoryAuthRepository();
    const supaUsers = new Map<string, { id: string; email: string; fullName: string }>();
    let seq = 1;
    const realOwner = await repo.createAdminUser({
      supabaseUserId: "90000000-0000-4000-8000-000000000009",
      email: "owner@real-domain.com",
      fullName: "Real Owner",
    });

    const deps: SeedDevAccountsDeps = {
      findSupabaseUserByEmail: async (email) => {
        const u = supaUsers.get(email.toLowerCase());
        return u ? { id: u.id, email: u.email, emailVerified: true, phone: null, fullName: u.fullName } : null;
      },
      createSupabaseUser: async (input) => {
        const id = `30000000-0000-4000-8000-00000000000${seq++}`;
        const rec = { id, email: input.email.toLowerCase(), fullName: input.fullName };
        supaUsers.set(rec.email, rec);
        return { id, email: rec.email, emailVerified: true, phone: null, fullName: rec.fullName };
      },
      updateSupabaseUserPassword: async () => {},
      adminProvisioning: {
        getSupabaseUser: async (id) => {
          const u = [...supaUsers.values()].find((x) => x.id === id)!;
          return { id: u.id, email: u.email, emailVerified: true, phone: null, fullName: u.fullName };
        },
        findUserBySupabaseUserId: async (id) => {
          const u = [...repo.users.values()].find((x) => x.supabaseUserId === id);
          return u ? { id: u.id, supabaseUserId: u.supabaseUserId, clerkUserId: u.clerkUserId, email: u.email, role: u.role, isActive: u.isActive } : null;
        },
        findUserByEmail: async (email) => {
          const u = [...repo.users.values()].find((x) => x.email === email.toLowerCase());
          return u ? { id: u.id, supabaseUserId: u.supabaseUserId, clerkUserId: u.clerkUserId, email: u.email, role: u.role, isActive: u.isActive } : null;
        },
        createAdminUser: (input) => repo.createAdminUser(input),
        updateUserRoleAndStatus: async (userId, data) => {
          const u = repo.users.get(userId)!;
          u.role = data.role;
          u.isActive = data.isActive;
          if (data.supabaseUserId) u.supabaseUserId = data.supabaseUserId;
          return { id: u.id, supabaseUserId: u.supabaseUserId, clerkUserId: u.clerkUserId, email: u.email, role: u.role, isActive: u.isActive };
        },
      },
      upsertVerifiedPassenger: async (input) => {
        const existing = await repo.findUserBySupabaseUserId(input.supabaseUserId);
        if (existing) return { userId: existing.id, verificationStatus: "VERIFIED" };
        const created = await repo.createPassengerUser({
          supabaseUserId: input.supabaseUserId,
          email: input.email,
          fullName: input.fullName,
          preferredTerminal: input.preferredTerminal,
          documentType: input.documentType,
          documentReference: input.documentReference,
        });
        return { userId: created.id, verificationStatus: "VERIFIED" };
      },
      upsertApprovedDriver: async (input) => {
        const existing = await repo.findUserBySupabaseUserId(input.supabaseUserId);
        if (existing) return { userId: existing.id, verificationStatus: "VERIFIED", vehiclePlateNumber: input.vehiclePlateNumber };
        const created = await repo.createDriverUser({
          supabaseUserId: input.supabaseUserId,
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
        return { userId: created.id, verificationStatus: "VERIFIED", vehiclePlateNumber: input.vehiclePlateNumber };
      },
    };

    const run1 = await seedDevelopmentTestAccounts(deps, { supabaseUrl: "https://demo.supabase.co" });
    assert.equal(run1.summaries.every((s) => s.authAction === "created"), true);
    const run2 = await seedDevelopmentTestAccounts(deps, {
      supabaseUrl: "https://demo.supabase.co",
      existingCredentials: run1.credentialsFile,
    });
    assert.equal(run2.summaries.every((s) => s.authAction === "existing"), true);
    assert.equal(run2.summaries.every((s) => s.passwordStatus === "preserved"), true);
    assert.equal(supaUsers.size, 3);
    assert.equal(repo.users.size, 4);
    assert.equal(repo.users.get(realOwner.id)?.role, "ADMIN");
  });

  it("validates and idempotently provisions production accounts with real emails only", async () => {
    const prodEnv = {
      NODE_ENV: "production",
      SUPABASE_URL: "https://prod-demo.supabase.co",
      SUPABASE_SECRET_KEY: "sb_secret_prod_valid_key",
      DATABASE_URL: "postgresql://user:pass@ep-prod.neon.tech/neondb?sslmode=require",
    };
    const validEmails = {
      passengerEmail: "passenger.prod@company.in",
      driverEmail: "driver.prod@company.in",
      adminEmail: "admin.prod@company.in",
    };

    assert.deepEqual(
      assertValidProductionProvisioningRequest(prodEnv, { ...validEmails, confirmProduction: true }),
      validEmails,
    );
    assert.throws(
      () => assertValidProductionProvisioningRequest(prodEnv, { ...validEmails, confirmProduction: false }),
      /confirm-production/i,
    );
    assert.throws(
      () =>
        assertValidProductionProvisioningRequest(prodEnv, {
          ...validEmails,
          passengerEmail: "passenger@example.com",
          confirmProduction: true,
        }),
      /DEV_TEST_ACCOUNT_FORBIDDEN|reserved domain/i,
    );
    assert.throws(
      () =>
        assertValidProductionProvisioningRequest(prodEnv, {
          ...validEmails,
          driverEmail: "driver@aeropool.local",
          confirmProduction: true,
        }),
      /DEV_TEST_ACCOUNT_FORBIDDEN|reserved domain/i,
    );
    assert.throws(
      () =>
        assertValidProductionProvisioningRequest(prodEnv, {
          ...validEmails,
          driverEmail: validEmails.passengerEmail,
          confirmProduction: true,
        }),
      /separate email/i,
    );

    const repo = new InMemoryAuthRepository();
    const supaUsers = new Map<string, { id: string; email: string; fullName: string; emailVerified: boolean }>();
    const passwords = new Map<string, string>();
    let seq = 1;

    const deps: ProvisionProdAccountsDeps = {
      findSupabaseUserByEmail: async (email) => {
        const u = supaUsers.get(email.toLowerCase());
        return u ? { ...u, phone: null } : null;
      },
      createSupabaseUser: async (input) => {
        const id = `40000000-0000-4000-8000-00000000000${seq++}`;
        const rec = { id, email: input.email.toLowerCase(), fullName: input.fullName, emailVerified: true };
        supaUsers.set(rec.email, rec);
        passwords.set(id, input.password);
        return { ...rec, phone: null };
      },
      ensureSupabaseEmailConfirmed: async (id) => {
        for (const u of supaUsers.values()) {
          if (u.id === id) u.emailVerified = true;
        }
      },
      updateSupabaseUserPassword: async (id, pw) => {
        passwords.set(id, pw);
      },
      adminProvisioning: {
        getSupabaseUser: async (id) => {
          const u = [...supaUsers.values()].find((x) => x.id === id)!;
          return { ...u, phone: null };
        },
        findUserBySupabaseUserId: async (id) => {
          const u = [...repo.users.values()].find((x) => x.supabaseUserId === id);
          return u ? { id: u.id, supabaseUserId: u.supabaseUserId, clerkUserId: u.clerkUserId, email: u.email, role: u.role, isActive: u.isActive } : null;
        },
        findUserByEmail: async (email) => {
          const u = [...repo.users.values()].find((x) => x.email === email.toLowerCase());
          return u ? { id: u.id, supabaseUserId: u.supabaseUserId, clerkUserId: u.clerkUserId, email: u.email, role: u.role, isActive: u.isActive } : null;
        },
        createAdminUser: (input) => repo.createAdminUser(input),
        updateUserRoleAndStatus: async (userId, data) => {
          const u = repo.users.get(userId)!;
          u.role = data.role;
          u.isActive = data.isActive;
          if (data.supabaseUserId) u.supabaseUserId = data.supabaseUserId;
          return { id: u.id, supabaseUserId: u.supabaseUserId, clerkUserId: u.clerkUserId, email: u.email, role: u.role, isActive: u.isActive };
        },
      },
      upsertPassengerAccount: async (input) => {
        const existing = await repo.findUserBySupabaseUserId(input.supabaseUserId);
        if (existing) {
          return { userId: existing.id, verificationStatus: input.approveProfile ? "VERIFIED" : "PENDING" };
        }
        const created = await repo.createPassengerUser({
          supabaseUserId: input.supabaseUserId,
          email: input.email,
          fullName: input.fullName,
          preferredTerminal: input.preferredTerminal,
          documentType: input.documentType,
          documentReference: input.documentReference,
        });
        return { userId: created.id, verificationStatus: input.approveProfile ? "VERIFIED" : "PENDING" };
      },
      upsertDriverAccount: async (input) => {
        const existing = await repo.findUserBySupabaseUserId(input.supabaseUserId);
        if (existing) {
          return {
            userId: existing.id,
            verificationStatus: input.approveProfile ? "VERIFIED" : "PENDING",
            vehiclePlateNumber: input.vehiclePlateNumber,
          };
        }
        const created = await repo.createDriverUser({
          supabaseUserId: input.supabaseUserId,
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
          verificationStatus: input.approveProfile ? "VERIFIED" : "PENDING",
          vehiclePlateNumber: input.vehiclePlateNumber,
        };
      },
    };

    // First run defaults passenger & driver verification to PENDING (never silently VERIFIED)
    const run1 = await provisionProductionTestAccounts(deps, {
      emails: validEmails,
      supabaseUrl: prodEnv.SUPABASE_URL,
    });
    assert.equal(run1.summaries.every((s) => s.authAction === "created"), true);
    assert.equal(run1.summaries.find((s) => s.role === "ADMIN")?.adminAction, "created");
    assert.equal(run1.summaries.find((s) => s.role === "PASSENGER")?.verificationStatus, "PENDING");
    assert.equal(run1.summaries.find((s) => s.role === "DRIVER")?.verificationStatus, "PENDING");
    for (const entry of Object.values(run1.credentialsFile.accounts)) {
      assert.ok(entry.password.length >= 22);
    }

    // Second run is idempotent and preserves passwords
    const run2 = await provisionProductionTestAccounts(deps, {
      emails: validEmails,
      supabaseUrl: prodEnv.SUPABASE_URL,
      existingCredentials: run1.credentialsFile,
      approveTestProfiles: true,
    });
    assert.equal(run2.summaries.every((s) => s.authAction === "existing"), true);
    assert.equal(run2.summaries.every((s) => s.passwordStatus === "preserved"), true);
    assert.equal(run2.summaries.find((s) => s.role === "PASSENGER")?.verificationStatus, "VERIFIED");
    assert.equal(run2.summaries.find((s) => s.role === "DRIVER")?.verificationStatus, "VERIFIED");
    assert.equal(supaUsers.size, 3);
    assert.equal(repo.users.size, 3);

    // Rotation explicitly rotates passwords
    const oldAdminPw = run2.credentialsFile.accounts[validEmails.adminEmail]!.password;
    const run3 = await provisionProductionTestAccounts(deps, {
      emails: validEmails,
      supabaseUrl: prodEnv.SUPABASE_URL,
      existingCredentials: run2.credentialsFile,
      rotatePasswords: true,
    });
    assert.equal(run3.summaries.every((s) => s.passwordStatus === "rotated"), true);
    assert.notEqual(run3.credentialsFile.accounts[validEmails.adminEmail]!.password, oldAdminPw);
  });

  it("retries transient Supabase upstream failures once and maps persistent outage to 503 AUTH_VERIFIER_UNAVAILABLE", async () => {
    let calls = 0;
    const flakySupabase = {
      auth: {
        getUser: async () => {
          calls += 1;
          if (calls === 1) {
            return { data: { user: null }, error: { name: "AuthRetryableFetchError", status: 503, message: "Service Unavailable" } };
          }
          return {
            data: {
              user: {
                id: "55555555-2222-3333-4444-555555555555",
                email: "flaky@aeropool.in",
                email_confirmed_at: "2026-12-28T00:00:00Z",
                phone: "",
                user_metadata: { full_name: "Recovered User" },
              },
            },
            error: null,
          };
        },
      },
    } as unknown as SupabaseClient;

    const recoveringResolver = new LiveSupabaseIdentityResolver(flakySupabase, { retryDelayMs: 0 });
    const recovered = await recoveringResolver.resolveRequestIdentity({
      headers: { authorization: "Bearer eyJ.valid.token" },
    } as Request);
    assert.equal(calls, 2);
    assert.equal(recovered?.supabaseUserId, "55555555-2222-3333-4444-555555555555");

    let outageCalls = 0;
    const downSupabase = {
      auth: {
        getUser: async () => {
          outageCalls += 1;
          throw new TypeError("fetch failed");
        },
      },
    } as unknown as SupabaseClient;

    const downResolver = new LiveSupabaseIdentityResolver(downSupabase, { retryDelayMs: 0 });
    await assert.rejects(
      () =>
        downResolver.resolveRequestIdentity({
          headers: { authorization: "Bearer eyJ.valid.token" },
        } as Request),
      (err: unknown) =>
        err instanceof AppError &&
        err.statusCode === 503 &&
        err.code === "AUTH_VERIFIER_UNAVAILABLE",
    );
    assert.equal(outageCalls, 2);
  });

  it("retries transient DB errors once in GET /auth/me and maps persistent P1017/P2024 to 503 DATABASE_UNAVAILABLE", async () => {
    const { baseUrl, repo } = await startTestServer({}, true);
    const originalFind = repo.findUserBySupabaseUserId.bind(repo);
    let attempts = 0;
    repo.findUserBySupabaseUserId = async (id: string) => {
      attempts += 1;
      if (attempts === 1) {
        const err = new Error("Server has closed the connection.") as Error & { code?: string };
        err.code = "P1017";
        throw err;
      }
      return originalFind(id);
    };

    const recoveredRes = await fetch(`${baseUrl}/auth/me`, {
      headers: {
        Authorization: "Bearer live-supa:66666666-2222-3333-4444-555555555555:wake@aeropool.in:verified",
      },
    });
    assert.equal(recoveredRes.status, 200);
    assert.equal(attempts, 2);

    // Persistent P2024 pool timeout -> 503 DATABASE_UNAVAILABLE
    repo.findUserBySupabaseUserId = async () => {
      const err = new Error("Timed out fetching a new connection from the connection pool.") as Error & {
        code?: string;
      };
      err.code = "P2024";
      throw err;
    };
    const poolTimeoutRes = await fetch(`${baseUrl}/auth/me`, {
      headers: {
        Authorization: "Bearer live-supa:77777777-2222-3333-4444-555555555555:pool@aeropool.in:verified",
      },
    });
    assert.equal(poolTimeoutRes.status, 503);
    const poolTimeoutBody = (await poolTimeoutRes.json()) as { error?: { code?: string } };
    assert.equal(poolTimeoutBody.error?.code, "DATABASE_UNAVAILABLE");
  });
});
