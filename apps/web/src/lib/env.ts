const internalOrigin = (process.env.API_INTERNAL_ORIGIN ?? "http://localhost:4000")
  .trim()
  .replace(/\/+$/, "");

export type ApiInternalTargetSource =
  | "API_URL"
  | "API_INTERNAL_URL"
  | "API_INTERNAL_ORIGIN"
  | "DEFAULT_LOCALHOST";

export interface ApiInternalTarget {
  url: string;
  source: ApiInternalTargetSource;
  host: string;
  isLocalhostInProd: boolean;
  warning?: string;
}

function normalizeApiV1Path(apiPath: string): string {
  const normalized = apiPath.startsWith("/") ? apiPath : `/${apiPath}`;
  if (normalized === "/api/v1" || normalized.startsWith("/api/v1/")) {
    return normalized;
  }
  return `/api/v1${normalized}`;
}

function parseHttpUrl(raw: string | undefined): URL | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function isLocalHostname(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  return (
    lower === "localhost" ||
    lower === "127.0.0.1" ||
    lower === "::1" ||
    lower === "[::1]" ||
    lower === "0.0.0.0" ||
    lower.endsWith(".localhost")
  );
}

function buildApiUrl(base: URL, normalizedPath: string, fullV1Path: string): string {
  const basePath = base.pathname.replace(/\/+$/, "");
  const hasApiV1Prefix = basePath === "/api/v1" || basePath.endsWith("/api/v1");
  const suffix = hasApiV1Prefix
    ? normalizedPath === "/api/v1"
      ? ""
      : normalizedPath.startsWith("/api/v1/")
        ? normalizedPath.slice("/api/v1".length)
        : normalizedPath
    : fullV1Path;
  return `${base.origin}${basePath}${suffix}`;
}

/**
 * Resolves the server-side API URL and sanitized diagnostic metadata at
 * **request time** so Vercel Services runtime bindings (`API_URL`) and
 * Render/external origins are never frozen at build time, and stale localhost
 * overrides in production cannot mask a valid `API_INTERNAL_ORIGIN`.
 */
export function resolveApiInternalTarget(
  apiPath: string,
  envSource: Record<string, string | undefined> = process.env,
): ApiInternalTarget {
  const normalizedPath = apiPath.startsWith("/") ? apiPath : `/${apiPath}`;
  const fullV1Path = normalizeApiV1Path(normalizedPath);
  const isProd = envSource.NODE_ENV === "production";
  const warnings: string[] = [];

  const rawApiUrl = envSource.API_URL?.trim();
  const parsedApiUrl = parseHttpUrl(rawApiUrl);
  if (rawApiUrl && !parsedApiUrl) {
    warnings.push("API_URL is malformed and was ignored.");
  }
  if (parsedApiUrl) {
    const isLocalhostInProd = isProd && isLocalHostname(parsedApiUrl.hostname);
    if (isLocalhostInProd) {
      warnings.push("API_URL resolves to localhost in production.");
    }
    return {
      url: buildApiUrl(parsedApiUrl, normalizedPath, fullV1Path),
      source: "API_URL",
      host: parsedApiUrl.host,
      isLocalhostInProd,
      ...(warnings.length > 0 ? { warning: warnings.join(" ") } : {}),
    };
  }

  const rawOrigin = envSource.API_INTERNAL_ORIGIN?.trim();
  const parsedOrigin = parseHttpUrl(rawOrigin);
  if (rawOrigin && !parsedOrigin) {
    warnings.push("API_INTERNAL_ORIGIN is malformed and was ignored.");
  }

  const rawInternalUrl = envSource.API_INTERNAL_URL?.trim();
  const parsedInternalUrl = parseHttpUrl(rawInternalUrl);
  if (rawInternalUrl && !parsedInternalUrl) {
    warnings.push("API_INTERNAL_URL is malformed and was ignored.");
  }

  if (parsedInternalUrl) {
    const internalIsLocal = isLocalHostname(parsedInternalUrl.hostname);
    if (isProd && internalIsLocal && parsedOrigin && !isLocalHostname(parsedOrigin.hostname)) {
      warnings.push(
        "Ignored localhost API_INTERNAL_URL in production in favor of API_INTERNAL_ORIGIN.",
      );
    } else {
      const isLocalhostInProd = isProd && internalIsLocal;
      if (isLocalhostInProd) {
        warnings.push("API_INTERNAL_URL points to localhost in production.");
      }
      return {
        url: buildApiUrl(parsedInternalUrl, normalizedPath, fullV1Path),
        source: "API_INTERNAL_URL",
        host: parsedInternalUrl.host,
        isLocalhostInProd,
        ...(warnings.length > 0 ? { warning: warnings.join(" ") } : {}),
      };
    }
  }

  if (parsedOrigin) {
    const isLocalhostInProd = isProd && isLocalHostname(parsedOrigin.hostname);
    if (isLocalhostInProd) {
      warnings.push("API_INTERNAL_ORIGIN points to localhost in production.");
    }
    return {
      url: buildApiUrl(parsedOrigin, normalizedPath, fullV1Path),
      source: "API_INTERNAL_ORIGIN",
      host: parsedOrigin.host,
      isLocalhostInProd,
      ...(warnings.length > 0 ? { warning: warnings.join(" ") } : {}),
    };
  }

  if (isProd) {
    warnings.push(
      "Neither API_INTERNAL_URL nor API_INTERNAL_ORIGIN is configured in production; falling back to localhost:4000.",
    );
  }
  return {
    url: `http://localhost:4000${fullV1Path}`,
    source: "DEFAULT_LOCALHOST",
    host: "localhost:4000",
    isLocalhostInProd: isProd,
    ...(warnings.length > 0 ? { warning: warnings.join(" ") } : {}),
  };
}

/**
 * Resolves the server-side API URL string at **request time**.
 */
export function resolveApiInternalUrl(
  apiPath: string,
  envSource: Record<string, string | undefined> = process.env,
): string {
  return resolveApiInternalTarget(apiPath, envSource).url;
}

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
