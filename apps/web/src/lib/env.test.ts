import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { resolveApiInternalTarget, resolveApiInternalUrl } from "./env.js";

describe("@aeropool/web runtime API URL binding resolution", () => {
  it("uses Vercel Services API_URL binding dynamically at request time without duplicate /api/v1", () => {
    assert.equal(
      resolveApiInternalUrl("/auth/me", { API_URL: "https://api-internal.vercel.internal" }),
      "https://api-internal.vercel.internal/api/v1/auth/me",
    );
    assert.equal(
      resolveApiInternalUrl("/api/v1/passenger/trips", {
        API_URL: "https://api-internal.vercel.internal/",
      }),
      "https://api-internal.vercel.internal/api/v1/passenger/trips",
    );
    assert.equal(
      resolveApiInternalUrl("driver/console", {
        API_URL: "http://127.0.0.1:4123/",
        API_INTERNAL_ORIGIN: "https://fallback.example.com",
      }),
      "http://127.0.0.1:4123/api/v1/driver/console",
    );
  });

  it("falls back to API_INTERNAL_URL, API_INTERNAL_ORIGIN, and localhost when API_URL is unset", () => {
    assert.equal(
      resolveApiInternalUrl("/auth/me", {
        API_INTERNAL_URL: "https://aeropool-api.onrender.com/api/v1/",
      }),
      "https://aeropool-api.onrender.com/api/v1/auth/me",
    );
    assert.equal(
      resolveApiInternalUrl("/api/v1/auth/me", {
        API_INTERNAL_URL: "https://aeropool-api.onrender.com/api/v1",
      }),
      "https://aeropool-api.onrender.com/api/v1/auth/me",
    );
    assert.equal(
      resolveApiInternalUrl("/auth/me", {
        API_INTERNAL_URL: "https://aeropool-api.onrender.com",
      }),
      "https://aeropool-api.onrender.com/api/v1/auth/me",
    );
    assert.equal(
      resolveApiInternalUrl("/health", {
        API_INTERNAL_ORIGIN: "https://aeropool-api.onrender.com/",
      }),
      "https://aeropool-api.onrender.com/api/v1/health",
    );
    assert.equal(resolveApiInternalUrl("/auth/me", {}), "http://localhost:4000/api/v1/auth/me");
  });

  it("ignores stale localhost API_INTERNAL_URL and malformed URLs in production with warnings", () => {
    const skippedLocalhost = resolveApiInternalTarget("/auth/me", {
      NODE_ENV: "production",
      API_INTERNAL_URL: "http://localhost:4000/api/v1",
      API_INTERNAL_ORIGIN: "https://aeropool-api.onrender.com",
    });
    assert.equal(skippedLocalhost.url, "https://aeropool-api.onrender.com/api/v1/auth/me");
    assert.equal(skippedLocalhost.source, "API_INTERNAL_ORIGIN");
    assert.equal(skippedLocalhost.isLocalhostInProd, false);
    assert.match(skippedLocalhost.warning ?? "", /Ignored localhost API_INTERNAL_URL/);

    const malformed = resolveApiInternalTarget("/auth/me", {
      NODE_ENV: "production",
      API_INTERNAL_URL: "not-a-valid-url",
      API_INTERNAL_ORIGIN: "https://aeropool-api.onrender.com",
    });
    assert.equal(malformed.url, "https://aeropool-api.onrender.com/api/v1/auth/me");
    assert.equal(malformed.source, "API_INTERNAL_ORIGIN");
    assert.match(malformed.warning ?? "", /malformed/);

    const prodFallback = resolveApiInternalTarget("/auth/me", {
      NODE_ENV: "production",
    });
    assert.equal(prodFallback.source, "DEFAULT_LOCALHOST");
    assert.equal(prodFallback.isLocalhostInProd, true);
    assert.match(prodFallback.warning ?? "", /falling back to localhost:4000/);
  });
});
