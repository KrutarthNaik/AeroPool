"use client";

import type { PublicSharedTripDto } from "@aeropool/shared";
import { PhoneCall, Radio, ShieldCheck } from "lucide-react";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { io } from "socket.io-client";
import { LiveRideMap } from "@/components/maps/live-ride-map";
import { RouteTimeline, StateBanner } from "@/components/ui/aero-primitives";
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
      socket.emit(
        "share:join",
        { token },
        (resp: { ok: boolean; trip?: PublicSharedTripDto; message?: string }) => {
          if (!active) return;
          if (resp.ok && resp.trip) setTrip(resp.trip);
          else if (!resp.ok && resp.message) setError(resp.message);
        },
      );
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
    <main className="mx-auto max-w-2xl space-y-5 px-4 py-8">
      <Card className="overflow-hidden">
        <CardHeader className="aero-hero-bg text-white">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle className="flex items-center gap-2 text-white">
              <ShieldCheck className="h-5 w-5 text-[#38BDF8]" aria-hidden="true" />
              AeroPool Live Shared Trip
            </CardTitle>
            {trip && (
              <Badge variant={trip.trackingActive ? "teal" : "sky"}>
                <Radio className="h-3 w-3" aria-hidden="true" />
                {trip.trackingActive ? "Live" : trip.bookingStatus}
              </Badge>
            )}
          </div>
          <CardDescription className="text-slate-300">
            Time-limited read-only tracking link. Exact passenger addresses and personal contact
            details are hidden for privacy.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4 pt-5 text-sm">
          {error ? (
            <StateBanner kind="warning" title="Link Unavailable" message={error} />
          ) : !trip ? (
            <StateBanner kind="loading" message="Loading live trip telemetry..." />
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <Badge>{trip.bookingStatus}</Badge>
                <Badge variant="sky">
                  BOM {trip.pickupTerminal} • {trip.vehicleLabel}
                </Badge>
                {trip.driverVerified && <Badge variant="emerald">Verified Driver</Badge>}
                {trip.isGpsStale && trip.trackingActive && <Badge variant="warning">Stale GPS</Badge>}
              </div>

              <div className="grid gap-1.5 rounded-xl bg-slate-50 p-3.5 text-xs text-slate-600">
                <p>
                  Driver:{" "}
                  <strong className="text-[#0B1426]">{trip.driverDisplayName ?? "Pending"}</strong>{" "}
                  • Plate:{" "}
                  <strong className="text-[#0B1426]">{trip.vehiclePlateNumber ?? "Pending"}</strong>
                </p>
                <p>Link expires: {new Date(trip.expiresAt).toLocaleString("en-IN")}</p>
              </div>

              {trip.passengerJourneyEnded && (
                <StateBanner
                  kind="success"
                  title="Journey Ended"
                  message="This passenger has been dropped off safely. Live location sharing stopped automatically for privacy."
                />
              )}

              <RouteTimeline
                originLabel={`BOM Terminal ${trip.pickupTerminal}`}
                stops={trip.dropOffAreas.map((area, idx) => ({
                  key: `${area}-${idx}`,
                  label: area,
                }))}
              />

              <LiveRideMap
                terminalCode={trip.pickupTerminal}
                liveLocation={trip.lastLocation}
                isGpsStale={trip.isGpsStale}
                trackingActive={trip.trackingActive}
                estimatedEtaMinutes={trip.estimatedEtaMinutes}
              />

              <a
                href="tel:112"
                className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-xs font-semibold text-[#B91C1C] transition-colors hover:bg-red-100"
              >
                <PhoneCall className="h-4 w-4" aria-hidden="true" />
                Emergency Call 112 (Manual Dial)
              </a>
            </>
          )}
        </CardContent>
      </Card>
    </main>
  );
}
