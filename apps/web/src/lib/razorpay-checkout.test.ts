import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { UpiCheckoutConfigDto } from "@aeropool/shared";
import {
  buildRazorpayPrefill,
  validateCheckoutConfigForLaunch,
} from "./razorpay-checkout";

function makeBaseConfig(overrides: Partial<UpiCheckoutConfigDto> = {}): UpiCheckoutConfigDto {
  return {
    keyId: "rzp_test_ValidTestKey123",
    orderId: "order_RealTestOrder123",
    amountPaise: 58000,
    currency: "INR",
    name: "AeroPool",
    description: "BOM T2 shared Sedan (Quote v1)",
    methodPreference: "upi",
    enabledMethods: ["upi", "card", "netbanking"],
    method: { upi: true, card: true, netbanking: true, wallet: false },
    prefill: { name: "Asha Mehta", email: "passenger@example.com", contact: "+919820000001" },
    config: {
      display: {
        blocks: {
          upi: { name: "Pay via UPI (Recommended)", instruments: [{ method: "upi" }] },
          card: { name: "Credit / Debit Cards", instruments: [{ method: "card" }] },
          netbanking: { name: "Net Banking", instruments: [{ method: "netbanking" }] },
        },
        sequence: ["block.upi", "block.card", "block.netbanking"],
        preferences: { show_default_blocks: true },
      },
    },
    providerMode: "sandbox",
    ...overrides,
  };
}

describe("@aeropool/web razorpay checkout helpers", () => {
  it("accepts a valid sandbox checkout config and rejects mock/invalid configs", () => {
    assert.deepEqual(validateCheckoutConfigForLaunch(makeBaseConfig()), { ok: true });

    const mockMode = validateCheckoutConfigForLaunch(makeBaseConfig({ providerMode: "mock" }));
    assert.equal(mockMode.ok, false);
    if (!mockMode.ok) {
      assert.match(mockMode.message, /mock mode/i);
    }

    const mockKey = validateCheckoutConfigForLaunch(
      makeBaseConfig({ keyId: "rzp_test_mock_disabled" }),
    );
    assert.equal(mockKey.ok, false);

    const mockOrder = validateCheckoutConfigForLaunch(
      makeBaseConfig({ orderId: "order_mock_abc123" }),
    );
    assert.equal(mockOrder.ok, false);

    const liveKeyInSandbox = validateCheckoutConfigForLaunch(
      makeBaseConfig({ keyId: "rzp_live_1234567890" }),
    );
    assert.equal(liveKeyInSandbox.ok, false);

    const badAmount = validateCheckoutConfigForLaunch(makeBaseConfig({ amountPaise: 0 }));
    assert.equal(badAmount.ok, false);
  });

  it("strips null and blank fields when building Razorpay prefill", () => {
    assert.deepEqual(
      buildRazorpayPrefill({ name: "  Asha Mehta ", email: null, contact: "   " }),
      { name: "Asha Mehta" },
    );
    assert.deepEqual(
      buildRazorpayPrefill({ name: null, email: null, contact: null }),
      {},
    );
  });
});
