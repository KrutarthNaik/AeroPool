const internalOrigin = (process.env.API_INTERNAL_ORIGIN ?? "http://localhost:4000").replace(
  /\/+$/,
  "",
);

export const webEnv = {
  appUrl: process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000",
  apiUrl: process.env.NEXT_PUBLIC_API_URL ?? "/api/v1",
  apiInternalUrl: process.env.API_INTERNAL_URL ?? `${internalOrigin}/api/v1`,
  wsUrl: process.env.NEXT_PUBLIC_WS_URL ?? "http://localhost:4000",
  defaultAirportCode: process.env.NEXT_PUBLIC_DEFAULT_AIRPORT_CODE ?? "BOM",
  geoapifyMapsApiKey: process.env.NEXT_PUBLIC_GEOAPIFY_MAPS_API_KEY ?? "",
  oneSignalAppId: process.env.NEXT_PUBLIC_ONESIGNAL_APP_ID ?? "",
  oneSignalSafariWebId: process.env.NEXT_PUBLIC_ONESIGNAL_SAFARI_WEB_ID ?? "",
  appMode: (process.env.NEXT_PUBLIC_APP_MODE === "mock" ? "mock" : "live") as "mock" | "live",
} as const;
