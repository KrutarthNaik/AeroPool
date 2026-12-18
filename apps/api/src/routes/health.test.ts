import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import type { ApiHealthResponse } from "@aeropool/shared";
import { createApp } from "../app.js";
import { loadEnv } from "../config/env.js";

describe("@aeropool/api configuration and health endpoint", () => {
  it("defaults safely to mock integration modes when no external secrets are provided", () => {
    const env = loadEnv({ NODE_ENV: "test" });

    assert.equal(env.DEFAULT_AIRPORT_CODE, "BOM");
    assert.deepEqual(env.integrations, {
      auth: "mock",
      maps: "mock",
      flightAware: "mock",
      razorpay: "mock",
      fcm: "mock",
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
          FLIGHT_PROVIDER_MODE: "live",
        }),
      /FLIGHT_PROVIDER_MODE/,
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

  it("serves GET /api/v1/health with BOM airport and integration modes", async () => {
    const env = loadEnv({ NODE_ENV: "test" });
    const app = createApp(env);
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
    } finally {
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    }
  });
});
