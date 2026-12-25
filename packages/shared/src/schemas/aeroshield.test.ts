import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  CreateTrustedContactSchema,
  detectJourneyAnomalies,
  hasSoloLegInDropoffSequence,
  maskFirstName,
  normalizeSafetyPreference,
  requiresWomanDriver,
  requiresWomenOnlyPool,
} from "./aeroshield.js";

describe("AeroShield shared safety helpers", () => {
  it("masks first names without exposing surnames or PII", () => {
    assert.equal(maskFirstName("Asha Mehta"), "As***");
    assert.equal(maskFirstName("Priya Nair"), "Pri***");
    assert.equal(maskFirstName("Om"), "O**");
    assert.equal(maskFirstName(""), "Rider");
  });

  it("normalizes legacy womenOnlyPreference and checks eligibility flags", () => {
    assert.equal(normalizeSafetyPreference("STANDARD_VERIFIED", true), "WOMEN_ONLY_PASSENGERS");
    assert.equal(normalizeSafetyPreference("WOMAN_DRIVER_PREFERRED", false), "WOMAN_DRIVER_PREFERRED");
    assert.equal(requiresWomenOnlyPool("WOMEN_ONLY_AND_WOMAN_DRIVER"), true);
    assert.equal(requiresWomanDriver("WOMEN_ONLY_AND_WOMAN_DRIVER"), true);
    assert.equal(requiresWomenOnlyPool("WOMAN_DRIVER_PREFERRED"), false);
  });

  it("enforces No Solo Leg preference across ordered drop-off sequences", () => {
    const stopsSolo = [
      { id: "a", noSoloLegPreference: false, latitude: 19.06, longitude: 72.83 },
      { id: "b", noSoloLegPreference: true, latitude: 19.018, longitude: 72.816 },
    ];
    assert.equal(hasSoloLegInDropoffSequence(stopsSolo), true);

    const stopsFirst = [
      { id: "b", noSoloLegPreference: true, latitude: 19.018, longitude: 72.816 },
      { id: "a", noSoloLegPreference: false, latitude: 19.06, longitude: 72.83 },
    ];
    assert.equal(hasSoloLegInDropoffSequence(stopsFirst), false);

    // Within 150m of previous drop-off -> no solo segment
    const stopsSharedExit = [
      { id: "a", noSoloLegPreference: false, latitude: 19.06, longitude: 72.83 },
      { id: "b", noSoloLegPreference: true, latitude: 19.0604, longitude: 72.8304 },
    ];
    assert.equal(hasSoloLegInDropoffSequence(stopsSharedExit), false);
  });

  it("detects sustained route deviations while filtering noisy GPS false positives", () => {
    const baseTime = Date.parse("2026-12-25T10:00:00Z");
    const noisy = detectJourneyAnomalies({
      bookingStatus: "IN_PROGRESS",
      airportOrigin: { latitude: 19.0896, longitude: 72.8656 },
      plannedStops: [{ latitude: 19.06, longitude: 72.83 }],
      totalPlannedDurationSeconds: 1500,
      tripStartedAtMs: baseTime,
      nowMs: baseTime + 120_000,
      lastPingAgeSeconds: 5,
      recentPings: [
        { latitude: 19.09, longitude: 72.92, accuracyMeters: 450, recordedAtMs: baseTime + 60_000 },
        { latitude: 19.09, longitude: 72.93, accuracyMeters: 500, recordedAtMs: baseTime + 120_000 },
      ],
    });
    assert.equal(noisy.some((a) => a.type === "ROUTE_DEVIATION"), false);

    const deviated = detectJourneyAnomalies({
      bookingStatus: "IN_PROGRESS",
      airportOrigin: { latitude: 19.0896, longitude: 72.8656 },
      plannedStops: [{ latitude: 19.06, longitude: 72.83 }],
      totalPlannedDurationSeconds: 1500,
      tripStartedAtMs: baseTime,
      nowMs: baseTime + 120_000,
      lastPingAgeSeconds: 5,
      recentPings: [
        { latitude: 19.12, longitude: 72.94, accuracyMeters: 20, recordedAtMs: baseTime + 60_000 },
        { latitude: 19.13, longitude: 72.95, accuracyMeters: 20, recordedAtMs: baseTime + 120_000 },
      ],
    });
    assert.equal(deviated.some((a) => a.type === "ROUTE_DEVIATION"), true);
  });

  it("excludes airport pickup zone from unexpected prolonged stops and flags significant delay", () => {
    const baseTime = Date.parse("2026-12-25T10:00:00Z");
    const nearAirport = detectJourneyAnomalies({
      bookingStatus: "IN_PROGRESS",
      airportOrigin: { latitude: 19.0896, longitude: 72.8656 },
      plannedStops: [{ latitude: 19.06, longitude: 72.83 }],
      totalPlannedDurationSeconds: 1200,
      tripStartedAtMs: baseTime,
      nowMs: baseTime + 600_000,
      lastPingAgeSeconds: 5,
      recentPings: [
        { latitude: 19.0897, longitude: 72.8657, accuracyMeters: 15, recordedAtMs: baseTime },
        { latitude: 19.0898, longitude: 72.8657, accuracyMeters: 15, recordedAtMs: baseTime + 600_000 },
      ],
    });
    assert.equal(nearAirport.some((a) => a.type === "UNEXPECTED_STOP"), false);

    const delayedAndStopped = detectJourneyAnomalies({
      bookingStatus: "IN_PROGRESS",
      airportOrigin: { latitude: 19.0896, longitude: 72.8656 },
      plannedStops: [{ latitude: 19.06, longitude: 72.83 }],
      totalPlannedDurationSeconds: 1200,
      tripStartedAtMs: baseTime,
      nowMs: baseTime + 2700_000,
      lastPingAgeSeconds: 120,
      dropoffOutOfSequence: { droppedOrder: 2, expectedMinOrder: 1 },
      recentPings: [
        { latitude: 19.075, longitude: 72.85, accuracyMeters: 15, recordedAtMs: baseTime + 2100_000 },
        { latitude: 19.0751, longitude: 72.8501, accuracyMeters: 15, recordedAtMs: baseTime + 2700_000 },
      ],
    });
    assert.equal(delayedAndStopped.some((a) => a.type === "UNEXPECTED_STOP"), true);
    assert.equal(delayedAndStopped.some((a) => a.type === "SIGNIFICANT_DELAY"), true);
    assert.equal(delayedAndStopped.some((a) => a.type === "STALE_GPS"), true);
    assert.equal(delayedAndStopped.some((a) => a.type === "DROPOFF_ORDER_CHANGE"), true);
  });

  it("requires explicit consent for trusted contacts", () => {
    const bad = CreateTrustedContactSchema.safeParse({
      name: "Sister",
      phone: "+919876543210",
      consentConfirmed: false,
    });
    assert.equal(bad.success, false);
  });
});
