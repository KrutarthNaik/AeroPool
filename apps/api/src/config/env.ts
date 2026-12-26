import fs from "node:fs";
import dotenv from "dotenv";
import { z } from "zod";
import {
  DEFAULT_MATCHING_WEIGHTS,
  MatchingWeightsSchema,
  OPERATOR_RATE_CARDS_PAISE,
  type IntegrationStatusMap,
  type MatchingWeights,
  type OperatorRateCardPaise,
  type VehicleCategory,
} from "@aeropool/shared";

const DEV_DEFAULT_CORS_ORIGIN = "http://localhost:3000,http://localhost:3001";

const EnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  API_HOST: z.string().min(1).default("0.0.0.0"),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  PORT: z.coerce.number().int().min(1).max(65535).optional(),
  CORS_ORIGIN: z.string().optional(),
  DEFAULT_AIRPORT_CODE: z.literal("BOM").default("BOM"),

  DATABASE_URL: z.string().optional(),
  DIRECT_URL: z.string().optional(),

  AUTH_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().min(1000).default(900_000),
  AUTH_RATE_LIMIT_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(1000).default(10),
  FLIGHT_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().min(1000).default(60_000),
  FLIGHT_RATE_LIMIT_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(1000).default(15),

  ADMIN_PROVISIONING_SECRET: z.string().optional(),
  PROVISIONED_ADMIN_EMAILS: z.string().optional(),
  PROVISIONED_ADMIN_PHONES: z.string().optional(),

  AUTH_PROVIDER_MODE: z.enum(["mock", "live"]).optional(),
  MAPS_PROVIDER_MODE: z.enum(["mock", "live"]).optional(),
  FLIGHT_PROVIDER_MODE: z.enum(["mock", "sandbox", "live"]).default("mock"),
  PAYMENT_PROVIDER_MODE: z.enum(["mock", "sandbox", "live"]).default("mock"),
  NOTIFICATIONS_PROVIDER_MODE: z.enum(["mock", "live"]).optional(),

  SUPABASE_URL: z.string().optional(),
  SUPABASE_PUBLISHABLE_KEY: z.string().optional(),
  SUPABASE_ANON_KEY: z.string().optional(),
  SUPABASE_SECRET_KEY: z.string().optional(),
  SUPABASE_SERVICE_ROLE_KEY: z.string().optional(),

  // OneSignal or Firebase FCM Push Notifications
  ONESIGNAL_APP_ID: z.string().optional(),
  ONESIGNAL_REST_API_KEY: z.string().optional(),
  ONESIGNAL_IDENTITY_VERIFICATION_ENABLED: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
  ONESIGNAL_JWT_SECRET: z.string().optional(),
  FCM_PROJECT_ID: z.string().optional(),
  FCM_ACCESS_TOKEN: z.string().optional(),
  GPS_STALE_THRESHOLD_SECONDS: z.coerce.number().int().min(10).max(600).default(45),

  // AeroShield Passenger Safety Framework
  AEROSHIELD_ENCRYPTION_KEY: z.string().optional(),
  AEROSHIELD_HUMAN_RESPONDER_AVAILABLE: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
  AEROSHIELD_RESPONDER_HOURS_NOTE: z
    .string()
    .default("Scheduled operations review only (not 24/7 human monitoring)"),
  AEROSHIELD_ROUTE_DEVIATION_METERS: z.coerce.number().int().min(200).max(10000).default(800),
  AEROSHIELD_PROLONGED_STOP_SECONDS: z.coerce.number().int().min(120).max(3600).default(480),
  AEROSHIELD_DELAY_THRESHOLD_MINUTES: z.coerce.number().int().min(5).max(180).default(20),
  AEROSHIELD_ANOMALY_COOLDOWN_SECONDS: z.coerce.number().int().min(30).max(3600).default(300),
  AEROSHIELD_SOS_ESCALATION_REMINDER_SECONDS: z.coerce.number().int().min(10).max(3600).default(120),
  AEROSHIELD_SOS_ESCALATION_CRITICAL_SECONDS: z.coerce.number().int().min(30).max(7200).default(300),

  // Geoapify (server-side API key; never expose via NEXT_PUBLIC_*)
  GEOAPIFY_API_KEY: z.string().optional(),

  // Aviationstack (HTTPS endpoint only; free tier default: 100 requests/month)
  AVIATIONSTACK_API_KEY: z.string().optional(),
  AVIATIONSTACK_BASE_URL: z
    .string()
    .url()
    .default("https://api.aviationstack.com/v1"),
  AVIATIONSTACK_MONTHLY_LIMIT: z.coerce.number().int().min(1).max(100000).default(100),

  RAZORPAY_KEY_ID: z.string().optional(),
  RAZORPAY_KEY_SECRET: z.string().optional(),
  RAZORPAY_WEBHOOK_SECRET: z.string().optional(),
  RAZORPAY_ROUTE_ENABLED: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
  PAYMENT_ORDER_TTL_MINUTES: z.coerce.number().int().min(2).max(60).default(15),
  WEBHOOK_REPLAY_TOLERANCE_SECONDS: z.coerce.number().int().min(60).max(86400).default(900),

  PLATFORM_COMMISSION_BPS: z.coerce.number().int().min(0).max(5000).default(1500),

  // Configurable deterministic matching weights (must sum to 1.0)
  MATCH_WEIGHT_ROUTE: z.coerce
    .number()
    .finite()
    .min(0)
    .max(1)
    .default(DEFAULT_MATCHING_WEIGHTS.routeCompatibility),
  MATCH_WEIGHT_PICKUP_TIMING: z.coerce
    .number()
    .finite()
    .min(0)
    .max(1)
    .default(DEFAULT_MATCHING_WEIGHTS.pickupTiming),
  MATCH_WEIGHT_ADDITIONAL_TRAVEL: z.coerce
    .number()
    .finite()
    .min(0)
    .max(1)
    .default(DEFAULT_MATCHING_WEIGHTS.additionalTravelTime),
  MATCH_WEIGHT_LUGGAGE: z.coerce
    .number()
    .finite()
    .min(0)
    .max(1)
    .default(DEFAULT_MATCHING_WEIGHTS.luggageCompatibility),
  MATCH_WEIGHT_SAME_FLIGHT: z.coerce
    .number()
    .finite()
    .min(0)
    .max(1)
    .default(DEFAULT_MATCHING_WEIGHTS.sameFlightPreference),
  MATCH_GEOSPATIAL_RADIUS_METERS: z.coerce.number().int().min(1000).max(50000).default(18000),
  MATCH_MAX_CANDIDATES: z.coerce.number().int().min(2).max(20).default(8),
  MATCH_OFFER_TTL_MINUTES: z.coerce.number().int().min(5).max(180).default(30),

  // Shared ride booking & integer-paise operator rate overrides
  BOOKING_RESERVATION_TTL_MINUTES: z.coerce.number().int().min(2).max(60).default(15),
  BOOKING_MIN_SAVINGS_BPS: z.coerce.number().int().min(0).max(5000).default(500),
  RATE_SEDAN_BASE_PAISE: z.coerce.number().int().min(0).optional(),
  RATE_SUV_BASE_PAISE: z.coerce.number().int().min(0).optional(),
  RATE_XL_BASE_PAISE: z.coerce.number().int().min(0).optional(),
  DEFAULT_TOLL_PAISE: z.coerce.number().int().min(0).max(200000).optional(),

  // Automated airport driver dispatch settings
  DRIVER_DISPATCH_RADIUS_METERS: z.coerce.number().int().min(1000).max(50000).default(12000),
  DRIVER_OFFER_TTL_SECONDS: z.coerce.number().int().min(15).max(600).default(90),
});

export interface MatchingConfig {
  weights: MatchingWeights;
  geospatialRadiusMeters: number;
  maxCandidates: number;
  offerTtlMinutes: number;
}

export interface BookingPricingConfig {
  reservationTtlMinutes: number;
  minSavingsBps: number;
  platformCommissionBps: number;
  rateCards: Record<VehicleCategory, OperatorRateCardPaise>;
}

export type AppEnv = Omit<
  z.infer<typeof EnvSchema>,
  "AUTH_PROVIDER_MODE" | "NOTIFICATIONS_PROVIDER_MODE" | "MAPS_PROVIDER_MODE" | "CORS_ORIGIN"
> & {
  CORS_ORIGIN: string;
  AUTH_PROVIDER_MODE: "mock" | "live";
  MAPS_PROVIDER_MODE: "mock" | "live";
  NOTIFICATIONS_PROVIDER_MODE: "mock" | "live";
  supabaseUrl: string;
  supabasePublishableKey: string;
  supabaseSecretKey: string;
  corsOrigins: string[];
  provisionedAdminEmails: string[];
  provisionedAdminPhones: string[];
  integrations: IntegrationStatusMap;
  matchingConfig: MatchingConfig;
  bookingPricingConfig: BookingPricingConfig;
};

function isPlaceholderSecret(value: string | undefined): boolean {
  const trimmed = value?.trim();
  if (!trimmed) return true;
  return trimmed.includes("REPLACE_WITH") || trimmed.includes("PASTE_YOUR");
}

function isNonEmptyPlaceholder(value: string | undefined): boolean {
  const trimmed = value?.trim();
  if (!trimmed) return false;
  return trimmed.includes("REPLACE_WITH") || trimmed.includes("PASTE_YOUR");
}

/**
 * Loads backend-local `.env` first, then fills missing or empty values from the
 * monorepo root `.env` without overriding non-empty host/platform variables or
 * logging secrets. Skips local `.env` files entirely on Render (`RENDER=true`).
 */
export function loadMonorepoEnv(
  apiEnvPath: string,
  rootEnvPath: string,
  target: Record<string, string | undefined> = process.env,
): void {
  if (target.RENDER === "true") {
    return;
  }
  if (fs.existsSync(apiEnvPath)) {
    const apiParsed = dotenv.parse(fs.readFileSync(apiEnvPath, "utf8"));
    for (const [key, value] of Object.entries(apiParsed)) {
      if ((target[key] === undefined || target[key]!.trim() === "") && value.trim().length > 0) {
        target[key] = value;
      }
    }
  }
  if (fs.existsSync(rootEnvPath)) {
    const rootParsed = dotenv.parse(fs.readFileSync(rootEnvPath, "utf8"));
    for (const [key, value] of Object.entries(rootParsed)) {
      if ((target[key] === undefined || target[key]!.trim() === "") && value.trim().length > 0) {
        target[key] = value;
      }
    }
  }
}

function isLocalhostHostname(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return (
    host === "localhost" ||
    host === "127.0.0.1" ||
    host === "::1" ||
    host === "[::1]" ||
    host === "0.0.0.0" ||
    host.endsWith(".localhost")
  );
}

function parseAndValidateCorsOrigins(
  rawCorsOrigin: string | undefined,
  nodeEnv: "development" | "test" | "production",
): string[] {
  const trimmedRaw = (rawCorsOrigin ?? "").trim();
  const effectiveRaw = trimmedRaw || (nodeEnv === "production" ? "" : DEV_DEFAULT_CORS_ORIGIN);

  if (!effectiveRaw) {
    throw new Error(
      'Invalid configuration: CORS_ORIGIN is required when NODE_ENV=production. Set CORS_ORIGIN to your deployed frontend origin(s), e.g. "https://your-app.vercel.app".',
    );
  }

  const rawEntries = effectiveRaw
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);

  if (rawEntries.length === 0) {
    if (nodeEnv === "production") {
      throw new Error(
        'Invalid configuration: CORS_ORIGIN is required when NODE_ENV=production. Set CORS_ORIGIN to your deployed frontend origin(s), e.g. "https://your-app.vercel.app".',
      );
    }
    throw new Error(
      "Invalid configuration: CORS_ORIGIN cannot be empty when explicitly set.",
    );
  }

  const normalizedOrigins: string[] = [];
  for (const entry of rawEntries) {
    if (entry.includes("*")) {
      throw new Error(
        'Invalid configuration: CORS_ORIGIN cannot contain wildcard "*" when credentials are enabled.',
      );
    }
    if (isPlaceholderSecret(entry)) {
      throw new Error(
        `Invalid configuration: CORS_ORIGIN entry "${entry}" cannot be a placeholder value.`,
      );
    }
    let originUrl: URL;
    try {
      originUrl = new URL(entry);
    } catch {
      throw new Error(
        `Invalid configuration: CORS_ORIGIN entry "${entry}" must be a valid http(s) origin URL (e.g. "https://your-app.vercel.app").`,
      );
    }
    if (originUrl.protocol !== "http:" && originUrl.protocol !== "https:") {
      throw new Error(
        `Invalid configuration: CORS_ORIGIN entry "${entry}" must use http or https.`,
      );
    }
    if (
      (originUrl.pathname !== "/" && originUrl.pathname !== "") ||
      originUrl.search !== "" ||
      originUrl.hash !== ""
    ) {
      throw new Error(
        `Invalid configuration: CORS_ORIGIN entry "${entry}" must be an origin only without path, query, or hash.`,
      );
    }
    if (nodeEnv === "production" && isLocalhostHostname(originUrl.hostname)) {
      throw new Error(
        `Invalid configuration: CORS_ORIGIN cannot allow localhost origin "${entry}" when NODE_ENV=production. Set CORS_ORIGIN to your deployed frontend origin (e.g. "https://your-app.vercel.app").`,
      );
    }
    const normalized = originUrl.origin;
    if (!normalizedOrigins.includes(normalized)) {
      normalizedOrigins.push(normalized);
    }
  }

  return normalizedOrigins;
}

function assertRequiredKeys(
  raw: Record<string, string | undefined>,
  modeLabel: string,
  modeValue: string,
  requiredKeys: readonly string[],
): void {
  if (modeValue === "mock") {
    return;
  }

  const missing = requiredKeys.filter((key) => isPlaceholderSecret(raw[key]));
  if (missing.length > 0) {
    throw new Error(
      `Invalid configuration: ${modeLabel} is set to "${modeValue}" but missing or placeholder environment variables: ${missing.join(", ")}`,
    );
  }
}

/**
 * Parses and validates backend environment configuration, failing fast when
 * non-mock external integrations are enabled without required credentials or
 * when mock auth is configured in production.
 */
export function loadEnv(source: Record<string, string | undefined> = process.env): AppEnv {
  const parsed = EnvSchema.parse(source);

  const supabaseUrl = !isPlaceholderSecret(source.SUPABASE_URL)
    ? source.SUPABASE_URL!.trim()
    : "";
  const supabasePublishableKey = !isPlaceholderSecret(source.SUPABASE_PUBLISHABLE_KEY)
    ? source.SUPABASE_PUBLISHABLE_KEY!.trim()
    : !isPlaceholderSecret(source.SUPABASE_ANON_KEY)
      ? source.SUPABASE_ANON_KEY!.trim()
      : "";
  const supabaseSecretKey = !isPlaceholderSecret(source.SUPABASE_SECRET_KEY)
    ? source.SUPABASE_SECRET_KEY!.trim()
    : !isPlaceholderSecret(source.SUPABASE_SERVICE_ROLE_KEY)
      ? source.SUPABASE_SERVICE_ROLE_KEY!.trim()
      : "";

  const hasLiveSupabaseKeys = Boolean(supabaseUrl && supabaseSecretKey);

  const authProviderMode: "mock" | "live" =
    parsed.AUTH_PROVIDER_MODE ??
    (parsed.NODE_ENV === "production" || hasLiveSupabaseKeys ? "live" : "mock");

  if (parsed.NODE_ENV === "production" && authProviderMode === "mock") {
    throw new Error(
      'Invalid configuration: AUTH_PROVIDER_MODE cannot be "mock" when NODE_ENV=production.',
    );
  }

  // Validate PostgreSQL / Neon URL configuration (pooled runtime URL + direct migration URL).
  const dbUrlRaw = source.DATABASE_URL?.trim();
  const directUrlRaw = source.DIRECT_URL?.trim();
  if (parsed.NODE_ENV === "production" && isPlaceholderSecret(dbUrlRaw)) {
    throw new Error(
      "Invalid configuration: DATABASE_URL is required in production and cannot be a placeholder.",
    );
  }
  if (dbUrlRaw && !isPlaceholderSecret(dbUrlRaw)) {
    let dbParsed: URL;
    try {
      dbParsed = new URL(dbUrlRaw);
    } catch {
      throw new Error("Invalid configuration: DATABASE_URL must be a valid PostgreSQL URL.");
    }
    const isNeonPooler =
      dbParsed.hostname.endsWith(".neon.tech") && dbParsed.hostname.includes("-pooler.");
    if (isNeonPooler) {
      if (!directUrlRaw || isPlaceholderSecret(directUrlRaw)) {
        throw new Error(
          "Invalid configuration: DIRECT_URL (non-pooled Neon endpoint) is required when DATABASE_URL uses a Neon pooler host.",
        );
      }
      let directParsed: URL;
      try {
        directParsed = new URL(directUrlRaw);
      } catch {
        throw new Error("Invalid configuration: DIRECT_URL must be a valid PostgreSQL URL.");
      }
      if (directParsed.hostname.includes("-pooler.")) {
        throw new Error(
          "Invalid configuration: DIRECT_URL must point to the direct (non-pooled) Neon host, not the -pooler endpoint.",
        );
      }
    }
  }

  if (
    parsed.ADMIN_PROVISIONING_SECRET &&
    parsed.ADMIN_PROVISIONING_SECRET.trim().length > 0 &&
    parsed.ADMIN_PROVISIONING_SECRET.trim().length < 16
  ) {
    throw new Error(
      "Invalid configuration: ADMIN_PROVISIONING_SECRET must be at least 16 characters when set.",
    );
  }

  if (authProviderMode === "live") {
    const missing: string[] = [];
    if (!supabaseUrl) missing.push("SUPABASE_URL");
    if (!supabaseSecretKey) missing.push("SUPABASE_SECRET_KEY");
    if (missing.length > 0) {
      throw new Error(
        `Invalid configuration: AUTH_PROVIDER_MODE is set to "live" but missing or placeholder environment variables: ${missing.join(", ")}`,
      );
    }
    try {
      const parsedSupaUrl = new URL(supabaseUrl);
      if (parsedSupaUrl.protocol !== "https:" && parsed.NODE_ENV === "production") {
        throw new Error(
          "Invalid configuration: SUPABASE_URL must use HTTPS when NODE_ENV=production.",
        );
      }
    } catch (err) {
      if (err instanceof Error && err.message.startsWith("Invalid configuration:")) {
        throw err;
      }
      throw new Error("Invalid configuration: SUPABASE_URL must be a valid URL.");
    }
  }

  const hasOneSignalKeys =
    !isPlaceholderSecret(source.ONESIGNAL_APP_ID) &&
    !isPlaceholderSecret(source.ONESIGNAL_REST_API_KEY);
  const hasFcmKeys =
    !isPlaceholderSecret(source.FCM_PROJECT_ID) &&
    !isPlaceholderSecret(source.FCM_ACCESS_TOKEN);
  const hasLivePushKeys = hasOneSignalKeys || hasFcmKeys;

  const notificationsProviderMode: "mock" | "live" =
    parsed.NOTIFICATIONS_PROVIDER_MODE ??
    (parsed.NODE_ENV !== "test" && hasLivePushKeys ? "live" : "mock");

  if (notificationsProviderMode === "live" && !hasLivePushKeys) {
    console.warn(
      '[AeroPool env] NOTIFICATIONS_PROVIDER_MODE is "live" but neither OneSignal (ONESIGNAL_APP_ID, ONESIGNAL_REST_API_KEY) nor Firebase FCM credentials are configured. Push delivery will degrade safely to SKIPPED_UNCONFIGURED.',
    );
  }

  const mapsProviderMode = parsed.MAPS_PROVIDER_MODE ??
    (parsed.NODE_ENV !== "test" && !isPlaceholderSecret(source.GEOAPIFY_API_KEY) ? "live" : "mock");
  assertRequiredKeys(source, "MAPS_PROVIDER_MODE", mapsProviderMode, [
    "GEOAPIFY_API_KEY",
  ]);

  assertRequiredKeys(source, "FLIGHT_PROVIDER_MODE", parsed.FLIGHT_PROVIDER_MODE, [
    "AVIATIONSTACK_API_KEY",
  ]);

  if (
    parsed.FLIGHT_PROVIDER_MODE !== "mock" &&
    !parsed.AVIATIONSTACK_BASE_URL.toLowerCase().startsWith("https://")
  ) {
    throw new Error(
      "Invalid configuration: AVIATIONSTACK_BASE_URL must use HTTPS when FLIGHT_PROVIDER_MODE is enabled.",
    );
  }

  const razorpayKeyId = parsed.RAZORPAY_KEY_ID?.trim() ?? "";
  const razorpayKeySecret = parsed.RAZORPAY_KEY_SECRET?.trim() ?? "";
  const razorpayWebhookSecret = parsed.RAZORPAY_WEBHOOK_SECRET?.trim() ?? "";

  if (parsed.PAYMENT_PROVIDER_MODE === "sandbox") {
    assertRequiredKeys(source, "PAYMENT_PROVIDER_MODE", parsed.PAYMENT_PROVIDER_MODE, [
      "RAZORPAY_KEY_ID",
      "RAZORPAY_KEY_SECRET",
    ]);
    if (!razorpayKeyId.startsWith("rzp_test_") || razorpayKeyId.startsWith("rzp_test_mock")) {
      throw new Error(
        'Invalid configuration: RAZORPAY_KEY_ID must be a real test key starting with "rzp_test_" (and not "rzp_test_mock") when PAYMENT_PROVIDER_MODE=sandbox.',
      );
    }
    if (isNonEmptyPlaceholder(source.RAZORPAY_WEBHOOK_SECRET)) {
      throw new Error(
        'Invalid configuration: PAYMENT_PROVIDER_MODE is set to "sandbox" but RAZORPAY_WEBHOOK_SECRET contains a placeholder value.',
      );
    }
    if (!razorpayWebhookSecret) {
      if (parsed.NODE_ENV === "production") {
        throw new Error(
          'Invalid configuration: PAYMENT_PROVIDER_MODE is set to "sandbox" but missing or placeholder environment variables: RAZORPAY_WEBHOOK_SECRET',
        );
      }
      if (parsed.NODE_ENV !== "test") {
        console.warn(
          '[AeroPool env] PAYMENT_PROVIDER_MODE="sandbox" is active without RAZORPAY_WEBHOOK_SECRET. Standard Checkout and /payments/verify will work, while /api/v1/payments/webhooks/razorpay will return 503 until configured.',
        );
      }
    }
  }
  if (parsed.PAYMENT_PROVIDER_MODE === "live") {
    assertRequiredKeys(source, "PAYMENT_PROVIDER_MODE", parsed.PAYMENT_PROVIDER_MODE, [
      "RAZORPAY_KEY_ID",
      "RAZORPAY_KEY_SECRET",
      "RAZORPAY_WEBHOOK_SECRET",
    ]);
    if (!razorpayKeyId.startsWith("rzp_live_")) {
      throw new Error(
        'Invalid configuration: RAZORPAY_KEY_ID must start with "rzp_live_" when PAYMENT_PROVIDER_MODE=live.',
      );
    }
  }
  if (
    parsed.NODE_ENV !== "test" &&
    parsed.PAYMENT_PROVIDER_MODE === "mock" &&
    parsed.RAZORPAY_ROUTE_ENABLED
  ) {
    throw new Error(
      'Invalid configuration: RAZORPAY_ROUTE_ENABLED cannot be "true" when PAYMENT_PROVIDER_MODE=mock.',
    );
  }

  const effectivePort = source.API_PORT?.trim()
    ? parsed.API_PORT
    : (parsed.PORT ?? parsed.API_PORT);

  const corsOrigins = parseAndValidateCorsOrigins(parsed.CORS_ORIGIN, parsed.NODE_ENV);

  if (parsed.NODE_ENV === "production") {
    const encryptionKey = parsed.AEROSHIELD_ENCRYPTION_KEY?.trim() ?? "";
    if (!encryptionKey || isPlaceholderSecret(encryptionKey) || encryptionKey.length < 32) {
      throw new Error(
        "Invalid configuration: AEROSHIELD_ENCRYPTION_KEY (minimum 32 characters) is required when NODE_ENV=production.",
      );
    }
  }

  const provisionedAdminEmails = (parsed.PROVISIONED_ADMIN_EMAILS ?? "")
    .split(",")
    .map((entry) => entry.trim().toLowerCase())
    .filter((entry) => entry.length > 0);

  const provisionedAdminPhones = (parsed.PROVISIONED_ADMIN_PHONES ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);

  const matchingWeights = MatchingWeightsSchema.parse({
    routeCompatibility: parsed.MATCH_WEIGHT_ROUTE,
    pickupTiming: parsed.MATCH_WEIGHT_PICKUP_TIMING,
    additionalTravelTime: parsed.MATCH_WEIGHT_ADDITIONAL_TRAVEL,
    luggageCompatibility: parsed.MATCH_WEIGHT_LUGGAGE,
    sameFlightPreference: parsed.MATCH_WEIGHT_SAME_FLIGHT,
  });

  const rateCards: Record<VehicleCategory, OperatorRateCardPaise> = {
    SEDAN: {
      ...OPERATOR_RATE_CARDS_PAISE.SEDAN,
      baseFarePaise:
        parsed.RATE_SEDAN_BASE_PAISE ?? OPERATOR_RATE_CARDS_PAISE.SEDAN.baseFarePaise,
      tollEstimatePaise:
        parsed.DEFAULT_TOLL_PAISE ?? OPERATOR_RATE_CARDS_PAISE.SEDAN.tollEstimatePaise,
    },
    SUV: {
      ...OPERATOR_RATE_CARDS_PAISE.SUV,
      baseFarePaise: parsed.RATE_SUV_BASE_PAISE ?? OPERATOR_RATE_CARDS_PAISE.SUV.baseFarePaise,
      tollEstimatePaise:
        parsed.DEFAULT_TOLL_PAISE ?? OPERATOR_RATE_CARDS_PAISE.SUV.tollEstimatePaise,
    },
    XL_VAN: {
      ...OPERATOR_RATE_CARDS_PAISE.XL_VAN,
      baseFarePaise:
        parsed.RATE_XL_BASE_PAISE ?? OPERATOR_RATE_CARDS_PAISE.XL_VAN.baseFarePaise,
      tollEstimatePaise:
        parsed.DEFAULT_TOLL_PAISE ?? OPERATOR_RATE_CARDS_PAISE.XL_VAN.tollEstimatePaise,
    },
  };

  return {
    ...parsed,
    CORS_ORIGIN: corsOrigins.join(","),
    API_PORT: effectivePort,
    RAZORPAY_KEY_ID: razorpayKeyId || undefined,
    RAZORPAY_KEY_SECRET: razorpayKeySecret || undefined,
    RAZORPAY_WEBHOOK_SECRET: razorpayWebhookSecret || undefined,
    AUTH_PROVIDER_MODE: authProviderMode,
    MAPS_PROVIDER_MODE: mapsProviderMode,
    NOTIFICATIONS_PROVIDER_MODE: notificationsProviderMode,
    supabaseUrl,
    supabasePublishableKey,
    supabaseSecretKey,
    corsOrigins,
    provisionedAdminEmails,
    provisionedAdminPhones,
    integrations: {
      auth: authProviderMode,
      maps: mapsProviderMode,
      flights: parsed.FLIGHT_PROVIDER_MODE,
      razorpay: parsed.PAYMENT_PROVIDER_MODE,
      notifications: notificationsProviderMode,
    },
    matchingConfig: {
      weights: matchingWeights,
      geospatialRadiusMeters: parsed.MATCH_GEOSPATIAL_RADIUS_METERS,
      maxCandidates: parsed.MATCH_MAX_CANDIDATES,
      offerTtlMinutes: parsed.MATCH_OFFER_TTL_MINUTES,
    },
    bookingPricingConfig: {
      reservationTtlMinutes: parsed.BOOKING_RESERVATION_TTL_MINUTES,
      minSavingsBps: parsed.BOOKING_MIN_SAVINGS_BPS,
      platformCommissionBps: parsed.PLATFORM_COMMISSION_BPS,
      rateCards,
    },
  };
}
