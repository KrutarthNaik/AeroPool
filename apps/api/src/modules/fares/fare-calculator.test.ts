import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { formatPaiseToInr, OPERATOR_RATE_CARDS_PAISE } from "@aeropool/shared";
import {
  allocateIntegerPaise,
  calculateSegmentBasedGroupFare,
  calculateSoloFarePaise,
} from "./fare-calculator.js";

describe("@aeropool/api integer-paise fair route-segment fare calculator", () => {
  it("distributes odd paise remainders deterministically so shares ALWAYS equal totalPaise", () => {
    const equal3 = allocateIntegerPaise(100, [1, 1, 1]);
    assert.deepEqual(equal3, [34, 33, 33]);
    assert.equal(
      equal3.reduce((s, n) => s + n, 0),
      100,
    );

    const weighted = allocateIntegerPaise(10001, [2, 1, 3]);
    assert.equal(
      weighted.reduce((s, n) => s + n, 0),
      10001,
    );
    assert.ok(weighted.every((n) => Number.isInteger(n) && n >= 0));

    assert.equal(formatPaiseToInr(34550), "₹345.50");
    assert.equal(formatPaiseToInr(100005), "₹1,000.05");
  });

  it("calculates intercity fares from the full road distance and travel time without a city cap", () => {
    const rate = OPERATOR_RATE_CARDS_PAISE.SEDAN;
    const short = calculateSoloFarePaise(rate, 10000, 1200, 0);
    const long = calculateSoloFarePaise(rate, 150000, 9000, 0);
    assert.equal(long - short, 140 * rate.perKmPaise + 130 * rate.perMinPaise);
  });

  it("allocates shared segments proportionally by seat, exclusive detours 100% to solo rider, and preserves exact commission/payout sums", () => {
    const result = calculateSegmentBasedGroupFare({
      vehicleCategory: "SEDAN",
      rateCards: OPERATOR_RATE_CARDS_PAISE,
      platformCommissionBps: 1500, // 15%
      minSavingsBps: 500, // 5%
      tollPaiseOverride: 4501, // odd paisa to test rounding
      orderedStops: [
        {
          tripRequestId: "t_bandra",
          generalArea: "Bandra West, Mumbai",
          seatCount: 1,
          luggageCount: 1,
          luggageSize: "MEDIUM",
          directDistanceMeters: 8500,
          directDurationSeconds: 1080,
          legDistanceMeters: 8500,
          legDurationSeconds: 1080,
        },
        {
          tripRequestId: "t_worli",
          generalArea: "Worli, Mumbai",
          seatCount: 1,
          luggageCount: 1,
          luggageSize: "MEDIUM",
          directDistanceMeters: 13500,
          directDurationSeconds: 1680,
          legDistanceMeters: 5200,
          legDurationSeconds: 720,
        },
        {
          tripRequestId: "t_parel",
          generalArea: "Lower Parel, Mumbai",
          seatCount: 1,
          luggageCount: 1,
          luggageSize: "SMALL",
          directDistanceMeters: 15000,
          directDurationSeconds: 1920,
          legDistanceMeters: 3100,
          legDurationSeconds: 540,
        },
      ],
    });

    assert.equal(result.valid, true);
    if (!result.valid) return;

    const bandra = result.memberBreakdowns.get("t_bandra")!;
    const worli = result.memberBreakdowns.get("t_worli")!;
    const parel = result.memberBreakdowns.get("t_parel")!;

    // First drop-off passenger pays ZERO exclusive detour; last drop-off passenger pays 100% of final leg
    assert.equal(bandra.exclusiveDetourPaise, 0);
    assert.equal(worli.exclusiveDetourPaise, 0);
    assert.ok(parel.exclusiveDetourPaise > 0);

    // Exact sum invariants (zero rounding drift!)
    const memberSum = bandra.totalFarePaise + worli.totalFarePaise + parel.totalFarePaise;
    assert.equal(memberSum, result.quotedGroupFarePaise);
    assert.equal(
      result.platformCommissionPaise + result.driverPayoutPaise,
      result.quotedGroupFarePaise,
    );

    // Meaningful savings for every passenger
    assert.ok(bandra.savingsPercent >= 5);
    assert.ok(worli.savingsPercent >= 5);
    assert.ok(parel.savingsPercent >= 5);
  });

  it("rejects groups that fail the minimum savings threshold", () => {
    const result = calculateSegmentBasedGroupFare({
      vehicleCategory: "XL_VAN", // Expensive vehicle for a tiny detour-heavy trip
      rateCards: OPERATOR_RATE_CARDS_PAISE,
      platformCommissionBps: 1500,
      minSavingsBps: 1000, // 10%
      orderedStops: [
        {
          tripRequestId: "t1",
          generalArea: "Bandra West, Mumbai",
          seatCount: 1,
          luggageCount: 1,
          luggageSize: "MEDIUM",
          directDistanceMeters: 6000,
          directDurationSeconds: 900,
          legDistanceMeters: 6000,
          legDurationSeconds: 900,
        },
        {
          tripRequestId: "t2",
          generalArea: "Andheri West, Mumbai",
          seatCount: 1,
          luggageCount: 1,
          luggageSize: "MEDIUM",
          directDistanceMeters: 6000,
          directDurationSeconds: 900,
          legDistanceMeters: 8000,
          legDurationSeconds: 1200,
        },
      ],
    });
    assert.equal(result.valid, false);
  });
});
