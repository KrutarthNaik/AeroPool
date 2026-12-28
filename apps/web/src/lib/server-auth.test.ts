import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { fetchServerApiWithRetry } from "./server-auth.js";

function createTestLogger() {
  const entries: unknown[][] = [];
  return {
    entries,
    logger: {
      warn: (...args: unknown[]) => {
        entries.push(args);
      },
      error: (...args: unknown[]) => {
        entries.push(args);
      },
    },
  };
}

describe("@aeropool/web fetchServerApiWithRetry", () => {
  const envSource = {
    NODE_ENV: "production",
    API_INTERNAL_ORIGIN: "https://aeropool-api.onrender.com",
  };

  it("retries transient 502/503/504 responses with exponential backoff and succeeds", async () => {
    const statuses = [502, 503, 504, 200];
    let callCount = 0;
    const delays: number[] = [];
    const { entries, logger } = createTestLogger();

    const result = await fetchServerApiWithRetry(
      "/auth/me",
      { method: "GET", headers: { Authorization: "Bearer super-secret-jwt-token" } },
      {
        maxRetries: 3,
        baseDelayMs: 500,
        envSource,
        logger,
        sleepImpl: async (ms) => {
          delays.push(ms);
        },
        fetchImpl: async () => {
          const status = statuses[callCount++] ?? 200;
          return new Response(JSON.stringify({ ok: status === 200 }), {
            status,
            headers: { "Content-Type": "application/json" },
          });
        },
      },
    );

    assert.equal(result.response?.status, 200);
    assert.equal(result.attempts, 4);
    assert.deepEqual(delays, [500, 1000, 2000]);

    const serializedLogs = JSON.stringify(entries);
    assert.ok(!serializedLogs.includes("super-secret-jwt-token"));
    assert.ok(!serializedLogs.includes("Authorization"));
    assert.ok(serializedLogs.includes("aeropool-api.onrender.com"));
  });

  it("retries network errors and AbortError timeouts, returning API_TIMEOUT on exhaustion", async () => {
    const delays: number[] = [];
    const { entries, logger } = createTestLogger();
    let callCount = 0;

    const netThenOk = await fetchServerApiWithRetry(
      "/auth/me",
      { method: "GET", headers: { Authorization: "Bearer tok-123" } },
      {
        maxRetries: 2,
        baseDelayMs: 100,
        envSource,
        logger,
        sleepImpl: async (ms) => {
          delays.push(ms);
        },
        fetchImpl: async () => {
          callCount += 1;
          if (callCount === 1) {
            throw new TypeError("fetch failed");
          }
          return new Response("{}", { status: 200 });
        },
      },
    );
    assert.equal(netThenOk.response?.status, 200);
    assert.equal(netThenOk.attempts, 2);
    assert.deepEqual(delays, [100]);

    const timeoutResult = await fetchServerApiWithRetry(
      "/auth/me",
      { method: "GET", headers: { Authorization: "Bearer tok-secret-timeout" } },
      {
        maxRetries: 1,
        baseDelayMs: 50,
        envSource,
        logger,
        sleepImpl: async () => {},
        fetchImpl: async () => {
          const err = new Error("Aborted");
          err.name = "AbortError";
          throw err;
        },
      },
    );
    assert.equal(timeoutResult.response, null);
    assert.equal(timeoutResult.statusCode, 504);
    assert.equal(timeoutResult.errorCode, "API_TIMEOUT");
    assert.equal(timeoutResult.attempts, 2);
    assert.ok(!JSON.stringify(entries).includes("tok-secret-timeout"));
  });

  it("does not retry 401, 403, 500, or non-retryable 503 database config errors", async () => {
    for (const [status, body] of [
      [401, { error: { code: "INVALID_SESSION" } }],
      [403, { error: { code: "DEV_TEST_ACCOUNT_FORBIDDEN" } }],
      [500, { error: { code: "INTERNAL_ERROR" } }],
      [503, { error: { code: "DATABASE_AUTH_FAILED" } }],
      [503, { error: { code: "DATABASE_SCHEMA_OUTDATED" } }],
    ] as const) {
      let calls = 0;
      const result = await fetchServerApiWithRetry(
        "/auth/me",
        { method: "GET" },
        {
          maxRetries: 3,
          baseDelayMs: 10,
          envSource,
          logger: createTestLogger().logger,
          sleepImpl: async () => {
            throw new Error("should not sleep");
          },
          fetchImpl: async () => {
            calls += 1;
            return new Response(JSON.stringify(body), {
              status,
              headers: { "Content-Type": "application/json" },
            });
          },
        },
      );
      assert.equal(calls, 1, `status ${status} (${body.error.code}) must not retry`);
      assert.equal(result.statusCode, status);
      const parsed = (await result.response?.json()) as { error?: { code?: string } };
      assert.equal(parsed.error?.code, body.error.code);
    }
  });
});
