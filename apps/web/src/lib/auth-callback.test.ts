import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  classifyAuthCallbackError,
  resolveCallbackDestination,
  resolveCallbackOrigin,
} from "./auth-callback.js";

function makeReq(url: string, headers: Record<string, string> = {}) {
  const lower = Object.fromEntries(
    Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]),
  );
  return {
    url,
    headers: {
      get(name: string) {
        return lower[name.toLowerCase()] ?? null;
      },
    },
  };
}

describe("@aeropool/web Supabase auth callback helpers", () => {
  it("preserves localhost origin and ports in dev and respects forwarded headers in prod", () => {
    assert.equal(
      resolveCallbackOrigin(makeReq("http://localhost:3000/auth/callback?code=abc"), true),
      "http://localhost:3000",
    );
    assert.equal(
      resolveCallbackOrigin(makeReq("http://localhost:3001/auth/callback?code=abc"), true),
      "http://localhost:3001",
    );
    assert.equal(
      resolveCallbackOrigin(
        makeReq("http://127.0.0.1:3000/auth/callback?code=abc", {
          "x-forwarded-host": "aeropool.vercel.app, proxy.internal",
          "x-forwarded-proto": "https",
        }),
        false,
      ),
      "https://aeropool.vercel.app",
    );
    assert.equal(
      resolveCallbackOrigin(
        makeReq("https://aeropool.vercel.app/auth/callback?code=abc"),
        false,
      ),
      "https://aeropool.vercel.app",
    );
  });

  it("resolves recovery, safeNext, and default post-callback destinations", () => {
    assert.equal(
      resolveCallbackDestination({ type: "recovery", safeNext: "" }),
      "/reset-password",
    );
    assert.equal(
      resolveCallbackDestination({ safeNext: "/reset-password" }),
      "/reset-password",
    );
    assert.equal(
      resolveCallbackDestination({ safeNext: "/passenger" }),
      "/auth/redirect?next=%2Fpassenger",
    );
    assert.equal(
      resolveCallbackDestination({ safeNext: "" }),
      "/auth/redirect",
    );
  });

  it("classifies OAuth, API key, PKCE cookie, expired code, and missing code errors accurately", () => {
    assert.equal(
      classifyAuthCallbackError({
        providerError: "access_denied",
        providerDescription: "User denied access",
        hasCode: false,
        hasVerifierCookie: true,
      }).code,
      "oauth_access_denied",
    );

    assert.equal(
      classifyAuthCallbackError({
        errorStatus: 401,
        errorMessage: "Invalid API key",
        hasCode: true,
        hasVerifierCookie: true,
      }).code,
      "supabase_config_error",
    );

    assert.equal(
      classifyAuthCallbackError({
        errorStatus: 400,
        errorMessage: "invalid request: both auth code and code verifier should be non-empty",
        hasCode: true,
        hasVerifierCookie: false,
      }).code,
      "pkce_verifier_missing",
    );

    assert.equal(
      classifyAuthCallbackError({
        errorStatus: 400,
        errorCode: "invalid_grant",
        errorMessage: "Code expired or already used",
        hasCode: true,
        hasVerifierCookie: true,
      }).code,
      "auth_code_expired",
    );

    assert.equal(
      classifyAuthCallbackError({
        hasCode: false,
        hasVerifierCookie: false,
      }).code,
      "missing_auth_code",
    );
  });
});
