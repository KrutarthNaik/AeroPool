"use client";

import { Radio, Square } from "lucide-react";
import { useSupabaseAuth } from "@/components/auth/supabase-auth-provider";
import { useEffect, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { apiFetch } from "@/lib/api-client";
import { AUTH_RESET_EVENT } from "@/lib/auth-session-cleanup";

export function DriverLiveGpsControl({
  bookingId,
  bookingStatus,
}: {
  bookingId: string;
  bookingStatus: string;
}) {
  const { getToken } = useSupabaseAuth();
  const [sharing, setSharing] = useState(false);
  const [lastSent, setLastSent] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const watchIdRef = useRef<number | null>(null);

  const stopWatch = () => {
    if (watchIdRef.current !== null && typeof navigator !== "undefined" && navigator.geolocation) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
    setSharing(false);
  };

  useEffect(() => {
    if (bookingStatus === "COMPLETED" || bookingStatus === "CANCELLED") {
      stopWatch();
    }
    const handleAuthReset = () => stopWatch();
    window.addEventListener(AUTH_RESET_EVENT, handleAuthReset);
    return () => {
      window.removeEventListener(AUTH_RESET_EVENT, handleAuthReset);
      stopWatch();
    };
  }, [bookingStatus]);

  function startSharing() {
    setError(null);
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setError("Geolocation is unavailable in this browser.");
      return;
    }
    setSharing(true);
    watchIdRef.current = navigator.geolocation.watchPosition(
      (pos) => {
        void (async () => {
          try {
            const token = await getToken();
            await apiFetch(`/safety/rides/${encodeURIComponent(bookingId)}/location`, {
              method: "POST",
              token,
              body: JSON.stringify({
                latitude: pos.coords.latitude,
                longitude: pos.coords.longitude,
                heading: pos.coords.heading ?? undefined,
                speedKmh:
                  typeof pos.coords.speed === "number" && pos.coords.speed >= 0
                    ? Math.round(pos.coords.speed * 3.6)
                    : undefined,
                accuracyMeters: pos.coords.accuracy ?? undefined,
                consentGranted: true,
              }),
            });
            setLastSent(new Date().toLocaleTimeString("en-IN"));
          } catch (err) {
            setError(err instanceof Error ? err.message : "Failed to publish GPS update.");
            stopWatch();
          }
        })();
      },
      (geoErr) => {
        setError(`GPS error: ${geoErr.message}`);
        stopWatch();
      },
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 15000 },
    );
  }

  return (
    <div className="space-y-1.5 rounded-md border border-slate-200 bg-slate-50 p-2.5 text-[11px]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Radio className={`h-3.5 w-3.5 ${sharing ? "text-emerald-600" : "text-slate-500"}`} />
          <span className="font-semibold">Consent-Based Live GPS Sharing</span>
          <Badge variant={sharing ? "default" : "outline"}>{sharing ? "SHARING" : "OFF"}</Badge>
        </div>
        {sharing ? (
          <Button size="sm" variant="outline" onClick={stopWatch}>
            <Square className="mr-1 h-3 w-3" />
            Stop Sharing
          </Button>
        ) : (
          <Button size="sm" variant="outline" onClick={startSharing}>
            Consent & Share Live Location
          </Button>
        )}
      </div>
      <p className="text-muted-foreground">
        Shares GPS only while this browser tab stays open during this active ride. Automatically
        stops when the ride completes. Mobile browsers may pause GPS when backgrounded.
        {lastSent ? ` Last ping: ${lastSent}.` : ""}
      </p>
      {error && <p className="text-red-700">{error}</p>}
    </div>
  );
}
