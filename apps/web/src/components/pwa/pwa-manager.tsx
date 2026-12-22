"use client";

import { Download, WifiOff } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

export function PwaManager() {
  const [installEvent, setInstallEvent] = useState<BeforeInstallPromptEvent | null>(null);
  const [offline, setOffline] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;

    if ("serviceWorker" in navigator) {
      void navigator.serviceWorker.register("/sw.js").catch(() => {
        // Non-fatal in dev or restricted browser environments.
      });
    }

    setOffline(!navigator.onLine);
    const onOffline = () => setOffline(true);
    const onOnline = () => setOffline(false);
    const onPrompt = (e: Event) => {
      e.preventDefault();
      setInstallEvent(e as BeforeInstallPromptEvent);
    };

    window.addEventListener("offline", onOffline);
    window.addEventListener("online", onOnline);
    window.addEventListener("beforeinstallprompt", onPrompt);
    return () => {
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("beforeinstallprompt", onPrompt);
    };
  }, []);

  if (!offline && !installEvent) return null;

  return (
    <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-2 px-4 pt-2 sm:px-6 lg:px-8">
      {offline && (
        <div className="flex items-center gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs text-amber-950">
          <WifiOff className="h-3.5 w-3.5" />
          <span>Offline mode: live GPS tracking and ride status require an active connection.</span>
        </div>
      )}
      {installEvent && (
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            void installEvent.prompt().finally(() => setInstallEvent(null));
          }}
        >
          <Download className="mr-1.5 h-3.5 w-3.5" />
          Install AeroPool App
        </Button>
      )}
    </div>
  );
}
