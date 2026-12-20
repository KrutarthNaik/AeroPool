import { z } from "zod";
import type { IntegrationStatusMap } from "@aeropool/shared";

const EnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  CORS_ORIGIN: z.string().min(1).default("http://localhost:3000,http://localhost:3001"),
  DEFAULT_AIRPORT_CODE: z.literal("BOM").default("BOM"),

  DATABASE_URL: z.string().optional(),
  DIRECT_URL: z.string().optional(),

  AUTH_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().min(1000).default(900_000),
  AUTH_RATE_LIMIT_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(1000).default(10),

  ADMIN_PROVISIONING_SECRET: z.string().optional(),
  PROVISIONED_ADMIN_EMAILS: z.string().optional(),
  PROVISIONED_ADMIN_PHONES: z.string().optional(),

  AUTH_PROVIDER_MODE: z.enum(["mock", "live"]).optional(),
  MAPS_PROVIDER_MODE: z.enum(["mock", "live"]).default("mock"),
  FLIGHT_PROVIDER_MODE: z.enum(["mock", "sandbox", "live"]).default("mock"),
  PAYMENT_PROVIDER_MODE: z.enum(["mock", "sandbox", "live"]).default("mock"),
  FCM_PROVIDER_MODE: z.enum(["mock", "live"]).default("mock"),

  CLERK_PUBLISHABLE_KEY: z.string().optional(),
  CLERK_SECRET_KEY: z.string().optional(),
  CLERK_JWT_KEY: z.string().optional(),

  // Retained exclusively for future Firebase Cloud Messaging (FCM) notifications
  FIREBASE_PROJECT_ID: z.string().optional(),
  FIREBASE_CLIENT_EMAIL: z.string().optional(),
  FIREBASE_PRIVATE_KEY: z.string().optional(),

  GOOGLE_MAPS_SERVER_API_KEY: z.string().optional(),

  FLIGHTAWARE_API_KEY: z.string().optional(),
  FLIGHTAWARE_BASE_URL: z
    .string()
    .url()
    .default("https://aeroapi.flightaware.com/aeroapi"),

  RAZORPAY_KEY_ID: z.string().optional(),
  RAZORPAY_KEY_SECRET: z.string().optional(),
  RAZORPAY_WEBHOOK_SECRET: z.string().optional(),

  PLATFORM_COMMISSION_BPS: z.coerce.number().int().min(0).max(5000).default(1500),
});

export type AppEnv = Omit<z.infer<typeof EnvSchema>, "AUTH_PROVIDER_MODE"> & {
  AUTH_PROVIDER_MODE: "mock" | "live";
  corsOrigins: string[];
  provisionedAdminEmails: string[];
  provisionedAdminPhones: string[];
  integrations: IntegrationStatusMap;
};

function isPlaceholderSecret(value: string | undefined): boolean {
  const trimmed = value?.trim();
  if (!trimmed) return true;
  return trimmed.includes("REPLACE_WITH") || trimmed.includes("PASTE_YOUR");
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

  const hasLiveClerkKeys =
    !isPlaceholderSecret(source.CLERK_PUBLISHABLE_KEY) &&
    !isPlaceholderSecret(source.CLERK_SECRET_KEY);

  const authProviderMode: "mock" | "live" =
    parsed.AUTH_PROVIDER_MODE ??
    (parsed.NODE_ENV === "production" || hasLiveClerkKeys ? "live" : "mock");

  if (parsed.NODE_ENV === "production" && authProviderMode === "mock") {
    throw new Error(
      'Invalid configuration: AUTH_PROVIDER_MODE cannot be "mock" when NODE_ENV=production.',
    );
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

  assertRequiredKeys(source, "AUTH_PROVIDER_MODE", authProviderMode, [
    "CLERK_PUBLISHABLE_KEY",
    "CLERK_SECRET_KEY",
  ]);

  assertRequiredKeys(source, "FCM_PROVIDER_MODE", parsed.FCM_PROVIDER_MODE, [
    "FIREBASE_PROJECT_ID",
    "FIREBASE_CLIENT_EMAIL",
    "FIREBASE_PRIVATE_KEY",
  ]);

  assertRequiredKeys(source, "MAPS_PROVIDER_MODE", parsed.MAPS_PROVIDER_MODE, [
    "GOOGLE_MAPS_SERVER_API_KEY",
  ]);

  assertRequiredKeys(source, "FLIGHT_PROVIDER_MODE", parsed.FLIGHT_PROVIDER_MODE, [
    "FLIGHTAWARE_API_KEY",
  ]);

  assertRequiredKeys(source, "PAYMENT_PROVIDER_MODE", parsed.PAYMENT_PROVIDER_MODE, [
    "RAZORPAY_KEY_ID",
    "RAZORPAY_KEY_SECRET",
  ]);

  const corsOrigins = parsed.CORS_ORIGIN.split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);

  const provisionedAdminEmails = (parsed.PROVISIONED_ADMIN_EMAILS ?? "")
    .split(",")
    .map((entry) => entry.trim().toLowerCase())
    .filter((entry) => entry.length > 0);

  const provisionedAdminPhones = (parsed.PROVISIONED_ADMIN_PHONES ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);

  return {
    ...parsed,
    AUTH_PROVIDER_MODE: authProviderMode,
    corsOrigins,
    provisionedAdminEmails,
    provisionedAdminPhones,
    integrations: {
      auth: authProviderMode,
      maps: parsed.MAPS_PROVIDER_MODE,
      flightAware: parsed.FLIGHT_PROVIDER_MODE,
      razorpay: parsed.PAYMENT_PROVIDER_MODE,
      fcm: parsed.FCM_PROVIDER_MODE,
    },
  };
}
