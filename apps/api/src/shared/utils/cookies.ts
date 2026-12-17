export interface CookieSerializeOptions {
  httpOnly?: boolean;
  path?: string;
  sameSite?: "Lax" | "Strict" | "None";
  secure?: boolean;
  maxAgeSeconds?: number;
}

/**
 * Parses an HTTP Cookie header into a key/value map without external dependencies.
 */
export function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  if (!cookieHeader) {
    return {};
  }

  const parsed: Record<string, string> = {};
  for (const part of cookieHeader.split(";")) {
    const separatorIdx = part.indexOf("=");
    if (separatorIdx <= 0) {
      continue;
    }
    const key = part.slice(0, separatorIdx).trim();
    const rawValue = part.slice(separatorIdx + 1).trim();
    if (!key) {
      continue;
    }
    try {
      parsed[key] = decodeURIComponent(rawValue);
    } catch {
      parsed[key] = rawValue;
    }
  }

  return parsed;
}

export function serializeCookie(
  name: string,
  value: string,
  options: CookieSerializeOptions = {},
): string {
  const segments = [`${name}=${encodeURIComponent(value)}`];
  segments.push(`Path=${options.path ?? "/"}`);
  if (typeof options.maxAgeSeconds === "number") {
    segments.push(`Max-Age=${Math.max(0, Math.floor(options.maxAgeSeconds))}`);
  }
  if (options.httpOnly ?? true) {
    segments.push("HttpOnly");
  }
  segments.push(`SameSite=${options.sameSite ?? "Lax"}`);
  if (options.secure) {
    segments.push("Secure");
  }
  return segments.join("; ");
}
