export const webEnv = {
  appUrl: process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000",
  apiUrl: process.env.NEXT_PUBLIC_API_URL ?? "/api/v1",
  apiInternalUrl: process.env.API_INTERNAL_URL ?? "http://localhost:4000/api/v1",
  wsUrl: process.env.NEXT_PUBLIC_WS_URL ?? "http://localhost:4000",
  defaultAirportCode: process.env.NEXT_PUBLIC_DEFAULT_AIRPORT_CODE ?? "BOM",
  appMode: (process.env.NEXT_PUBLIC_APP_MODE === "live" ? "live" : "mock") as "mock" | "live",
  sessionCookieName: process.env.SESSION_COOKIE_NAME ?? "aeropool_session",
  firebase: {
    apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY ?? "",
    authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN ?? "",
    projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID ?? "",
    storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET ?? "",
    messagingSenderId: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID ?? "",
    appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID ?? "",
  },
} as const;
