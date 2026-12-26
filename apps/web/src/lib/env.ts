const internalOrigin = (process.env.API_INTERNAL_ORIGIN ?? "http://localhost:4000")
  .trim()
  .replace(/\/+$/, "");

export const webEnv = {
  appUrl: (process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000").trim(),
  apiUrl: (process.env.NEXT_PUBLIC_API_URL ?? "/api/v1").trim(),
  apiInternalUrl: (process.env.API_INTERNAL_URL ?? `${internalOrigin}/api/v1`).trim(),
  wsUrl: (process.env.NEXT_PUBLIC_WS_URL ?? "http://localhost:4000").trim(),
  defaultAirportCode: (process.env.NEXT_PUBLIC_DEFAULT_AIRPORT_CODE ?? "BOM").trim(),
  supabaseUrl: (process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").trim(),
  supabasePublishableKey: (
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ??
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??
    ""
  ).trim(),
  geoapifyMapsApiKey: (process.env.NEXT_PUBLIC_GEOAPIFY_MAPS_API_KEY ?? "").trim(),
  oneSignalAppId: (process.env.NEXT_PUBLIC_ONESIGNAL_APP_ID ?? "").trim(),
  oneSignalSafariWebId: (process.env.NEXT_PUBLIC_ONESIGNAL_SAFARI_WEB_ID ?? "").trim(),
  appMode: (
    process.env.NODE_ENV !== "production" && process.env.NEXT_PUBLIC_APP_MODE === "mock"
      ? "mock"
      : "live"
  ) as "mock" | "live",
} as const;
