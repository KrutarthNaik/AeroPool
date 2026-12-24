import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Badge } from "./badge.js";

// apps/web/tsconfig.json uses jsx: "preserve" for Next.js; expose React for node --import tsx.
(globalThis as typeof globalThis & { React?: typeof React }).React = React;

describe("@aeropool/web Badge HTML semantics", () => {
  it("renders a span (never div) with preserved styling for VERIFIED and UNVERIFIED variants", () => {
    const verifiedHtml = renderToStaticMarkup(
      React.createElement(Badge, { variant: "emerald" }, "VERIFIED"),
    );
    assert.match(verifiedHtml, /^<span\b/);
    assert.match(verifiedHtml, /<\/span>$/);
    assert.doesNotMatch(verifiedHtml, /<div\b/);
    assert.match(verifiedHtml, /inline-flex/);
    assert.match(verifiedHtml, /rounded-full/);
    assert.match(verifiedHtml, /VERIFIED/);

    const unverifiedHtml = renderToStaticMarkup(
      React.createElement(Badge, { variant: "warning" }, "UNVERIFIED"),
    );
    assert.match(unverifiedHtml, /^<span\b/);
    assert.doesNotMatch(unverifiedHtml, /<div\b/);
    assert.match(unverifiedHtml, /UNVERIFIED/);
  });

  it("renders VerificationBadge as span without block div elements for all statuses", async () => {
    const { VerificationBadge } = await import("@/components/auth/verification-badge");
    for (const status of ["VERIFIED", "PENDING", "REJECTED"] as const) {
      const html = renderToStaticMarkup(React.createElement(VerificationBadge, { status }));
      assert.match(html, /^<span\b/);
      assert.doesNotMatch(html, /<div\b/);
      assert.match(html, new RegExp(status));
    }
  });

  it("keeps paragraph markup valid when Badge is rendered inside <p>", () => {
    const html = renderToStaticMarkup(
      React.createElement(
        "p",
        null,
        "Driver ",
        React.createElement(Badge, { variant: "emerald" }, "VERIFIED"),
      ),
    );
    assert.match(html, /^<p>Driver <span\b.*VERIFIED<\/span><\/p>$/);
    assert.doesNotMatch(html, /<div\b/);
  });
});
