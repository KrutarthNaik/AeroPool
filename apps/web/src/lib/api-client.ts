import { webEnv } from "./env";

export class ApiClientError extends Error {
  public readonly status: number;
  public readonly code: string;

  constructor(message: string, status: number, code = "API_ERROR") {
    super(message);
    this.name = "ApiClientError";
    this.status = status;
    this.code = code;
  }
}

export interface ApiFetchOptions extends RequestInit {
  token?: string | null;
}

export async function apiFetch<T>(path: string, init: ApiFetchOptions = {}): Promise<T> {
  const base = webEnv.apiUrl.endsWith("/") ? webEnv.apiUrl.slice(0, -1) : webEnv.apiUrl;
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  const { token, headers, ...rest } = init;

  const response = await fetch(`${base}${normalizedPath}`, {
    ...rest,
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(headers ?? {}),
    },
  });

  const payload = (await response.json().catch(() => null)) as
    | { error?: { code?: string; message?: string } }
    | null;

  if (!response.ok) {
    const fallbackMessage =
      response.status >= 500 && !payload
        ? `Backend API is unavailable (HTTP ${response.status}). Ensure the Express API server and database are running.`
        : `Request failed (${response.status})`;
    const fallbackCode =
      response.status >= 500 && !payload ? "API_UNAVAILABLE" : "API_ERROR";

    throw new ApiClientError(
      payload?.error?.message ?? fallbackMessage,
      response.status,
      payload?.error?.code ?? fallbackCode,
    );
  }

  return payload as T;
}
