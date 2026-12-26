import crypto from "node:crypto";
import {
  ACTIVE_RIDE_MEMBER_STATUSES,
  VEHICLE_SPECS,
  type AdminPaymentReconciliationDto,
  type AdminReconciliationDiscrepancyDto,
  type DriverPayoutStatus,
  type DriverSettlementDto,
  type PassengerPaymentDto,
  type PaymentProviderMode,
  type PaymentReceiptDto,
  type PaymentRefundDto,
  type PaymentStatus,
  type RefundStatus,
  type RideBookingStatus,
  type RideMemberStatus,
  type SettlementStatus,
  type VehicleCategory,
} from "@aeropool/shared";
import type { PrismaClient } from "@prisma/client";
import { AppError } from "../../shared/errors/app-error.js";
import type { InMemoryAuthRepository } from "../auth/auth.repository.js";
import type { InMemoryDriverDispatchRepository } from "../driver/dispatch.repository.js";
import type { InMemoryRideBookingsRepository } from "../rides/bookings.repository.js";
import type { InMemoryTripsRepository } from "../trips/trips.repository.js";

function isUniqueConstraintError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: string }).code === "P2002"
  );
}

export interface BookingMemberPaymentContext {
  id: string;
  passengerProfileId: string;
  tripRequestId: string;
  status: RideMemberStatus;
  acceptedQuoteVersion: number | null;
  baseAndPickupSharePaise: number;
  sharedSegmentsPaise: number;
  exclusiveDetourPaise: number;
  tollSharePaise: number;
  totalFarePaise: number;
  soloFarePaise: number;
  savingsPaise: number;
  passengerName: string | null;
  passengerEmail: string | null;
  passengerPhone: string | null;
}

export interface BookingPaymentContext {
  id: string;
  status: RideBookingStatus;
  pickupTerminal: "T1" | "T2";
  vehicleCategory: VehicleCategory;
  vehicleLabel: string;
  quoteVersion: number;
  reservationExpiresAt: Date;
  quotedGroupFarePaise: number;
  platformCommissionPaise: number;
  driverPayoutPaise: number;
  members: BookingMemberPaymentContext[];
}

export interface StoredPaymentWithReceipt {
  dto: PassengerPaymentDto;
  passengerProfileId: string;
  receiptSnapshot: PaymentReceiptDto | null;
}

export interface DriverSettlementContext {
  assignmentId: string;
  assignmentStatus: string;
  rideBookingId: string;
  bookingStatus: RideBookingStatus;
  driverProfileId: string;
  quotedGroupFarePaise: number;
  platformCommissionPaise: number;
  driverPayoutPaise: number;
  driverRazorpayAccountId: string | null;
  driverRazorpayAccountApproved: boolean;
  netCapturedPaise: number;
  sourceRazorpayPaymentId: string | null;
  existingSettlement: DriverSettlementDto | null;
}

export interface CreatePassengerPaymentInput {
  rideBookingId: string;
  bookingMemberId: string;
  passengerProfileId: string;
  quoteVersion: number;
  providerMode: PaymentProviderMode;
  amountPaise: number;
  platformCommissionPaise: number;
  driverPayoutSharePaise: number;
  razorpayOrderId: string;
  expiresAt: Date;
}

export interface CapturePaymentInput {
  paymentId: string;
  razorpayPaymentId: string;
  paymentMethod: string | null;
  paymentMethodHint: string | null;
  receiptNumber: string;
  receiptSnapshot: PaymentReceiptDto;
  now: Date;
}

export interface UpsertRefundInput {
  paymentId: string;
  rideBookingId: string;
  initiatedByUserId: string | null;
  providerMode: PaymentProviderMode;
  status: RefundStatus;
  amountPaise: number;
  cancellationFeePaise: number;
  reason: string;
  idempotencyKey: string;
  razorpayRefundId: string | null;
  failureReason: string | null;
  processedAt: Date | null;
}

export interface UpsertSettlementInput {
  driverAssignmentId: string;
  rideBookingId: string;
  driverProfileId: string;
  providerMode: PaymentProviderMode;
  status: SettlementStatus;
  grossBookingFarePaise: number;
  platformCommissionPaise: number;
  driverPayoutPaise: number;
  linkedAccountId: string | null;
  razorpayTransferId: string | null;
  deferralReason: string | null;
  failureReason: string | null;
  settledAt: Date | null;
}

export interface PaymentsRepository {
  getBookingPaymentContext(bookingId: string): Promise<BookingPaymentContext | null>;
  findActiveOrderForMember(
    bookingMemberId: string,
    quoteVersion: number,
    now: Date,
    providerMode?: PaymentProviderMode,
  ): Promise<PassengerPaymentDto | null>;
  createPassengerPayment(input: CreatePassengerPaymentInput): Promise<PassengerPaymentDto>;
  findPaymentById(paymentId: string): Promise<StoredPaymentWithReceipt | null>;
  findPaymentByRazorpayOrderId(orderId: string): Promise<StoredPaymentWithReceipt | null>;
  findPaymentByRazorpayPaymentId(razorpayPaymentId: string): Promise<StoredPaymentWithReceipt | null>;
  listPaymentsForPassenger(passengerProfileId: string): Promise<PassengerPaymentDto[]>;
  listCapturedPaymentsForBooking(bookingId: string): Promise<PassengerPaymentDto[]>;
  markPaymentAuthorized(
    paymentId: string,
    razorpayPaymentId: string,
    paymentMethod: string | null,
    paymentMethodHint: string | null,
  ): Promise<PassengerPaymentDto>;
  markPaymentFailed(
    paymentId: string,
    failureCode: string | null,
    failureReason: string | null,
    razorpayPaymentId?: string | null,
  ): Promise<PassengerPaymentDto>;
  markPaymentCancelled(paymentId: string, reason: string): Promise<PassengerPaymentDto>;
  markPaymentCapturedAndMaybeConfirmBooking(
    input: CapturePaymentInput,
  ): Promise<{ payment: PassengerPaymentDto; bookingConfirmed: boolean }>;
  isBookingFullyPaid(bookingId: string): Promise<boolean>;
  expireTimedOutPaymentsAndBookings(now: Date): Promise<PassengerPaymentDto[]>;
  findRefundByIdempotencyKey(idempotencyKey: string): Promise<PaymentRefundDto | null>;
  createOrUpdateRefundRecord(input: UpsertRefundInput): Promise<PaymentRefundDto>;
  findRefundByRazorpayRefundId(razorpayRefundId: string): Promise<PaymentRefundDto | null>;
  updateRefundByRazorpayRefundId(
    razorpayRefundId: string,
    status: RefundStatus,
    failureReason: string | null,
    processedAt: Date | null,
  ): Promise<PaymentRefundDto | null>;
  recordWebhookEventOnce(
    eventId: string,
    eventType: string,
    payloadHash: string,
    providerMode: PaymentProviderMode,
  ): Promise<{ inserted: boolean }>;
  getDriverAssignmentForSettlement(assignmentId: string): Promise<DriverSettlementContext | null>;
  upsertDriverSettlement(input: UpsertSettlementInput): Promise<DriverSettlementDto>;
  updateSettlementByTransferId(
    transferId: string,
    status: SettlementStatus,
    failureReason: string | null,
    settledAt: Date | null,
  ): Promise<DriverSettlementDto | null>;
  updateDriverRouteAccount(
    driverProfileId: string,
    razorpayAccountId: string,
    approved: boolean,
  ): Promise<void>;
  getAdminReconciliationSnapshot(
    providerMode: PaymentProviderMode,
    routeEnabled: boolean,
  ): Promise<AdminPaymentReconciliationDto>;
}

const CAPTURED_LIKE_STATUSES: ReadonlySet<string> = new Set([
  "CAPTURED",
  "PARTIALLY_REFUNDED",
  "REFUNDED",
]);

function mapRefundDto(row: {
  id: string;
  paymentId: string;
  rideBookingId: string;
  providerMode: string;
  status: string;
  amountPaise: number;
  cancellationFeePaise: number;
  reason: string;
  razorpayRefundId: string | null;
  failureReason: string | null;
  processedAt: Date | null;
  createdAt: Date;
}): PaymentRefundDto {
  return {
    id: row.id,
    paymentId: row.paymentId,
    rideBookingId: row.rideBookingId,
    providerMode: row.providerMode as PaymentProviderMode,
    status: row.status as RefundStatus,
    amountPaise: row.amountPaise,
    cancellationFeePaise: row.cancellationFeePaise,
    reason: row.reason,
    razorpayRefundId: row.razorpayRefundId,
    failureReason: row.failureReason,
    processedAt: row.processedAt ? row.processedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
  };
}

function mapPaymentDto(row: {
  id: string;
  rideBookingId: string;
  bookingMemberId: string;
  quoteVersion: number;
  providerMode: string;
  status: string;
  currency: string;
  amountPaise: number;
  platformCommissionPaise: number;
  driverPayoutSharePaise: number;
  refundedAmountPaise: number;
  razorpayOrderId: string;
  razorpayPaymentId: string | null;
  paymentMethod: string | null;
  paymentMethodHint: string | null;
  receiptNumber: string | null;
  failureCode: string | null;
  failureReason: string | null;
  expiresAt: Date;
  capturedAt: Date | null;
  createdAt: Date;
  refunds?: Array<Parameters<typeof mapRefundDto>[0]>;
}): PassengerPaymentDto {
  return {
    id: row.id,
    rideBookingId: row.rideBookingId,
    bookingMemberId: row.bookingMemberId,
    quoteVersion: row.quoteVersion,
    providerMode: row.providerMode as PaymentProviderMode,
    status: row.status as PaymentStatus,
    currency: "INR",
    amountPaise: row.amountPaise,
    platformCommissionPaise: row.platformCommissionPaise,
    driverPayoutSharePaise: row.driverPayoutSharePaise,
    refundedAmountPaise: row.refundedAmountPaise,
    razorpayOrderId: row.razorpayOrderId,
    razorpayPaymentId: row.razorpayPaymentId,
    paymentMethod: row.paymentMethod,
    paymentMethodHint: row.paymentMethodHint,
    receiptNumber: row.receiptNumber,
    failureCode: row.failureCode,
    failureReason: row.failureReason,
    expiresAt: row.expiresAt.toISOString(),
    capturedAt: row.capturedAt ? row.capturedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    refunds: (row.refunds ?? []).map(mapRefundDto),
  };
}

function mapSettlementDto(row: {
  id: string;
  driverAssignmentId: string;
  rideBookingId: string;
  driverProfileId: string;
  providerMode: string;
  status: string;
  grossBookingFarePaise: number;
  platformCommissionPaise: number;
  driverPayoutPaise: number;
  linkedAccountId: string | null;
  razorpayTransferId: string | null;
  deferralReason: string | null;
  failureReason: string | null;
  settledAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}): DriverSettlementDto {
  return {
    id: row.id,
    driverAssignmentId: row.driverAssignmentId,
    rideBookingId: row.rideBookingId,
    driverProfileId: row.driverProfileId,
    providerMode: row.providerMode as PaymentProviderMode,
    status: row.status as SettlementStatus,
    grossBookingFarePaise: row.grossBookingFarePaise,
    platformCommissionPaise: row.platformCommissionPaise,
    driverPayoutPaise: row.driverPayoutPaise,
    linkedAccountId: row.linkedAccountId,
    razorpayTransferId: row.razorpayTransferId,
    deferralReason: row.deferralReason,
    failureReason: row.failureReason,
    settledAt: row.settledAt ? row.settledAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function settlementToAssignmentPayoutStatus(status: SettlementStatus): DriverPayoutStatus {
  if (status === "SETTLED") return "SETTLED";
  if (status === "CANCELLED") return "CANCELLED";
  return "SCHEDULED";
}

function buildReconciliationResponse(params: {
  providerMode: PaymentProviderMode;
  routeEnabled: boolean;
  payments: PassengerPaymentDto[];
  refunds: PaymentRefundDto[];
  settlements: DriverSettlementDto[];
  bookingTotals: Array<{ id: string; status: string; quotedGroupFarePaise: number; platformCommissionPaise: number; driverPayoutPaise: number }>;
}): AdminPaymentReconciliationDto {
  let totalGrossCapturedPaise = 0;
  let totalPlatformCommissionPaise = 0;
  let totalDriverEarningsPaise = 0;
  let totalRefundedPaise = 0;
  let capturedPaymentCount = 0;
  let failedPaymentCount = 0;
  let refundedCount = 0;

  for (const p of params.payments) {
    if (CAPTURED_LIKE_STATUSES.has(p.status)) {
      totalGrossCapturedPaise += p.amountPaise;
      totalPlatformCommissionPaise += p.platformCommissionPaise;
      totalDriverEarningsPaise += p.driverPayoutSharePaise;
      totalRefundedPaise += p.refundedAmountPaise;
      capturedPaymentCount += 1;
    }
    if (p.status === "FAILED") failedPaymentCount += 1;
    if (p.status === "PARTIALLY_REFUNDED" || p.status === "REFUNDED") refundedCount += 1;
  }

  let totalSettledDriverPayoutsPaise = 0;
  let pendingDeferredPayoutsPaise = 0;
  let failedSettlementCount = 0;

  for (const s of params.settlements) {
    if (s.status === "SETTLED") totalSettledDriverPayoutsPaise += s.driverPayoutPaise;
    if (s.status === "PENDING" || s.status === "DEFERRED" || s.status === "PROCESSING") {
      pendingDeferredPayoutsPaise += s.driverPayoutPaise;
    }
    if (s.status === "FAILED") failedSettlementCount += 1;
  }

  const discrepancies: AdminReconciliationDiscrepancyDto[] = [];
  for (const p of params.payments) {
    if (p.platformCommissionPaise + p.driverPayoutSharePaise !== p.amountPaise) {
      discrepancies.push({
        code: "PAYMENT_SPLIT_MISMATCH",
        severity: "ERROR",
        bookingId: p.rideBookingId,
        paymentId: p.id,
        message: "Commission plus driver share does not equal payment amount.",
      });
    }
    if (p.refundedAmountPaise > p.amountPaise) {
      discrepancies.push({
        code: "OVER_REFUNDED_PAYMENT",
        severity: "ERROR",
        bookingId: p.rideBookingId,
        paymentId: p.id,
        message: "Refunded amount exceeds captured payment amount.",
      });
    }
  }
  for (const b of params.bookingTotals) {
    if (b.platformCommissionPaise + b.driverPayoutPaise !== b.quotedGroupFarePaise) {
      discrepancies.push({
        code: "BOOKING_SPLIT_MISMATCH",
        severity: "ERROR",
        bookingId: b.id,
        paymentId: null,
        message: "Booking commission plus driver payout does not equal quoted group fare.",
      });
    }
  }
  for (const r of params.refunds) {
    if (r.status === "FAILED") {
      discrepancies.push({
        code: "FAILED_REFUND",
        severity: "WARN",
        bookingId: r.rideBookingId,
        paymentId: r.paymentId,
        message: r.failureReason ?? "Refund failed at gateway and requires retry.",
      });
    }
  }
  for (const s of params.settlements) {
    if (s.status === "FAILED") {
      discrepancies.push({
        code: "FAILED_SETTLEMENT",
        severity: "WARN",
        bookingId: s.rideBookingId,
        paymentId: null,
        message: s.failureReason ?? "Razorpay Route settlement failed and requires retry.",
      });
    }
  }

  return {
    success: true,
    providerMode: params.providerMode,
    routeEnabled: params.routeEnabled,
    summary: {
      totalGrossCapturedPaise,
      totalPlatformCommissionPaise,
      totalDriverEarningsPaise,
      totalRefundedPaise,
      totalSettledDriverPayoutsPaise,
      pendingDeferredPayoutsPaise,
      capturedPaymentCount,
      failedPaymentCount,
      refundedCount,
      failedSettlementCount,
      discrepancyCount: discrepancies.length,
    },
    payments: params.payments,
    refunds: params.refunds,
    settlements: params.settlements,
    discrepancies,
  };
}

export class PrismaPaymentsRepository implements PaymentsRepository {
  constructor(private readonly prisma: PrismaClient) {}

  public async getBookingPaymentContext(bookingId: string): Promise<BookingPaymentContext | null> {
    const b = await this.prisma.rideBooking.findUnique({
      where: { id: bookingId },
      include: {
        members: {
          include: {
            passengerProfile: {
              include: { user: { select: { fullName: true, email: true, phone: true } } },
            },
          },
        },
      },
    });
    if (!b) return null;
    const category = b.vehicleCategory as VehicleCategory;
    return {
      id: b.id,
      status: b.status as RideBookingStatus,
      pickupTerminal: b.pickupTerminal as "T1" | "T2",
      vehicleCategory: category,
      vehicleLabel: VEHICLE_SPECS[category].label,
      quoteVersion: b.quoteVersion,
      reservationExpiresAt: b.reservationExpiresAt,
      quotedGroupFarePaise: b.quotedGroupFarePaise,
      platformCommissionPaise: b.platformCommissionPaise,
      driverPayoutPaise: b.driverPayoutPaise,
      members: b.members.map((m) => ({
        id: m.id,
        passengerProfileId: m.passengerProfileId,
        tripRequestId: m.tripRequestId,
        status: m.status as RideMemberStatus,
        acceptedQuoteVersion: m.acceptedQuoteVersion,
        baseAndPickupSharePaise: m.baseAndPickupSharePaise,
        sharedSegmentsPaise: m.sharedSegmentsPaise,
        exclusiveDetourPaise: m.exclusiveDetourPaise,
        tollSharePaise: m.tollSharePaise,
        totalFarePaise: m.totalFarePaise,
        soloFarePaise: m.soloFarePaise,
        savingsPaise: m.savingsPaise,
        passengerName: m.passengerProfile.user.fullName,
        passengerEmail: m.passengerProfile.user.email,
        passengerPhone: m.passengerProfile.user.phone,
      })),
    };
  }

  public async findActiveOrderForMember(
    bookingMemberId: string,
    quoteVersion: number,
    now: Date,
    providerMode?: PaymentProviderMode,
  ): Promise<PassengerPaymentDto | null> {
    const row = await this.prisma.passengerPayment.findFirst({
      where: {
        bookingMemberId,
        quoteVersion,
        status: "CREATED",
        expiresAt: { gt: now },
        ...(providerMode ? { providerMode } : {}),
        ...(providerMode && providerMode !== "mock"
          ? { NOT: { razorpayOrderId: { startsWith: "order_mock_" } } }
          : {}),
      },
      include: { refunds: { orderBy: { createdAt: "desc" } } },
      orderBy: { createdAt: "desc" },
    });
    return row ? mapPaymentDto(row) : null;
  }

  public async createPassengerPayment(
    input: CreatePassengerPaymentInput,
  ): Promise<PassengerPaymentDto> {
    const row = await this.prisma.passengerPayment.create({
      data: {
        rideBookingId: input.rideBookingId,
        bookingMemberId: input.bookingMemberId,
        passengerProfileId: input.passengerProfileId,
        quoteVersion: input.quoteVersion,
        providerMode: input.providerMode,
        status: "CREATED",
        currency: "INR",
        amountPaise: input.amountPaise,
        platformCommissionPaise: input.platformCommissionPaise,
        driverPayoutSharePaise: input.driverPayoutSharePaise,
        razorpayOrderId: input.razorpayOrderId,
        expiresAt: input.expiresAt,
      },
      include: { refunds: true },
    });
    return mapPaymentDto(row);
  }

  public async findPaymentById(paymentId: string): Promise<StoredPaymentWithReceipt | null> {
    const row = await this.prisma.passengerPayment.findUnique({
      where: { id: paymentId },
      include: { refunds: { orderBy: { createdAt: "desc" } } },
    });
    if (!row) return null;
    return {
      dto: mapPaymentDto(row),
      passengerProfileId: row.passengerProfileId,
      receiptSnapshot: (row.receiptSnapshotJson as PaymentReceiptDto | null) ?? null,
    };
  }

  public async findPaymentByRazorpayOrderId(
    orderId: string,
  ): Promise<StoredPaymentWithReceipt | null> {
    const row = await this.prisma.passengerPayment.findUnique({
      where: { razorpayOrderId: orderId },
      include: { refunds: { orderBy: { createdAt: "desc" } } },
    });
    if (!row) return null;
    return {
      dto: mapPaymentDto(row),
      passengerProfileId: row.passengerProfileId,
      receiptSnapshot: (row.receiptSnapshotJson as PaymentReceiptDto | null) ?? null,
    };
  }

  public async findPaymentByRazorpayPaymentId(
    razorpayPaymentId: string,
  ): Promise<StoredPaymentWithReceipt | null> {
    const row = await this.prisma.passengerPayment.findUnique({
      where: { razorpayPaymentId },
      include: { refunds: { orderBy: { createdAt: "desc" } } },
    });
    if (!row) return null;
    return {
      dto: mapPaymentDto(row),
      passengerProfileId: row.passengerProfileId,
      receiptSnapshot: (row.receiptSnapshotJson as PaymentReceiptDto | null) ?? null,
    };
  }

  public async listPaymentsForPassenger(
    passengerProfileId: string,
  ): Promise<PassengerPaymentDto[]> {
    const rows = await this.prisma.passengerPayment.findMany({
      where: { passengerProfileId },
      include: { refunds: { orderBy: { createdAt: "desc" } } },
      orderBy: { createdAt: "desc" },
    });
    return rows.map(mapPaymentDto);
  }

  public async listCapturedPaymentsForBooking(bookingId: string): Promise<PassengerPaymentDto[]> {
    const rows = await this.prisma.passengerPayment.findMany({
      where: {
        rideBookingId: bookingId,
        status: { in: ["CAPTURED", "PARTIALLY_REFUNDED"] },
      },
      include: { refunds: { orderBy: { createdAt: "desc" } } },
      orderBy: { createdAt: "asc" },
    });
    return rows.map(mapPaymentDto);
  }

  public async markPaymentAuthorized(
    paymentId: string,
    razorpayPaymentId: string,
    paymentMethod: string | null,
    paymentMethodHint: string | null,
  ): Promise<PassengerPaymentDto> {
    const row = await this.prisma.passengerPayment.update({
      where: { id: paymentId },
      data: {
        status: "AUTHORIZED",
        razorpayPaymentId,
        paymentMethod,
        paymentMethodHint,
      },
      include: { refunds: { orderBy: { createdAt: "desc" } } },
    });
    return mapPaymentDto(row);
  }

  public async markPaymentFailed(
    paymentId: string,
    failureCode: string | null,
    failureReason: string | null,
    razorpayPaymentId?: string | null,
  ): Promise<PassengerPaymentDto> {
    const existing = await this.prisma.passengerPayment.findUnique({
      where: { id: paymentId },
      include: { refunds: { orderBy: { createdAt: "desc" } } },
    });
    if (!existing) throw new AppError("Payment not found.", 404, "PAYMENT_NOT_FOUND");
    if (CAPTURED_LIKE_STATUSES.has(existing.status)) return mapPaymentDto(existing);

    const row = await this.prisma.passengerPayment.update({
      where: { id: paymentId },
      data: {
        status: "FAILED",
        failureCode,
        failureReason,
        ...(razorpayPaymentId ? { razorpayPaymentId } : {}),
      },
      include: { refunds: { orderBy: { createdAt: "desc" } } },
    });
    return mapPaymentDto(row);
  }

  public async markPaymentCancelled(
    paymentId: string,
    reason: string,
  ): Promise<PassengerPaymentDto> {
    const existing = await this.prisma.passengerPayment.findUnique({
      where: { id: paymentId },
      include: { refunds: { orderBy: { createdAt: "desc" } } },
    });
    if (!existing) throw new AppError("Payment not found.", 404, "PAYMENT_NOT_FOUND");
    if (existing.status !== "CREATED") {
      return mapPaymentDto(existing);
    }

    const row = await this.prisma.passengerPayment.update({
      where: { id: paymentId },
      data: {
        status: "CANCELLED",
        failureCode: "CHECKOUT_CANCELLED",
        failureReason: reason,
      },
      include: { refunds: { orderBy: { createdAt: "desc" } } },
    });
    return mapPaymentDto(row);
  }

  public async markPaymentCapturedAndMaybeConfirmBooking(
    input: CapturePaymentInput,
  ): Promise<{ payment: PassengerPaymentDto; bookingConfirmed: boolean }> {
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.passengerPayment.findUnique({
        where: { id: input.paymentId },
        include: { refunds: { orderBy: { createdAt: "desc" } } },
      });
      if (!existing) {
        throw new AppError("Payment record not found.", 404, "PAYMENT_NOT_FOUND");
      }

      // Lock parent booking row to serialize concurrent passenger payment captures.
      await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id" FROM "RideBooking" WHERE "id" = ${existing.rideBookingId} FOR UPDATE
      `;

      const freshPayment = await tx.passengerPayment.findUniqueOrThrow({
        where: { id: input.paymentId },
        include: { refunds: { orderBy: { createdAt: "desc" } } },
      });

      const updatedPayment = CAPTURED_LIKE_STATUSES.has(freshPayment.status)
        ? freshPayment
        : await tx.passengerPayment.update({
            where: { id: input.paymentId },
            data: {
              status: "CAPTURED",
              razorpayPaymentId: input.razorpayPaymentId,
              paymentMethod: input.paymentMethod,
              paymentMethodHint: input.paymentMethodHint,
              receiptNumber: input.receiptNumber,
              receiptSnapshotJson: input.receiptSnapshot as unknown as object,
              failureCode: null,
              failureReason: null,
              capturedAt: input.now,
            },
            include: { refunds: { orderBy: { createdAt: "desc" } } },
          });

      const booking = await tx.rideBooking.findUniqueOrThrow({
        where: { id: existing.rideBookingId },
        include: { members: true, payments: true },
      });

      let bookingConfirmed = false;
      const activeMembers = booking.members.filter((m) =>
        ACTIVE_RIDE_MEMBER_STATUSES.includes(m.status as RideMemberStatus),
      );
      const allAccepted =
        activeMembers.length >= 2 &&
        activeMembers.every(
          (m) => m.status === "ACCEPTED" && m.acceptedQuoteVersion === booking.quoteVersion,
        );
      const capturedForQuote = booking.payments.filter(
        (p) => p.quoteVersion === booking.quoteVersion && p.status === "CAPTURED",
      );
      const capturedMemberIds = new Set(capturedForQuote.map((p) => p.bookingMemberId));
      const capturedSum = capturedForQuote.reduce((sum, p) => sum + p.amountPaise, 0);

      if (
        booking.status === "AWAITING_PAYMENT" &&
        booking.reservationExpiresAt > input.now &&
        allAccepted &&
        activeMembers.every((m) => capturedMemberIds.has(m.id)) &&
        capturedSum === booking.quotedGroupFarePaise
      ) {
        await tx.rideBooking.update({
          where: { id: booking.id },
          data: { status: "CONFIRMED" },
        });
        bookingConfirmed = true;
      }

      return { payment: mapPaymentDto(updatedPayment), bookingConfirmed };
    });
  }

  public async isBookingFullyPaid(bookingId: string): Promise<boolean> {
    const booking = await this.prisma.rideBooking.findUnique({
      where: { id: bookingId },
      include: { members: true, payments: true },
    });
    if (!booking) return false;
    const activeMembers = booking.members.filter((m) =>
      ACTIVE_RIDE_MEMBER_STATUSES.includes(m.status as RideMemberStatus),
    );
    if (activeMembers.length < 2) return false;
    const captured = booking.payments.filter(
      (p) => p.quoteVersion === booking.quoteVersion && p.status === "CAPTURED",
    );
    const paidMembers = new Set(captured.map((p) => p.bookingMemberId));
    const sum = captured.reduce((acc, p) => acc + p.amountPaise, 0);
    return activeMembers.every((m) => paidMembers.has(m.id)) && sum === booking.quotedGroupFarePaise;
  }

  public async expireTimedOutPaymentsAndBookings(now: Date): Promise<PassengerPaymentDto[]> {
    return this.prisma.$transaction(async (tx) => {
      await tx.passengerPayment.updateMany({
        where: { status: "CREATED", expiresAt: { lte: now } },
        data: { status: "EXPIRED", failureReason: "Payment window expired." },
      });

      const staleBookings = await tx.rideBooking.findMany({
        where: {
          status: { in: ["AWAITING_PAYMENT", "AWAITING_ACCEPTANCE"] },
          reservationExpiresAt: { lte: now },
        },
        include: {
          members: {
            where: { status: { in: ["RESERVED", "ACCEPTED", "REACCEPTANCE_REQUIRED"] } },
          },
          payments: {
            where: { status: "CAPTURED" },
            include: { refunds: { orderBy: { createdAt: "desc" } } },
          },
        },
      });
      if (staleBookings.length === 0) return [];

      const bookingIds = staleBookings.map((b) => b.id);
      const memberIds = staleBookings.flatMap((b) => b.members.map((m) => m.id));
      const tripIds = staleBookings.flatMap((b) => b.members.map((m) => m.tripRequestId));

      await tx.rideBooking.updateMany({
        where: { id: { in: bookingIds } },
        data: {
          status: "EXPIRED",
          cancellationReason: "Shared ride payment window expired before full group confirmation.",
        },
      });
      if (memberIds.length > 0) {
        await tx.rideBookingMember.updateMany({
          where: { id: { in: memberIds } },
          data: { status: "EXPIRED", acceptedQuoteVersion: null, quoteLockedAt: null },
        });
      }
      if (tripIds.length > 0) {
        await tx.passengerTripRequest.updateMany({
          where: { id: { in: tripIds }, status: "MATCHED" },
          data: { status: "UNMATCHED" },
        });
      }

      return staleBookings.flatMap((b) => b.payments.map(mapPaymentDto));
    });
  }

  public async findRefundByIdempotencyKey(
    idempotencyKey: string,
  ): Promise<PaymentRefundDto | null> {
    const row = await this.prisma.paymentRefund.findUnique({ where: { idempotencyKey } });
    return row ? mapRefundDto(row) : null;
  }

  public async createOrUpdateRefundRecord(input: UpsertRefundInput): Promise<PaymentRefundDto> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id" FROM "PassengerPayment" WHERE "id" = ${input.paymentId} FOR UPDATE
      `;
      const existing = await tx.paymentRefund.findUnique({
        where: { idempotencyKey: input.idempotencyKey },
      });
      if (!existing && input.status !== "FAILED") {
        const payment = await tx.passengerPayment.findUniqueOrThrow({
          where: { id: input.paymentId },
          include: { refunds: true },
        });
        const activeRefunded = payment.refunds
          .filter((r) => r.status !== "FAILED")
          .reduce((sum, r) => sum + r.amountPaise, 0);
        if (activeRefunded + input.amountPaise > payment.amountPaise) {
          throw new AppError(
            "Cumulative refunds cannot exceed the captured payment amount.",
            409,
            "REFUND_EXCEEDS_PAYMENT",
          );
        }
      }
      const record = existing
        ? await tx.paymentRefund.update({
            where: { id: existing.id },
            data: {
              status: input.status,
              razorpayRefundId: input.razorpayRefundId ?? existing.razorpayRefundId,
              failureReason: input.failureReason,
              processedAt: input.processedAt ?? existing.processedAt,
            },
          })
        : await tx.paymentRefund.create({
            data: {
              paymentId: input.paymentId,
              rideBookingId: input.rideBookingId,
              initiatedByUserId: input.initiatedByUserId,
              providerMode: input.providerMode,
              status: input.status,
              amountPaise: input.amountPaise,
              cancellationFeePaise: input.cancellationFeePaise,
              reason: input.reason,
              idempotencyKey: input.idempotencyKey,
              razorpayRefundId: input.razorpayRefundId,
              failureReason: input.failureReason,
              processedAt: input.processedAt,
            },
          });

      if (input.status === "PROCESSED") {
        const payment = await tx.passengerPayment.findUniqueOrThrow({
          where: { id: input.paymentId },
          include: { refunds: true },
        });
        const totalRefunded = payment.refunds
          .filter((r) => r.status === "PROCESSED")
          .reduce((sum, r) => sum + r.amountPaise, 0);
        const nextStatus: PaymentStatus =
          totalRefunded >= payment.amountPaise ? "REFUNDED" : "PARTIALLY_REFUNDED";
        await tx.passengerPayment.update({
          where: { id: input.paymentId },
          data: { refundedAmountPaise: totalRefunded, status: nextStatus },
        });
      }

      return mapRefundDto(record);
    });
  }

  public async findRefundByRazorpayRefundId(
    razorpayRefundId: string,
  ): Promise<PaymentRefundDto | null> {
    const row = await this.prisma.paymentRefund.findUnique({ where: { razorpayRefundId } });
    return row ? mapRefundDto(row) : null;
  }

  public async updateRefundByRazorpayRefundId(
    razorpayRefundId: string,
    status: RefundStatus,
    failureReason: string | null,
    processedAt: Date | null,
  ): Promise<PaymentRefundDto | null> {
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.paymentRefund.findUnique({ where: { razorpayRefundId } });
      if (!existing) return null;
      const updated = await tx.paymentRefund.update({
        where: { id: existing.id },
        data: { status, failureReason, processedAt: processedAt ?? existing.processedAt },
      });
      if (status === "PROCESSED") {
        const payment = await tx.passengerPayment.findUniqueOrThrow({
          where: { id: existing.paymentId },
          include: { refunds: true },
        });
        const totalRefunded = payment.refunds
          .filter((r) => r.status === "PROCESSED")
          .reduce((sum, r) => sum + r.amountPaise, 0);
        await tx.passengerPayment.update({
          where: { id: existing.paymentId },
          data: {
            refundedAmountPaise: totalRefunded,
            status: totalRefunded >= payment.amountPaise ? "REFUNDED" : "PARTIALLY_REFUNDED",
          },
        });
      }
      return mapRefundDto(updated);
    });
  }

  public async recordWebhookEventOnce(
    eventId: string,
    eventType: string,
    payloadHash: string,
    providerMode: PaymentProviderMode,
  ): Promise<{ inserted: boolean }> {
    try {
      await this.prisma.paymentWebhookEvent.create({
        data: { eventId, eventType, payloadHash, providerMode },
      });
      return { inserted: true };
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        return { inserted: false };
      }
      throw error;
    }
  }

  public async getDriverAssignmentForSettlement(
    assignmentId: string,
  ): Promise<DriverSettlementContext | null> {
    const a = await this.prisma.driverAssignment.findUnique({
      where: { id: assignmentId },
      include: {
        driverProfile: true,
        settlement: true,
        rideBooking: { include: { payments: true } },
      },
    });
    if (!a) return null;

    const captured = a.rideBooking.payments.filter((p) => CAPTURED_LIKE_STATUSES.has(p.status));
    const netCapturedPaise = captured.reduce(
      (sum, p) => sum + Math.max(0, p.amountPaise - p.refundedAmountPaise),
      0,
    );
    const sourcePayment = captured.find((p) => Boolean(p.razorpayPaymentId));

    return {
      assignmentId: a.id,
      assignmentStatus: a.status,
      rideBookingId: a.rideBookingId,
      bookingStatus: a.rideBooking.status as RideBookingStatus,
      driverProfileId: a.driverProfileId,
      quotedGroupFarePaise: a.rideBooking.quotedGroupFarePaise,
      platformCommissionPaise: a.rideBooking.platformCommissionPaise,
      driverPayoutPaise: a.guaranteedPayoutPaise,
      driverRazorpayAccountId: a.driverProfile.razorpayAccountId,
      driverRazorpayAccountApproved: a.driverProfile.razorpayAccountApproved,
      netCapturedPaise,
      sourceRazorpayPaymentId: sourcePayment?.razorpayPaymentId ?? null,
      existingSettlement: a.settlement ? mapSettlementDto(a.settlement) : null,
    };
  }

  public async upsertDriverSettlement(input: UpsertSettlementInput): Promise<DriverSettlementDto> {
    return this.prisma.$transaction(async (tx) => {
      const record = await tx.driverSettlement.upsert({
        where: { driverAssignmentId: input.driverAssignmentId },
        create: {
          driverAssignmentId: input.driverAssignmentId,
          rideBookingId: input.rideBookingId,
          driverProfileId: input.driverProfileId,
          providerMode: input.providerMode,
          status: input.status,
          grossBookingFarePaise: input.grossBookingFarePaise,
          platformCommissionPaise: input.platformCommissionPaise,
          driverPayoutPaise: input.driverPayoutPaise,
          linkedAccountId: input.linkedAccountId,
          razorpayTransferId: input.razorpayTransferId,
          deferralReason: input.deferralReason,
          failureReason: input.failureReason,
          settledAt: input.settledAt,
        },
        update: {
          status: input.status,
          linkedAccountId: input.linkedAccountId,
          razorpayTransferId: input.razorpayTransferId,
          deferralReason: input.deferralReason,
          failureReason: input.failureReason,
          settledAt: input.settledAt,
        },
      });
      await tx.driverAssignment.update({
        where: { id: input.driverAssignmentId },
        data: { payoutStatus: settlementToAssignmentPayoutStatus(input.status) },
      });
      return mapSettlementDto(record);
    });
  }

  public async updateSettlementByTransferId(
    transferId: string,
    status: SettlementStatus,
    failureReason: string | null,
    settledAt: Date | null,
  ): Promise<DriverSettlementDto | null> {
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.driverSettlement.findUnique({
        where: { razorpayTransferId: transferId },
      });
      if (!existing) return null;
      const updated = await tx.driverSettlement.update({
        where: { id: existing.id },
        data: { status, failureReason, settledAt: settledAt ?? existing.settledAt },
      });
      await tx.driverAssignment.update({
        where: { id: existing.driverAssignmentId },
        data: { payoutStatus: settlementToAssignmentPayoutStatus(status) },
      });
      return mapSettlementDto(updated);
    });
  }

  public async updateDriverRouteAccount(
    driverProfileId: string,
    razorpayAccountId: string,
    approved: boolean,
  ): Promise<void> {
    await this.prisma.driverProfile.update({
      where: { id: driverProfileId },
      data: { razorpayAccountId, razorpayAccountApproved: approved },
    });
  }

  public async getAdminReconciliationSnapshot(
    providerMode: PaymentProviderMode,
    routeEnabled: boolean,
  ): Promise<AdminPaymentReconciliationDto> {
    const [payments, refunds, settlements, bookings] = await Promise.all([
      this.prisma.passengerPayment.findMany({
        include: { refunds: { orderBy: { createdAt: "desc" } } },
        orderBy: { createdAt: "desc" },
        take: 100,
      }),
      this.prisma.paymentRefund.findMany({ orderBy: { createdAt: "desc" }, take: 100 }),
      this.prisma.driverSettlement.findMany({ orderBy: { updatedAt: "desc" }, take: 100 }),
      this.prisma.rideBooking.findMany({
        select: {
          id: true,
          status: true,
          quotedGroupFarePaise: true,
          platformCommissionPaise: true,
          driverPayoutPaise: true,
        },
        orderBy: { createdAt: "desc" },
        take: 100,
      }),
    ]);

    return buildReconciliationResponse({
      providerMode,
      routeEnabled,
      payments: payments.map(mapPaymentDto),
      refunds: refunds.map(mapRefundDto),
      settlements: settlements.map(mapSettlementDto),
      bookingTotals: bookings,
    });
  }
}

interface StoredInMemoryPayment {
  id: string;
  rideBookingId: string;
  bookingMemberId: string;
  passengerProfileId: string;
  quoteVersion: number;
  providerMode: PaymentProviderMode;
  status: PaymentStatus;
  currency: "INR";
  amountPaise: number;
  platformCommissionPaise: number;
  driverPayoutSharePaise: number;
  refundedAmountPaise: number;
  razorpayOrderId: string;
  razorpayPaymentId: string | null;
  paymentMethod: string | null;
  paymentMethodHint: string | null;
  receiptNumber: string | null;
  receiptSnapshotJson: PaymentReceiptDto | null;
  failureCode: string | null;
  failureReason: string | null;
  expiresAt: Date;
  capturedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

interface StoredInMemoryRefund {
  id: string;
  paymentId: string;
  rideBookingId: string;
  initiatedByUserId: string | null;
  providerMode: PaymentProviderMode;
  status: RefundStatus;
  amountPaise: number;
  cancellationFeePaise: number;
  reason: string;
  idempotencyKey: string;
  razorpayRefundId: string | null;
  failureReason: string | null;
  processedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

interface StoredInMemorySettlement {
  id: string;
  driverAssignmentId: string;
  rideBookingId: string;
  driverProfileId: string;
  providerMode: PaymentProviderMode;
  status: SettlementStatus;
  grossBookingFarePaise: number;
  platformCommissionPaise: number;
  driverPayoutPaise: number;
  linkedAccountId: string | null;
  razorpayTransferId: string | null;
  deferralReason: string | null;
  failureReason: string | null;
  settledAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * In-memory PaymentsRepository strictly for deterministic unit/integration tests.
 */
export class InMemoryPaymentsRepository implements PaymentsRepository {
  public readonly payments = new Map<string, StoredInMemoryPayment>();
  public readonly refunds = new Map<string, StoredInMemoryRefund>();
  public readonly settlements = new Map<string, StoredInMemorySettlement>();
  public readonly webhookEvents = new Map<string, { eventType: string; payloadHash: string }>();

  constructor(
    private readonly authRepo: InMemoryAuthRepository,
    private readonly tripsRepo: InMemoryTripsRepository,
    private readonly bookingsRepo: InMemoryRideBookingsRepository,
    private readonly dispatchRepo: InMemoryDriverDispatchRepository,
  ) {}

  private toDto(p: StoredInMemoryPayment): PassengerPaymentDto {
    const refunds = [...this.refunds.values()]
      .filter((r) => r.paymentId === p.id)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    return mapPaymentDto({ ...p, refunds });
  }

  public async getBookingPaymentContext(bookingId: string): Promise<BookingPaymentContext | null> {
    const b = this.bookingsRepo.bookings.get(bookingId);
    if (!b) return null;
    return {
      id: b.id,
      status: b.status,
      pickupTerminal: b.pickupTerminal,
      vehicleCategory: b.vehicleCategory,
      vehicleLabel: VEHICLE_SPECS[b.vehicleCategory].label,
      quoteVersion: b.quoteVersion,
      reservationExpiresAt: b.reservationExpiresAt,
      quotedGroupFarePaise: b.quotedGroupFarePaise,
      platformCommissionPaise: b.platformCommissionPaise,
      driverPayoutPaise: b.driverPayoutPaise,
      members: b.members.map((m) => {
        const passenger = this.authRepo.passengers.get(m.passengerProfileId);
        const user = passenger ? this.authRepo.users.get(passenger.userId) : undefined;
        return {
          id: m.id,
          passengerProfileId: m.passengerProfileId,
          tripRequestId: m.tripRequestId,
          status: m.status,
          acceptedQuoteVersion: m.acceptedQuoteVersion,
          baseAndPickupSharePaise: m.baseAndPickupSharePaise,
          sharedSegmentsPaise: m.sharedSegmentsPaise,
          exclusiveDetourPaise: m.exclusiveDetourPaise,
          tollSharePaise: m.tollSharePaise,
          totalFarePaise: m.totalFarePaise,
          soloFarePaise: m.soloFarePaise,
          savingsPaise: m.savingsPaise,
          passengerName: user?.fullName ?? null,
          passengerEmail: user?.email ?? null,
          passengerPhone: user?.phone ?? null,
        };
      }),
    };
  }

  public async findActiveOrderForMember(
    bookingMemberId: string,
    quoteVersion: number,
    now: Date,
    providerMode?: PaymentProviderMode,
  ): Promise<PassengerPaymentDto | null> {
    const found = [...this.payments.values()]
      .filter(
        (p) =>
          p.bookingMemberId === bookingMemberId &&
          p.quoteVersion === quoteVersion &&
          p.status === "CREATED" &&
          p.expiresAt > now &&
          (!providerMode || p.providerMode === providerMode) &&
          (!providerMode || providerMode === "mock" || !p.razorpayOrderId.startsWith("order_mock_")),
      )
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0];
    return found ? this.toDto(found) : null;
  }

  public async createPassengerPayment(
    input: CreatePassengerPaymentInput,
  ): Promise<PassengerPaymentDto> {
    const now = new Date();
    const record: StoredInMemoryPayment = {
      id: crypto.randomUUID(),
      rideBookingId: input.rideBookingId,
      bookingMemberId: input.bookingMemberId,
      passengerProfileId: input.passengerProfileId,
      quoteVersion: input.quoteVersion,
      providerMode: input.providerMode,
      status: "CREATED",
      currency: "INR",
      amountPaise: input.amountPaise,
      platformCommissionPaise: input.platformCommissionPaise,
      driverPayoutSharePaise: input.driverPayoutSharePaise,
      refundedAmountPaise: 0,
      razorpayOrderId: input.razorpayOrderId,
      razorpayPaymentId: null,
      paymentMethod: null,
      paymentMethodHint: null,
      receiptNumber: null,
      receiptSnapshotJson: null,
      failureCode: null,
      failureReason: null,
      expiresAt: input.expiresAt,
      capturedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    this.payments.set(record.id, record);
    return this.toDto(record);
  }

  public async findPaymentById(paymentId: string): Promise<StoredPaymentWithReceipt | null> {
    const p = this.payments.get(paymentId);
    if (!p) return null;
    return {
      dto: this.toDto(p),
      passengerProfileId: p.passengerProfileId,
      receiptSnapshot: p.receiptSnapshotJson,
    };
  }

  public async findPaymentByRazorpayOrderId(
    orderId: string,
  ): Promise<StoredPaymentWithReceipt | null> {
    const p = [...this.payments.values()].find((x) => x.razorpayOrderId === orderId);
    if (!p) return null;
    return {
      dto: this.toDto(p),
      passengerProfileId: p.passengerProfileId,
      receiptSnapshot: p.receiptSnapshotJson,
    };
  }

  public async findPaymentByRazorpayPaymentId(
    razorpayPaymentId: string,
  ): Promise<StoredPaymentWithReceipt | null> {
    const p = [...this.payments.values()].find((x) => x.razorpayPaymentId === razorpayPaymentId);
    if (!p) return null;
    return {
      dto: this.toDto(p),
      passengerProfileId: p.passengerProfileId,
      receiptSnapshot: p.receiptSnapshotJson,
    };
  }

  public async listPaymentsForPassenger(
    passengerProfileId: string,
  ): Promise<PassengerPaymentDto[]> {
    return [...this.payments.values()]
      .filter((p) => p.passengerProfileId === passengerProfileId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .map((p) => this.toDto(p));
  }

  public async listCapturedPaymentsForBooking(bookingId: string): Promise<PassengerPaymentDto[]> {
    return [...this.payments.values()]
      .filter(
        (p) =>
          p.rideBookingId === bookingId &&
          (p.status === "CAPTURED" || p.status === "PARTIALLY_REFUNDED"),
      )
      .map((p) => this.toDto(p));
  }

  public async markPaymentAuthorized(
    paymentId: string,
    razorpayPaymentId: string,
    paymentMethod: string | null,
    paymentMethodHint: string | null,
  ): Promise<PassengerPaymentDto> {
    const p = this.payments.get(paymentId);
    if (!p) throw new AppError("Payment not found.", 404, "PAYMENT_NOT_FOUND");
    p.status = "AUTHORIZED";
    p.razorpayPaymentId = razorpayPaymentId;
    p.paymentMethod = paymentMethod;
    p.paymentMethodHint = paymentMethodHint;
    p.updatedAt = new Date();
    return this.toDto(p);
  }

  public async markPaymentFailed(
    paymentId: string,
    failureCode: string | null,
    failureReason: string | null,
    razorpayPaymentId?: string | null,
  ): Promise<PassengerPaymentDto> {
    const p = this.payments.get(paymentId);
    if (!p) throw new AppError("Payment not found.", 404, "PAYMENT_NOT_FOUND");
    if (CAPTURED_LIKE_STATUSES.has(p.status)) return this.toDto(p);
    p.status = "FAILED";
    p.failureCode = failureCode;
    p.failureReason = failureReason;
    if (razorpayPaymentId) p.razorpayPaymentId = razorpayPaymentId;
    p.updatedAt = new Date();
    return this.toDto(p);
  }

  public async markPaymentCancelled(
    paymentId: string,
    reason: string,
  ): Promise<PassengerPaymentDto> {
    const p = this.payments.get(paymentId);
    if (!p) throw new AppError("Payment not found.", 404, "PAYMENT_NOT_FOUND");
    if (p.status !== "CREATED") return this.toDto(p);
    p.status = "CANCELLED";
    p.failureCode = "CHECKOUT_CANCELLED";
    p.failureReason = reason;
    p.updatedAt = new Date();
    return this.toDto(p);
  }

  public async markPaymentCapturedAndMaybeConfirmBooking(
    input: CapturePaymentInput,
  ): Promise<{ payment: PassengerPaymentDto; bookingConfirmed: boolean }> {
    const p = this.payments.get(input.paymentId);
    if (!p) throw new AppError("Payment record not found.", 404, "PAYMENT_NOT_FOUND");

    if (!CAPTURED_LIKE_STATUSES.has(p.status)) {
      p.status = "CAPTURED";
      p.razorpayPaymentId = input.razorpayPaymentId;
      p.paymentMethod = input.paymentMethod;
      p.paymentMethodHint = input.paymentMethodHint;
      p.receiptNumber = input.receiptNumber;
      p.receiptSnapshotJson = input.receiptSnapshot;
      p.failureCode = null;
      p.failureReason = null;
      p.capturedAt = input.now;
      p.updatedAt = input.now;
    }

    const booking = this.bookingsRepo.bookings.get(p.rideBookingId)!;
    const activeMembers = booking.members.filter((m) => ACTIVE_RIDE_MEMBER_STATUSES.includes(m.status));
    const allAccepted =
      activeMembers.length >= 2 &&
      activeMembers.every((m) => m.status === "ACCEPTED" && m.acceptedQuoteVersion === booking.quoteVersion);
    const capturedForQuote = [...this.payments.values()].filter(
      (x) => x.rideBookingId === booking.id && x.quoteVersion === booking.quoteVersion && x.status === "CAPTURED",
    );
    const capturedMemberIds = new Set(capturedForQuote.map((x) => x.bookingMemberId));
    const capturedSum = capturedForQuote.reduce((sum, x) => sum + x.amountPaise, 0);

    let bookingConfirmed = false;
    if (
      booking.status === "AWAITING_PAYMENT" &&
      booking.reservationExpiresAt > input.now &&
      allAccepted &&
      activeMembers.every((m) => capturedMemberIds.has(m.id)) &&
      capturedSum === booking.quotedGroupFarePaise
    ) {
      booking.status = "CONFIRMED";
      bookingConfirmed = true;
    }

    return { payment: this.toDto(p), bookingConfirmed };
  }

  public async isBookingFullyPaid(bookingId: string): Promise<boolean> {
    const booking = this.bookingsRepo.bookings.get(bookingId);
    if (!booking) return false;
    const activeMembers = booking.members.filter((m) => ACTIVE_RIDE_MEMBER_STATUSES.includes(m.status));
    if (activeMembers.length < 2) return false;
    const captured = [...this.payments.values()].filter(
      (x) => x.rideBookingId === bookingId && x.quoteVersion === booking.quoteVersion && x.status === "CAPTURED",
    );
    const paidMembers = new Set(captured.map((x) => x.bookingMemberId));
    const sum = captured.reduce((acc, x) => acc + x.amountPaise, 0);
    return activeMembers.every((m) => paidMembers.has(m.id)) && sum === booking.quotedGroupFarePaise;
  }

  public async expireTimedOutPaymentsAndBookings(now: Date): Promise<PassengerPaymentDto[]> {
    for (const p of this.payments.values()) {
      if (p.status === "CREATED" && p.expiresAt <= now) {
        p.status = "EXPIRED";
        p.failureReason = "Payment window expired.";
        p.updatedAt = now;
      }
    }

    const capturedToRefund: PassengerPaymentDto[] = [];
    for (const b of this.bookingsRepo.bookings.values()) {
      if (
        (b.status === "AWAITING_PAYMENT" || b.status === "AWAITING_ACCEPTANCE") &&
        b.reservationExpiresAt <= now
      ) {
        b.status = "EXPIRED";
        b.cancellationReason = "Shared ride payment window expired before full group confirmation.";
        for (const m of b.members) {
          if (ACTIVE_RIDE_MEMBER_STATUSES.includes(m.status)) {
            m.status = "EXPIRED";
            m.acceptedQuoteVersion = null;
            m.quoteLockedAt = null;
            const trip = this.tripsRepo.trips.get(m.tripRequestId);
            if (trip && trip.status === "MATCHED") trip.status = "UNMATCHED";
          }
        }
        for (const p of this.payments.values()) {
          if (p.rideBookingId === b.id && p.status === "CAPTURED") {
            capturedToRefund.push(this.toDto(p));
          }
        }
      }
    }
    return capturedToRefund;
  }

  public async findRefundByIdempotencyKey(
    idempotencyKey: string,
  ): Promise<PaymentRefundDto | null> {
    const row = [...this.refunds.values()].find((r) => r.idempotencyKey === idempotencyKey);
    return row ? mapRefundDto(row) : null;
  }

  public async createOrUpdateRefundRecord(input: UpsertRefundInput): Promise<PaymentRefundDto> {
    const now = new Date();
    const existing = [...this.refunds.values()].find(
      (r) => r.idempotencyKey === input.idempotencyKey,
    );
    if (!existing && input.status !== "FAILED") {
      const p = this.payments.get(input.paymentId);
      if (p) {
        const activeRefunded = [...this.refunds.values()]
          .filter((r) => r.paymentId === p.id && r.status !== "FAILED")
          .reduce((sum, r) => sum + r.amountPaise, 0);
        if (activeRefunded + input.amountPaise > p.amountPaise) {
          throw new AppError(
            "Cumulative refunds cannot exceed the captured payment amount.",
            409,
            "REFUND_EXCEEDS_PAYMENT",
          );
        }
      }
    }
    const record: StoredInMemoryRefund = existing
      ? {
          ...existing,
          status: input.status,
          razorpayRefundId: input.razorpayRefundId ?? existing.razorpayRefundId,
          failureReason: input.failureReason,
          processedAt: input.processedAt ?? existing.processedAt,
          updatedAt: now,
        }
      : {
          id: crypto.randomUUID(),
          paymentId: input.paymentId,
          rideBookingId: input.rideBookingId,
          initiatedByUserId: input.initiatedByUserId,
          providerMode: input.providerMode,
          status: input.status,
          amountPaise: input.amountPaise,
          cancellationFeePaise: input.cancellationFeePaise,
          reason: input.reason,
          idempotencyKey: input.idempotencyKey,
          razorpayRefundId: input.razorpayRefundId,
          failureReason: input.failureReason,
          processedAt: input.processedAt,
          createdAt: now,
          updatedAt: now,
        };
    this.refunds.set(record.id, record);

    if (input.status === "PROCESSED") {
      const p = this.payments.get(input.paymentId);
      if (p) {
        const totalRefunded = [...this.refunds.values()]
          .filter((r) => r.paymentId === p.id && r.status === "PROCESSED")
          .reduce((sum, r) => sum + r.amountPaise, 0);
        p.refundedAmountPaise = totalRefunded;
        p.status = totalRefunded >= p.amountPaise ? "REFUNDED" : "PARTIALLY_REFUNDED";
        p.updatedAt = now;
      }
    }
    return mapRefundDto(record);
  }

  public async findRefundByRazorpayRefundId(
    razorpayRefundId: string,
  ): Promise<PaymentRefundDto | null> {
    const r = [...this.refunds.values()].find((x) => x.razorpayRefundId === razorpayRefundId);
    return r ? mapRefundDto(r) : null;
  }

  public async updateRefundByRazorpayRefundId(
    razorpayRefundId: string,
    status: RefundStatus,
    failureReason: string | null,
    processedAt: Date | null,
  ): Promise<PaymentRefundDto | null> {
    const r = [...this.refunds.values()].find((x) => x.razorpayRefundId === razorpayRefundId);
    if (!r) return null;
    r.status = status;
    r.failureReason = failureReason;
    if (processedAt) r.processedAt = processedAt;
    r.updatedAt = new Date();
    if (status === "PROCESSED") {
      const p = this.payments.get(r.paymentId);
      if (p) {
        const totalRefunded = [...this.refunds.values()]
          .filter((x) => x.paymentId === p.id && x.status === "PROCESSED")
          .reduce((sum, x) => sum + x.amountPaise, 0);
        p.refundedAmountPaise = totalRefunded;
        p.status = totalRefunded >= p.amountPaise ? "REFUNDED" : "PARTIALLY_REFUNDED";
      }
    }
    return mapRefundDto(r);
  }

  public async recordWebhookEventOnce(
    eventId: string,
    eventType: string,
    payloadHash: string,
    _providerMode: PaymentProviderMode,
  ): Promise<{ inserted: boolean }> {
    if (this.webhookEvents.has(eventId)) return { inserted: false };
    this.webhookEvents.set(eventId, { eventType, payloadHash });
    return { inserted: true };
  }

  public async getDriverAssignmentForSettlement(
    assignmentId: string,
  ): Promise<DriverSettlementContext | null> {
    const a = this.dispatchRepo.assignments.get(assignmentId);
    if (!a) return null;
    const b = this.bookingsRepo.bookings.get(a.rideBookingId);
    const d = this.authRepo.drivers.get(a.driverProfileId);
    if (!b || !d) return null;

    const captured = [...this.payments.values()].filter(
      (p) => p.rideBookingId === b.id && CAPTURED_LIKE_STATUSES.has(p.status),
    );
    const netCapturedPaise = captured.reduce(
      (sum, p) => sum + Math.max(0, p.amountPaise - p.refundedAmountPaise),
      0,
    );
    const sourcePayment = captured.find((p) => Boolean(p.razorpayPaymentId));
    const existing = [...this.settlements.values()].find((s) => s.driverAssignmentId === assignmentId);

    return {
      assignmentId: a.id,
      assignmentStatus: a.status,
      rideBookingId: b.id,
      bookingStatus: b.status,
      driverProfileId: a.driverProfileId,
      quotedGroupFarePaise: b.quotedGroupFarePaise,
      platformCommissionPaise: b.platformCommissionPaise,
      driverPayoutPaise: a.guaranteedPayoutPaise,
      driverRazorpayAccountId: d.razorpayAccountId ?? null,
      driverRazorpayAccountApproved: d.razorpayAccountApproved ?? false,
      netCapturedPaise,
      sourceRazorpayPaymentId: sourcePayment?.razorpayPaymentId ?? null,
      existingSettlement: existing ? mapSettlementDto(existing) : null,
    };
  }

  public async upsertDriverSettlement(input: UpsertSettlementInput): Promise<DriverSettlementDto> {
    const now = new Date();
    const existing = [...this.settlements.values()].find(
      (s) => s.driverAssignmentId === input.driverAssignmentId,
    );
    const record: StoredInMemorySettlement = existing
      ? {
          ...existing,
          status: input.status,
          linkedAccountId: input.linkedAccountId,
          razorpayTransferId: input.razorpayTransferId,
          deferralReason: input.deferralReason,
          failureReason: input.failureReason,
          settledAt: input.settledAt,
          updatedAt: now,
        }
      : {
          id: crypto.randomUUID(),
          driverAssignmentId: input.driverAssignmentId,
          rideBookingId: input.rideBookingId,
          driverProfileId: input.driverProfileId,
          providerMode: input.providerMode,
          status: input.status,
          grossBookingFarePaise: input.grossBookingFarePaise,
          platformCommissionPaise: input.platformCommissionPaise,
          driverPayoutPaise: input.driverPayoutPaise,
          linkedAccountId: input.linkedAccountId,
          razorpayTransferId: input.razorpayTransferId,
          deferralReason: input.deferralReason,
          failureReason: input.failureReason,
          settledAt: input.settledAt,
          createdAt: now,
          updatedAt: now,
        };
    this.settlements.set(record.id, record);

    const assignment = this.dispatchRepo.assignments.get(input.driverAssignmentId);
    if (assignment) {
      assignment.payoutStatus = settlementToAssignmentPayoutStatus(input.status);
    }
    return mapSettlementDto(record);
  }

  public async updateSettlementByTransferId(
    transferId: string,
    status: SettlementStatus,
    failureReason: string | null,
    settledAt: Date | null,
  ): Promise<DriverSettlementDto | null> {
    const s = [...this.settlements.values()].find((x) => x.razorpayTransferId === transferId);
    if (!s) return null;
    s.status = status;
    s.failureReason = failureReason;
    if (settledAt) s.settledAt = settledAt;
    s.updatedAt = new Date();
    const assignment = this.dispatchRepo.assignments.get(s.driverAssignmentId);
    if (assignment) assignment.payoutStatus = settlementToAssignmentPayoutStatus(status);
    return mapSettlementDto(s);
  }

  public async updateDriverRouteAccount(
    driverProfileId: string,
    razorpayAccountId: string,
    approved: boolean,
  ): Promise<void> {
    const d = this.authRepo.drivers.get(driverProfileId);
    if (!d) throw new AppError("Driver profile not found.", 404, "PROFILE_NOT_FOUND");
    d.razorpayAccountId = razorpayAccountId;
    d.razorpayAccountApproved = approved;
  }

  public async getAdminReconciliationSnapshot(
    providerMode: PaymentProviderMode,
    routeEnabled: boolean,
  ): Promise<AdminPaymentReconciliationDto> {
    return buildReconciliationResponse({
      providerMode,
      routeEnabled,
      payments: [...this.payments.values()]
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
        .map((p) => this.toDto(p)),
      refunds: [...this.refunds.values()]
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
        .map(mapRefundDto),
      settlements: [...this.settlements.values()]
        .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())
        .map(mapSettlementDto),
      bookingTotals: [...this.bookingsRepo.bookings.values()].map((b) => ({
        id: b.id,
        status: b.status,
        quotedGroupFarePaise: b.quotedGroupFarePaise,
        platformCommissionPaise: b.platformCommissionPaise,
        driverPayoutPaise: b.driverPayoutPaise,
      })),
    });
  }
}
