"use client";

export const AUTH_RESET_EVENT = "aeropool:auth-reset";

interface DisconnectableSocket {
  disconnect: () => void;
}

const activeSockets = new Set<DisconnectableSocket>();

/**
 * Registers an authenticated Socket.IO client so account switching or sign-out
 * immediately tears down the previous user's live WebSocket connection.
 */
export function registerAuthenticatedSocket(socket: DisconnectableSocket): () => void {
  activeSockets.add(socket);
  return () => {
    activeSockets.delete(socket);
  };
}

export function disconnectAllAuthenticatedSockets(): void {
  for (const socket of activeSockets) {
    try {
      socket.disconnect();
    } catch {
      // Ignore disconnect errors during session teardown.
    }
  }
  activeSockets.clear();
}

/**
 * Clears AeroPool-scoped client state, disconnects authenticated sockets,
 * and notifies active listeners (OneSignal, GPS tracking) to reset immediately.
 */
export function resetClientAuthState(): void {
  disconnectAllAuthenticatedSockets();

  if (typeof window === "undefined") return;

  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < window.sessionStorage.length; i += 1) {
      const key = window.sessionStorage.key(i);
      if (key && key.startsWith("aeropool_")) {
        keysToRemove.push(key);
      }
    }
    for (const key of keysToRemove) {
      window.sessionStorage.removeItem(key);
    }
  } catch {
    // Ignore storage access errors in private/restricted browsing contexts.
  }

  window.dispatchEvent(new CustomEvent(AUTH_RESET_EVENT));
}
