import crypto from "node:crypto";
import type { PaymentProviderMode } from "@aeropool/shared";
import type { AppEnv } from "../../config/env.js";
import { AppError } from "../../shared/errors/app-error.js";

export interface GatewayOrderResult {
  orderId: string;
  amountPaise: number;
  currency: "INR";
  status: string;
}

export interface GatewayPaymentResult {
  paymentId: string;
  orderId: string;
  amountPaise: number;
  currency: string;
  status: "created" | "authorized" | "captured" | "refunded" | "failed";
  method: string | null;
  methodHint: string | null;
  errorCode: string | null;
  errorDescription: string | null;
  createdAtUnix: number | null;
}

export interface GatewayRefundResult {
  refundId: string;
  paymentId: string;
  amountPaise: number;
  status: "pending" | "processed" | "failed";
}

export interface GatewayTransferResult {
  transferId: string;
  accountId: string;
  amountPaise: number;
  status: "pending" | "processed" | "failed";
}

export interface PaymentGateway {
  readonly mode: PaymentProviderMode;
  readonly keyId: string;
  createOrder(input: {
    amountPaise: number;
    receipt: string;
    notes: Record<string, string>;
  }): Promise<GatewayOrderResult>;
  fetchPayment(paymentId: string): Promise<GatewayPaymentResult>;
  fetchOrderPayments(orderId: string): Promise<GatewayPaymentResult[]>;
  createRefund(input: {
    paymentId: string;
    amountPaise: number;
    notes: Record<string, string>;
    idempotencyKey: string;
  }): Promise<GatewayRefundResult>;
  createRouteTransfer(input: {
    paymentId: string;
    linkedAccountId: string;
    amountPaise: number;
    notes: Record<string, string>;
    idempotencyKey: string;
  }): Promise<GatewayTransferResult>;
}

function timingSafeHexMatch(actualHex: string, expectedHex: string): boolean {
  const actual = Buffer.from(actualHex.trim().toLowerCase(), "utf8");
  const expected = Buffer.from(expectedHex.trim().toLowerCase(), "utf8");
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

export function computeRazorpayCheckoutSignature(
  orderId: string,
  paymentId: string,
  keySecret: string,
): string {
  return crypto
    .createHmac("sha256", keySecret)
    .update(`${orderId}|${paymentId}`)
    .digest("hex");
}

export function verifyRazorpayCheckoutSignature(
  orderId: string,
  paymentId: string,
  signature: string,
  keySecret: string,
): boolean {
  if (!keySecret || !signature) return false;
  const expected = computeRazorpayCheckoutSignature(orderId, paymentId, keySecret);
  return timingSafeHexMatch(signature, expected);
}

export function computeRazorpayWebhookSignature(
  rawBody: Buffer | string,
  webhookSecret: string,
): string {
  return crypto.createHmac("sha256", webhookSecret).update(rawBody).digest("hex");
}

export function verifyRazorpayWebhookSignature(
  rawBody: Buffer | string,
  signature: string,
  webhookSecret: string,
): boolean {
  if (!webhookSecret || !signature) return false;
  const expected = computeRazorpayWebhookSignature(rawBody, webhookSecret);
  return timingSafeHexMatch(signature, expected);
}

function maskVpaHint(rawVpa: unknown): string | null {
  if (typeof rawVpa !== "string" || !rawVpa.includes("@")) return null;
  const [local = "", domain = ""] = rawVpa.split("@");
  const prefix = local.slice(0, 2);
  return `${prefix}***@${domain}`.slice(0, 64);
}

interface RazorpayPaymentJson {
  id: string;
  order_id: string;
  amount: number;
  currency: string;
  status: GatewayPaymentResult["status"];
  method?: string | null;
  vpa?: string | null;
  bank?: string | null;
  card?: {
    network?: string | null;
    last4?: string | null;
  } | null;
  error_code?: string | null;
  error_description?: string | null;
  created_at?: number | null;
}

function extractSafeMethodHint(data: RazorpayPaymentJson): string | null {
  // Store only non-sensitive masked labels; never store card PAN, CVV, expiry, UPI PIN, or raw bank numbers.
  if (data.method === "upi") {
    return maskVpaHint(data.vpa);
  }
  if (data.method === "card") {
    const network = typeof data.card?.network === "string" && data.card.network.trim()
      ? data.card.network.trim()
      : "Card";
    const last4 = typeof data.card?.last4 === "string" && /^\d{4}$/.test(data.card.last4)
      ? data.card.last4
      : null;
    return last4 ? `${network} •••• ${last4}`.slice(0, 64) : network.slice(0, 64);
  }
  if (data.method === "netbanking") {
    return typeof data.bank === "string" && data.bank.trim()
      ? data.bank.trim().toUpperCase().slice(0, 32)
      : "NetBanking";
  }
  return data.method ?? null;
}

function mapGatewayPayment(data: RazorpayPaymentJson): GatewayPaymentResult {
  return {
    paymentId: data.id,
    orderId: data.order_id,
    amountPaise: data.amount,
    currency: data.currency,
    status: data.status,
    method: data.method ?? null,
    methodHint: extractSafeMethodHint(data),
    errorCode: data.error_code ?? null,
    errorDescription: data.error_description ?? null,
    createdAtUnix: data.created_at ?? null,
  };
}

/**
 * Live/sandbox Razorpay REST API adapter (UPI-first checkout & Route transfers).
 * Never logs or exposes RAZORPAY_KEY_SECRET.
 */
export class RazorpayHttpGateway implements PaymentGateway {
  public readonly mode: "sandbox" | "live";
  public readonly keyId: string;
  private readonly authHeader: string;
  private readonly baseUrl = "https://api.razorpay.com/v1";
  private readonly fetchImpl: typeof fetch;

  constructor(params: {
    mode: "sandbox" | "live";
    keyId: string;
    keySecret: string;
    fetchImpl?: typeof fetch;
  }) {
    const keyId = params.keyId.trim();
    const keySecret = params.keySecret.trim();
    if (!keyId || !keySecret) {
      throw new AppError(
        "Razorpay API credentials (RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET) are missing.",
        503,
        "PAYMENT_CONFIGURATION_ERROR",
      );
    }
    if (
      params.mode === "sandbox" &&
      (!keyId.startsWith("rzp_test_") || keyId.startsWith("rzp_test_mock"))
    ) {
      throw new AppError(
        'Invalid Razorpay sandbox key: RAZORPAY_KEY_ID must start with "rzp_test_" (and not "rzp_test_mock").',
        503,
        "PAYMENT_CONFIGURATION_ERROR",
      );
    }
    if (params.mode === "live" && !keyId.startsWith("rzp_live_")) {
      throw new Error(
        'Invalid Razorpay live key: RAZORPAY_KEY_ID must start with "rzp_live_".',
      );
    }
    this.mode = params.mode;
    this.keyId = keyId;
    this.authHeader = `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString("base64")}`;
    this.fetchImpl = params.fetchImpl ?? fetch;
  }

  private async requestJson<T>(
    path: string,
    init: { method: string; body?: unknown; idempotencyKey?: string },
  ): Promise<T> {
    const headers: Record<string, string> = {
      Authorization: this.authHeader,
      "Content-Type": "application/json",
    };
    if (init.idempotencyKey) {
      headers["X-Razorpay-Idempotency-Key"] = init.idempotencyKey;
    }

    let response: Response;
    try {
      response = await this.fetchImpl(`${this.baseUrl}${path}`, {
        method: init.method,
        headers,
        body: init.body ? JSON.stringify(init.body) : undefined,
        signal: AbortSignal.timeout(15_000),
      });
    } catch {
      throw new AppError(
        "Unable to reach Razorpay payment gateway. Please retry shortly.",
        502,
        "PAYMENT_GATEWAY_ERROR",
      );
    }

    if (!response.ok) {
      if (response.status === 401) {
        throw new AppError(
          "Razorpay API credentials were rejected (HTTP 401). Verify RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET in apps/api/.env.",
          503,
          "PAYMENT_CONFIGURATION_ERROR",
        );
      }
      let gatewayMessage = `Razorpay gateway rejected request (HTTP ${response.status}).`;
      try {
        const errJson = (await response.json()) as {
          error?: { description?: string; reason?: string };
        };
        if (errJson.error?.description) {
          gatewayMessage = errJson.error.description.slice(0, 200);
        }
      } catch {
        // Keep safe generic gateway message.
      }
      throw new AppError(gatewayMessage, 502, "PAYMENT_GATEWAY_ERROR");
    }

    return (await response.json()) as T;
  }

  public async createOrder(input: {
    amountPaise: number;
    receipt: string;
    notes: Record<string, string>;
  }): Promise<GatewayOrderResult> {
    const data = await this.requestJson<{
      id: string;
      amount: number;
      currency: string;
      status: string;
    }>("/orders", {
      method: "POST",
      body: {
        amount: input.amountPaise,
        currency: "INR",
        receipt: input.receipt.slice(0, 40),
        notes: input.notes,
      },
    });
    if (
      typeof data.id !== "string" ||
      !data.id.startsWith("order_") ||
      data.id.startsWith("order_mock_") ||
      data.amount !== input.amountPaise
    ) {
      throw new AppError(
        "Razorpay returned an unexpected order payload.",
        502,
        "PAYMENT_GATEWAY_ERROR",
      );
    }
    return {
      orderId: data.id,
      amountPaise: data.amount,
      currency: "INR",
      status: data.status,
    };
  }

  public async fetchPayment(paymentId: string): Promise<GatewayPaymentResult> {
    const data = await this.requestJson<RazorpayPaymentJson>(
      `/payments/${encodeURIComponent(paymentId)}`,
      { method: "GET" },
    );
    return mapGatewayPayment(data);
  }

  public async fetchOrderPayments(orderId: string): Promise<GatewayPaymentResult[]> {
    const data = await this.requestJson<{ items?: RazorpayPaymentJson[] }>(
      `/orders/${encodeURIComponent(orderId)}/payments`,
      { method: "GET" },
    );
    return Array.isArray(data.items) ? data.items.map(mapGatewayPayment) : [];
  }

  public async createRefund(input: {
    paymentId: string;
    amountPaise: number;
    notes: Record<string, string>;
    idempotencyKey: string;
  }): Promise<GatewayRefundResult> {
    const data = await this.requestJson<{
      id: string;
      payment_id: string;
      amount: number;
      status: "pending" | "processed" | "failed";
    }>(`/payments/${encodeURIComponent(input.paymentId)}/refund`, {
      method: "POST",
      idempotencyKey: input.idempotencyKey,
      body: {
        amount: input.amountPaise,
        speed: "normal",
        notes: input.notes,
      },
    });
    return {
      refundId: data.id,
      paymentId: data.payment_id,
      amountPaise: data.amount,
      status: data.status,
    };
  }

  public async createRouteTransfer(input: {
    paymentId: string;
    linkedAccountId: string;
    amountPaise: number;
    notes: Record<string, string>;
    idempotencyKey: string;
  }): Promise<GatewayTransferResult> {
    const data = await this.requestJson<{
      items?: Array<{
        id: string;
        recipient: string;
        amount: number;
        status: string;
      }>;
    }>(`/payments/${encodeURIComponent(input.paymentId)}/transfers`, {
      method: "POST",
      idempotencyKey: input.idempotencyKey,
      body: {
        transfers: [
          {
            account: input.linkedAccountId,
            amount: input.amountPaise,
            currency: "INR",
            notes: input.notes,
            on_hold: false,
          },
        ],
      },
    });

    const item = data.items?.[0];
    if (!item) {
      throw new AppError(
        "Razorpay Route did not return a transfer record.",
        502,
        "PAYMENT_GATEWAY_ERROR",
      );
    }

    const mappedStatus: GatewayTransferResult["status"] =
      item.status === "processed" || item.status === "settled"
        ? "processed"
        : item.status === "failed"
          ? "failed"
          : "pending";

    return {
      transferId: item.id,
      accountId: item.recipient,
      amountPaise: item.amount,
      status: mappedStatus,
    };
  }
}

/**
 * Deterministic in-memory gateway strictly for PAYMENT_PROVIDER_MODE=mock
 * automated testing. Never simulates live/sandbox payments when real mode is enabled.
 */
export class MockPaymentGateway implements PaymentGateway {
  public readonly mode = "mock" as const;
  public readonly keyId = "rzp_test_mock_disabled";

  public readonly orders = new Map<string, GatewayOrderResult>();
  public readonly payments = new Map<string, GatewayPaymentResult>();
  public readonly refunds = new Map<string, GatewayRefundResult>();
  public readonly transfers = new Map<string, GatewayTransferResult>();

  public nextRefundFailure: string | null = null;
  public nextTransferFailure: string | null = null;

  public async createOrder(input: {
    amountPaise: number;
    receipt: string;
    notes: Record<string, string>;
  }): Promise<GatewayOrderResult> {
    const orderId = `order_mock_${crypto.randomBytes(6).toString("hex")}`;
    const order: GatewayOrderResult = {
      orderId,
      amountPaise: input.amountPaise,
      currency: "INR",
      status: "created",
    };
    this.orders.set(orderId, order);
    return order;
  }

  public seedPayment(payment: GatewayPaymentResult): void {
    this.payments.set(payment.paymentId, payment);
  }

  public async fetchPayment(paymentId: string): Promise<GatewayPaymentResult> {
    const found = this.payments.get(paymentId);
    if (!found) {
      throw new AppError(`Payment ${paymentId} not found in mock gateway.`, 404, "PAYMENT_NOT_FOUND");
    }
    return found;
  }

  public async fetchOrderPayments(orderId: string): Promise<GatewayPaymentResult[]> {
    return [...this.payments.values()]
      .filter((p) => p.orderId === orderId)
      .sort((a, b) => (b.createdAtUnix ?? 0) - (a.createdAtUnix ?? 0));
  }

  public async createRefund(input: {
    paymentId: string;
    amountPaise: number;
    notes: Record<string, string>;
    idempotencyKey: string;
  }): Promise<GatewayRefundResult> {
    if (this.nextRefundFailure) {
      const msg = this.nextRefundFailure;
      this.nextRefundFailure = null;
      throw new AppError(msg, 502, "PAYMENT_GATEWAY_ERROR");
    }
    const existing = this.refunds.get(input.idempotencyKey);
    if (existing) return existing;
    const refund: GatewayRefundResult = {
      refundId: `rfnd_mock_${crypto.randomBytes(6).toString("hex")}`,
      paymentId: input.paymentId,
      amountPaise: input.amountPaise,
      status: "processed",
    };
    this.refunds.set(input.idempotencyKey, refund);
    return refund;
  }

  public async createRouteTransfer(input: {
    paymentId: string;
    linkedAccountId: string;
    amountPaise: number;
    notes: Record<string, string>;
    idempotencyKey: string;
  }): Promise<GatewayTransferResult> {
    if (this.nextTransferFailure) {
      const msg = this.nextTransferFailure;
      this.nextTransferFailure = null;
      throw new AppError(msg, 502, "PAYMENT_GATEWAY_ERROR");
    }
    const existing = this.transfers.get(input.idempotencyKey);
    if (existing) return existing;
    const transfer: GatewayTransferResult = {
      transferId: `trf_mock_${crypto.randomBytes(6).toString("hex")}`,
      accountId: input.linkedAccountId,
      amountPaise: input.amountPaise,
      status: "processed",
    };
    this.transfers.set(input.idempotencyKey, transfer);
    return transfer;
  }
}

export function createPaymentGateway(env: AppEnv): PaymentGateway {
  if (env.PAYMENT_PROVIDER_MODE === "mock") {
    return new MockPaymentGateway();
  }
  return new RazorpayHttpGateway({
    mode: env.PAYMENT_PROVIDER_MODE,
    keyId: env.RAZORPAY_KEY_ID!,
    keySecret: env.RAZORPAY_KEY_SECRET!,
  });
}
