import {
  isWithinMumbaiBounds,
  MUMBAI_AIRPORT,
  type GeocodeResultDto,
  type PlaceAutocompleteResponseDto,
  type PlaceSuggestionDto,
  type RouteEstimateDto,
} from "@aeropool/shared";
import type { AppEnv } from "../../config/env.js";
import { AppError } from "../../shared/errors/app-error.js";
import { TtlCache } from "../../shared/utils/ttl-cache.js";

export interface MapsProvider {
  readonly mode: "mock" | "live";
  autocompletePlaces(query: string): Promise<PlaceAutocompleteResponseDto>;
  geocodePlace(params: { placeId?: string; address?: string }): Promise<GeocodeResultDto>;
  estimateRoute(params: {
    terminalCode: "T1" | "T2";
    destinationLatitude: number;
    destinationLongitude: number;
  }): Promise<RouteEstimateDto>;
}

const GEOCODE_CACHE_TTL_MS = 15 * 60 * 1000;
const ROUTE_CACHE_TTL_MS = 10 * 60 * 1000;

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

function getTerminalCoords(terminalCode: "T1" | "T2"): { latitude: number; longitude: number } {
  const terminal =
    MUMBAI_AIRPORT.terminals.find((t) => t.code === terminalCode) ?? MUMBAI_AIRPORT.terminals[0]!;
  return { latitude: terminal.latitude, longitude: terminal.longitude };
}

interface MockMumbaiPlace extends PlaceSuggestionDto {
  latitude: number;
  longitude: number;
}

const MOCK_MUMBAI_PLACES: readonly MockMumbaiPlace[] = [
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
];

/**
 * Live Google Maps Platform adapter (Places Autocomplete, Geocoding, Directions)
 * biased to Mumbai Airport (BOM) with TTL caching.
 */
export class LiveGoogleMapsAdapter implements MapsProvider {
  public readonly mode = "live" as const;
  private readonly autocompleteCache = new TtlCache<PlaceAutocompleteResponseDto>(
    GEOCODE_CACHE_TTL_MS,
    300,
  );
  private readonly geocodeCache = new TtlCache<GeocodeResultDto>(GEOCODE_CACHE_TTL_MS, 500);
  private readonly routeCache = new TtlCache<RouteEstimateDto>(ROUTE_CACHE_TTL_MS, 500);

  constructor(
    private readonly env: AppEnv,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  public async autocompletePlaces(query: string): Promise<PlaceAutocompleteResponseDto> {
    const key = query.toLowerCase();
    const cached = this.autocompleteCache.get(key);
    if (cached) return { ...cached, cached: true };

    const apiKey = this.env.GOOGLE_MAPS_SERVER_API_KEY ?? "";
    const params = new URLSearchParams({
      input: query,
      key: apiKey,
      components: "country:in",
      location: `${MUMBAI_AIRPORT.latitude},${MUMBAI_AIRPORT.longitude}`,
      radius: "50000",
      strictbounds: "true",
    });

    const response = await this.fetchFn(
      `https://maps.googleapis.com/maps/api/place/autocomplete/json?${params.toString()}`,
    );
    if (!response.ok) {
      throw new AppError(
        "Google Places Autocomplete is temporarily unavailable.",
        502,
        "MAPS_PROVIDER_ERROR",
      );
    }

    const payload = (await response.json()) as {
      status?: string;
      predictions?: Array<{
        place_id?: string;
        description?: string;
        structured_formatting?: { main_text?: string; secondary_text?: string };
      }>;
    };

    const suggestions: PlaceSuggestionDto[] = (payload.predictions ?? []).map((p) => ({
      placeId: p.place_id ?? "",
      primaryText: p.structured_formatting?.main_text ?? p.description ?? "",
      secondaryText: p.structured_formatting?.secondary_text ?? "",
      description: p.description ?? "",
    }));

    const result: PlaceAutocompleteResponseDto = {
      success: true,
      providerMode: "live",
      cached: false,
      suggestions: suggestions.filter((s) => s.placeId.length > 0),
    };
    this.autocompleteCache.set(key, result);
    return result;
  }

  public async geocodePlace(params: {
    placeId?: string;
    address?: string;
  }): Promise<GeocodeResultDto> {
    const key = params.placeId ? `id:${params.placeId}` : `addr:${(params.address ?? "").toLowerCase()}`;
    const cached = this.geocodeCache.get(key);
    if (cached) return { ...cached, cached: true };

    const apiKey = this.env.GOOGLE_MAPS_SERVER_API_KEY ?? "";
    const qs = new URLSearchParams({ key: apiKey });
    if (params.placeId) {
      qs.set("place_id", params.placeId);
    } else if (params.address) {
      qs.set("address", params.address);
      qs.set("components", "country:IN");
    }

    const response = await this.fetchFn(
      `https://maps.googleapis.com/maps/api/geocode/json?${qs.toString()}`,
    );
    if (!response.ok) {
      throw new AppError("Google Geocoding API is temporarily unavailable.", 502, "MAPS_PROVIDER_ERROR");
    }

    const payload = (await response.json()) as {
      status?: string;
      results?: Array<{
        place_id?: string;
        formatted_address?: string;
        geometry?: { location?: { lat?: number; lng?: number } };
      }>;
    };

    const first = payload.results?.[0];
    const lat = first?.geometry?.location?.lat;
    const lng = first?.geometry?.location?.lng;
    if (!first || typeof lat !== "number" || typeof lng !== "number") {
      throw new AppError("Could not geocode the requested destination.", 404, "DESTINATION_NOT_FOUND");
    }

    const result: GeocodeResultDto = {
      success: true,
      providerMode: "live",
      cached: false,
      placeId: first.place_id ?? params.placeId ?? key,
      formattedAddress: first.formatted_address ?? params.address ?? "",
      latitude: lat,
      longitude: lng,
      withinServiceArea: isWithinMumbaiBounds(lat, lng),
    };
    this.geocodeCache.set(key, result);
    return result;
  }

  public async estimateRoute(params: {
    terminalCode: "T1" | "T2";
    destinationLatitude: number;
    destinationLongitude: number;
  }): Promise<RouteEstimateDto> {
    const cacheKey = `${params.terminalCode}:${params.destinationLatitude.toFixed(4)},${params.destinationLongitude.toFixed(4)}`;
    const cached = this.routeCache.get(cacheKey);
    if (cached) return { ...cached, cached: true };

    const origin = getTerminalCoords(params.terminalCode);
    const apiKey = this.env.GOOGLE_MAPS_SERVER_API_KEY ?? "";
    const qs = new URLSearchParams({
      origin: `${origin.latitude},${origin.longitude}`,
      destination: `${params.destinationLatitude},${params.destinationLongitude}`,
      mode: "driving",
      key: apiKey,
    });

    const response = await this.fetchFn(
      `https://maps.googleapis.com/maps/api/directions/json?${qs.toString()}`,
    );
    if (!response.ok) {
      throw new AppError("Google Directions API is temporarily unavailable.", 502, "MAPS_PROVIDER_ERROR");
    }

    const payload = (await response.json()) as {
      routes?: Array<{
        summary?: string;
        overview_polyline?: { points?: string };
        legs?: Array<{
          distance?: { value?: number };
          duration?: { value?: number };
        }>;
      }>;
    };

    const route = payload.routes?.[0];
    const leg = route?.legs?.[0];
    if (!route || !leg?.distance?.value || !leg.duration?.value) {
      throw new AppError("Unable to compute driving route to destination.", 404, "ROUTE_NOT_FOUND");
    }

    const result: RouteEstimateDto = {
      success: true,
      providerMode: "live",
      cached: false,
      originTerminal: params.terminalCode,
      distanceMeters: leg.distance.value,
      durationSeconds: leg.duration.value,
      summary: route.summary || `BOM ${params.terminalCode} to destination`,
      polyline: route.overview_polyline?.points ?? null,
    };
    this.routeCache.set(cacheKey, result);
    return result;
  }
}

/**
 * Development-only mock Maps provider used strictly when MAPS_PROVIDER_MODE=mock.
 * Always flags providerMode="mock".
 */
export class MockGoogleMapsAdapter implements MapsProvider {
  public readonly mode = "mock" as const;
  private readonly routeCache = new TtlCache<RouteEstimateDto>(ROUTE_CACHE_TTL_MS, 200);

  public async autocompletePlaces(query: string): Promise<PlaceAutocompleteResponseDto> {
    const q = query.trim().toLowerCase();
    const matches = MOCK_MUMBAI_PLACES.filter(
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
      ? MOCK_MUMBAI_PLACES.find((p) => p.placeId === params.placeId)
      : MOCK_MUMBAI_PLACES.find((p) =>
          p.description.toLowerCase().includes((params.address ?? "").toLowerCase()),
        );

    if (!matched) {
      throw new AppError(
        "Destination not found in mock Mumbai directory. Try Bandra West, BKC, Powai, Andheri West, Worli, or Colaba.",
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
      withinServiceArea: isWithinMumbaiBounds(matched.latitude, matched.longitude),
    };
  }

  public async estimateRoute(params: {
    terminalCode: "T1" | "T2";
    destinationLatitude: number;
    destinationLongitude: number;
  }): Promise<RouteEstimateDto> {
    const cacheKey = `${params.terminalCode}:${params.destinationLatitude.toFixed(4)},${params.destinationLongitude.toFixed(4)}`;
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
    // Average Mumbai airport corridor speed ~24 km/h
    const durationSeconds = Math.max(300, Math.round((roadMeters / 1000 / 24) * 3600));

    const result: RouteEstimateDto = {
      success: true,
      providerMode: "mock",
      cached: false,
      originTerminal: params.terminalCode,
      distanceMeters: roadMeters,
      durationSeconds,
      summary: `Estimated corridor via Western Express Hwy (mock)`,
      polyline: null,
    };
    this.routeCache.set(cacheKey, result);
    return result;
  }
}

export function createMapsProvider(env: AppEnv): MapsProvider {
  if (env.MAPS_PROVIDER_MODE === "mock") {
    return new MockGoogleMapsAdapter();
  }
  return new LiveGoogleMapsAdapter(env);
}
