"use client";

import "leaflet/dist/leaflet.css";
import { MUMBAI_AIRPORT } from "@aeropool/shared";
import { useEffect, useRef, useState } from "react";
import { MapHudOverlay } from "@/components/ui/aero-primitives";
import { webEnv } from "@/lib/env";

const DEFAULT_ATTRIBUTION =
  'Powered by <a href="https://www.geoapify.com/" target="_blank" rel="noreferrer">Geoapify</a> | &copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> contributors';

export interface TripRouteMapProps {
  terminalCode: "T1" | "T2";
  destination: { latitude: number; longitude: number; label: string } | null;
  routeCoordinates?: [number, number][] | null;
  attribution?: string;
  mockRoute?: boolean;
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
  mockRoute,
  onSelectCoordinates,
}: TripRouteMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<import("leaflet").Map | null>(null);
  const layerGroupRef = useRef<import("leaflet").LayerGroup | null>(null);
  const [ready, setReady] = useState(false);
  const lastSelection = useRef<string | null>(null);
  const manualPin = useRef<string | null>(null);
  const fitRef = useRef<(() => void) | null>(null);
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
        const point = event.latlng.wrap();
        manualPin.current = `${point.lat},${point.lng}`;
        onSelectRef.current?.(point.lat, point.lng);
      });
      setReady(true);
    }

    void initMap();

    return () => {
      cancelled = true;
      if (mapRef.current) {
        mapRef.current.remove();
        mapRef.current = null;
        lastSelection.current = null;
        fitRef.current = null;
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
      if (!ready || !map || !group) return;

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
        const marker = L.marker(destLatLng, {
          draggable: Boolean(onSelectRef.current),
          title: "Destination — drag to adjust",
          icon: L.divIcon({
            className: "",
            html: '<span style="display:block;width:23px;height:23px;border-radius:50% 50% 50% 0;transform:rotate(-45deg);background:#00897B;border:3px solid white;box-shadow:0 2px 6px #0005"></span>',
            iconSize: [25, 25],
            iconAnchor: [12, 24],
          }),
        }).addTo(group);
        const popup = document.createElement("span");
        popup.textContent = destination.label;
        marker.bindPopup(popup);
        marker.on("dragend", () => {
          const point = marker.getLatLng().wrap();
          manualPin.current = `${point.lat},${point.lng}`;
          onSelectRef.current?.(point.lat, point.lng);
        });

        const points = routeCoordinates && routeCoordinates.length >= 2
          ? routeCoordinates : [originLatLng, destLatLng];
        if (routeCoordinates && routeCoordinates.length >= 2) {
          L.polyline(points, {
            color: "#0B1426", weight: 4, opacity: 0.85,
            dashArray: mockRoute ? "7 7" : undefined,
          }).addTo(group);
        }
        fitRef.current = () => map.fitBounds(L.latLngBounds(points).pad(0.18), { maxZoom: 15 });
        const selectedKey = `${terminalCode}:${destination.latitude},${destination.longitude}`;
        if (lastSelection.current !== selectedKey) {
          lastSelection.current = selectedKey;
          if (manualPin.current !== `${destination.latitude},${destination.longitude}`) {
            fitRef.current();
          }
        }
      } else {
        fitRef.current = () => map.setView(originLatLng, 12);
        if (lastSelection.current === null) fitRef.current();
      }
    }

    void syncLayers();

    return () => {
      cancelled = true;
    };
  }, [ready, terminalCode, destination, routeCoordinates, mockRoute]);

  return (
    <div className="space-y-1.5">
      <div className="relative">
        <div
          ref={containerRef}
          className="relative z-0 h-80 w-full sm:h-96 overflow-hidden rounded-xl border border-slate-200 bg-slate-100"
          aria-label="Interactive Mumbai Airport route map"
        />
        <div className="pointer-events-none absolute left-14 top-3 z-[400]">
          <MapHudOverlay
            tone={destination ? "teal" : "navy"}
            label={
              destination
                ? `BOM ${terminalCode} → ${destination.label.split(",")[0]}`
                : `BOM ${terminalCode} · Tap map to drop pin`
            }
          />
        </div>
        <button type="button" onClick={() => fitRef.current?.()}
          className="absolute bottom-8 right-3 z-[400] rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold shadow-sm">
          {destination ? "Fit route" : "Back to airport"}
        </button>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#64748B]">
        <span>Zoom or pan anywhere, tap to drop a pin, then drag the pin to adjust your exact destination.</span>
        <span>{attribution ?? "Powered by Geoapify | © OpenStreetMap contributors"}</span>
      </div>
    </div>
  );
}
