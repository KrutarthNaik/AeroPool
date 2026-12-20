import type { FlightLookupResultDto, FlightStatus, IntegrationMode } from "@aeropool/shared";
import type { AppEnv } from "../../config/env.js";
import { TtlCache } from "../../shared/utils/ttl-cache.js";

export interface FlightLookupParams {
  airportCode: "BOM";
  flightNumber: string;
  arrivalDate: string;
  forceRefresh?: boolean;
}

export interface FlightDataProvider {
  readonly mode: IntegrationMode;
  lookupFlight(params: FlightLookupParams): Promise<FlightLookupResultDto>;
}

const FLIGHT_CACHE_TTL_MS = 5 * 60 * 1000;

function normalizeTerminal(raw?: string | null): "T1" | "T2" | null {
  if (!raw) return null;
  const upper = raw.toUpperCase();
  if (upper.includes("2") || upper.includes("T2")) return "T2";
  if (upper.includes("1") || upper.includes("T1")) return "T1";
  return null;
}

function mapAeroApiStatus(rawStatus: string | undefined, delaySeconds: number): FlightStatus {
  const s = (rawStatus ?? "").toLowerCase();
  if (s.includes("cancel")) return "CANCELLED";
  if (s.includes("arrived") || s.includes("landed")) return "LANDED";
  if (delaySeconds >= 15 * 60 || s.includes("delay")) return "DELAYED";
  if (s.includes("en route") || s.includes("active") || s.includes("airborne")) return "EN_ROUTE";
  if (s.includes("scheduled")) return "SCHEDULED";
  return "UNKNOWN";
}

interface AeroApiFlight {
  ident?: string;
  operator?: string;
  status?: string;
  origin?: { code_iata?: string; code?: string };
  destination?: { code_iata?: string; code?: string };
  terminal_destination?: string | null;
  scheduled_in?: string | null;
  estimated_in?: string | null;
  actual_in?: string | null;
  scheduled_on?: string | null;
  estimated_on?: string | null;
  actual_on?: string | null;
  arrival_delay?: number | null;
}

/**
 * FlightAware AeroAPI adapter with TTL caching and graceful fallback
 * when upstream flight data is unavailable or errors occur.
 */
export class LiveFlightAwareAdapter implements FlightDataProvider {
  public readonly mode: IntegrationMode;
  private readonly cache = new TtlCache<FlightLookupResultDto>(FLIGHT_CACHE_TTL_MS, 500);

  constructor(
    private readonly env: AppEnv,
    private readonly fetchFn: typeof fetch = fetch,
  ) {
    this.mode = env.FLIGHT_PROVIDER_MODE;
  }

  public async lookupFlight(params: FlightLookupParams): Promise<FlightLookupResultDto> {
    const cacheKey = `${params.airportCode}:${params.flightNumber}:${params.arrivalDate}`;
    if (!params.forceRefresh) {
      const cached = this.cache.get(cacheKey);
      if (cached) {
        return { ...cached, cached: true };
      }
    }

    const baseUrl = this.env.FLIGHTAWARE_BASE_URL.replace(/\/$/, "");
    const url = `${baseUrl}/flights/${encodeURIComponent(params.flightNumber)}`;

    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 8000);
      const response = await this.fetchFn(url, {
        headers: {
          "x-apikey": this.env.FLIGHTAWARE_API_KEY ?? "",
          Accept: "application/json",
        },
        signal: controller.signal,
      }).finally(() => clearTimeout(timeout));

      if (!response.ok) {
        return {
          available: false,
          providerMode: this.mode,
          cached: false,
          airportCode: params.airportCode,
          flightNumber: params.flightNumber,
          arrivalDate: params.arrivalDate,
          terminalCode: null,
          flightStatus: "UNKNOWN",
          scheduledArrivalAt: null,
          estimatedArrivalAt: null,
          delayMinutes: 0,
          airlineName: null,
          originAirport: null,
          message: `FlightAware returned HTTP ${response.status}. Please enter arrival time manually.`,
        };
      }

      const payload = (await response.json()) as { flights?: AeroApiFlight[] };
      const flights = payload.flights ?? [];
      const matching =
        flights.find((f) => {
          const dest = (f.destination?.code_iata ?? f.destination?.code ?? "").toUpperCase();
          const arrIso = f.scheduled_in ?? f.scheduled_on ?? f.estimated_in ?? "";
          return (dest === "BOM" || dest === "VABB") && arrIso.startsWith(params.arrivalDate);
        }) ??
        flights.find((f) => {
          const dest = (f.destination?.code_iata ?? f.destination?.code ?? "").toUpperCase();
          return dest === "BOM" || dest === "VABB";
        });

      if (!matching) {
        return {
          available: false,
          providerMode: this.mode,
          cached: false,
          airportCode: params.airportCode,
          flightNumber: params.flightNumber,
          arrivalDate: params.arrivalDate,
          terminalCode: null,
          flightStatus: "UNKNOWN",
          scheduledArrivalAt: null,
          estimatedArrivalAt: null,
          delayMinutes: 0,
          airlineName: null,
          originAirport: null,
          message: "No matching BOM arrival found. Please enter arrival time manually.",
        };
      }

      const scheduled = matching.scheduled_in ?? matching.scheduled_on ?? null;
      const estimated =
        matching.actual_in ??
        matching.estimated_in ??
        matching.actual_on ??
        matching.estimated_on ??
        scheduled;
      const delaySeconds = matching.arrival_delay ?? 0;
      const delayMinutes = Math.max(0, Math.round(delaySeconds / 60));

      const result: FlightLookupResultDto = {
        available: Boolean(estimated),
        providerMode: this.mode,
        cached: false,
        airportCode: params.airportCode,
        flightNumber: params.flightNumber,
        arrivalDate: params.arrivalDate,
        terminalCode: normalizeTerminal(matching.terminal_destination),
        flightStatus: mapAeroApiStatus(matching.status, delaySeconds),
        scheduledArrivalAt: scheduled,
        estimatedArrivalAt: estimated,
        delayMinutes,
        airlineName: matching.operator ?? null,
        originAirport: matching.origin?.code_iata ?? matching.origin?.code ?? null,
        message: "Live flight status retrieved from FlightAware AeroAPI.",
      };

      if (result.available) {
        this.cache.set(cacheKey, result);
      }
      return result;
    } catch {
      return {
        available: false,
        providerMode: this.mode,
        cached: false,
        airportCode: params.airportCode,
        flightNumber: params.flightNumber,
        arrivalDate: params.arrivalDate,
        terminalCode: null,
        flightStatus: "UNKNOWN",
        scheduledArrivalAt: null,
        estimatedArrivalAt: null,
        delayMinutes: 0,
        airlineName: null,
        originAirport: null,
        message: "Unable to reach FlightAware AeroAPI. Please enter arrival time manually.",
      };
    }
  }
}

/**
 * Deterministic development-only mock FlightAware adapter used strictly when
 * FLIGHT_PROVIDER_MODE=mock. Always flags providerMode="mock".
 * - XX000 returns unavailable to exercise manual arrival-time entry.
 * - Flights ending with "D" (e.g. AI999D) simulate a 45-minute delay.
 */
export class MockFlightAwareAdapter implements FlightDataProvider {
  public readonly mode = "mock" as const;
  private readonly cache = new TtlCache<FlightLookupResultDto>(FLIGHT_CACHE_TTL_MS, 200);
  private readonly delayOverrides = new Map<string, number>();

  public setMockDelay(flightNumber: string, delayMinutes: number): void {
    this.delayOverrides.set(flightNumber.toUpperCase(), delayMinutes);
  }

  public async lookupFlight(params: FlightLookupParams): Promise<FlightLookupResultDto> {
    const cacheKey = `${params.airportCode}:${params.flightNumber}:${params.arrivalDate}`;
    if (!params.forceRefresh) {
      const cached = this.cache.get(cacheKey);
      if (cached) {
        return { ...cached, cached: true };
      }
    }

    if (params.flightNumber === "XX000" || params.flightNumber.startsWith("XX")) {
      return {
        available: false,
        providerMode: "mock",
        cached: false,
        airportCode: params.airportCode,
        flightNumber: params.flightNumber,
        arrivalDate: params.arrivalDate,
        terminalCode: null,
        flightStatus: "UNKNOWN",
        scheduledArrivalAt: null,
        estimatedArrivalAt: null,
        delayMinutes: 0,
        airlineName: null,
        originAirport: null,
        message:
          "MOCK MODE: Flight data unavailable for this flight number. Enter arrival time manually.",
      };
    }

    const prefix = params.flightNumber.slice(0, 2);
    const digitsMatch = params.flightNumber.match(/\d+/);
    const digits = Number(digitsMatch?.[0] ?? 100);
    const hour = 6 + (digits % 16);
    const minute = (digits * 7) % 60;

    // Scheduled time in IST (+05:30) converted to ISO UTC
    const scheduledDate = new Date(
      `${params.arrivalDate}T${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}:00+05:30`,
    );

    const delayMinutes =
      this.delayOverrides.get(params.flightNumber) ??
      (params.flightNumber.endsWith("D") ? 45 : 0);

    const estimatedDate = new Date(scheduledDate.getTime() + delayMinutes * 60_000);
    const terminalCode: "T1" | "T2" = prefix === "6E" || prefix === "SG" ? "T1" : "T2";
    const airlineMap: Record<string, string> = {
      "6E": "IndiGo",
      AI: "Air India",
      UK: "Vistara",
      SG: "SpiceJet",
      QP: "Akasa Air",
    };

    const result: FlightLookupResultDto = {
      available: true,
      providerMode: "mock",
      cached: false,
      airportCode: params.airportCode,
      flightNumber: params.flightNumber,
      arrivalDate: params.arrivalDate,
      terminalCode,
      flightStatus: delayMinutes > 0 ? "DELAYED" : "SCHEDULED",
      scheduledArrivalAt: scheduledDate.toISOString(),
      estimatedArrivalAt: estimatedDate.toISOString(),
      delayMinutes,
      airlineName: airlineMap[prefix] ?? "Mock Airline",
      originAirport: terminalCode === "T1" ? "DEL" : "DXB",
      message:
        delayMinutes > 0
          ? `MOCK FLIGHT DATA: Simulated ${delayMinutes}-minute arrival delay.`
          : "MOCK FLIGHT DATA: Simulated arrival schedule (no live AeroAPI key configured).",
    };

    this.cache.set(cacheKey, result);
    return result;
  }
}

export function createFlightDataProvider(env: AppEnv): FlightDataProvider {
  if (env.FLIGHT_PROVIDER_MODE === "mock") {
    return new MockFlightAwareAdapter();
  }
  return new LiveFlightAwareAdapter(env);
}
