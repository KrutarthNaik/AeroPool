import { webEnv } from "./env";

const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_RETRY_DELAY_MS = 250;
const TRANSIENT_STATUS_CODES = new Set([502, 503, 504]);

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
  timeoutMs?: number;
  retries?: number;
  retryDelayMs?: number;
}

export function isAbortError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  return (err as { name?: string }).name === "AbortError";
}

function isRetryableError(err: unknown): boolean {
  if (!(err instanceof ApiClientError)) return false;
  if (err.code === "NETWORK_ERROR" || err.code === "REQUEST_TIMEOUT") {
    return true;
  }
  return TRANSIENT_STATUS_CODES.has(err.status);
}

function waitWithSignal(ms: number, signal?: AbortSignal | null): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      const abortErr = new Error("The operation was aborted.");
      abortErr.name = "AbortError";
      reject(abortErr);
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      const abortErr = new Error("The operation was aborted.");
      abortErr.name = "AbortError";
      reject(abortErr);
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function buildHeaders(
  headersInit: HeadersInit | undefined,
  token: string | null | undefined,
  hasBody: boolean,
): Headers {
  const merged = new Headers(headersInit);
  if (hasBody && !merged.has("Content-Type")) {
    merged.set("Content-Type", "application/json");
  }
  if (token && !merged.has("Authorization")) {
    merged.set("Authorization", `Bearer ${token}`);
  }
  return merged;
}

export async function apiFetch<T>(path: string, init: ApiFetchOptions = {}): Promise<T> {
  const base = webEnv.apiUrl.replace(/\/+$/, "");
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  const url = `${base}${normalizedPath}`;

  const {
    token,
    headers,
    signal: callerSignal,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    retries,
    retryDelayMs = DEFAULT_RETRY_DELAY_MS,
    ...rest
  } = init;

  const method = (rest.method ?? "GET").toUpperCase();
  const maxRetries =
    typeof retries === "number"
      ? Math.max(0, retries)
      : method === "GET" || method === "HEAD"
        ? 1
        : 0;

  const requestHeaders = buildHeaders(headers, token, rest.body !== undefined);

  for (let attempt = 0; ; attempt += 1) {
    const attemptController = new AbortController();
    let timedOut = false;

    const onCallerAbort = () => attemptController.abort(callerSignal?.reason);
    if (callerSignal) {
      if (callerSignal.aborted) {
        const abortErr = new Error("The operation was aborted.");
        abortErr.name = "AbortError";
        throw abortErr;
      }
      callerSignal.addEventListener("abort", onCallerAbort, { once: true });
    }

    const timeoutHandle =
      timeoutMs > 0
        ? setTimeout(() => {
            timedOut = true;
            attemptController.abort();
          }, timeoutMs)
        : null;

    let response: Response;
    try {
      response = await fetch(url, {
        ...rest,
        credentials: "include",
        headers: requestHeaders,
        signal: attemptController.signal,
      });
    } catch (err) {
      if (callerSignal?.aborted) {
        const abortErr = new Error("The operation was aborted.");
        abortErr.name = "AbortError";
        throw abortErr;
      }

      const wrapped = timedOut
        ? new ApiClientError(
            "Request timed out while contacting the AeroPool API. Please try again.",
            408,
            "REQUEST_TIMEOUT",
          )
        : isAbortError(err)
          ? err
          : new ApiClientError(
              "Unable to reach the AeroPool backend API. Ensure the server is running and check your network connection.",
              0,
              "NETWORK_ERROR",
            );

      if (attempt < maxRetries && isRetryableError(wrapped)) {
        await waitWithSignal(retryDelayMs * (attempt + 1), callerSignal);
        continue;
      }
      throw wrapped;
    } finally {
      if (timeoutHandle !== null) clearTimeout(timeoutHandle);
      callerSignal?.removeEventListener("abort", onCallerAbort);
    }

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

      const apiErr = new ApiClientError(
        payload?.error?.message ?? fallbackMessage,
        response.status,
        payload?.error?.code ?? fallbackCode,
      );

      if (attempt < maxRetries && isRetryableError(apiErr) && !callerSignal?.aborted) {
        await waitWithSignal(retryDelayMs * (attempt + 1), callerSignal);
        continue;
      }
      throw apiErr;
    }

    return payload as T;
  }
}
