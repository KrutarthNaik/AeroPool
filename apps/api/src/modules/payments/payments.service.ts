import crypto from "node:crypto";
import {
  ACTIVE_RIDE_MEMBER_STATUSES,
  type AdminPaymentReconciliationDto,
  type AuthUserDto,
  type CreatePaymentOrderResponseDto,
  type DriverSettlementDto,
  type PassengerPaymentDto,
  type PaymentReceiptDto,
  type PaymentRefundDto,
  type RideBookingDto,
  type RideBookingStatus,
  type UpiCheckoutConfigDto,
} from "@aeropool/shared";
import { AppError } from "../../shared/errors/app-error.js";
import type { NotificationsService } from "../notifications/notifications.service.js";
import type { RideBookingsService } from "../rides/bookings.service.js";
import type { SafetyTrackingService } from "../safety/safety.service.js";
import type {
  BookingMemberPaymentContext,
  PaymentsRepository,
} from "./payments.repository.js";
import {
  verifyRazorpayCheckoutSignature,
  verifyRazorpayWebhookSignature,
  type PaymentGateway,
} from "./razorpay.adapter.js";

export interface MemberFinancialSplit {
  bookingMemberId: string;
  amountPaise: number;
  platformCommissionPaise: number;
  driverPayoutSharePaise: number;
}

/**
 * Splits group platformCommissionPaise and driverPayoutPaise across members using
 * largest-remainder integer paise math so EVERY invariant holds exactly:
 * - sum(platformCommissionPaise) === totalPlatformCommissionPaise
 * - sum(driverPayoutSharePaise) === totalDriverPayoutPaise
 * - commission + driverPayoutShare === member.totalFarePaise for each member
 */
export function allocateMemberFinancialSplit(
  members: Array<{ id: string; totalFarePaise: number }>,
  totalPlatformCommissionPaise: number,
  totalDriverPayoutPaise: number,
): MemberFinancialSplit[] {
  const totalFare = members.reduce((sum, m) => sum + m.totalFarePaise, 0);
  if (totalFare <= 0 || totalPlatformCommissionPaise + totalDriverPayoutPaise !== totalFare) {
    throw new AppError(
      "Booking fare, commission, and driver payout totals are inconsistent.",
      409,
      "FARE_SPLIT_INCONSISTENT",
    );
  }

  const rawShares = members.map((m, idx) => {
    const exact = (totalPlatformCommissionPaise * m.totalFarePaise) / totalFare;
    const floor = Math.floor(exact);
    return {
      idx,
      id: m.id,
      totalFarePaise: m.totalFarePaise,
      commissionPaise: Math.min(floor, m.totalFarePaise),
      remainder: exact - floor,
    };
  });

  let remaining =
    totalPlatformCommissionPaise -
    rawShares.reduce((sum, r) => sum + r.commissionPaise, 0);

  const byRemainder = [...rawShares].sort((a, b) => {
    if (b.remainder !== a.remainder) return b.remainder - a.remainder;
    return a.id.localeCompare(b.id);
  });

  for (const r of byRemainder) {
    if (remaining <= 0) break;
    if (r.commissionPaise < r.totalFarePaise) {
      r.commissionPaise += 1;
      remaining -= 1;
    }
  }

  return rawShares.map((r) => ({
    bookingMemberId: r.id,
    amountPaise: r.totalFarePaise,
    platformCommissionPaise: r.commissionPaise,
    driverPayoutSharePaise: r.totalFarePaise - r.commissionPaise,
  }));
}

export function calculateCancellationRefundPaise(
  capturedNetPaise: number,
  bookingStatus: RideBookingStatus,
  initiatedBy: "PASSENGER" | "SYSTEM" | "ADMIN",
): { refundAmountPaise: number; cancellationFeePaise: number } {
  if (capturedNetPaise <= 0) {
    return { refundAmountPaise: 0, cancellationFeePaise: 0 };
  }
  if (initiatedBy !== "PASSENGER") {
    return { refundAmountPaise: capturedNetPaise, cancellationFeePaise: 0 };
  }
  if (
    bookingStatus === "AWAITING_ACCEPTANCE" ||
    bookingStatus === "AWAITING_PAYMENT" ||
    bookingStatus === "CONFIRMED" ||
    bookingStatus === "EXPIRED" ||
    bookingStatus === "CANCELLED"
  ) {
    return { refundAmountPaise: capturedNetPaise, cancellationFeePaise: 0 };
  }
  if (bookingStatus === "DRIVER_ASSIGNED" || bookingStatus === "PICKUP") {
    const cancellationFeePaise = Math.floor((capturedNetPaise * 10) / 100);
    return {
      refundAmountPaise: capturedNetPaise - cancellationFeePaise,
      cancellationFeePaise,
    };
  }
  throw new AppError(
    `Cancellation refunds are not eligible once a ride is ${bookingStatus}.`,
    409,
    "REFUND_NOT_ELIGIBLE",
  );
}

function buildReceiptNumber(now: Date): string {
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, "0");
  const d = String(now.getUTCDate()).padStart(2, "0");
  const suffix = crypto.randomBytes(3).toString("hex").toUpperCase();
  return `AP-BOM-${y}${m}${d}-${suffix}`;
}

export interface PaymentsServiceConfig {
  keySecret: string;
  webhookSecret: string;
  orderTtlMinutes: number;
  webhookReplayToleranceSeconds: number;
  routeEnabled: boolean;
  /** Strictly for unit tests verifying Route transfer state machine with MockPaymentGateway. */
  allowMockRouteSettlement?: boolean;
}

export class PaymentsService {
  private readonly inFlightRefunds = new Map<string, Promise<PaymentRefundDto>>();

  constructor(
    private readonly repository: PaymentsRepository,
    private readonly gateway: PaymentGateway,
    private readonly config: PaymentsServiceConfig,
    private readonly nowFn: () => Date = () => new Date(),
    private readonly notificationHooks?: {
      notificationsService?: NotificationsService;
      safetyService?: SafetyTrackingService;
    },
  ) {}

  private notifyPaymentCaptured(
    passengerProfileId: string,
    payment: PassengerPaymentDto,
    bookingConfirmed: boolean,
  ): void {
    const notificationsService = this.notificationHooks?.notificationsService;
    if (!notificationsService) return;
    void notificationsService
      .resolvePassengerUserIds([passengerProfileId])
      .then((payerUserIds) => {
        if (payerUserIds.length === 0) return;
        return notificationsService.notifyUsers({
          userIds: payerUserIds,
          rideBookingId: payment.rideBookingId,
          eventType: "PAYMENT_VERIFIED",
          title: "Payment verified",
          body: `Your AeroPool payment of ₹${(payment.amountPaise / 100).toFixed(2)} has been verified.`,
          dedupeKey: `payment_verified:${payment.id}`,
          url: "/passenger",
        });
      })
      .catch(() => undefined);

    if (bookingConfirmed && this.notificationHooks?.safetyService) {
      void this.notificationHooks.safetyService
        .getParticipantUserIds(payment.rideBookingId)
        .then((userIds) =>
          notificationsService.notifyUsers({
            userIds,
            rideBookingId: payment.rideBookingId,
            eventType: "BOOKING_CONFIRMED",
            title: "Shared ride confirmed",
            body: "All required passenger payments are verified. Your ride is ready for driver dispatch.",
            dedupeKey: `booking_confirmed:${payment.rideBookingId}`,
            url: "/passenger",
          }),
        )
        .catch(() => undefined);
    }
  }

  private buildUpiCheckoutConfig(params: {
    payment: PassengerPaymentDto;
    member: BookingMemberPaymentContext;
    pickupTerminal: "T1" | "T2";
    vehicleLabel: string;
  }): UpiCheckoutConfigDto {
    return {
      keyId: this.gateway.keyId,
      orderId: params.payment.razorpayOrderId,
      amountPaise: params.payment.amountPaise,
      currency: "INR",
      name: "AeroPool",
      description: `BOM ${params.pickupTerminal} shared ${params.vehicleLabel} (Quote v${params.payment.quoteVersion})`,
      methodPreference: "upi",
      enabledMethods: ["upi", "card", "netbanking"],
      method: {
        upi: true,
        card: true,
        netbanking: true,
        wallet: false,
      },
      prefill: {
        name: params.member.passengerName,
        email: params.member.passengerEmail,
        contact: params.member.passengerPhone,
      },
      config: {
        display: {
          blocks: {
            upi: {
              name: "Pay via UPI (Recommended)",
              instruments: [{ method: "upi" }],
            },
            card: {
              name: "Credit / Debit Cards",
              instruments: [{ method: "card" }],
            },
            netbanking: {
              name: "Net Banking",
              instruments: [{ method: "netbanking" }],
            },
          },
          sequence: ["block.upi", "block.card", "block.netbanking"],
          preferences: {
            show_default_blocks: true,
          },
        },
      },
      providerMode: this.gateway.mode,
    };
  }

  private buildReceiptSnapshot(params: {
    receiptNumber: string;
    payment: PassengerPaymentDto;
    member: BookingMemberPaymentContext;
    pickupTerminal: "T1" | "T2";
    vehicleLabel: string;
    razorpayPaymentId: string;
    paymentMethod: string | null;
    issuedAt: Date;
  }): PaymentReceiptDto {
    return {
      receiptNumber: params.receiptNumber,
      issuedAt: params.issuedAt.toISOString(),
      paymentId: params.payment.id,
      rideBookingId: params.payment.rideBookingId,
      providerMode: params.payment.providerMode,
      paymentStatus: "CAPTURED",
      currency: "INR",
      razorpayOrderId: params.payment.razorpayOrderId,
      razorpayPaymentId: params.razorpayPaymentId,
      paymentMethod: params.paymentMethod,
      airportCode: "BOM",
      pickupTerminal: params.pickupTerminal,
      vehicleLabel: params.vehicleLabel,
      quoteVersion: params.payment.quoteVersion,
      fareBreakdown: {
        baseAndPickupSharePaise: params.member.baseAndPickupSharePaise,
        sharedSegmentsPaise: params.member.sharedSegmentsPaise,
        exclusiveDetourPaise: params.member.exclusiveDetourPaise,
        tollSharePaise: params.member.tollSharePaise,
        totalPaidPaise: params.payment.amountPaise,
        refundedPaise: 0,
        netPaidPaise: params.payment.amountPaise,
        soloFarePaise: params.member.soloFarePaise,
        savingsPaise: params.member.savingsPaise,
      },
      marketplaceSplit: {
        platformGrossCommissionPaise: params.payment.platformCommissionPaise,
        driverEarningsSharePaise: params.payment.driverPayoutSharePaise,
      },
    };
  }

  public async createOrderForPassenger(
    passengerProfileId: string,
    bookingId: string,
  ): Promise<CreatePaymentOrderResponseDto> {
    const now = this.nowFn();
    await this.expirePaymentTimeouts();

    const booking = await this.repository.getBookingPaymentContext(bookingId);
    if (!booking) {
      throw new AppError("Ride booking not found.", 404, "BOOKING_NOT_FOUND");
    }
    if (booking.status !== "AWAITING_PAYMENT") {
      throw new AppError(
        `Payment orders can only be created when booking is AWAITING_PAYMENT (current: ${booking.status}).`,
        409,
        "INVALID_STATE_TRANSITION",
      );
    }
    if (booking.reservationExpiresAt <= now) {
      throw new AppError("Seat reservation has expired.", 409, "RESERVATION_EXPIRED");
    }

    const activeMembers = booking.members.filter((m) =>
      ACTIVE_RIDE_MEMBER_STATUSES.includes(m.status),
    );
    const member = activeMembers.find((m) => m.passengerProfileId === passengerProfileId);
    if (!member) {
      throw new AppError("You are not an active passenger on this booking.", 403, "FORBIDDEN");
    }
    if (member.status !== "ACCEPTED" || member.acceptedQuoteVersion !== booking.quoteVersion) {
      throw new AppError(
        `Accept quote v${booking.quoteVersion} before paying.`,
        409,
        "QUOTE_ACCEPTANCE_REQUIRED",
      );
    }

    const existingPayments = await this.repository.listPaymentsForPassenger(passengerProfileId);
    const alreadyCaptured = existingPayments.find(
      (p) =>
        p.bookingMemberId === member.id &&
        p.quoteVersion === booking.quoteVersion &&
        (p.status === "CAPTURED" ||
          p.status === "PARTIALLY_REFUNDED" ||
          p.status === "REFUNDED"),
    );
    if (alreadyCaptured) {
      throw new AppError(
        "Your payment for this quote has already been captured.",
        409,
        "PAYMENT_ALREADY_CAPTURED",
      );
    }

    // Recompute exact commission/driver share server-side from locked booking totals
    const splits = allocateMemberFinancialSplit(
      activeMembers.map((m) => ({ id: m.id, totalFarePaise: m.totalFarePaise })),
      booking.platformCommissionPaise,
      booking.driverPayoutPaise,
    );
    const memberSplit = splits.find((s) => s.bookingMemberId === member.id)!;

    // Supersede any stale CREATED order from a different provider mode, mock ID, or altered fare.
    for (const p of existingPayments) {
      if (
        p.bookingMemberId === member.id &&
        p.quoteVersion === booking.quoteVersion &&
        p.status === "CREATED" &&
        (p.providerMode !== this.gateway.mode ||
          (this.gateway.mode !== "mock" && p.razorpayOrderId.startsWith("order_mock_")) ||
          p.amountPaise !== memberSplit.amountPaise)
      ) {
        await this.repository.markPaymentCancelled(
          p.id,
          "Superseded because payment provider mode or locked fare changed.",
        );
      }
    }

    const existingActiveOrder = await this.repository.findActiveOrderForMember(
      member.id,
      booking.quoteVersion,
      now,
      this.gateway.mode,
    );
    if (
      existingActiveOrder &&
      existingActiveOrder.providerMode === this.gateway.mode &&
      existingActiveOrder.amountPaise === memberSplit.amountPaise &&
      (this.gateway.mode === "mock" || !existingActiveOrder.razorpayOrderId.startsWith("order_mock_"))
    ) {
      return {
        success: true,
        payment: existingActiveOrder,
        checkoutConfig: this.buildUpiCheckoutConfig({
          payment: existingActiveOrder,
          member,
          pickupTerminal: booking.pickupTerminal,
          vehicleLabel: booking.vehicleLabel,
        }),
        reusedExistingOrder: true,
      };
    }

    const gatewayOrder = await this.gateway.createOrder({
      amountPaise: memberSplit.amountPaise,
      receipt: `ap_${booking.id.slice(-10)}_q${booking.quoteVersion}_${member.id.slice(-6)}`,
      notes: {
        rideBookingId: booking.id,
        bookingMemberId: member.id,
        quoteVersion: String(booking.quoteVersion),
        airportCode: "BOM",
      },
    });

    const ttlExpiry = new Date(now.getTime() + this.config.orderTtlMinutes * 60_000);
    const expiresAt =
      ttlExpiry < booking.reservationExpiresAt ? ttlExpiry : booking.reservationExpiresAt;

    const payment = await this.repository.createPassengerPayment({
      rideBookingId: booking.id,
      bookingMemberId: member.id,
      passengerProfileId,
      quoteVersion: booking.quoteVersion,
      providerMode: this.gateway.mode,
      amountPaise: memberSplit.amountPaise,
      platformCommissionPaise: memberSplit.platformCommissionPaise,
      driverPayoutSharePaise: memberSplit.driverPayoutSharePaise,
      razorpayOrderId: gatewayOrder.orderId,
      expiresAt,
    });

    return {
      success: true,
      payment,
      checkoutConfig: this.buildUpiCheckoutConfig({
        payment,
        member,
        pickupTerminal: booking.pickupTerminal,
        vehicleLabel: booking.vehicleLabel,
      }),
      reusedExistingOrder: false,
    };
  }

  private async finalizePaymentFromGateway(
    orderId: string,
    razorpayPaymentId: string,
  ): Promise<{ payment: PassengerPaymentDto; bookingConfirmed: boolean }> {
    const stored = await this.repository.findPaymentByRazorpayOrderId(orderId);
    if (!stored) {
      throw new AppError("Payment order not found.", 404, "PAYMENT_NOT_FOUND");
    }

    const gatewayPayment = await this.gateway.fetchPayment(razorpayPaymentId);
    if (
      gatewayPayment.orderId !== stored.dto.razorpayOrderId ||
      gatewayPayment.amountPaise !== stored.dto.amountPaise ||
      gatewayPayment.currency.toUpperCase() !== "INR"
    ) {
      throw new AppError(
        "Gateway payment details do not match server-calculated order.",
        400,
        "PAYMENT_AMOUNT_MISMATCH",
      );
    }

    if (gatewayPayment.status === "failed") {
      const failed = await this.repository.markPaymentFailed(
        stored.dto.id,
        gatewayPayment.errorCode,
        gatewayPayment.errorDescription ?? "Payment failed at gateway.",
        gatewayPayment.paymentId,
      );
      throw new AppError(
        failed.failureReason ?? "Payment failed at Razorpay gateway.",
        402,
        "PAYMENT_FAILED",
      );
    }

    if (gatewayPayment.status === "authorized") {
      const authorized = await this.repository.markPaymentAuthorized(
        stored.dto.id,
        gatewayPayment.paymentId,
        gatewayPayment.method,
        gatewayPayment.methodHint,
      );
      return { payment: authorized, bookingConfirmed: false };
    }

    if (gatewayPayment.status !== "captured") {
      return { payment: stored.dto, bookingConfirmed: false };
    }

    const now = this.nowFn();
    const booking = await this.repository.getBookingPaymentContext(stored.dto.rideBookingId);
    if (!booking) {
      throw new AppError("Ride booking not found.", 404, "BOOKING_NOT_FOUND");
    }
    const member = booking.members.find((m) => m.id === stored.dto.bookingMemberId);
    if (!member) {
      throw new AppError("Booking member not found.", 404, "NOT_FOUND");
    }
    if (
      stored.dto.amountPaise !== member.totalFarePaise ||
      gatewayPayment.amountPaise !== member.totalFarePaise
    ) {
      throw new AppError(
        "Gateway payment details do not match server-calculated booking fare.",
        400,
        "PAYMENT_AMOUNT_MISMATCH",
      );
    }

    const receiptNumber = stored.dto.receiptNumber ?? buildReceiptNumber(now);
    const receiptSnapshot =
      stored.receiptSnapshot ??
      this.buildReceiptSnapshot({
        receiptNumber,
        payment: stored.dto,
        member,
        pickupTerminal: booking.pickupTerminal,
        vehicleLabel: booking.vehicleLabel,
        razorpayPaymentId: gatewayPayment.paymentId,
        paymentMethod: gatewayPayment.method,
        issuedAt: now,
      });

    const result = await this.repository.markPaymentCapturedAndMaybeConfirmBooking({
      paymentId: stored.dto.id,
      razorpayPaymentId: gatewayPayment.paymentId,
      paymentMethod: gatewayPayment.method,
      paymentMethodHint: gatewayPayment.methodHint,
      receiptNumber,
      receiptSnapshot,
      now,
    });
    this.notifyPaymentCaptured(stored.passengerProfileId, result.payment, result.bookingConfirmed);
    return result;
  }

  public async verifyPassengerCheckoutPayment(
    passengerProfileId: string,
    input: {
      razorpayOrderId: string;
      razorpayPaymentId: string;
      razorpaySignature: string;
    },
  ): Promise<{ payment: PassengerPaymentDto; bookingConfirmed: boolean }> {
    const stored = await this.repository.findPaymentByRazorpayOrderId(input.razorpayOrderId);
    if (!stored || stored.passengerProfileId !== passengerProfileId) {
      throw new AppError("Payment order not found.", 404, "PAYMENT_NOT_FOUND");
    }
    if (
      this.gateway.mode !== "mock" &&
      (stored.dto.providerMode !== this.gateway.mode ||
        stored.dto.razorpayOrderId.startsWith("order_mock_"))
    ) {
      throw new AppError(
        "This payment order was created in a different payment mode. Please initiate a new payment.",
        409,
        "PAYMENT_MODE_MISMATCH",
      );
    }
    if (!this.config.keySecret) {
      throw new AppError(
        "Razorpay key secret is not configured on the server.",
        503,
        "PAYMENT_CONFIGURATION_ERROR",
      );
    }

    const valid = verifyRazorpayCheckoutSignature(
      input.razorpayOrderId,
      input.razorpayPaymentId,
      input.razorpaySignature,
      this.config.keySecret,
    );
    if (!valid) {
      throw new AppError(
        "Payment signature verification failed.",
        400,
        "INVALID_PAYMENT_SIGNATURE",
      );
    }

    return this.finalizePaymentFromGateway(input.razorpayOrderId, input.razorpayPaymentId);
  }

  public async cancelCheckoutOrder(
    passengerProfileId: string,
    orderId: string,
    reason = "Checkout cancelled by passenger before payment completion.",
  ): Promise<{ payment: PassengerPaymentDto; bookingConfirmed: boolean }> {
    const stored = await this.repository.findPaymentByRazorpayOrderId(orderId);
    if (!stored || stored.passengerProfileId !== passengerProfileId) {
      throw new AppError("Payment order not found.", 404, "PAYMENT_NOT_FOUND");
    }
    if (stored.dto.status !== "CREATED") {
      return { payment: stored.dto, bookingConfirmed: false };
    }

    // Before cancelling, verify with gateway whether a payment was already captured for this order
    // (skip gateway lookup for stale orders from a different provider mode such as mock).
    if (stored.dto.providerMode === this.gateway.mode) {
      try {
        const gwPayments = await this.gateway.fetchOrderPayments(orderId);
        const captured = gwPayments.find((p) => p.status === "captured");
        if (captured) {
          return this.finalizePaymentFromGateway(orderId, captured.paymentId);
        }
        const authorized = gwPayments.find((p) => p.status === "authorized");
        if (authorized) {
          const updated = await this.repository.markPaymentAuthorized(
            stored.dto.id,
            authorized.paymentId,
            authorized.method,
            authorized.methodHint,
          );
          return { payment: updated, bookingConfirmed: false };
        }
      } catch {
        // Safe fallback: if gateway check fails during dismiss, mark only uncaptured CREATED order cancelled.
      }
    }

    const cancelled = await this.repository.markPaymentCancelled(stored.dto.id, reason);
    return { payment: cancelled, bookingConfirmed: false };
  }

  public async syncPaymentStatus(
    user: AuthUserDto,
    passengerProfileId: string | null,
    paymentId: string,
    hintRazorpayPaymentId?: string,
  ): Promise<{ payment: PassengerPaymentDto; bookingConfirmed: boolean }> {
    const stored = await this.repository.findPaymentById(paymentId);
    if (!stored) {
      throw new AppError("Payment not found.", 404, "PAYMENT_NOT_FOUND");
    }
    if (user.role !== "ADMIN" && stored.passengerProfileId !== passengerProfileId) {
      throw new AppError("You do not have permission to access this payment.", 403, "FORBIDDEN");
    }
    if (
      stored.dto.status === "CAPTURED" ||
      stored.dto.status === "PARTIALLY_REFUNDED" ||
      stored.dto.status === "REFUNDED"
    ) {
      return { payment: stored.dto, bookingConfirmed: false };
    }
    if (this.gateway.mode !== "mock" && stored.dto.providerMode !== this.gateway.mode) {
      throw new AppError(
        "This payment order was created in a different payment mode. Please initiate a new payment.",
        409,
        "PAYMENT_MODE_MISMATCH",
      );
    }

    const targetPaymentId = hintRazorpayPaymentId ?? stored.dto.razorpayPaymentId;
    let chosenGatewayPayment = null;

    if (targetPaymentId) {
      chosenGatewayPayment = await this.gateway.fetchPayment(targetPaymentId);
    } else {
      const orderPayments = await this.gateway.fetchOrderPayments(stored.dto.razorpayOrderId);
      chosenGatewayPayment =
        orderPayments.find((p) => p.status === "captured") ??
        orderPayments.find((p) => p.status === "authorized") ??
        orderPayments.find((p) => p.status === "failed") ??
        null;
    }

    if (!chosenGatewayPayment) {
      return { payment: stored.dto, bookingConfirmed: false };
    }
    if (
      chosenGatewayPayment.orderId !== stored.dto.razorpayOrderId ||
      chosenGatewayPayment.amountPaise !== stored.dto.amountPaise ||
      chosenGatewayPayment.currency.toUpperCase() !== "INR"
    ) {
      throw new AppError(
        "Gateway payment details do not match server-calculated order.",
        400,
        "PAYMENT_AMOUNT_MISMATCH",
      );
    }

    if (chosenGatewayPayment.status === "failed") {
      const failed = await this.repository.markPaymentFailed(
        stored.dto.id,
        chosenGatewayPayment.errorCode,
        chosenGatewayPayment.errorDescription ?? "Payment failed at gateway.",
        chosenGatewayPayment.paymentId,
      );
      return { payment: failed, bookingConfirmed: false };
    }

    return this.finalizePaymentFromGateway(
      stored.dto.razorpayOrderId,
      chosenGatewayPayment.paymentId,
    );
  }

  public async handleWebhook(params: {
    rawBody: Buffer;
    signatureHeader: string | undefined;
    eventIdHeader: string | undefined;
  }): Promise<{ received: true; duplicate?: true; eventType: string }> {
    if (!this.config.webhookSecret) {
      throw new AppError(
        "Razorpay webhook secret is not configured.",
        503,
        "WEBHOOK_NOT_CONFIGURED",
      );
    }
    if (!params.signatureHeader) {
      throw new AppError("Missing Razorpay webhook signature header.", 401, "INVALID_WEBHOOK_SIGNATURE");
    }
    if (
      !verifyRazorpayWebhookSignature(
        params.rawBody,
        params.signatureHeader,
        this.config.webhookSecret,
      )
    ) {
      throw new AppError("Invalid Razorpay webhook signature.", 401, "INVALID_WEBHOOK_SIGNATURE");
    }

    let payload: {
      event?: string;
      created_at?: number;
      payload?: {
        payment?: {
          entity?: {
            id?: string;
            order_id?: string;
            error_code?: string;
            error_description?: string;
          };
        };
        refund?: {
          entity?: {
            id?: string;
            payment_id?: string;
            status?: string;
            error_description?: string;
          };
        };
        transfer?: {
          entity?: {
            id?: string;
            status?: string;
            failure_reason?: string;
          };
        };
      };
    };
    try {
      payload = JSON.parse(params.rawBody.toString("utf8"));
    } catch {
      throw new AppError("Malformed webhook JSON payload.", 400, "VALIDATION_ERROR");
    }

    // Replay protection: reject events older than configured tolerance window
    if (typeof payload.created_at === "number") {
      const ageSeconds = Math.abs(Math.floor(this.nowFn().getTime() / 1000) - payload.created_at);
      if (ageSeconds > this.config.webhookReplayToleranceSeconds) {
        throw new AppError(
          "Webhook event timestamp is outside the allowed replay window.",
          400,
          "STALE_WEBHOOK_EVENT",
        );
      }
    }

    const eventType = payload.event ?? "unknown";
    const payloadHash = crypto.createHash("sha256").update(params.rawBody).digest("hex");
    const eventId = params.eventIdHeader?.trim() || payloadHash;

    const { inserted } = await this.repository.recordWebhookEventOnce(
      eventId,
      eventType,
      payloadHash,
      this.gateway.mode,
    );
    if (!inserted) {
      return { received: true, duplicate: true, eventType };
    }

    const now = this.nowFn();
    if (eventType === "payment.captured") {
      const entity = payload.payload?.payment?.entity;
      if (entity?.order_id && entity?.id) {
        await this.finalizePaymentFromGateway(entity.order_id, entity.id).catch(() => null);
      }
    } else if (eventType === "payment.failed") {
      const entity = payload.payload?.payment?.entity;
      if (entity?.order_id) {
        const stored = await this.repository.findPaymentByRazorpayOrderId(entity.order_id);
        if (stored) {
          await this.repository.markPaymentFailed(
            stored.dto.id,
            entity.error_code ?? null,
            entity.error_description ?? "Payment failed at Razorpay gateway.",
            entity.id ?? null,
          );
        }
      }
    } else if (eventType === "refund.processed") {
      const entity = payload.payload?.refund?.entity;
      if (entity?.id) {
        await this.repository.updateRefundByRazorpayRefundId(entity.id, "PROCESSED", null, now);
      }
    } else if (eventType === "refund.failed") {
      const entity = payload.payload?.refund?.entity;
      if (entity?.id) {
        await this.repository.updateRefundByRazorpayRefundId(
          entity.id,
          "FAILED",
          entity.error_description ?? "Refund failed at gateway.",
          null,
        );
      }
    } else if (eventType === "transfer.processed") {
      const entity = payload.payload?.transfer?.entity;
      if (entity?.id) {
        await this.repository.updateSettlementByTransferId(entity.id, "SETTLED", null, now);
      }
    } else if (eventType === "transfer.failed") {
      const entity = payload.payload?.transfer?.entity;
      if (entity?.id) {
        await this.repository.updateSettlementByTransferId(
          entity.id,
          "FAILED",
          entity.failure_reason ?? "Route transfer failed.",
          null,
        );
      }
    }

    return { received: true, eventType };
  }

  public async initiateRefund(params: {
    paymentId: string;
    initiatedByUserId: string | null;
    amountPaise?: number;
    cancellationFeePaise?: number;
    reason: string;
    idempotencyKey: string;
    suppressGatewayThrow?: boolean;
  }): Promise<PaymentRefundDto> {
    const inflight = this.inFlightRefunds.get(params.idempotencyKey);
    if (inflight) {
      return inflight;
    }

    const run = this.executeRefund(params).finally(() => {
      this.inFlightRefunds.delete(params.idempotencyKey);
    });
    this.inFlightRefunds.set(params.idempotencyKey, run);
    return run;
  }

  private async executeRefund(params: {
    paymentId: string;
    initiatedByUserId: string | null;
    amountPaise?: number;
    cancellationFeePaise?: number;
    reason: string;
    idempotencyKey: string;
    suppressGatewayThrow?: boolean;
  }): Promise<PaymentRefundDto> {
    // Check idempotency key BEFORE calling gateway so duplicate/retried requests never double-refund.
    const existingRefund = await this.repository.findRefundByIdempotencyKey(params.idempotencyKey);
    if (
      existingRefund &&
      (existingRefund.status === "INITIATED" || existingRefund.status === "PROCESSED")
    ) {
      return existingRefund;
    }

    const stored = await this.repository.findPaymentById(params.paymentId);
    if (!stored) {
      throw new AppError("Payment not found.", 404, "PAYMENT_NOT_FOUND");
    }
    const p = stored.dto;
    if (p.status !== "CAPTURED" && p.status !== "PARTIALLY_REFUNDED") {
      throw new AppError(
        `Only CAPTURED or PARTIALLY_REFUNDED payments can be refunded (current: ${p.status}).`,
        409,
        "REFUND_NOT_ELIGIBLE",
      );
    }
    if (!p.razorpayPaymentId) {
      throw new AppError("Missing gateway payment reference for refund.", 409, "REFUND_NOT_ELIGIBLE");
    }

    const remainingRefundable = p.amountPaise - p.refundedAmountPaise;
    const requestedAmount = params.amountPaise ?? remainingRefundable;
    if (requestedAmount <= 0 || requestedAmount > remainingRefundable) {
      throw new AppError(
        `Refund amount must be between 1 and ${remainingRefundable} paise.`,
        400,
        "INVALID_REFUND_AMOUNT",
      );
    }

    try {
      const gwRefund = await this.gateway.createRefund({
        paymentId: p.razorpayPaymentId,
        amountPaise: requestedAmount,
        notes: {
          rideBookingId: p.rideBookingId,
          paymentId: p.id,
          reason: params.reason.slice(0, 120),
        },
        idempotencyKey: params.idempotencyKey,
      });

      const refundStatus =
        gwRefund.status === "processed"
          ? "PROCESSED"
          : gwRefund.status === "failed"
            ? "FAILED"
            : "INITIATED";

      return this.repository.createOrUpdateRefundRecord({
        paymentId: p.id,
        rideBookingId: p.rideBookingId,
        initiatedByUserId: params.initiatedByUserId,
        providerMode: this.gateway.mode,
        status: refundStatus,
        amountPaise: gwRefund.amountPaise,
        cancellationFeePaise: params.cancellationFeePaise ?? 0,
        reason: params.reason,
        idempotencyKey: params.idempotencyKey,
        razorpayRefundId: gwRefund.refundId,
        failureReason: null,
        processedAt: refundStatus === "PROCESSED" ? this.nowFn() : null,
      });
    } catch (error) {
      const failureReason =
        error instanceof Error ? error.message : "Razorpay refund failed at gateway.";
      const failedRecord = await this.repository.createOrUpdateRefundRecord({
        paymentId: p.id,
        rideBookingId: p.rideBookingId,
        initiatedByUserId: params.initiatedByUserId,
        providerMode: this.gateway.mode,
        status: "FAILED",
        amountPaise: requestedAmount,
        cancellationFeePaise: params.cancellationFeePaise ?? 0,
        reason: params.reason,
        idempotencyKey: params.idempotencyKey,
        razorpayRefundId: null,
        failureReason,
        processedAt: null,
      });
      if (params.suppressGatewayThrow) return failedRecord;
      throw error;
    }
  }

  public async cancelBookingAndRefund(params: {
    userId: string;
    passengerProfileId: string;
    bookingId: string;
    bookingsService: RideBookingsService;
    reason?: string;
    waiveCancellationFee?: boolean;
  }): Promise<{
    booking: RideBookingDto;
    refunds: PaymentRefundDto[];
    coPassengerRefundsInitiated: number;
  }> {
    const preContext = await this.repository.getBookingPaymentContext(params.bookingId);
    if (!preContext) {
      throw new AppError("Ride booking not found.", 404, "BOOKING_NOT_FOUND");
    }
    const cancellerMember = preContext.members.find(
      (m) => m.passengerProfileId === params.passengerProfileId,
    );
    if (!cancellerMember) {
      throw new AppError("You are not a member of this booking.", 403, "FORBIDDEN");
    }
    if (!ACTIVE_RIDE_MEMBER_STATUSES.includes(cancellerMember.status)) {
      throw new AppError(
        `Reservation is already ${cancellerMember.status}.`,
        409,
        "MEMBER_NOT_ACTIVE",
      );
    }

    // Validate refund eligibility BEFORE cancelling the booking state
    const capturedBefore = await this.repository.listCapturedPaymentsForBooking(params.bookingId);
    const cancellerPayment = capturedBefore.find((p) => p.bookingMemberId === cancellerMember.id);
    const cancellerRefundCalc = cancellerPayment
      ? params.waiveCancellationFee
        ? {
            refundAmountPaise: Math.max(
              0,
              cancellerPayment.amountPaise - cancellerPayment.refundedAmountPaise,
            ),
            cancellationFeePaise: 0,
          }
        : calculateCancellationRefundPaise(
            cancellerPayment.amountPaise - cancellerPayment.refundedAmountPaise,
            preContext.status,
            "PASSENGER",
          )
      : null;

    const updatedBooking = await params.bookingsService.cancelBookingMember({
      bookingId: params.bookingId,
      passengerProfileId: params.passengerProfileId,
    });

    // Enforce strict passenger isolation: return ONLY the requesting passenger's own refund(s).
    const ownRefunds: PaymentRefundDto[] = [];
    let coPassengerRefundsInitiated = 0;
    const reasonText = params.reason ?? "Passenger cancelled shared booking.";

    if (cancellerPayment && cancellerRefundCalc && cancellerRefundCalc.refundAmountPaise > 0) {
      ownRefunds.push(
        await this.initiateRefund({
          paymentId: cancellerPayment.id,
          initiatedByUserId: params.userId,
          amountPaise: cancellerRefundCalc.refundAmountPaise,
          cancellationFeePaise: cancellerRefundCalc.cancellationFeePaise,
          reason: reasonText,
          idempotencyKey: `cancel_${cancellerPayment.id}_${preContext.status}`,
          suppressGatewayThrow: true,
        }),
      );
    }

    // If booking collapsed (< 2 active members -> CANCELLED), auto-refund co-passengers 100%
    if (updatedBooking.status === "CANCELLED") {
      for (const coPayment of capturedBefore) {
        if (coPayment.id === cancellerPayment?.id) continue;
        const net = coPayment.amountPaise - coPayment.refundedAmountPaise;
        if (net <= 0) continue;
        await this.initiateRefund({
          paymentId: coPayment.id,
          initiatedByUserId: null,
          amountPaise: net,
          cancellationFeePaise: 0,
          reason: "Automatic full refund: shared ride cancelled due to insufficient passengers.",
          idempotencyKey: `collapse_${coPayment.id}`,
          suppressGatewayThrow: true,
        });
        coPassengerRefundsInitiated += 1;
      }
    }

    if (this.notificationHooks?.notificationsService && this.notificationHooks.safetyService) {
      const notificationsService = this.notificationHooks.notificationsService;
      void this.notificationHooks.safetyService
        .getParticipantUserIds(params.bookingId)
        .then((userIds) =>
          notificationsService.notifyUsers({
            userIds,
            rideBookingId: params.bookingId,
            eventType: "RIDE_CANCELLED",
            title:
              updatedBooking.status === "CANCELLED"
                ? "Shared ride cancelled"
                : "Booking updated after cancellation",
            body:
              ownRefunds.length > 0 || coPassengerRefundsInitiated > 0
                ? "Your booking cancellation has been processed and eligible refund initiated."
                : "Your booking cancellation has been processed.",
            dedupeKey: `booking_cancel_refund:${params.bookingId}:${params.userId}`,
            url: "/passenger",
          }),
        )
        .catch(() => undefined);
    }

    return { booking: updatedBooking, refunds: ownRefunds, coPassengerRefundsInitiated };
  }

  public async expirePaymentTimeouts(): Promise<{
    expiredCapturedPayments: number;
    refunds: PaymentRefundDto[];
  }> {
    const expiredCaptured = await this.repository.expireTimedOutPaymentsAndBookings(this.nowFn());
    const refunds: PaymentRefundDto[] = [];
    for (const p of expiredCaptured) {
      const remaining = p.amountPaise - p.refundedAmountPaise;
      if (remaining <= 0) continue;
      refunds.push(
        await this.initiateRefund({
          paymentId: p.id,
          initiatedByUserId: null,
          amountPaise: remaining,
          cancellationFeePaise: 0,
          reason: "GROUP_PAYMENT_TIMEOUT: automatic full refund for expired partial group payment.",
          idempotencyKey: `timeout_${p.id}`,
          suppressGatewayThrow: true,
        }),
      );
    }
    return { expiredCapturedPayments: expiredCaptured.length, refunds };
  }

  public async settleDriverAssignment(assignmentId: string): Promise<DriverSettlementDto> {
    const ctx = await this.repository.getDriverAssignmentForSettlement(assignmentId);
    if (!ctx) {
      throw new AppError("Driver assignment not found.", 404, "ASSIGNMENT_NOT_FOUND");
    }
    if (ctx.assignmentStatus !== "COMPLETED" || ctx.bookingStatus !== "COMPLETED") {
      throw new AppError(
        "Driver payouts are deferred until the ride assignment is COMPLETED.",
        409,
        "SETTLEMENT_NOT_ELIGIBLE",
      );
    }
    if (ctx.existingSettlement?.status === "SETTLED") {
      throw new AppError("Driver payout has already been settled.", 409, "ALREADY_SETTLED");
    }
    if (ctx.netCapturedPaise < ctx.quotedGroupFarePaise) {
      throw new AppError(
        "Cannot settle driver payout: net captured passenger payments do not cover quoted group fare.",
        409,
        "PAYMENT_RECONCILIATION_MISMATCH",
      );
    }

    let deferralReason: string | null = null;
    if (!this.config.routeEnabled) {
      deferralReason =
        "Razorpay Route linked-account transfers are disabled until merchant Route approval is enabled.";
    } else if (!ctx.driverRazorpayAccountId || !ctx.driverRazorpayAccountApproved) {
      deferralReason = "Driver Razorpay Route linked account is missing or pending approval.";
    } else if (this.gateway.mode === "mock" && !this.config.allowMockRouteSettlement) {
      deferralReason =
        "Settlement deferred in mock mode; configure Razorpay sandbox/live credentials for Route transfers.";
    } else if (!ctx.sourceRazorpayPaymentId) {
      deferralReason = "No captured gateway payment reference available for Route transfer.";
    }

    if (deferralReason) {
      return this.repository.upsertDriverSettlement({
        driverAssignmentId: ctx.assignmentId,
        rideBookingId: ctx.rideBookingId,
        driverProfileId: ctx.driverProfileId,
        providerMode: this.gateway.mode,
        status: "DEFERRED",
        grossBookingFarePaise: ctx.quotedGroupFarePaise,
        platformCommissionPaise: ctx.platformCommissionPaise,
        driverPayoutPaise: ctx.driverPayoutPaise,
        linkedAccountId: ctx.driverRazorpayAccountId,
        razorpayTransferId: null,
        deferralReason,
        failureReason: null,
        settledAt: null,
      });
    }

    try {
      const transfer = await this.gateway.createRouteTransfer({
        paymentId: ctx.sourceRazorpayPaymentId!,
        linkedAccountId: ctx.driverRazorpayAccountId!,
        amountPaise: ctx.driverPayoutPaise,
        notes: {
          driverAssignmentId: ctx.assignmentId,
          rideBookingId: ctx.rideBookingId,
        },
        idempotencyKey: `settle_${ctx.assignmentId}`,
      });

      const status =
        transfer.status === "processed"
          ? "SETTLED"
          : transfer.status === "failed"
            ? "FAILED"
            : "PROCESSING";

      return this.repository.upsertDriverSettlement({
        driverAssignmentId: ctx.assignmentId,
        rideBookingId: ctx.rideBookingId,
        driverProfileId: ctx.driverProfileId,
        providerMode: this.gateway.mode,
        status,
        grossBookingFarePaise: ctx.quotedGroupFarePaise,
        platformCommissionPaise: ctx.platformCommissionPaise,
        driverPayoutPaise: ctx.driverPayoutPaise,
        linkedAccountId: ctx.driverRazorpayAccountId,
        razorpayTransferId: transfer.transferId,
        deferralReason: null,
        failureReason: status === "FAILED" ? "Route transfer failed at gateway." : null,
        settledAt: status === "SETTLED" ? this.nowFn() : null,
      });
    } catch (error) {
      const msg = error instanceof Error ? error.message : "Route transfer failed at gateway.";
      return this.repository.upsertDriverSettlement({
        driverAssignmentId: ctx.assignmentId,
        rideBookingId: ctx.rideBookingId,
        driverProfileId: ctx.driverProfileId,
        providerMode: this.gateway.mode,
        status: "FAILED",
        grossBookingFarePaise: ctx.quotedGroupFarePaise,
        platformCommissionPaise: ctx.platformCommissionPaise,
        driverPayoutPaise: ctx.driverPayoutPaise,
        linkedAccountId: ctx.driverRazorpayAccountId,
        razorpayTransferId: null,
        deferralReason: null,
        failureReason: msg,
        settledAt: null,
      });
    }
  }

  public async assertBookingPaidForConfirm(bookingId: string): Promise<void> {
    const fullyPaid = await this.repository.isBookingFullyPaid(bookingId);
    if (!fullyPaid) {
      throw new AppError(
        "All active passengers must complete verified payment before confirming the ride.",
        402,
        "PAYMENT_REQUIRED",
      );
    }
  }

  public async getPassengerPayments(passengerProfileId: string): Promise<PassengerPaymentDto[]> {
    return this.repository.listPaymentsForPassenger(passengerProfileId);
  }

  public async getPaymentReceipt(
    user: AuthUserDto,
    passengerProfileId: string | null,
    paymentId: string,
  ): Promise<PaymentReceiptDto> {
    const stored = await this.repository.findPaymentById(paymentId);
    if (!stored) {
      throw new AppError("Payment not found.", 404, "PAYMENT_NOT_FOUND");
    }
    if (user.role !== "ADMIN" && stored.passengerProfileId !== passengerProfileId) {
      throw new AppError("You do not have permission to view this receipt.", 403, "FORBIDDEN");
    }
    if (!stored.receiptSnapshot) {
      throw new AppError(
        "Receipt is only available after payment is captured.",
        409,
        "RECEIPT_UNAVAILABLE",
      );
    }

    const refunded = stored.dto.refundedAmountPaise;
    return {
      ...stored.receiptSnapshot,
      paymentStatus: stored.dto.status,
      fareBreakdown: {
        ...stored.receiptSnapshot.fareBreakdown,
        refundedPaise: refunded,
        netPaidPaise: Math.max(0, stored.dto.amountPaise - refunded),
      },
    };
  }

  public async updateDriverRouteAccount(
    driverProfileId: string,
    razorpayAccountId: string,
    approved: boolean,
  ): Promise<void> {
    await this.repository.updateDriverRouteAccount(driverProfileId, razorpayAccountId, approved);
  }

  public async getAdminReconciliation(): Promise<AdminPaymentReconciliationDto> {
    return this.repository.getAdminReconciliationSnapshot(
      this.gateway.mode,
      this.config.routeEnabled,
    );
  }
}
