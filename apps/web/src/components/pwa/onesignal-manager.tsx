"use client";

import { useSupabaseAuth } from "@/components/auth/supabase-auth-provider";
import type { OneSignalIdentityDto } from "@aeropool/shared";
import { Bell, BellOff, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { apiFetch } from "@/lib/api-client";
import { AUTH_RESET_EVENT } from "@/lib/auth-session-cleanup";
import { webEnv } from "@/lib/env";

interface OneSignalNotificationsApi {
  permission: boolean;
  permissionNative?: NotificationPermission;
  isPushSupported?: () => boolean;
  requestPermission: () => Promise<void>;
  addEventListener?: (event: string, listener: (granted: boolean) => void) => void;
  removeEventListener?: (event: string, listener: (granted: boolean) => void) => void;
}

interface OneSignalUserApi {
  PushSubscription?: {
    optedIn?: boolean;
    optIn?: () => Promise<void>;
  };
}

export interface OneSignalGlobal {
  init: (options: Record<string, unknown>) => Promise<void>;
  login: (externalId: string, jwtToken?: string) => Promise<void>;
  logout: () => Promise<void>;
  Notifications?: OneSignalNotificationsApi;
  User?: OneSignalUserApi;
}

declare global {
  interface Window {
    OneSignalDeferred?: Array<(oneSignal: OneSignalGlobal) => void | Promise<void>>;
    OneSignal?: OneSignalGlobal;
  }
}

const ONESIGNAL_SDK_SRC = "https://cdn.onesignal.com/sdks/web/v16/OneSignalSDK.page.js";
const DISMISS_STORAGE_KEY = "aeropool_onesignal_prompt_dismissed";

let oneSignalInitPromise: Promise<OneSignalGlobal | null> | null = null;
let initializedAppId: string | null = null;
let lastLoggedInKey: string | null = null;

function isValidAppId(value: string | null | undefined): value is string {
  const trimmed = value?.trim();
  if (!trimmed) return false;
  return !trimmed.includes("REPLACE_WITH") && !trimmed.includes("PASTE_YOUR");
}

/**
 * Test-only reset for module-level singleton guards.
 */
export function __resetOneSignalStateForTests(): void {
  oneSignalInitPromise = null;
  initializedAppId = null;
  lastLoggedInKey = null;
}

export function loadAndInitOneSignalOnce(appId: string): Promise<OneSignalGlobal | null> {
  if (typeof window === "undefined") return Promise.resolve(null);
  if (oneSignalInitPromise && initializedAppId === appId) {
    return oneSignalInitPromise;
  }
  if (oneSignalInitPromise && initializedAppId && initializedAppId !== appId) {
    return oneSignalInitPromise;
  }

  initializedAppId = appId;
  oneSignalInitPromise = new Promise<OneSignalGlobal | null>((resolve) => {
    const isLocalhost =
      window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1";

    window.OneSignalDeferred = window.OneSignalDeferred || [];
    window.OneSignalDeferred.push(async (OneSignal) => {
      try {
        const initOptions: Record<string, unknown> = {
          appId,
          serviceWorkerPath: "push/onesignal/OneSignalSDKWorker.js",
          serviceWorkerParam: { scope: "/push/onesignal/" },
          notifyButton: { enable: false },
          allowLocalhostAsSecureOrigin: isLocalhost,
        };
        if (isValidAppId(webEnv.oneSignalSafariWebId)) {
          initOptions.safari_web_id = webEnv.oneSignalSafariWebId.trim();
        }
        await OneSignal.init(initOptions);
        resolve(OneSignal);
      } catch {
        resolve(null);
      }
    });

    if (!document.querySelector(`script[src="${ONESIGNAL_SDK_SRC}"]`)) {
      const script = document.createElement("script");
      script.src = ONESIGNAL_SDK_SRC;
      script.defer = true;
      script.async = true;
      script.onerror = () => resolve(null);
      document.head.appendChild(script);
    }
  });

  return oneSignalInitPromise;
}

export type PromptState = "hidden" | "ready" | "denied" | "requesting";

/**
 * Safely prompts for push permission and opts in the subscription using the
 * initialized OneSignal SDK object/class without allowing notification errors
 * to crash the React tree.
 */
export async function requestOneSignalPushPermission(
  os: OneSignalGlobal | null,
): Promise<Exclude<PromptState, "requesting">> {
  if (!os) return "ready";
  try {
    if (os.Notifications?.requestPermission) {
      await os.Notifications.requestPermission();
    }
    if (
      typeof Notification !== "undefined" &&
      Notification.permission === "granted" &&
      os.User?.PushSubscription?.optIn
    ) {
      await os.User.PushSubscription.optIn().catch(() => undefined);
      return "hidden";
    }
    if (typeof Notification !== "undefined" && Notification.permission === "denied") {
      return "denied";
    }
    return "ready";
  } catch {
    return typeof Notification !== "undefined" && Notification.permission === "denied"
      ? "denied"
      : "ready";
  }
}

export function OneSignalManager() {
  const { isLoaded, isSignedIn, userId, getToken } = useSupabaseAuth();
  const [promptState, setPromptState] = useState<PromptState>("hidden");
  // Store OneSignal SDK in a ref (not useState): OneSignal Web SDK v16 exposes a class
  // constructor (typeof === "function"), which React's useState setter would invoke as a
  // functional updater without `new` ("Class constructor t cannot be invoked without 'new'").
  const oneSignalRef = useRef<OneSignalGlobal | null>(null);

  useEffect(() => {
    if (!isLoaded || typeof window === "undefined") return;
    let cancelled = false;

    const syncIdentity = async () => {
      if (!isSignedIn || !userId) {
        if (oneSignalInitPromise && lastLoggedInKey) {
          const os = await oneSignalInitPromise;
          if (os && lastLoggedInKey) {
            await os.logout().catch(() => undefined);
            lastLoggedInKey = null;
          }
        }
        if (!cancelled) {
          oneSignalRef.current = null;
          setPromptState("hidden");
        }
        return;
      }

      if (!("Notification" in window) || !("serviceWorker" in navigator)) {
        if (!cancelled) setPromptState("hidden");
        return;
      }

      try {
        const token = await getToken();
        if (!token || cancelled) return;

        const identity = await apiFetch<OneSignalIdentityDto & { success: true }>(
          "/notifications/onesignal/identity",
          { token },
        );
        if (cancelled) return;

        const resolvedAppId = isValidAppId(webEnv.oneSignalAppId)
          ? webEnv.oneSignalAppId.trim()
          : isValidAppId(identity.appId)
            ? identity.appId.trim()
            : null;

        if (!identity.enabled || !resolvedAppId) {
          setPromptState("hidden");
          return;
        }

        const os = await loadAndInitOneSignalOnce(resolvedAppId);
        if (!os || cancelled) {
          setPromptState("hidden");
          return;
        }

        const loginKey = `${identity.externalId}:${identity.identityJwt ? "jwt" : "plain"}`;
        if (lastLoggedInKey !== loginKey) {
          if (identity.identityJwt) {
            await os.login(identity.externalId, identity.identityJwt).catch(() => undefined);
          } else {
            await os.login(identity.externalId).catch(() => undefined);
          }
          lastLoggedInKey = loginKey;
        }

        if (cancelled) return;
        oneSignalRef.current = os;

        const pushSupported = os.Notifications?.isPushSupported
          ? os.Notifications.isPushSupported()
          : true;
        if (!pushSupported) {
          setPromptState("hidden");
          return;
        }

        const dismissed = window.sessionStorage.getItem(DISMISS_STORAGE_KEY) === "1";
        if (dismissed) {
          setPromptState("hidden");
          return;
        }

        if (Notification.permission === "granted" && os.User?.PushSubscription?.optedIn !== false) {
          setPromptState("hidden");
        } else if (Notification.permission === "denied") {
          setPromptState("denied");
        } else {
          setPromptState("ready");
        }
      } catch {
        // Missing backend configuration or transient network error must never break the UI.
        if (!cancelled) setPromptState("hidden");
      }
    };

    void syncIdentity();

    const handleAuthReset = () => {
      void (async () => {
        if (oneSignalInitPromise && lastLoggedInKey) {
          const os = await oneSignalInitPromise;
          await os?.logout().catch(() => undefined);
          lastLoggedInKey = null;
        }
        if (!cancelled) {
          oneSignalRef.current = null;
          setPromptState("hidden");
        }
      })();
    };
    window.addEventListener(AUTH_RESET_EVENT, handleAuthReset);

    return () => {
      cancelled = true;
      window.removeEventListener(AUTH_RESET_EVENT, handleAuthReset);
    };
  }, [isLoaded, isSignedIn, userId, getToken]);

  const handleEnablePush = useCallback(async () => {
    const os = oneSignalRef.current;
    if (!os) return;
    setPromptState("requesting");
    const nextState = await requestOneSignalPushPermission(os);
    setPromptState(nextState);
  }, []);

  const handleDismiss = useCallback(() => {
    try {
      window.sessionStorage.setItem(DISMISS_STORAGE_KEY, "1");
    } catch {
      // Ignore storage failures in private browsing modes.
    }
    setPromptState("hidden");
  }, []);

  if (promptState === "hidden") return null;

  return (
    <div className="mx-auto flex max-w-6xl items-center justify-between gap-2 px-4 pt-3 sm:px-6 lg:px-8">
      <div className="flex flex-1 flex-wrap items-center justify-between gap-2 rounded-xl border border-[#38BDF8]/35 bg-[#F0F9FF] px-3.5 py-2.5 text-xs text-[#0B1426] shadow-xs">
        {promptState === "denied" ? (
          <div className="flex items-center gap-2">
            <BellOff className="h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
            <span>
              Browser push alerts are blocked. Enable notifications in your browser site settings to
              receive cab match, flight delay, and payment alerts.
            </span>
          </div>
        ) : (
          <div className="flex items-center gap-2">
            <Bell className="h-4 w-4 shrink-0 text-[#00897B]" aria-hidden="true" />
            <span>
              Turn on ride alerts for cab matches, booking updates, flight delays, and verified
              payments.
            </span>
          </div>
        )}
        <div className="flex items-center gap-1.5">
          {promptState !== "denied" && (
            <Button
              size="sm"
              variant="teal"
              disabled={promptState === "requesting"}
              onClick={() => void handleEnablePush()}
            >
              {promptState === "requesting" ? "Requesting..." : "Enable Alerts"}
            </Button>
          )}
          <Button
            size="sm"
            variant="ghost"
            aria-label="Dismiss notification prompt"
            onClick={handleDismiss}
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
        </div>
      </div>
    </div>
  );
}
