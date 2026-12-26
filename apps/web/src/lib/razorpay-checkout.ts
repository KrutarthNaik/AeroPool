import type { UpiCheckoutConfigDto } from "@aeropool/shared";

export const RAZORPAY_CHECKOUT_SCRIPT_URL = "https://checkout.razorpay.com/v1/checkout.js";

export interface RazorpayCheckoutResponse {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
}

export interface RazorpayFailedEvent {
  error?: {
    code?: string;
    description?: string;
    metadata?: {
      order_id?: string;
      payment_id?: string;
    };
  };
}

export interface RazorpayCheckoutInstance {
  open: () => void;
  on: (event: string, handler: (resp: RazorpayFailedEvent) => void) => void;
}

declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => RazorpayCheckoutInstance;
  }
}

export type CheckoutConfigValidationResult =
  | { ok: true }
  | { ok: false; message: string };

/**
 * Validates backend-returned Razorpay Checkout configuration before attempting
 * to load or open Standard Checkout. Never allows mock orders/keys to proceed
 * as real sandbox/live checkouts.
 */
export function validateCheckoutConfigForLaunch(
  cfg: UpiCheckoutConfigDto,
): CheckoutConfigValidationResult {
  if (cfg.providerMode === "mock") {
    return {
      ok: false,
      message:
        "Payment gateway is in mock mode. Set PAYMENT_PROVIDER_MODE=sandbox with valid Razorpay test keys (rzp_test_*) in apps/api/.env and restart the API server.",
    };
  }

  const keyId = (cfg.keyId ?? "").trim();
  if (
    cfg.providerMode === "sandbox" &&
    (!keyId.startsWith("rzp_test_") || keyId.startsWith("rzp_test_mock"))
  ) {
    return {
      ok: false,
      message:
        "Invalid Razorpay sandbox key configuration returned by the server. Verify RAZORPAY_KEY_ID starts with rzp_test_ in apps/api/.env.",
    };
  }
  if (cfg.providerMode === "live" && !keyId.startsWith("rzp_live_")) {
    return {
      ok: false,
      message:
        "Invalid Razorpay live key configuration returned by the server. Verify RAZORPAY_KEY_ID starts with rzp_live_.",
    };
  }

  const orderId = (cfg.orderId ?? "").trim();
  if (!orderId.startsWith("order_") || orderId.startsWith("order_mock_")) {
    return {
      ok: false,
      message:
        "Server returned an invalid or mock Razorpay order ID. Please retry so a fresh Razorpay order is created.",
    };
  }

  if (!Number.isInteger(cfg.amountPaise) || cfg.amountPaise <= 0 || cfg.currency !== "INR") {
    return {
      ok: false,
      message: "Invalid payment amount or currency returned by the server. Please refresh and retry.",
    };
  }

  return { ok: true };
}

/**
 * Strips null/empty fields from Razorpay prefill so Checkout receives only
 * valid string values.
 */
export function buildRazorpayPrefill(
  prefill: UpiCheckoutConfigDto["prefill"],
): Record<string, string> {
  const out: Record<string, string> = {};
  if (typeof prefill.name === "string" && prefill.name.trim()) {
    out.name = prefill.name.trim();
  }
  if (typeof prefill.email === "string" && prefill.email.trim()) {
    out.email = prefill.email.trim();
  }
  if (typeof prefill.contact === "string" && prefill.contact.trim()) {
    out.contact = prefill.contact.trim();
  }
  return out;
}

let inFlightScriptPromise: Promise<boolean> | null = null;

/**
 * Loads the official Razorpay Standard Checkout script reliably:
 * - Returns true immediately if `window.Razorpay` is already available.
 * - Deduplicates concurrent calls via an in-flight singleton promise.
 * - Removes stale/failed `<script>` elements before retrying so retries never hang.
 * - Applies a timeout so blocked CDN requests fail cleanly.
 */
export function loadRazorpayCheckoutScript(timeoutMs = 15_000): Promise<boolean> {
  if (typeof window === "undefined") return Promise.resolve(false);
  if (typeof window.Razorpay === "function") return Promise.resolve(true);
  if (inFlightScriptPromise) return inFlightScriptPromise;

  const promise = new Promise<boolean>((resolve) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let scriptEl: HTMLScriptElement | null = null;

    const cleanupAndResolve = (ok: boolean) => {
      if (settled) return;
      settled = true;
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      if (!ok && scriptEl) {
        scriptEl.remove();
      } else if (ok && scriptEl) {
        scriptEl.dataset.rzpState = "loaded";
      }
      inFlightScriptPromise = null;
      resolve(ok);
    };

    const existing = document.querySelector<HTMLScriptElement>(
      `script[src="${RAZORPAY_CHECKOUT_SCRIPT_URL}"]`,
    );

    if (existing && existing.dataset.rzpState === "loading") {
      scriptEl = existing;
      existing.addEventListener(
        "load",
        () => cleanupAndResolve(typeof window.Razorpay === "function"),
        { once: true },
      );
      existing.addEventListener("error", () => cleanupAndResolve(false), { once: true });
      timer = setTimeout(() => cleanupAndResolve(false), timeoutMs);
      return;
    }

    if (existing) {
      // Previous tag finished without defining window.Razorpay or previously failed.
      existing.remove();
    }

    const script = document.createElement("script");
    script.src = RAZORPAY_CHECKOUT_SCRIPT_URL;
    script.async = true;
    script.dataset.rzpState = "loading";
    scriptEl = script;

    script.onload = () => cleanupAndResolve(typeof window.Razorpay === "function");
    script.onerror = () => cleanupAndResolve(false);
    timer = setTimeout(() => cleanupAndResolve(false), timeoutMs);

    document.body.appendChild(script);
  });

  inFlightScriptPromise = promise;
  return promise;
}
