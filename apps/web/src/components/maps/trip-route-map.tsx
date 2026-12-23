"use client";

import "leaflet/dist/leaflet.css";
import { MUMBAI_AIRPORT } from "@aeropool/shared";
import { useEffect, useRef } from "react";
import { MapHudOverlay } from "@/components/ui/aero-primitives";
import { webEnv } from "@/lib/env";

const DEFAULT_ATTRIBUTION =
  'Powered by <a href="https://www.geoapify.com/" target="_blank" rel="noreferrer">Geoapify</a> | &copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> contributors';

export interface TripRouteMapProps {
  terminalCode: "T1" | "T2";
  destination: { latitude: number; longitude: number; label: string } | null;
  routeCoordinates?: [number, number][] | null;
  attribution?: string;
  onSelectCoordinates?: (latitude: number, longitude: number) => void;
}

/**
 * Interactive Leaflet.js map displaying Mumbai Airport (BOM) terminal pickup,
 * destination pin, and road route polyline. Supports click-to-reverse-geocode
 * pin selection and displays mandatory Geoapify + OpenStreetMap attribution.
 */
export function TripRouteMap({
  terminalCode,
  destination,
  routeCoordinates,
  attribution,
  onSelectCoordinates,
}: TripRouteMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<import("leaflet").Map | null>(null);
  const layerGroupRef = useRef<import("leaflet").LayerGroup | null>(null);
  const onSelectRef = useRef(onSelectCoordinates);
  onSelectRef.current = onSelectCoordinates;

  useEffect(() => {
    let cancelled = false;

    async function initMap() {
      const container = containerRef.current;
      if (!container || mapRef.current) return;

      const L = await import("leaflet");
      if (cancelled || !containerRef.current) return;

      const terminal =
        MUMBAI_AIRPORT.terminals.find((t) => t.code === terminalCode) ??
        MUMBAI_AIRPORT.terminals[0]!;

      const map = L.map(container, {
        center: [terminal.latitude, terminal.longitude],
        zoom: 12,
        scrollWheelZoom: false,
      });

      const browserKey = webEnv.geoapifyMapsApiKey.trim();
      const tileUrl = browserKey
        ? `https://maps.geoapify.com/v1/tile/osm-bright/{z}/{x}/{y}.png?apiKey=${encodeURIComponent(browserKey)}`
        : "https://tile.openstreetmap.org/{z}/{x}/{y}.png";

      L.tileLayer(tileUrl, {
        maxZoom: 19,
        attribution: DEFAULT_ATTRIBUTION,
      }).addTo(map);

      const group = L.layerGroup().addTo(map);
      mapRef.current = map;
      layerGroupRef.current = group;

      map.on("click", (event: import("leaflet").LeafletMouseEvent) => {
        onSelectRef.current?.(event.latlng.lat, event.latlng.lng);
      });
    }

    void initMap();

    return () => {
      cancelled = true;
      if (mapRef.current) {
        mapRef.current.remove();
        mapRef.current = null;
        layerGroupRef.current = null;
      }
    };
    // Initialize map once; layers update reactively below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    let cancelled = false;

    async function syncLayers() {
      const map = mapRef.current;
      const group = layerGroupRef.current;
      if (!map || !group) return;

      const L = await import("leaflet");
      if (cancelled) return;

      group.clearLayers();

      const terminal =
        MUMBAI_AIRPORT.terminals.find((t) => t.code === terminalCode) ??
        MUMBAI_AIRPORT.terminals[0]!;
      const originLatLng: [number, number] = [terminal.latitude, terminal.longitude];

      L.circleMarker(originLatLng, {
        radius: 8,
        color: "#0B1426",
        weight: 2.5,
        fillColor: "#0B1426",
        fillOpacity: 0.95,
      })
        .bindPopup(`BOM ${terminal.code} — ${terminal.name}`)
        .addTo(group);

      if (destination) {
        const destLatLng: [number, number] = [destination.latitude, destination.longitude];
        L.circleMarker(destLatLng, {
          radius: 8,
          color: "#00897B",
          weight: 2.5,
          fillColor: "#00BFA6",
          fillOpacity: 0.95,
        })
          .bindPopup(destination.label)
          .addTo(group);

        const polylinePoints: [number, number][] =
          routeCoordinates && routeCoordinates.length >= 2
            ? routeCoordinates
            : [originLatLng, destLatLng];

        const line = L.polyline(polylinePoints, {
          color: "#0B1426",
          weight: 4,
          opacity: 0.85,
        }).addTo(group);

        map.fitBounds(line.getBounds().pad(0.25), { maxZoom: 15 });
      } else {
        map.setView(originLatLng, 12);
      }
    }

    void syncLayers();

    return () => {
      cancelled = true;
    };
  }, [terminalCode, destination, routeCoordinates]);

  return (
    <div className="space-y-1.5">
      <div className="relative">
        <div
          ref={containerRef}
          className="relative z-0 h-64 w-full overflow-hidden rounded-xl border border-slate-200 bg-slate-100"
          aria-label="Interactive Mumbai Airport route map"
        />
        <div className="pointer-events-none absolute left-3 top-3 z-[400]">
          <MapHudOverlay
            tone={destination ? "teal" : "navy"}
            label={
              destination
                ? `BOM ${terminalCode} → ${destination.label.split(",")[0]}`
                : `BOM ${terminalCode} · Tap map to drop pin`
            }
          />
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#64748B]">
        <span>Click anywhere on the map to set your Mumbai destination via reverse geocoding.</span>
        <span>{attribution ?? "Powered by Geoapify | © OpenStreetMap contributors"}</span>
      </div>
    </div>
  );
}
