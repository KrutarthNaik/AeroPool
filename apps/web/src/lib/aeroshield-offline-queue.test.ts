import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { SosDeliveryState } from "@aeropool/shared";
import { getSosDeliveryStateLabel } from "../../../../packages/shared/src/schemas/aeroshield.js";
import {
  createClientIncidentId,
  enqueuePendingSos,
  flushPendingSos,
  getEmergencyStateTone,
  listPendingSos,
  OFFLINE_SOS_QUEUE_KEY,
  removePendingSos,
  type QueuedSosRequest,
} from "./aeroshield-offline-queue.js";

function createMemoryStorage(): Pick<Storage, "getItem" | "setItem"> {
  const map = new Map<string, string>();
  return {
    getItem(key: string) {
      return map.has(key) ? map.get(key)! : null;
    },
    setItem(key: string, value: string) {
      map.set(key, value);
    },
  };
}

function makeQueuedSos(clientIncidentId: string, overrides?: Partial<QueuedSosRequest>): QueuedSosRequest {
  return {
    clientIncidentId,
    rideBookingId: "bk_test_1",
    mode: "EMERGENCY_SOS",
    notes: "Queued offline SOS alert.",
    notifyTrustedContacts: true,
    safeExitRequested: false,
    alternativeRideRequested: false,
    passengerExitedVehicle: false,
    postExitLocationConsent: false,
    queuedAt: "2026-12-26T10:00:00.000Z",
    ...overrides,
  };
}

describe("AeroShield 2.0 offline SOS queue", () => {
  it("generates unique client incident IDs with sos- prefix", () => {
    const id1 = createClientIncidentId();
    const id2 = createClientIncidentId();
    assert.ok(id1.startsWith("sos-"));
    assert.ok(id2.startsWith("sos-"));
    assert.notEqual(id1, id2);
  });

  it("enqueues, deduplicates by clientIncidentId, and removes pending SOS entries", () => {
    const store = createMemoryStorage();
    const first = makeQueuedSos("sos-dedup-1");
    const dup = makeQueuedSos("sos-dedup-1", { notes: "Duplicate retry" });
    const second = makeQueuedSos("sos-dedup-2", { mode: "SILENT_SOS" });

    enqueuePendingSos(first, store);
    enqueuePendingSos(dup, store);
    enqueuePendingSos(second, store);

    const list = listPendingSos(store);
    assert.equal(list.length, 2);
    assert.equal(list[0]?.notes, "Queued offline SOS alert.");
    assert.equal(list[1]?.mode, "SILENT_SOS");

    const afterRemove = removePendingSos("sos-dedup-1", store);
    assert.equal(afterRemove.length, 1);
    assert.equal(afterRemove[0]?.clientIncidentId, "sos-dedup-2");
    assert.ok(store.getItem(OFFLINE_SOS_QUEUE_KEY));
  });

  it("flushes sent entries cleanly and retains failed items for retry", async () => {
    const store = createMemoryStorage();
    enqueuePendingSos(makeQueuedSos("sos-ok-1"), store);
    enqueuePendingSos(makeQueuedSos("sos-fail-2"), store);
    enqueuePendingSos(makeQueuedSos("sos-ok-3"), store);

    const result = await flushPendingSos(async (item) => {
      if (item.clientIncidentId === "sos-fail-2") {
        throw new Error("Network still unavailable");
      }
    }, store);

    assert.deepEqual(result, { sent: 2, remaining: 1 });
    const remaining = listPendingSos(store);
    assert.equal(remaining.length, 1);
    assert.equal(remaining[0]?.clientIncidentId, "sos-fail-2");

    // Full flush succeeds on reconnect.
    const secondPass = await flushPendingSos(async () => undefined, store);
    assert.deepEqual(secondPass, { sent: 1, remaining: 0 });
    assert.equal(listPendingSos(store).length, 0);
  });

  it("maps every SOS delivery state to honest labels and tones", () => {
    const states: SosDeliveryState[] = [
      "NOT_DELIVERED",
      "RECEIVED_BY_SERVER",
      "ACKNOWLEDGED_BY_RESPONDER",
      "ASSISTANCE_COORDINATING",
      "RESOLVED",
    ];
    const expectedTones = ["danger", "warning", "sky", "teal", "emerald"];

    states.forEach((state, idx) => {
      assert.equal(getEmergencyStateTone(state), expectedTones[idx]);
      const label = getSosDeliveryStateLabel(state);
      assert.ok(label.length > 0);
      assert.ok(!/help is on the way|police dispatched/i.test(label));
    });
  });
});
