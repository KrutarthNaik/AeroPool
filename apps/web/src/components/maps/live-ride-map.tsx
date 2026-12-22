"use client";

import "leaflet/dist/leaflet.css";
import { MUMBAI_AIRPORT, type LiveLocationPointDto } from "@aeropool/shared";
import { useEffect, useRef } from "react";
import { webEnv } from "@/lib/env";

const DEFAULT_ATTRIBUTION =
  'Powered by <a href="https://www.geoapify.com/" target="_blank" rel="noreferrer">Geoapify</a> | &copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> contributors';

export interface LiveRideMapProps {
  terminalCode: "T1" | "T2";
  liveLocation: LiveLocationPointDto | null;
  isGpsStale: boolean;
  trackingActive: boolean;
  estimatedEtaMinutes: number | null;
}

export function LiveRideMap({
  terminalCode,
  liveLocation,
  isGpsStale,
  trackingActive,
  estimatedEtaMinutes,
}: LiveRideMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<import("leaflet").Map | null>(null);
  const groupRef = useRef<import("leaflet").LayerGroup | null>(null);

  useEffect(() => {
    let cancelled = false;

    async function init() {
      const container = containerRef.current;
      if (!container || mapRef.current) return;
      const L = await import("leaflet");
      if (cancelled || !containerRef.current) return;

      const terminal =
        MUMBAI_AIRPORT.terminals.find((t) => t.code === terminalCode) ??
        MUMBAI_AIRPORT.terminals[0]!;
      const map = L.map(container, {
        center: [terminal.latitude, terminal.longitude],
        zoom: 13,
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
    // Init map once; markers update reactively below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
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
      const terminal =
        MUMBAI_AIRPORT.terminals.find((t) => t.code === terminalCode) ??
        MUMBAI_AIRPORT.terminals[0]!;
      const terminalLatLng: [number, number] = [terminal.latitude, terminal.longitude];

      L.circleMarker(terminalLatLng, {
        radius: 8,
        color: "#0c4a6e",
        weight: 2,
        fillColor: "#0c4a6e",
        fillOpacity: 0.9,
      })
        .bindPopup(`BOM ${terminal.code} — ${terminal.name}`)
        .addTo(group);

      if (trackingActive && liveLocation) {
        const cabLatLng: [number, number] = [liveLocation.latitude, liveLocation.longitude];
        L.circleMarker(cabLatLng, {
          radius: 10,
          color: isGpsStale ? "#b45309" : "#059669",
          weight: 3,
          fillColor: isGpsStale ? "#f59e0b" : "#10b981",
          fillOpacity: 0.95,
        })
          .bindPopup(
            `Cab Location${estimatedEtaMinutes !== null ? ` • ETA ~${estimatedEtaMinutes} min` : ""}${isGpsStale ? " (Stale GPS)" : ""}`,
          )
          .addTo(group);

        const bounds = L.latLngBounds([terminalLatLng, cabLatLng]);
        map.fitBounds(bounds, { padding: [36, 36], maxZoom: 15 });
      } else {
        map.setView(terminalLatLng, 13);
      }
    }
    void sync();
    return () => {
      cancelled = true;
    };
  }, [terminalCode, liveLocation, isGpsStale, trackingActive, estimatedEtaMinutes]);

  return (
    <div className="space-y-1">
      <div
        ref={containerRef}
        className="h-56 w-full overflow-hidden rounded-md border border-border bg-slate-100"
      />
      <p className="text-[10px] text-muted-foreground">
        Map data: Geoapify / OpenStreetMap contributors.
      </p>
    </div>
  );
}
