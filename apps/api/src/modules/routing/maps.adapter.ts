import {
  MUMBAI_AIRPORT,
  type GeocodeResultDto,
  type PlaceAutocompleteResponseDto,
  type PlaceSuggestionDto,
  type RouteEstimateDto,
  type RouteMatrixCellDto,
  type RouteMatrixResponseDto,
} from "@aeropool/shared";
import type { AppEnv } from "../../config/env.js";
import { AppError } from "../../shared/errors/app-error.js";
import { TtlCache } from "../../shared/utils/ttl-cache.js";

export const GEOAPIFY_ATTRIBUTION = "Powered by Geoapify | © OpenStreetMap contributors";
export const GEOAPIFY_ESTIMATION_NOTE =
  "Estimated driving time from Geoapify road routing model; actual travel times may vary; live traffic is not included.";
export const MOCK_MAPS_ATTRIBUTION =
  "Mock location directory (Development Mode) | © OpenStreetMap contributors";
export const MOCK_MAPS_ESTIMATION_NOTE =
  "Development mock estimate (illustrative distance and speed); not live road traffic.";

export interface CoordinatePoint {
  latitude: number;
  longitude: number;
}

export interface MapsProvider {
  readonly mode: "mock" | "live";
  autocompletePlaces(query: string): Promise<PlaceAutocompleteResponseDto>;
  geocodePlace(params: { placeId?: string; address?: string }): Promise<GeocodeResultDto>;
  reverseGeocode(params: CoordinatePoint): Promise<GeocodeResultDto>;
  estimateRoute(params: {
    terminalCode: "T1" | "T2";
    destinationLatitude: number;
    destinationLongitude: number;
  }): Promise<RouteEstimateDto>;
  computeRouteMatrix(params: {
    sources: CoordinatePoint[];
    targets: CoordinatePoint[];
  }): Promise<RouteMatrixResponseDto>;
}

const GEOCODE_CACHE_TTL_MS = 15 * 60 * 1000;
const ROUTE_CACHE_TTL_MS = 10 * 60 * 1000;
const FETCH_TIMEOUT_MS = 8000;
const MAX_POLYLINE_POINTS = 160;

function haversineMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371_000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function getTerminalCoords(terminalCode: "T1" | "T2"): CoordinatePoint {
  const terminal =
    MUMBAI_AIRPORT.terminals.find((t) => t.code === terminalCode) ?? MUMBAI_AIRPORT.terminals[0]!;
  return { latitude: terminal.latitude, longitude: terminal.longitude };
}

function isValidLatLng(lat: unknown, lng: unknown): lat is number {
  return (
    typeof lat === "number" &&
    typeof lng === "number" &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

function normalizeDistanceMeters(distance: unknown, distanceUnits?: string): number | null {
  if (typeof distance !== "number" || !Number.isFinite(distance) || distance < 0) {
    return null;
  }
  const unit = (distanceUnits ?? "meters").toLowerCase();
  if (unit === "kilometers" || unit === "kilometer" || unit === "km") {
    return Math.round(distance * 1000);
  }
  if (unit === "miles" || unit === "mile" || unit === "mi") {
    return Math.round(distance * 1609.344);
  }
  return Math.round(distance);
}

function normalizeDurationSeconds(duration: unknown): number | null {
  if (typeof duration !== "number" || !Number.isFinite(duration) || duration < 0) {
    return null;
  }
  return Math.round(duration);
}

function downsampleCoordinates(points: [number, number][]): [number, number][] {
  if (points.length <= MAX_POLYLINE_POINTS) {
    return points;
  }
  const sampled: [number, number][] = [points[0]!];
  const step = (points.length - 1) / (MAX_POLYLINE_POINTS - 1);
  for (let i = 1; i < MAX_POLYLINE_POINTS - 1; i++) {
    const idx = Math.round(i * step);
    const point = points[idx];
    if (point) sampled.push(point);
  }
  sampled.push(points[points.length - 1]!);
  return sampled;
}

/**
 * Converts GeoJSON geometry coordinates ([lon, lat]) into Leaflet coordinates ([lat, lng]),
 * discarding any non-finite or out-of-range pairs.
 */
function extractLeafletCoordinates(geometry: unknown): [number, number][] {
  if (!geometry || typeof geometry !== "object") return [];
  const geo = geometry as { type?: string; coordinates?: unknown };
  const rawPairs: unknown[] = [];

  if (geo.type === "LineString" && Array.isArray(geo.coordinates)) {
    rawPairs.push(...geo.coordinates);
  } else if (geo.type === "MultiLineString" && Array.isArray(geo.coordinates)) {
    for (const line of geo.coordinates) {
      if (Array.isArray(line)) {
        rawPairs.push(...line);
      }
    }
  }

  const converted: [number, number][] = [];
  for (const pair of rawPairs) {
    if (!Array.isArray(pair) || pair.length < 2) continue;
    const lon = pair[0];
    const lat = pair[1];
    if (isValidLatLng(lat, lon)) {
      converted.push([lat, lon as number]);
    }
  }

  return downsampleCoordinates(converted);
}

function extractFeatureCoords(feature: {
  properties?: { lat?: number; lon?: number };
  geometry?: { coordinates?: unknown };
}): CoordinatePoint | null {
  const propLat = feature.properties?.lat;
  const propLon = feature.properties?.lon;
  if (isValidLatLng(propLat, propLon)) {
    return { latitude: propLat, longitude: propLon as number };
  }
  const coords = feature.geometry?.coordinates;
  if (Array.isArray(coords) && coords.length >= 2) {
    // GeoJSON ordering is [longitude, latitude]
    const lon = coords[0];
    const lat = coords[1];
    if (isValidLatLng(lat, lon)) {
      return { latitude: lat, longitude: lon as number };
    }
  }
  return null;
}

function throwForGeoapifyStatus(status: number, context: string): never {
  if (status === 429) {
    throw new AppError(
      "Geoapify quota or rate limit reached. Please retry shortly.",
      429,
      "MAPS_QUOTA_EXCEEDED",
    );
  }
  if (status === 401 || status === 403) {
    throw new AppError(
      "Geoapify API authentication failed. Check server configuration.",
      502,
      "MAPS_PROVIDER_AUTH_ERROR",
    );
  }
  throw new AppError(
    `Geoapify ${context} is temporarily unavailable (HTTP ${status}).`,
    502,
    "MAPS_PROVIDER_ERROR",
  );
}

interface MockPlace extends PlaceSuggestionDto {
  latitude: number;
  longitude: number;
}

const MOCK_PLACES: readonly MockPlace[] = [
  {
    placeId: "mock_bandra_west",
    primaryText: "Bandra West",
    secondaryText: "Mumbai, Maharashtra, India",
    description: "Bandra West, Mumbai, Maharashtra, India",
    latitude: 19.0596,
    longitude: 72.8295,
  },
  {
    placeId: "mock_bkc",
    primaryText: "Bandra Kurla Complex (BKC)",
    secondaryText: "Bandra East, Mumbai, Maharashtra, India",
    description: "Bandra Kurla Complex (BKC), Bandra East, Mumbai, Maharashtra, India",
    latitude: 19.0653,
    longitude: 72.8687,
  },
  {
    placeId: "mock_powai",
    primaryText: "Powai",
    secondaryText: "Hiranandani Gardens, Mumbai, Maharashtra, India",
    description: "Powai, Hiranandani Gardens, Mumbai, Maharashtra, India",
    latitude: 19.1176,
    longitude: 72.906,
  },
  {
    placeId: "mock_andheri_west",
    primaryText: "Andheri West",
    secondaryText: "Lokhandwala Complex, Mumbai, Maharashtra, India",
    description: "Andheri West, Lokhandwala Complex, Mumbai, Maharashtra, India",
    latitude: 19.1364,
    longitude: 72.8277,
  },
  {
    placeId: "mock_lower_parel",
    primaryText: "Lower Parel",
    secondaryText: "Worli Sea Face Corridor, Mumbai, Maharashtra, India",
    description: "Lower Parel, Mumbai, Maharashtra, India",
    latitude: 18.9977,
    longitude: 72.8376,
  },
  {
    placeId: "mock_worli",
    primaryText: "Worli",
    secondaryText: "South Central Mumbai, Maharashtra, India",
    description: "Worli, Mumbai, Maharashtra, India",
    latitude: 19.0176,
    longitude: 72.8162,
  },
  {
    placeId: "mock_juhu",
    primaryText: "Juhu Beach",
    secondaryText: "Juhu Tara Road, Mumbai, Maharashtra, India",
    description: "Juhu Beach, Juhu Tara Road, Mumbai, Maharashtra, India",
    latitude: 19.0988,
    longitude: 72.8264,
  },
  {
    placeId: "mock_colaba",
    primaryText: "Colaba",
    secondaryText: "South Mumbai, Maharashtra, India",
    description: "Colaba, South Mumbai, Maharashtra, India",
    latitude: 18.9067,
    longitude: 72.8147,
  },
  {
    placeId: "mock_dadar",
    primaryText: "Dadar West",
    secondaryText: "Shivaji Park, Mumbai, Maharashtra, India",
    description: "Dadar West, Shivaji Park, Mumbai, Maharashtra, India",
    latitude: 19.0178,
    longitude: 72.8478,
  },
  {
    placeId: "mock_malad_west",
    primaryText: "Malad West",
    secondaryText: "Mindspace, Mumbai, Maharashtra, India",
    description: "Malad West, Mindspace, Mumbai, Maharashtra, India",
    latitude: 19.1864,
    longitude: 72.8355,
  },
  {
    placeId: "mock_thane_west",
    primaryText: "Thane West",
    secondaryText: "Ghodbunder Road, Thane, Maharashtra, India",
    description: "Thane West, Ghodbunder Road, Thane, Maharashtra, India",
    latitude: 19.2183,
    longitude: 72.9781,
  },
  {
    placeId: "mock_vashi",
    primaryText: "Vashi",
    secondaryText: "Navi Mumbai, Maharashtra, India",
    description: "Vashi, Navi Mumbai, Maharashtra, India",
    latitude: 19.0771,
    longitude: 72.9986,
  },
  ...[
    ["virar", "Virar", "Maharashtra", 19.4559, 72.8114],
    ["vasai", "Vasai", "Maharashtra", 19.3919, 72.8397],
    ["palghar", "Palghar", "Maharashtra", 19.6976, 72.7655],
    ["lonavala", "Lonavala", "Maharashtra", 18.7546, 73.4062],
    ["pune", "Pune", "Maharashtra", 18.5204, 73.8567],
    ["nashik", "Nashik", "Maharashtra", 19.9975, 73.7898],
    ["surat", "Surat", "Gujarat", 21.1702, 72.8311],
  ].map(([id, city, state, latitude, longitude]) => ({
    placeId: `mock_${id}`,
    primaryText: String(city),
    secondaryText: `${state}, India`,
    description: `${city}, ${state}, India`,
    latitude: Number(latitude),
    longitude: Number(longitude),
  })),
];

interface GeoapifyFeature {
  properties?: {
    place_id?: string;
    formatted?: string;
    address_line1?: string;
    address_line2?: string;
    name?: string;
    lat?: number;
    lon?: number;
    distance?: number;
    distance_units?: string;
    time?: number;
  };
  geometry?: {
    type?: string;
    coordinates?: unknown;
  };
}

/**
 * Live Geoapify adapter for Address Autocomplete, Geocoding, Reverse Geocoding,
 * Routing, and Route Matrix — biased to Mumbai Airport (BOM) with TTL caching,
 * in-flight deduplication, strict coordinate ordering, and unit validation.
 */
export class GeoapifyMapsAdapter implements MapsProvider {
  public readonly mode = "live" as const;
  private readonly autocompleteCache = new TtlCache<PlaceAutocompleteResponseDto>(
    GEOCODE_CACHE_TTL_MS,
    300,
  );
  private readonly geocodeCache = new TtlCache<GeocodeResultDto>(GEOCODE_CACHE_TTL_MS, 500);
  private readonly routeCache = new TtlCache<RouteEstimateDto>(ROUTE_CACHE_TTL_MS, 500);
  private readonly matrixCache = new TtlCache<RouteMatrixResponseDto>(ROUTE_CACHE_TTL_MS, 200);
  private readonly inFlight = new Map<string, Promise<unknown>>();

  constructor(
    private readonly env: AppEnv,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  private getApiKey(): string {
    const key = this.env.GEOAPIFY_API_KEY?.trim();
    if (!key) {
      throw new AppError(
        "Geoapify API key is not configured on the server.",
        503,
        "MAPS_PROVIDER_NOT_CONFIGURED",
      );
    }
    return key;
  }

  private async runDeduplicated<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const existing = this.inFlight.get(key) as Promise<T> | undefined;
    if (existing) {
      return existing;
    }
    const promise = fn().finally(() => {
      this.inFlight.delete(key);
    });
    this.inFlight.set(key, promise);
    return promise;
  }

  private async fetchWithTimeout(url: string, init: RequestInit = {}): Promise<Response> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
      return await this.fetchFn(url, { ...init, signal: controller.signal });
    } catch {
      throw new AppError(
        "Unable to reach Geoapify location services.",
        502,
        "MAPS_PROVIDER_ERROR",
      );
    } finally {
      clearTimeout(timeout);
    }
  }

  public async autocompletePlaces(query: string): Promise<PlaceAutocompleteResponseDto> {
    const normalizedKey = query.trim().toLowerCase();
    const cached = this.autocompleteCache.get(normalizedKey);
    if (cached) return { ...cached, cached: true };

    return this.runDeduplicated(`ac:${normalizedKey}`, async () => {
      const apiKey = this.getApiKey();
      const params = new URLSearchParams({
        text: query.trim(),
        filter: "countrycode:in",
        // Geoapify bias=proximity expects lon,lat ordering
        bias: `proximity:${MUMBAI_AIRPORT.longitude},${MUMBAI_AIRPORT.latitude}`,
        limit: "6",
        apiKey,
      });

      const response = await this.fetchWithTimeout(
        `https://api.geoapify.com/v1/geocode/autocomplete?${params.toString()}`,
      );
      if (!response.ok) {
        throwForGeoapifyStatus(response.status, "Address Autocomplete");
      }

      const payload = (await response.json()) as { features?: GeoapifyFeature[] };
      const suggestions: PlaceSuggestionDto[] = [];

      for (const feature of payload.features ?? []) {
        const props = feature.properties;
        const placeId = props?.place_id?.trim();
        if (!placeId) continue;

        const formatted =
          props?.formatted ??
          [props?.address_line1, props?.address_line2].filter(Boolean).join(", ");
        const primaryText = props?.address_line1 ?? props?.name ?? formatted;
        const secondaryText = props?.address_line2 ?? "";

        suggestions.push({
          placeId,
          primaryText,
          secondaryText,
          description: formatted || primaryText,
        });

        // Pre-populate geocode cache so selecting an autocomplete suggestion costs 0 extra calls.
        const coords = extractFeatureCoords(feature);
        if (coords) {
          this.geocodeCache.set(`id:${placeId}`, {
            success: true,
            providerMode: "live",
            cached: false,
            placeId,
            formattedAddress: formatted || primaryText,
            latitude: coords.latitude,
            longitude: coords.longitude,
            withinServiceArea: isValidLatLng(coords.latitude, coords.longitude),
          });
        }
      }

      const result: PlaceAutocompleteResponseDto = {
        success: true,
        providerMode: "live",
        cached: false,
        suggestions,
      };
      this.autocompleteCache.set(normalizedKey, result);
      return result;
    });
  }

  public async geocodePlace(params: {
    placeId?: string;
    address?: string;
  }): Promise<GeocodeResultDto> {
    const key = params.placeId
      ? `id:${params.placeId.trim()}`
      : `addr:${(params.address ?? "").trim().toLowerCase()}`;
    const cached = this.geocodeCache.get(key);
    if (cached) return { ...cached, cached: true };

    return this.runDeduplicated(`geo:${key}`, async () => {
      const apiKey = this.getApiKey();
      let url: string;

      if (params.placeId) {
        const qs = new URLSearchParams({ id: params.placeId.trim(), apiKey });
        url = `https://api.geoapify.com/v2/place-details?${qs.toString()}`;
      } else {
        const qs = new URLSearchParams({
          text: (params.address ?? "").trim(),
          filter: "countrycode:in",
          bias: `proximity:${MUMBAI_AIRPORT.longitude},${MUMBAI_AIRPORT.latitude}`,
          limit: "1",
          apiKey,
        });
        url = `https://api.geoapify.com/v1/geocode/search?${qs.toString()}`;
      }

      const response = await this.fetchWithTimeout(url);
      if (!response.ok) {
        throwForGeoapifyStatus(response.status, "Geocoding");
      }

      const payload = (await response.json()) as { features?: GeoapifyFeature[] };
      const first = payload.features?.[0];
      const coords = first ? extractFeatureCoords(first) : null;
      if (!first || !coords) {
        throw new AppError(
          "Could not geocode the requested destination.",
          404,
          "DESTINATION_NOT_FOUND",
        );
      }

      const result: GeocodeResultDto = {
        success: true,
        providerMode: "live",
        cached: false,
        placeId: first.properties?.place_id ?? params.placeId ?? key,
        formattedAddress: first.properties?.formatted ?? params.address ?? "",
        latitude: coords.latitude,
        longitude: coords.longitude,
        withinServiceArea: isValidLatLng(coords.latitude, coords.longitude),
      };
      this.geocodeCache.set(key, result);
      return result;
    });
  }

  public async reverseGeocode(params: CoordinatePoint): Promise<GeocodeResultDto> {
    if (!isValidLatLng(params.latitude, params.longitude)) {
      throw new AppError("Invalid latitude or longitude coordinates.", 400, "INVALID_COORDINATES");
    }

    const cacheKey = `rev:${params.latitude},${params.longitude}`;
    const cached = this.geocodeCache.get(cacheKey);
    if (cached) return { ...cached, cached: true };

    return this.runDeduplicated(cacheKey, async () => {
      const apiKey = this.getApiKey();
      const qs = new URLSearchParams({
        lat: String(params.latitude),
        lon: String(params.longitude),
        apiKey,
      });

      const response = await this.fetchWithTimeout(
        `https://api.geoapify.com/v1/geocode/reverse?${qs.toString()}`,
      );
      if (!response.ok) {
        throwForGeoapifyStatus(response.status, "Reverse Geocoding");
      }

      const payload = (await response.json()) as { features?: GeoapifyFeature[] };
      const first = payload.features?.[0];
      if (!first) {
        throw new AppError(
          "No address found for the selected map location.",
          404,
          "DESTINATION_NOT_FOUND",
        );
      }

      const result: GeocodeResultDto = {
        success: true,
        providerMode: "live",
        cached: false,
        placeId: first.properties?.place_id ?? cacheKey,
        formattedAddress:
          first.properties?.formatted ??
          `${params.latitude.toFixed(5)}, ${params.longitude.toFixed(5)}`,
        latitude: params.latitude,
        longitude: params.longitude,
        withinServiceArea: true,
      };
      this.geocodeCache.set(cacheKey, result);
      return result;
    });
  }

  public async estimateRoute(params: {
    terminalCode: "T1" | "T2";
    destinationLatitude: number;
    destinationLongitude: number;
  }): Promise<RouteEstimateDto> {
    const cacheKey = `${params.terminalCode}:${params.destinationLatitude},${params.destinationLongitude}`;
    const cached = this.routeCache.get(cacheKey);
    if (cached) return { ...cached, cached: true };

    return this.runDeduplicated(`route:${cacheKey}`, async () => {
      const origin = getTerminalCoords(params.terminalCode);
      const apiKey = this.getApiKey();
      // Geoapify Routing waypoints query param expects lat,lon|lat,lon ordering
      const qs = new URLSearchParams({
        waypoints: `${origin.latitude},${origin.longitude}|${params.destinationLatitude},${params.destinationLongitude}`,
        mode: "drive",
        units: "metric",
        apiKey,
      });

      const response = await this.fetchWithTimeout(
        `https://api.geoapify.com/v1/routing?${qs.toString()}`,
      );
      if (!response.ok) {
        throwForGeoapifyStatus(response.status, "Routing");
      }

      const payload = (await response.json()) as { features?: GeoapifyFeature[] };
      const route = payload.features?.[0];
      const distanceMeters = normalizeDistanceMeters(
        route?.properties?.distance,
        route?.properties?.distance_units,
      );
      const durationSeconds = normalizeDurationSeconds(route?.properties?.time);

      if (!route || distanceMeters === null || durationSeconds === null) {
        throw new AppError(
          "Unable to compute a valid driving route to the destination.",
          404,
          "ROUTE_NOT_FOUND",
        );
      }

      const coordinates = extractLeafletCoordinates(route.geometry);
      const result: RouteEstimateDto = {
        success: true,
        providerMode: "live",
        cached: false,
        originTerminal: params.terminalCode,
        distanceMeters,
        durationSeconds,
        summary: `BOM ${params.terminalCode} driving route via Geoapify`,
        polyline: null,
        coordinates: coordinates.length >= 2 ? coordinates : undefined,
        attribution: GEOAPIFY_ATTRIBUTION,
        estimationNote: GEOAPIFY_ESTIMATION_NOTE,
      };
      this.routeCache.set(cacheKey, result);
      return result;
    });
  }

  public async computeRouteMatrix(params: {
    sources: CoordinatePoint[];
    targets: CoordinatePoint[];
  }): Promise<RouteMatrixResponseDto> {
    const cacheKey = JSON.stringify({
      s: params.sources.map((p) => `${p.latitude.toFixed(4)},${p.longitude.toFixed(4)}`),
      t: params.targets.map((p) => `${p.latitude.toFixed(4)},${p.longitude.toFixed(4)}`),
    });
    const cached = this.matrixCache.get(cacheKey);
    if (cached) return { ...cached, cached: true };

    return this.runDeduplicated(`matrix:${cacheKey}`, async () => {
      const apiKey = this.getApiKey();
      const response = await this.fetchWithTimeout(
        `https://api.geoapify.com/v1/routematrix?apiKey=${encodeURIComponent(apiKey)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            mode: "drive",
            units: "metric",
            // Geoapify Route Matrix JSON expects [longitude, latitude] ordering
            sources: params.sources.map((p) => ({ location: [p.longitude, p.latitude] })),
            targets: params.targets.map((p) => ({ location: [p.longitude, p.latitude] })),
          }),
        },
      );
      if (!response.ok) {
        throwForGeoapifyStatus(response.status, "Route Matrix");
      }

      const payload = (await response.json()) as {
        units?: string;
        sources_to_targets?: Array<
          Array<{
            source_index?: number;
            target_index?: number;
            distance?: number | null;
            time?: number | null;
          }>
        >;
      };

      const rows = payload.sources_to_targets;
      if (!Array.isArray(rows)) {
        throw new AppError("Invalid route matrix response from Geoapify.", 502, "MAPS_PROVIDER_ERROR");
      }

      const cells: RouteMatrixCellDto[] = [];
      for (let i = 0; i < rows.length; i++) {
        const row = rows[i];
        if (!Array.isArray(row)) continue;
        for (let j = 0; j < row.length; j++) {
          const entry = row[j];
          const distanceMeters = normalizeDistanceMeters(entry?.distance, payload.units);
          const durationSeconds = normalizeDurationSeconds(entry?.time);
          if (distanceMeters === null || durationSeconds === null) continue;
          cells.push({
            sourceIndex: entry?.source_index ?? i,
            targetIndex: entry?.target_index ?? j,
            distanceMeters,
            durationSeconds,
          });
        }
      }

      const result: RouteMatrixResponseDto = {
        success: true,
        providerMode: "live",
        cached: false,
        units: "metric",
        cells,
        attribution: GEOAPIFY_ATTRIBUTION,
        estimationNote: GEOAPIFY_ESTIMATION_NOTE,
      };
      this.matrixCache.set(cacheKey, result);
      return result;
    });
  }
}

/**
 * Development-only mock Maps provider used strictly when MAPS_PROVIDER_MODE=mock.
 * Always flags providerMode="mock".
 */
export class MockMapsAdapter implements MapsProvider {
  public readonly mode = "mock" as const;
  private readonly routeCache = new TtlCache<RouteEstimateDto>(ROUTE_CACHE_TTL_MS, 200);
  private readonly matrixCache = new TtlCache<RouteMatrixResponseDto>(ROUTE_CACHE_TTL_MS, 200);

  public async autocompletePlaces(query: string): Promise<PlaceAutocompleteResponseDto> {
    const q = query.trim().toLowerCase();
    const matches = MOCK_PLACES.filter(
      (p) =>
        p.primaryText.toLowerCase().includes(q) ||
        p.description.toLowerCase().includes(q),
    ).slice(0, 6);

    return {
      success: true,
      providerMode: "mock",
      cached: false,
      suggestions: matches.map(({ placeId, primaryText, secondaryText, description }) => ({
        placeId,
        primaryText,
        secondaryText,
        description,
      })),
    };
  }

  public async geocodePlace(params: {
    placeId?: string;
    address?: string;
  }): Promise<GeocodeResultDto> {
    const matched = params.placeId
      ? MOCK_PLACES.find((p) => p.placeId === params.placeId)
      : MOCK_PLACES.find((p) =>
          p.description.toLowerCase().includes((params.address ?? "").toLowerCase()),
        );

    if (!matched) {
      throw new AppError(
        "No matching demo address. Select a map pin or configure live Geoapify for real address search.",
        404,
        "DESTINATION_NOT_FOUND",
      );
    }

    return {
      success: true,
      providerMode: "mock",
      cached: false,
      placeId: matched.placeId,
      formattedAddress: matched.description,
      latitude: matched.latitude,
      longitude: matched.longitude,
      withinServiceArea: isValidLatLng(matched.latitude, matched.longitude),
    };
  }

  public async reverseGeocode(params: CoordinatePoint): Promise<GeocodeResultDto> {
    let nearest = MOCK_PLACES[0]!;
    let bestDist = Infinity;

    for (const place of MOCK_PLACES) {
      const dist = haversineMeters(
        params.latitude,
        params.longitude,
        place.latitude,
        place.longitude,
      );
      if (dist < bestDist) {
        bestDist = dist;
        nearest = place;
      }
    }

    const withinServiceArea = isValidLatLng(params.latitude, params.longitude);
    const coordinates = `${params.latitude.toFixed(5)}, ${params.longitude.toFixed(5)}`;
    const formattedAddress = bestDist < 10000
      ? `Near ${nearest.primaryText} (${coordinates}) — demo pin`
      : `Pinned destination (${coordinates}) — demo pin`;

    return {
      success: true,
      providerMode: "mock",
      cached: false,
      placeId: `mock_rev_${params.latitude.toFixed(4)}_${params.longitude.toFixed(4)}`,
      formattedAddress,
      latitude: params.latitude,
      longitude: params.longitude,
      withinServiceArea,
    };
  }

  public async estimateRoute(params: {
    terminalCode: "T1" | "T2";
    destinationLatitude: number;
    destinationLongitude: number;
  }): Promise<RouteEstimateDto> {
    const cacheKey = `${params.terminalCode}:${params.destinationLatitude},${params.destinationLongitude}`;
    const cached = this.routeCache.get(cacheKey);
    if (cached) return { ...cached, cached: true };

    const origin = getTerminalCoords(params.terminalCode);
    const straightMeters = haversineMeters(
      origin.latitude,
      origin.longitude,
      params.destinationLatitude,
      params.destinationLongitude,
    );
    const roadMeters = Math.max(1200, Math.round(straightMeters * 1.32));
    // Illustrative development estimate; not actual road routing.
    const durationSeconds = Math.max(300, Math.round((roadMeters / 1000 / 24) * 3600));

    const result: RouteEstimateDto = {
      success: true,
      providerMode: "mock",
      cached: false,
      originTerminal: params.terminalCode,
      distanceMeters: roadMeters,
      durationSeconds,
      summary: "Illustrative route estimate (mock)",
      polyline: null,
      coordinates: [
        [origin.latitude, origin.longitude],
        [params.destinationLatitude, params.destinationLongitude],
      ],
      attribution: MOCK_MAPS_ATTRIBUTION,
      estimationNote: MOCK_MAPS_ESTIMATION_NOTE,
    };
    this.routeCache.set(cacheKey, result);
    return result;
  }

  public async computeRouteMatrix(params: {
    sources: CoordinatePoint[];
    targets: CoordinatePoint[];
  }): Promise<RouteMatrixResponseDto> {
    const cacheKey = JSON.stringify({
      s: params.sources.map((p) => `${p.latitude.toFixed(4)},${p.longitude.toFixed(4)}`),
      t: params.targets.map((p) => `${p.latitude.toFixed(4)},${p.longitude.toFixed(4)}`),
    });
    const cached = this.matrixCache.get(cacheKey);
    if (cached) return { ...cached, cached: true };

    const cells: RouteMatrixCellDto[] = [];
    params.sources.forEach((src, sIdx) => {
      params.targets.forEach((tgt, tIdx) => {
        const straight = haversineMeters(
          src.latitude,
          src.longitude,
          tgt.latitude,
          tgt.longitude,
        );
        const distanceMeters = straight < 50 ? 0 : Math.max(500, Math.round(straight * 1.32));
        const durationSeconds =
          distanceMeters === 0
            ? 0
            : Math.max(180, Math.round((distanceMeters / 1000 / 24) * 3600));
        cells.push({
          sourceIndex: sIdx,
          targetIndex: tIdx,
          distanceMeters,
          durationSeconds,
        });
      });
    });

    const result: RouteMatrixResponseDto = {
      success: true,
      providerMode: "mock",
      cached: false,
      units: "metric",
      cells,
      attribution: MOCK_MAPS_ATTRIBUTION,
      estimationNote: MOCK_MAPS_ESTIMATION_NOTE,
    };
    this.matrixCache.set(cacheKey, result);
    return result;
  }
}

export function createMapsProvider(env: AppEnv): MapsProvider {
  if (env.MAPS_PROVIDER_MODE === "mock") {
    return new MockMapsAdapter();
  }
  return new GeoapifyMapsAdapter(env);
}
