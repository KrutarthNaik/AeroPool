"use client";

import "leaflet/dist/leaflet.css";
import {
  MUMBAI_AIRPORT,
  type EmergencyTrackSnapshotDto,
  type RoutePoint,
} from "@aeropool/shared";
import { useEffect, useRef } from "react";
import { MapHudOverlay } from "@/components/ui/aero-primitives";
import { webEnv } from "@/lib/env";

const DEFAULT_ATTRIBUTION =
  'Powered by <a href="https://www.geoapify.com/" target="_blank" rel="noreferrer">Geoapify</a> | &copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> contributors';

export function AdminEmergencyMap({
  passengerTrack,
  cabTrack,
  sosActivationLocation,
  approvedRoutePoints,
}: {
  passengerTrack: EmergencyTrackSnapshotDto;
  cabTrack: EmergencyTrackSnapshotDto;
  sosActivationLocation: { latitude: number | null; longitude: number | null; recordedAt: string };
  approvedRoutePoints?: RoutePoint[];
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<import("leaflet").Map | null>(null);
  const groupRef = useRef<import("leaflet").LayerGroup | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function init() {
      if (!containerRef.current || mapRef.current) return;
      const L = await import("leaflet");
      if (cancelled || !containerRef.current) return;
      const bom = MUMBAI_AIRPORT.terminals[0]!;
      const map = L.map(containerRef.current, {
        center: [bom.latitude, bom.longitude],
        zoom: 12,
        scrollWheelZoom: false,
      });
      const browserKey = webEnv.geoapifyMapsApiKey.trim();
      const tileUrl = browserKey
        ? `https://maps.geoapify.com/v1/tile/osm-bright/{z}/{x}/{y}.png?apiKey=${encodeURIComponent(browserKey)}`
        : "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
      L.tileLayer(tileUrl, { maxZoom: 19, attribution: DEFAULT_ATTRIBUTION }).addTo(map);
      mapRef.current = map;
      groupRef.current = L.layerGroup().addTo(map);
    }
    void init();
    return () => {
      cancelled = true;
      if (mapRef.current) {
        mapRef.current.remove();
        mapRef.current = null;
        groupRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function sync() {
      const map = mapRef.current;
      const group = groupRef.current;
      if (!map || !group) return;
      const L = await import("leaflet");
      if (cancelled) return;
      group.clearLayers();

      const boundsPts: [number, number][] = [];

      if (approvedRoutePoints && approvedRoutePoints.length >= 2) {
        const line: [number, number][] = approvedRoutePoints.map((p) => [p.latitude, p.longitude]);
        L.polyline(line, { color: "#64748B", weight: 3, dashArray: "6 6", opacity: 0.75 }).addTo(
          group,
        );
        boundsPts.push(...line);
      }

      if (cabTrack.history.length >= 2) {
        L.polyline(
          cabTrack.history.map((p) => [p.latitude, p.longitude] as [number, number]),
          { color: "#0B1426", weight: 3, opacity: 0.8 },
        ).addTo(group);
      }
      if (passengerTrack.history.length >= 2) {
        L.polyline(
          passengerTrack.history.map((p) => [p.latitude, p.longitude] as [number, number]),
          { color: "#DC2626", weight: 3, opacity: 0.8 },
        ).addTo(group);
      }

      if (sosActivationLocation.latitude !== null && sosActivationLocation.longitude !== null) {
        const pt: [number, number] = [
          sosActivationLocation.latitude,
          sosActivationLocation.longitude,
        ];
        L.circleMarker(pt, {
          radius: 7,
          color: "#B91C1C",
          weight: 2,
          fillColor: "#FEF2F2",
          fillOpacity: 1,
        })
          .bindPopup(
            `SOS Activated at ${new Date(sosActivationLocation.recordedAt).toLocaleString("en-IN")}`,
          )
          .addTo(group);
        boundsPts.push(pt);
      }

      if (cabTrack.latest) {
        const pt: [number, number] = [cabTrack.latest.latitude, cabTrack.latest.longitude];
        L.circleMarker(pt, {
          radius: 10,
          color: cabTrack.isStale ? "#B45309" : "#0B1426",
          weight: 3,
          fillColor: cabTrack.isStale ? "#F59E0B" : "#0B1426",
          fillOpacity: 0.95,
        })
          .bindPopup(
            `Cab (${cabTrack.isStale ? "STALE GPS" : "LIVE"}) • ${cabTrack.latest.latitude.toFixed(5)}, ${cabTrack.latest.longitude.toFixed(5)}${cabTrack.latest.heading !== null ? ` • Hdg ${Math.round(cabTrack.latest.heading)}°` : ""}`,
          )
          .addTo(group);
        boundsPts.push(pt);
      }

      if (passengerTrack.latest) {
        const pt: [number, number] = [
          passengerTrack.latest.latitude,
          passengerTrack.latest.longitude,
        ];
        if (passengerTrack.latest.accuracyMeters) {
          L.circle(pt, {
            radius: Math.min(250, Math.max(15, passengerTrack.latest.accuracyMeters)),
            color: passengerTrack.isStale ? "#B45309" : "#DC2626",
            weight: 1,
            fillOpacity: 0.12,
          }).addTo(group);
        }
        L.circleMarker(pt, {
          radius: 10,
          color: "#FFFFFF",
          weight: 3,
          fillColor: passengerTrack.isStale ? "#B45309" : "#DC2626",
          fillOpacity: 1,
        })
          .bindPopup(
            `Passenger${passengerTrack.latest.isPostExit ? " (Post-Exit)" : ""} (${passengerTrack.isStale ? "STALE GPS" : "LIVE"}) • ${passengerTrack.latest.latitude.toFixed(5)}, ${passengerTrack.latest.longitude.toFixed(5)}`,
          )
          .addTo(group);
        boundsPts.push(pt);
      }

      if (boundsPts.length >= 2) {
        map.fitBounds(L.latLngBounds(boundsPts), { padding: [36, 36], maxZoom: 16 });
      } else if (boundsPts.length === 1) {
        map.setView(boundsPts[0]!, 15);
      }
    }
    void sync();
    return () => {
      cancelled = true;
    };
  }, [passengerTrack, cabTrack, sosActivationLocation, approvedRoutePoints]);

  return (
    <div className="space-y-2">
      <div className="relative">
        <div
          ref={containerRef}
          className="relative z-0 h-72 w-full overflow-hidden rounded-xl border border-slate-200 bg-slate-100 sm:h-80"
          aria-label="Admin dual-track emergency map showing passenger and cab positions"
        />
        <div className="pointer-events-none absolute left-3 top-3 z-[400] flex flex-wrap gap-1.5">
          <MapHudOverlay
            tone={passengerTrack.latest ? (passengerTrack.isStale ? "warning" : "teal") : "navy"}
            label={
              !passengerTrack.latest
                ? "Passenger GPS: unavailable"
                : passengerTrack.isStale
                  ? `Passenger GPS: STALE (${passengerTrack.ageSeconds ?? "?"}s)`
                  : "Passenger GPS: LIVE"
            }
          />
          <MapHudOverlay
            tone={cabTrack.latest ? (cabTrack.isStale ? "warning" : "navy") : "navy"}
            label={
              !cabTrack.latest
                ? "Cab GPS: unavailable"
                : cabTrack.isStale
                  ? `Cab GPS: STALE (${cabTrack.ageSeconds ?? "?"}s)`
                  : "Cab GPS: LIVE"
            }
          />
        </div>
      </div>

      {/* Accessible text telemetry & stale GPS honesty */}
      <div className="grid gap-2 text-[11px] sm:grid-cols-2">
        <div className="rounded-lg border border-slate-200 bg-white p-2.5">
          <p className="font-semibold text-[#DC2626]">
            Passenger Track ({passengerTrack.latest ? (passengerTrack.isStale ? "STALE — NOT LIVE" : "Live") : "No GPS"})
          </p>
          {passengerTrack.latest ? (
            <p className="tabular-nums text-[#475569]">
              {passengerTrack.latest.latitude.toFixed(5)}, {passengerTrack.latest.longitude.toFixed(5)}
              {passengerTrack.latest.accuracyMeters !== null ? ` • ±${Math.round(passengerTrack.latest.accuracyMeters)}m` : ""}
              {passengerTrack.latest.heading !== null ? ` • Hdg ${Math.round(passengerTrack.latest.heading)}°` : ""}
              {passengerTrack.latest.isPostExit ? " • Post-exit" : ""}
              <br />
              Updated: {new Date(passengerTrack.latest.recordedAt).toLocaleString("en-IN")}
            </p>
          ) : (
            <p className="text-[#64748B]">No passenger coordinates recorded yet (permission denied or offline).</p>
          )}
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-2.5">
          <p className="font-semibold text-[#0B1426]">
            Cab Track ({cabTrack.latest ? (cabTrack.isStale ? "STALE — NOT LIVE" : "Live") : "No GPS"})
          </p>
          {cabTrack.latest ? (
            <p className="tabular-nums text-[#475569]">
              {cabTrack.latest.latitude.toFixed(5)}, {cabTrack.latest.longitude.toFixed(5)}
              {cabTrack.latest.accuracyMeters !== null ? ` • ±${Math.round(cabTrack.latest.accuracyMeters)}m` : ""}
              {cabTrack.latest.heading !== null ? ` • Hdg ${Math.round(cabTrack.latest.heading)}°` : ""}
              <br />
              Updated: {new Date(cabTrack.latest.recordedAt).toLocaleString("en-IN")}
            </p>
          ) : (
            <p className="text-[#64748B]">No cab coordinates recorded for this incident yet.</p>
          )}
        </div>
      </div>
      <p className="text-[10px] text-[#64748B]">
        Map data: Geoapify / OpenStreetMap contributors. Outdated coordinates are always marked STALE and never shown as live.
      </p>
    </div>
  );
}
