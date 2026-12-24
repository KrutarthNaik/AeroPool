import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { ApiClientError, apiFetch, isAbortError } from "./api-client.js";

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe("@aeropool/web apiFetch resilience", () => {
  it("omits Content-Type on bodyless GET and includes JSON Content-Type + Bearer token on POST", async () => {
    const calls: Array<{ url: string; headers: Headers; method: string }> = [];
    globalThis.fetch = async (input, init) => {
      calls.push({
        url: String(input),
        headers: new Headers(init?.headers),
        method: init?.method ?? "GET",
      });
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    };

    await apiFetch<{ ok: true }>("/health", { token: "tok_abc" });
    await apiFetch<{ ok: true }>("/maps/route", {
      method: "POST",
      token: "tok_abc",
      body: JSON.stringify({ terminalCode: "T2" }),
    });

    assert.equal(calls[0]!.headers.has("Content-Type"), false);
    assert.equal(calls[0]!.headers.get("Authorization"), "Bearer tok_abc");
    assert.equal(calls[1]!.headers.get("Content-Type"), "application/json");
    assert.equal(calls[1]!.headers.get("Authorization"), "Bearer tok_abc");
  });

  it("wraps TypeError('Failed to fetch') into NETWORK_ERROR and retries eligible transient failures", async () => {
    let attempts = 0;
    globalThis.fetch = async () => {
      attempts += 1;
      if (attempts === 1) {
        throw new TypeError("Failed to fetch");
      }
      return new Response(JSON.stringify({ distanceMeters: 1000 }), { status: 200 });
    };

    const res = await apiFetch<{ distanceMeters: number }>("/maps/route", {
      method: "POST",
      body: JSON.stringify({}),
      retries: 1,
      retryDelayMs: 5,
    });
    assert.equal(res.distanceMeters, 1000);
    assert.equal(attempts, 2);

    // Exhausted retries throw ApiClientError (not raw TypeError)
    attempts = 0;
    globalThis.fetch = async () => {
      attempts += 1;
      throw new TypeError("Failed to fetch");
    };
    await assert.rejects(
      () => apiFetch("/health", { retries: 1, retryDelayMs: 5 }),
      (err: unknown) =>
        err instanceof ApiClientError && err.code === "NETWORK_ERROR" && err.status === 0,
    );
    assert.equal(attempts, 2);
  });

  it("retries 503 on GET/explicit retry but never retries 401/400 or default POST", async () => {
    let attempts = 0;
    globalThis.fetch = async () => {
      attempts += 1;
      if (attempts === 1) {
        return new Response(null, { status: 503 });
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    };
    const okRes = await apiFetch<{ ok: true }>("/passenger/trips", { retryDelayMs: 5 });
    assert.equal(okRes.ok, true);
    assert.equal(attempts, 2);

    // 401 must never retry
    attempts = 0;
    globalThis.fetch = async () => {
      attempts += 1;
      return new Response(
        JSON.stringify({ error: { code: "AUTH_REQUIRED", message: "Auth required" } }),
        { status: 401 },
      );
    };
    await assert.rejects(
      () => apiFetch("/passenger/trips", { retries: 2, retryDelayMs: 5 }),
      (err: unknown) => err instanceof ApiClientError && err.status === 401,
    );
    assert.equal(attempts, 1);

    // Default POST without explicit retries must not retry on 503
    attempts = 0;
    globalThis.fetch = async () => {
      attempts += 1;
      return new Response(null, { status: 503 });
    };
    await assert.rejects(
      () => apiFetch("/passenger/bookings", { method: "POST", body: JSON.stringify({}) }),
      (err: unknown) => err instanceof ApiClientError && err.status === 503,
    );
    assert.equal(attempts, 1);
  });

  it("throws REQUEST_TIMEOUT on timeout expiry and immediately aborts without retry on caller signal", async () => {
    globalThis.fetch = async (_input, init) => {
      await new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          const e = new Error("Aborted");
          e.name = "AbortError";
          reject(e);
        });
      });
      return new Response("never", { status: 200 });
    };

    await assert.rejects(
      () => apiFetch("/maps/route", { method: "POST", timeoutMs: 25, retries: 0 }),
      (err: unknown) =>
        err instanceof ApiClientError && err.code === "REQUEST_TIMEOUT" && err.status === 408,
    );

    let callerAttempts = 0;
    const caller = new AbortController();
    globalThis.fetch = async (_input, init) => {
      callerAttempts += 1;
      setTimeout(() => caller.abort(), 10);
      await new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          const e = new Error("Aborted");
          e.name = "AbortError";
          reject(e);
        });
      });
      return new Response("never", { status: 200 });
    };
    await assert.rejects(
      () => apiFetch("/maps/route", { signal: caller.signal, retries: 2, retryDelayMs: 5 }),
      (err: unknown) => isAbortError(err),
    );
    assert.equal(callerAttempts, 1);
  });
});
