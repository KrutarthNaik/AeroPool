import type { SosDeliveryState } from "@aeropool/shared";

export const OFFLINE_SOS_QUEUE_KEY = "aeropool_pending_sos_v2";

export interface QueuedSosRequest {
  clientIncidentId: string;
  rideBookingId?: string;
  mode: "EMERGENCY_SOS" | "SILENT_SOS";
  notes?: string;
  latitude?: number;
  longitude?: number;
  accuracyMeters?: number;
  heading?: number;
  speedKmh?: number;
  gpsUnavailableReason?: string;
  notifyTrustedContacts: boolean;
  safeExitRequested: boolean;
  alternativeRideRequested: boolean;
  passengerExitedVehicle: boolean;
  postExitLocationConsent: boolean;
  queuedAt: string;
}

export function createClientIncidentId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `sos-${crypto.randomUUID()}`;
  }
  return `sos-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function listPendingSos(storage?: Pick<Storage, "getItem">): QueuedSosRequest[] {
  const store = storage ?? (typeof window !== "undefined" ? window.localStorage : null);
  if (!store) return [];
  try {
    const raw = store.getItem(OFFLINE_SOS_QUEUE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as QueuedSosRequest[]) : [];
  } catch {
    return [];
  }
}

export function enqueuePendingSos(
  item: QueuedSosRequest,
  storage?: Pick<Storage, "getItem" | "setItem">,
): QueuedSosRequest[] {
  const store = storage ?? (typeof window !== "undefined" ? window.localStorage : null);
  const existing = listPendingSos(store ?? undefined);
  if (existing.some((x) => x.clientIncidentId === item.clientIncidentId)) {
    return existing;
  }
  const next = [...existing, item].slice(-10);
  if (store) {
    try {
      store.setItem(OFFLINE_SOS_QUEUE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota errors cleanly.
    }
  }
  return next;
}

export function removePendingSos(
  clientIncidentId: string,
  storage?: Pick<Storage, "getItem" | "setItem">,
): QueuedSosRequest[] {
  const store = storage ?? (typeof window !== "undefined" ? window.localStorage : null);
  const next = listPendingSos(store ?? undefined).filter(
    (x) => x.clientIncidentId !== clientIncidentId,
  );
  if (store) {
    try {
      store.setItem(OFFLINE_SOS_QUEUE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota errors cleanly.
    }
  }
  return next;
}

/**
 * Attempts to flush queued offline SOS alerts with idempotent clientIncidentId.
 * Returns counts so the UI always displays honest delivery status.
 */
export async function flushPendingSos(
  sender: (item: QueuedSosRequest) => Promise<void>,
  storage?: Pick<Storage, "getItem" | "setItem">,
): Promise<{ sent: number; remaining: number }> {
  const queue = listPendingSos(storage);
  let sent = 0;
  for (const item of queue) {
    try {
      await sender(item);
      removePendingSos(item.clientIncidentId, storage);
      sent += 1;
    } catch {
      // Leave unsent items in the queue for the next reconnect retry.
    }
  }
  return { sent, remaining: listPendingSos(storage).length };
}

export function getEmergencyStateTone(
  state: SosDeliveryState,
): "danger" | "warning" | "sky" | "teal" | "emerald" {
  switch (state) {
    case "NOT_DELIVERED":
      return "danger";
    case "RECEIVED_BY_SERVER":
      return "warning";
    case "ACKNOWLEDGED_BY_RESPONDER":
      return "sky";
    case "ASSISTANCE_COORDINATING":
      return "teal";
    case "RESOLVED":
      return "emerald";
  }
}
