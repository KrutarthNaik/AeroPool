import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import type { ApiHealthResponse } from "@aeropool/shared";
import type { Request, Response } from "express";
import { createApp } from "../app.js";
import { loadEnv } from "../config/env.js";
import { errorHandler } from "../shared/middleware/error-handler.js";

describe("@aeropool/api configuration and health endpoint", () => {
  it("defaults safely to mock integration modes when no external secrets are provided", () => {
    const env = loadEnv({ NODE_ENV: "test" });

    assert.equal(env.DEFAULT_AIRPORT_CODE, "BOM");
    assert.deepEqual(env.integrations, {
      auth: "mock",
      maps: "mock",
      flights: "mock",
      razorpay: "mock",
      notifications: "mock",
    });
  });

  it("throws when a non-mock integration mode is enabled without required credentials", () => {
    assert.throws(
      () =>
        loadEnv({
          NODE_ENV: "test",
          PAYMENT_PROVIDER_MODE: "sandbox",
        }),
      /PAYMENT_PROVIDER_MODE/,
    );

    assert.throws(
      () =>
        loadEnv({
          NODE_ENV: "test",
          MAPS_PROVIDER_MODE: "live",
        }),
      /GEOAPIFY_API_KEY/,
    );

    assert.throws(
      () =>
        loadEnv({
          NODE_ENV: "test",
          FLIGHT_PROVIDER_MODE: "live",
        }),
      /AVIATIONSTACK_API_KEY/,
    );

    assert.throws(
      () =>
        loadEnv({
          NODE_ENV: "test",
          FLIGHT_PROVIDER_MODE: "live",
          AVIATIONSTACK_API_KEY: "test-key",
          AVIATIONSTACK_BASE_URL: "http://api.aviationstack.com/v1",
        }),
      /HTTPS/,
    );

    assert.throws(
      () =>
        loadEnv({
          NODE_ENV: "test",
          DATABASE_URL:
            "postgresql://user:pass@ep-demo-pooler.ap-southeast-1.aws.neon.tech/neondb?sslmode=require",
        }),
      /DIRECT_URL/,
    );

    assert.throws(
      () =>
        loadEnv({
          NODE_ENV: "test",
          DATABASE_URL:
            "postgresql://user:pass@ep-demo-pooler.ap-southeast-1.aws.neon.tech/neondb?sslmode=require",
          DIRECT_URL:
            "postgresql://user:pass@ep-demo-pooler.ap-southeast-1.aws.neon.tech/neondb?sslmode=require",
        }),
      /non-pooled/,
    );

    assert.throws(
      () =>
        loadEnv({
          NODE_ENV: "test",
          AUTH_PROVIDER_MODE: "live",
          CLERK_PUBLISHABLE_KEY: "pk_test_valid",
          CLERK_SECRET_KEY: "sk_test_PASTE_YOUR_CLERK_SECRET_KEY_HERE",
        }),
      /CLERK_SECRET_KEY/,
    );
  });

  it("auto-enables live auth mode when valid Clerk keys are present and AUTH_PROVIDER_MODE is omitted", () => {
    const autoLive = loadEnv({
      NODE_ENV: "development",
      CLERK_PUBLISHABLE_KEY: "pk_test_configured_key",
      CLERK_SECRET_KEY: "sk_test_configured_secret_value",
    });
    assert.equal(autoLive.AUTH_PROVIDER_MODE, "live");
    assert.equal(autoLive.integrations.auth, "live");

    const explicitMock = loadEnv({
      NODE_ENV: "test",
      CLERK_PUBLISHABLE_KEY: "pk_test_configured_key",
      CLERK_SECRET_KEY: "sk_test_configured_secret_value",
      AUTH_PROVIDER_MODE: "mock",
    });
    assert.equal(explicitMock.AUTH_PROVIDER_MODE, "mock");
  });

  it("parses multi-origin CORS_ORIGIN values and maps Prisma errors to structured HTTP responses", () => {
    const env = loadEnv({
      NODE_ENV: "test",
      CORS_ORIGIN: "http://localhost:3000, http://localhost:3001",
    });
    assert.deepEqual(env.corsOrigins, ["http://localhost:3000", "http://localhost:3001"]);

    const runError = (err: unknown) => {
      let status = 0;
      let body: unknown = null;
      const res = {
        status(code: number) {
          status = code;
          return this;
        },
        json(payload: unknown) {
          body = payload;
        },
      } as unknown as Response;
      errorHandler(err, {} as Request, res, () => {});
      return { status, body: body as { error: { code: string } } };
    };

    const conflict = runError({ code: "P2002", meta: { target: ["phone"] } });
    assert.equal(conflict.status, 409);
    assert.equal(conflict.body.error.code, "CONFLICT");

    const dbAuthFail = runError({ code: "P1000" });
    assert.equal(dbAuthFail.status, 503);
    assert.equal(dbAuthFail.body.error.code, "DATABASE_AUTH_FAILED");

    const dbDown = runError({ name: "PrismaClientInitializationError", code: "P1001" });
    assert.equal(dbDown.status, 503);
    assert.equal(dbDown.body.error.code, "DATABASE_UNAVAILABLE");

    const schemaOutdated = runError({ code: "P2022" });
    assert.equal(schemaOutdated.status, 503);
    assert.equal(schemaOutdated.body.error.code, "DATABASE_SCHEMA_OUTDATED");
  });

  it("serves GET /api/v1/health with BOM airport and integration modes", async () => {
    const env = loadEnv({ NODE_ENV: "test" });
    const app = createApp(env, {
      dbHealthCheck: async () => ({
        connected: true,
        postgisVersion: "3.6",
        latencyMs: 12,
      }),
    });
    const server = createServer(app);

    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => resolve());
    });

    try {
      const address = server.address() as AddressInfo;
      const response = await fetch(`http://127.0.0.1:${address.port}/api/v1/health`);
      assert.equal(response.status, 200);

      const body = (await response.json()) as ApiHealthResponse;
      assert.equal(body.success, true);
      assert.equal(body.service, "aeropool-api");
      assert.equal(body.activeAirport, "BOM");
      assert.equal(body.integrations.razorpay, "mock");
      assert.ok(body.modules.includes("matching"));
      assert.ok(body.modules.includes("routing"));

      const dbRes = await fetch(`http://127.0.0.1:${address.port}/api/v1/health/db`);
      assert.equal(dbRes.status, 200);
      const dbBody = (await dbRes.json()) as {
        success: boolean;
        database: string;
        postgisVersion: string;
      };
      assert.equal(dbBody.success, true);
      assert.equal(dbBody.database, "connected");
      assert.equal(dbBody.postgisVersion, "3.6");
    } finally {
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    }
  });

  it("returns 503 DATABASE_UNAVAILABLE on GET /api/v1/health/db when disconnected", async () => {
    const env = loadEnv({ NODE_ENV: "test" });
    const app = createApp(env, {
      dbHealthCheck: async () => ({
        connected: false,
        postgisVersion: null,
        latencyMs: 5,
      }),
    });
    const server = createServer(app);

    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => resolve());
    });

    try {
      const address = server.address() as AddressInfo;
      const dbRes = await fetch(`http://127.0.0.1:${address.port}/api/v1/health/db`);
      assert.equal(dbRes.status, 503);
      const dbBody = (await dbRes.json()) as { error: { code: string } };
      assert.equal(dbBody.error.code, "DATABASE_UNAVAILABLE");
    } finally {
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    }
  });
});
