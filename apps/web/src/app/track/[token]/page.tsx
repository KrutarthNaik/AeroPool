"use client";

import type { PublicSharedTripDto } from "@aeropool/shared";
import { AlertTriangle, PhoneCall, ShieldCheck } from "lucide-react";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { io } from "socket.io-client";
import { LiveRideMap } from "@/components/maps/live-ride-map";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { webEnv } from "@/lib/env";

export default function PublicSharedTripPage() {
  const params = useParams<{ token: string }>();
  const token = params?.token ?? "";
  const [trip, setTrip] = useState<PublicSharedTripDto | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!token) return;
    let active = true;

    async function load() {
      try {
        const res = await fetch(`${webEnv.apiUrl}/safety/share/${encodeURIComponent(token)}`);
        const data = (await res.json()) as {
          success?: boolean;
          trip?: PublicSharedTripDto;
          error?: { message?: string };
        };
        if (!res.ok || !data.trip) {
          if (active) setError(data.error?.message ?? "This trip share link is expired or invalid.");
          return;
        }
        if (active) setTrip(data.trip);
      } catch {
        if (active) setError("Unable to load shared trip status. Check your connection.");
      }
    }

    void load();

    const wsOrigin = webEnv.wsUrl || window.location.origin;
    const socket = io(wsOrigin, {
      auth: { shareToken: token },
      transports: ["websocket", "polling"],
    });
    socket.on("connect", () => {
      socket.emit("share:join", { token }, (resp: { ok: boolean; trip?: PublicSharedTripDto; message?: string }) => {
        if (!active) return;
        if (resp.ok && resp.trip) setTrip(resp.trip);
        else if (!resp.ok && resp.message) setError(resp.message);
      });
    });
    socket.on("ride:location", (loc: Partial<PublicSharedTripDto>) => {
      if (!active) return;
      setTrip((prev) => (prev ? { ...prev, ...loc } : prev));
    });
    socket.on("ride:tracking_stopped", () => {
      if (!active) return;
      setTrip((prev) => (prev ? { ...prev, trackingActive: false, lastLocation: null } : prev));
    });

    return () => {
      active = false;
      socket.disconnect();
    };
  }, [token]);

  return (
    <main className="mx-auto max-w-2xl space-y-4 px-4 py-8">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ShieldCheck className="h-5 w-5 text-emerald-700" />
            AeroPool Live Shared Trip
          </CardTitle>
          <CardDescription>
            Time-limited read-only tracking link. Exact passenger addresses and personal contact
            details are hidden for privacy.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4 text-sm">
          {error ? (
            <div className="flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-amber-950">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          ) : !trip ? (
            <p className="text-muted-foreground">Loading live trip status...</p>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <Badge>{trip.bookingStatus}</Badge>
                <Badge variant="outline">
                  BOM {trip.pickupTerminal} • {trip.vehicleLabel}
                </Badge>
                {trip.driverVerified && (
                  <Badge variant="outline" className="border-emerald-300 text-emerald-800">
                    Verified Driver
                  </Badge>
                )}
                {trip.isGpsStale && trip.trackingActive && (
                  <Badge variant="secondary">Stale GPS</Badge>
                )}
              </div>

              <div className="text-xs text-muted-foreground space-y-1">
                <p>
                  Driver: <strong className="text-foreground">{trip.driverDisplayName ?? "Pending"}</strong>{" "}
                  • Plate: <strong className="text-foreground">{trip.vehiclePlateNumber ?? "Pending"}</strong>
                </p>
                <p>General drop-off areas: {trip.dropOffAreas.join(" → ")}</p>
                <p>
                  Link expires: {new Date(trip.expiresAt).toLocaleString("en-IN")}
                </p>
              </div>

              <LiveRideMap
                terminalCode={trip.pickupTerminal}
                liveLocation={trip.lastLocation}
                isGpsStale={trip.isGpsStale}
                trackingActive={trip.trackingActive}
                estimatedEtaMinutes={trip.estimatedEtaMinutes}
              />

              <a
                href="tel:112"
                className="inline-flex items-center gap-1.5 rounded-md border border-red-300 bg-red-50 px-3 py-1.5 text-xs font-medium text-red-800 hover:bg-red-100"
              >
                <PhoneCall className="h-3.5 w-3.5" />
                Emergency Call 112 (Manual Dial)
              </a>
            </>
          )}
        </CardContent>
      </Card>
    </main>
  );
}
