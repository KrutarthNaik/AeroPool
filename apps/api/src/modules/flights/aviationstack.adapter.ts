import type {
  FlightFallbackReason,
  FlightLookupResultDto,
  FlightStatus,
  IntegrationMode,
} from "@aeropool/shared";
import type { AppEnv } from "../../config/env.js";
import { TtlCache } from "../../shared/utils/ttl-cache.js";
import {
  InMemoryApiUsageBudgetStore,
  type ApiUsageBudgetStore,
} from "./usage-budget.js";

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

// 30-minute TTL cache conserves the Aviationstack free tier (100 requests/month).
const AVIATIONSTACK_CACHE_TTL_MS = 30 * 60 * 1000;
const AVIATIONSTACK_UNAVAILABLE_CACHE_TTL_MS = 10 * 60 * 1000;
const MOCK_CACHE_TTL_MS = 5 * 60 * 1000;
const FETCH_TIMEOUT_MS = 8000;
const PROVIDER_NAME = "aviationstack";

function normalizeTerminal(raw?: string | null): "T1" | "T2" | null {
  if (!raw) return null;
  const upper = raw.toUpperCase();
  if (upper.includes("2") || upper.includes("T2")) return "T2";
  if (upper.includes("1") || upper.includes("T1")) return "T1";
  return null;
}

function mapAviationstackStatus(
  rawStatus: string | undefined,
  delayMinutes: number,
): FlightStatus {
  const s = (rawStatus ?? "").toLowerCase();
  if (s.includes("cancel")) return "CANCELLED";
  if (s.includes("landed")) return "LANDED";
  if (delayMinutes >= 15 || s.includes("delay")) return "DELAYED";
  if (s.includes("active") || s.includes("en-route") || s.includes("en route")) {
    return "EN_ROUTE";
  }
  if (s.includes("scheduled")) return "SCHEDULED";
  return "UNKNOWN";
}

function toValidIso(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== "string") return null;
  const ms = Date.parse(raw);
  if (Number.isNaN(ms)) return null;
  return new Date(ms).toISOString();
}

function isFutureFlightBeyondWindow(arrivalDate: string, now: Date = new Date()): boolean {
  const todayUtcMs = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const parsed = Date.parse(`${arrivalDate}T00:00:00Z`);
  if (Number.isNaN(parsed)) return false;
  // Allow current day and +1 day for overnight/timezone boundary flights.
  const oneDayMs = 24 * 60 * 60 * 1000;
  return parsed > todayUtcMs + oneDayMs;
}

function unavailableResult(
  params: FlightLookupParams,
  providerMode: IntegrationMode,
  providerName: "aviationstack" | "mock",
  fallbackReason: FlightFallbackReason,
  message: string,
  quota?: { remaining: number | null; limit: number | null },
): FlightLookupResultDto {
  return {
    available: false,
    providerMode,
    providerName,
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
    departureAirport: null,
    arrivalAirport: null,
    departureScheduledAt: null,
    quotaRemaining: quota?.remaining ?? null,
    quotaLimit: quota?.limit ?? null,
    fallbackReason,
    message,
  };
}

interface AviationstackFlight {
  flight_date?: string | null;
  flight_status?: string | null;
  airline?: { name?: string | null };
  flight?: { iata?: string | null; icao?: string | null };
  departure?: {
    iata?: string | null;
    icao?: string | null;
    scheduled?: string | null;
  };
  arrival?: {
    iata?: string | null;
    icao?: string | null;
    terminal?: string | null;
    scheduled?: string | null;
    estimated?: string | null;
    actual?: string | null;
    // Aviationstack reports arrival.delay in MINUTES (not seconds).
    delay?: number | null;
  };
}

interface AviationstackResponse {
  data?: AviationstackFlight[];
  error?: {
    code?: string;
    message?: string;
  };
}

/**
 * Aviationstack HTTPS flights adapter engineered for the 100 requests/month free tier:
 * - Shared 30-minute TTL cache
 * - Concurrent in-flight request deduplication
 * - Future-date guard (prevents wasting credits on unsupported future schedules)
 * - Persistent monthly quota budget enforcement
 * - Strict HTTPS enforcement & graceful manual fallback (never fabricates live data)
 */
export class AviationstackFlightAdapter implements FlightDataProvider {
  public readonly mode: IntegrationMode;
  private readonly cache = new TtlCache<FlightLookupResultDto>(AVIATIONSTACK_CACHE_TTL_MS, 500);
  private readonly unavailableCache = new TtlCache<FlightLookupResultDto>(
    AVIATIONSTACK_UNAVAILABLE_CACHE_TTL_MS,
    200,
  );
  private readonly inFlight = new Map<string, Promise<FlightLookupResultDto>>();
  private readonly nowFn: () => Date;

  constructor(
    private readonly env: AppEnv,
    private readonly budgetStore: ApiUsageBudgetStore = new InMemoryApiUsageBudgetStore(),
    private readonly fetchFn: typeof fetch = fetch,
    nowFn: () => Date = () => new Date(),
  ) {
    this.mode = env.FLIGHT_PROVIDER_MODE;
    this.nowFn = nowFn;
  }

  public async lookupFlight(params: FlightLookupParams): Promise<FlightLookupResultDto> {
    const cacheKey = `${params.airportCode}:${params.flightNumber}:${params.arrivalDate}`;
    if (!params.forceRefresh) {
      const cached = this.cache.get(cacheKey) ?? this.unavailableCache.get(cacheKey);
      if (cached) {
        const status = await this.budgetStore.getStatus(
          PROVIDER_NAME,
          this.env.AVIATIONSTACK_MONTHLY_LIMIT,
          this.nowFn(),
        );
        return {
          ...cached,
          cached: true,
          quotaRemaining: status.remaining,
          quotaLimit: status.limit,
        };
      }
    }

    const existing = this.inFlight.get(cacheKey);
    if (existing) {
      const shared = await existing;
      return { ...shared, cached: true };
    }

    const pending = this.executeLookup(params, cacheKey).finally(() => {
      this.inFlight.delete(cacheKey);
    });
    this.inFlight.set(cacheKey, pending);
    return pending;
  }

  private async executeLookup(
    params: FlightLookupParams,
    cacheKey: string,
  ): Promise<FlightLookupResultDto> {
    const monthlyLimit = this.env.AVIATIONSTACK_MONTHLY_LIMIT;
    const now = this.nowFn();

    if (isFutureFlightBeyondWindow(params.arrivalDate, now)) {
      const status = await this.budgetStore.getStatus(PROVIDER_NAME, monthlyLimit, now);
      return unavailableResult(
        params,
        this.mode,
        "aviationstack",
        "FUTURE_FLIGHT",
        "Aviationstack free tier covers current-day flights only. Enter arrival time manually for future trips.",
        { remaining: status.remaining, limit: status.limit },
      );
    }

    const apiKey = this.env.AVIATIONSTACK_API_KEY?.trim();
    if (!apiKey) {
      return unavailableResult(
        params,
        this.mode,
        "aviationstack",
        "MISSING_KEY",
        "Aviationstack API key is not configured. Please enter arrival time manually.",
        { remaining: null, limit: monthlyLimit },
      );
    }

    const baseUrl = this.env.AVIATIONSTACK_BASE_URL.replace(/\/$/, "");
    if (!baseUrl.toLowerCase().startsWith("https://")) {
      return unavailableResult(
        params,
        this.mode,
        "aviationstack",
        "API_ERROR",
        "Aviationstack endpoint must use HTTPS. Please enter arrival time manually.",
        { remaining: null, limit: monthlyLimit },
      );
    }

    const budget = await this.budgetStore.consumeIfUnderLimit(PROVIDER_NAME, monthlyLimit, now);
    if (!budget.allowed) {
      return unavailableResult(
        params,
        this.mode,
        "aviationstack",
        "QUOTA_EXCEEDED",
        `Monthly Aviationstack lookup budget reached (${budget.used}/${budget.limit}). Please enter arrival time manually.`,
        { remaining: 0, limit: budget.limit },
      );
    }

    const qs = new URLSearchParams({
      access_key: apiKey,
      flight_iata: params.flightNumber,
      arr_iata: params.airportCode,
      limit: "5",
    });
    const url = `${baseUrl}/flights?${qs.toString()}`;

    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
      const response = await this.fetchFn(url, {
        headers: { Accept: "application/json" },
        signal: controller.signal,
      }).finally(() => clearTimeout(timeout));

      if (response.status === 429) {
        return unavailableResult(
          params,
          this.mode,
          "aviationstack",
          "QUOTA_EXCEEDED",
          "Aviationstack rate limit or monthly quota reached. Please enter arrival time manually.",
          { remaining: 0, limit: budget.limit },
        );
      }

      if (!response.ok) {
        return unavailableResult(
          params,
          this.mode,
          "aviationstack",
          "API_ERROR",
          `Aviationstack returned HTTP ${response.status}. Please enter arrival time manually.`,
          { remaining: budget.remaining, limit: budget.limit },
        );
      }

      const payload = (await response.json()) as AviationstackResponse;
      if (payload.error) {
        const errCode = (payload.error.code ?? "").toLowerCase();
        const isQuota =
          errCode.includes("limit") ||
          errCode.includes("quota") ||
          errCode.includes("usage_limit") ||
          errCode.includes("rate_limit");
        const isInvalidKey =
          errCode.includes("invalid_access_key") ||
          errCode.includes("missing_access_key");
        const isHttpsRestricted =
          errCode.includes("https_access_restricted") ||
          errCode.includes("function_access_restricted");
        const errorMessage = isQuota
          ? "Aviationstack monthly API quota reached. Please enter arrival time manually."
          : isInvalidKey
            ? "Aviationstack API key was rejected. Verify AVIATIONSTACK_API_KEY in backend env or enter arrival time manually."
            : isHttpsRestricted
              ? "Aviationstack plan restricts this HTTPS endpoint. Please enter arrival time manually."
              : "Aviationstack could not process this flight lookup. Please enter arrival time manually.";
        return unavailableResult(
          params,
          this.mode,
          "aviationstack",
          isQuota ? "QUOTA_EXCEEDED" : "API_ERROR",
          errorMessage,
          { remaining: isQuota ? 0 : budget.remaining, limit: budget.limit },
        );
      }

      const flights = payload.data ?? [];
      const matching =
        flights.find((f) => {
          const arrIata = (f.arrival?.iata ?? "").toUpperCase();
          const arrIcao = (f.arrival?.icao ?? "").toUpperCase();
          const isBom = arrIata === "BOM" || arrIcao === "VABB";
          return isBom && f.flight_date === params.arrivalDate;
        }) ??
        flights.find((f) => {
          const arrIata = (f.arrival?.iata ?? "").toUpperCase();
          const arrIcao = (f.arrival?.icao ?? "").toUpperCase();
          return arrIata === "BOM" || arrIcao === "VABB";
        });

      if (!matching) {
        const unavailable = unavailableResult(
          params,
          this.mode,
          "aviationstack",
          "UNAVAILABLE",
          "No matching BOM arrival found on Aviationstack. Please enter arrival time manually.",
          { remaining: budget.remaining, limit: budget.limit },
        );
        this.unavailableCache.set(cacheKey, unavailable);
        return unavailable;
      }

      const scheduled = toValidIso(matching.arrival?.scheduled);
      const estimated =
        toValidIso(matching.arrival?.actual) ??
        toValidIso(matching.arrival?.estimated) ??
        scheduled;

      if (!estimated) {
        const unavailable = unavailableResult(
          params,
          this.mode,
          "aviationstack",
          "UNAVAILABLE",
          "Flight record did not include a valid arrival time. Please enter arrival time manually.",
          { remaining: budget.remaining, limit: budget.limit },
        );
        this.unavailableCache.set(cacheKey, unavailable);
        return unavailable;
      }

      // Aviationstack arrival.delay is reported in minutes.
      const rawDelay = matching.arrival?.delay;
      const delayMinutes =
        typeof rawDelay === "number" && Number.isFinite(rawDelay) && rawDelay > 0
          ? Math.round(rawDelay)
          : 0;

      const departureAirport =
        matching.departure?.iata ?? matching.departure?.icao ?? null;
      const arrivalAirport =
        matching.arrival?.iata ?? matching.arrival?.icao ?? "BOM";

      const result: FlightLookupResultDto = {
        available: true,
        providerMode: this.mode,
        providerName: "aviationstack",
        cached: false,
        airportCode: params.airportCode,
        flightNumber: params.flightNumber,
        arrivalDate: params.arrivalDate,
        terminalCode: normalizeTerminal(matching.arrival?.terminal),
        flightStatus: mapAviationstackStatus(matching.flight_status ?? undefined, delayMinutes),
        scheduledArrivalAt: scheduled,
        estimatedArrivalAt: estimated,
        delayMinutes,
        airlineName: matching.airline?.name ?? null,
        originAirport: departureAirport,
        departureAirport,
        arrivalAirport,
        departureScheduledAt: toValidIso(matching.departure?.scheduled),
        quotaRemaining: budget.remaining,
        quotaLimit: budget.limit,
        fallbackReason: null,
        message: "Live flight status retrieved from Aviationstack (BOM).",
      };

      this.cache.set(cacheKey, result);
      return result;
    } catch {
      return unavailableResult(
        params,
        this.mode,
        "aviationstack",
        "API_ERROR",
        "Unable to reach Aviationstack. Please enter arrival time manually.",
        { remaining: budget.remaining, limit: budget.limit },
      );
    }
  }
}

/**
 * Deterministic development-only mock flight adapter used strictly when
 * FLIGHT_PROVIDER_MODE=mock. Always flags providerMode="mock".
 * - XX* returns unavailable to exercise manual arrival-time entry.
 * - Flights ending with "D" (e.g. AI999D) simulate a 45-minute delay.
 */
export class MockFlightAdapter implements FlightDataProvider {
  public readonly mode = "mock" as const;
  private readonly cache = new TtlCache<FlightLookupResultDto>(MOCK_CACHE_TTL_MS, 200);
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
      return unavailableResult(
        params,
        "mock",
        "mock",
        "UNAVAILABLE",
        "MOCK MODE: Flight data unavailable for this flight number. Enter arrival time manually.",
      );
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
    const originAirport = terminalCode === "T1" ? "DEL" : "DXB";

    const result: FlightLookupResultDto = {
      available: true,
      providerMode: "mock",
      providerName: "mock",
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
      originAirport,
      departureAirport: originAirport,
      arrivalAirport: "BOM",
      departureScheduledAt: new Date(scheduledDate.getTime() - 135 * 60_000).toISOString(),
      quotaRemaining: null,
      quotaLimit: null,
      fallbackReason: null,
      message:
        delayMinutes > 0
          ? `MOCK FLIGHT DATA: Simulated ${delayMinutes}-minute arrival delay.`
          : "MOCK FLIGHT DATA: Simulated arrival schedule (no live Aviationstack key configured).",
    };

    this.cache.set(cacheKey, result);
    return result;
  }
}

export function createFlightDataProvider(
  env: AppEnv,
  budgetStore?: ApiUsageBudgetStore,
): FlightDataProvider {
  if (env.FLIGHT_PROVIDER_MODE === "mock") {
    return new MockFlightAdapter();
  }
  return new AviationstackFlightAdapter(env, budgetStore);
}
