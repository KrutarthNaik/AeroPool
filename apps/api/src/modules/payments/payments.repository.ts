import crypto from "node:crypto";
import {
  ACTIVE_RIDE_MEMBER_STATUSES,
  VEHICLE_SPECS,
  type AdminCashTransactionDto,
  type AdminDriverCommissionBalanceDto,
  type AdminPaymentReconciliationDto,
  type AdminReconciliationDiscrepancyDto,
  type AdminUnpaidRideMemberDto,
  type DriverPayoutStatus,
  type DriverSettlementDto,
  type MemberPaymentStatus,
  type PassengerPaymentDto,
  type PaymentProviderMode,
  type PaymentReceiptDto,
  type PaymentRefundDto,
  type PaymentStatus,
  type PreferredPaymentMethod,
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
  preferredPaymentMethod: PreferredPaymentMethod;
  paymentStatus: MemberPaymentStatus;
  droppedOffAt: Date | null;
  paymentDueAt: Date | null;
  paidAt: Date | null;
  cashMarkedPaidByPassengerAt: Date | null;
  cashConfirmedByDriverAt: Date | null;
  cashReceiptNumber: string | null;
  cashReceiptSnapshot: PaymentReceiptDto | null;
  noShowAt: Date | null;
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
  platformCommissionBps: number;
  platformCommissionPaise: number;
  driverPayoutPaise: number;
  assignedDriverProfileId: string | null;
  assignedDriverUserId: string | null;
  assignedDriverAssignmentId: string | null;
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
  upiCollectedByPlatformPaise: number;
  cashCollectedByDriverPaise: number;
  commissionOwedByDriverPaise: number;
  netDriverPayablePaise: number;
  allActiveMembersPaid: boolean;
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
  upiCollectedByPlatformPaise?: number;
  cashCollectedByDriverPaise?: number;
  commissionOwedByDriverPaise?: number;
  netDriverPayablePaise?: number;
  commissionSettledAt?: Date | null;
  linkedAccountId: string | null;
  razorpayTransferId: string | null;
  deferralReason: string | null;
  failureReason: string | null;
  settledAt: Date | null;
}

export interface UpdateMemberPaymentStateInput {
  preferredPaymentMethod?: PreferredPaymentMethod;
  paymentStatus?: MemberPaymentStatus;
  paymentDueAt?: Date | null;
  paidAt?: Date | null;
  cashMarkedPaidByPassengerAt?: Date | null;
  cashMarkedPaidByUserId?: string | null;
  cashConfirmedByDriverAt?: Date | null;
  cashConfirmedByUserId?: string | null;
  cashReceiptNumber?: string | null;
  cashReceiptSnapshot?: PaymentReceiptDto | null;
  unpaidReviewStatus?: string | null;
  unpaidReviewNotes?: string | null;
}

export interface CreateDisputeInput {
  paymentId: string | null;
  bookingMemberId: string;
  rideBookingId: string;
  paymentChannel: "UPI" | "CASH";
  openedByUserId: string;
  openedByRole: string;
  reason: string;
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
  updateMemberPaymentState(
    bookingMemberId: string,
    patch: UpdateMemberPaymentStateInput,
  ): Promise<void>;
  createPaymentDisputeRecord(input: CreateDisputeInput): Promise<{ id: string }>;
  syncRideSettlementLedger(
    rideBookingId: string,
    providerMode: PaymentProviderMode,
    now?: Date,
  ): Promise<DriverSettlementDto | null>;
  markCommissionSettled(params: {
    assignmentId: string;
    adminUserId: string;
    adminEmail: string | null;
    notes: string;
    now?: Date;
  }): Promise<DriverSettlementDto>;
  updateMemberUnpaidReview(params: {
    bookingMemberId: string;
    status: "FLAGGED" | "UNDER_REVIEW" | "RESOLVED" | "WAIVED";
    notes: string;
    adminUserId: string;
    adminEmail: string | null;
  }): Promise<void>;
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
  upiCollectedByPlatformPaise?: number;
  cashCollectedByDriverPaise?: number;
  commissionOwedByDriverPaise?: number;
  netDriverPayablePaise?: number;
  commissionSettledAt?: Date | null;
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
    upiCollectedByPlatformPaise: row.upiCollectedByPlatformPaise ?? 0,
    cashCollectedByDriverPaise: row.cashCollectedByDriverPaise ?? 0,
    commissionOwedByDriverPaise: row.commissionOwedByDriverPaise ?? 0,
    netDriverPayablePaise: row.netDriverPayablePaise ?? row.driverPayoutPaise,
    commissionSettledAt: row.commissionSettledAt ? row.commissionSettledAt.toISOString() : null,
    linkedAccountId: row.linkedAccountId,
    razorpayTransferId: row.razorpayTransferId,
    deferralReason: row.deferralReason,
    failureReason: row.failureReason,
    settledAt: row.settledAt ? row.settledAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function computeMemberCommissionMap(
  members: Array<{ id: string; totalFarePaise: number }>,
  totalCommissionPaise: number,
  totalDriverPayoutPaise: number,
): Map<string, { platformCommissionPaise: number; driverPayoutSharePaise: number }> {
  const out = new Map<string, { platformCommissionPaise: number; driverPayoutSharePaise: number }>();
  const totalFare = members.reduce((s, m) => s + m.totalFarePaise, 0);
  if (totalFare <= 0 || totalCommissionPaise + totalDriverPayoutPaise !== totalFare) {
    for (const m of members) {
      out.set(m.id, { platformCommissionPaise: 0, driverPayoutSharePaise: m.totalFarePaise });
    }
    return out;
  }
  const shares = members.map((m) => {
    const exact = (totalCommissionPaise * m.totalFarePaise) / totalFare;
    const floor = Math.min(Math.floor(exact), m.totalFarePaise);
    return { id: m.id, fare: m.totalFarePaise, comm: floor, rem: exact - floor };
  });
  let left = totalCommissionPaise - shares.reduce((s, x) => s + x.comm, 0);
  const byRem = [...shares].sort((a, b) => (b.rem !== a.rem ? b.rem - a.rem : a.id.localeCompare(b.id)));
  for (const s of byRem) {
    if (left <= 0) break;
    if (s.comm < s.fare) {
      s.comm += 1;
      left -= 1;
    }
  }
  for (const s of shares) {
    out.set(s.id, { platformCommissionPaise: s.comm, driverPayoutSharePaise: s.fare - s.comm });
  }
  return out;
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
  cashTransactions?: AdminCashTransactionDto[];
  unpaidCompletedRides?: AdminUnpaidRideMemberDto[];
  driverCommissionBalances?: AdminDriverCommissionBalanceDto[];
  openDisputeCount?: number;
  recentPaymentAuditLogs?: AdminPaymentReconciliationDto["recentPaymentAuditLogs"];
  refunds: PaymentRefundDto[];
  settlements: DriverSettlementDto[];
  bookingTotals: Array<{ id: string; status: string; quotedGroupFarePaise: number; platformCommissionPaise: number; driverPayoutPaise: number }>;
}): AdminPaymentReconciliationDto {
  const cashTransactions = params.cashTransactions ?? [];
  const unpaidCompletedRides = params.unpaidCompletedRides ?? [];
  const driverCommissionBalances = params.driverCommissionBalances ?? [];
  const recentPaymentAuditLogs = params.recentPaymentAuditLogs ?? [];

  let totalGrossCapturedPaise = 0;
  let totalUpiCapturedPaise = 0;
  let totalCashConfirmedPaise = 0;
  let totalPlatformCommissionPaise = 0;
  let totalDriverEarningsPaise = 0;
  let totalCashCommissionOwedPaise = 0;
  let totalRefundedPaise = 0;
  let capturedPaymentCount = 0;
  let failedPaymentCount = 0;
  let refundedCount = 0;

  for (const p of params.payments) {
    if (CAPTURED_LIKE_STATUSES.has(p.status)) {
      totalGrossCapturedPaise += p.amountPaise;
      totalUpiCapturedPaise += p.amountPaise;
      totalPlatformCommissionPaise += p.platformCommissionPaise;
      totalDriverEarningsPaise += p.driverPayoutSharePaise;
      totalRefundedPaise += p.refundedAmountPaise;
      capturedPaymentCount += 1;
    }
    if (p.status === "FAILED") failedPaymentCount += 1;
    if (p.status === "PARTIALLY_REFUNDED" || p.status === "REFUNDED") refundedCount += 1;
  }

  for (const c of cashTransactions) {
    if (c.paymentStatus === "PAID_CASH") {
      totalCashConfirmedPaise += c.amountPaise;
      totalGrossCapturedPaise += c.amountPaise;
      totalPlatformCommissionPaise += c.platformCommissionPaise;
      totalDriverEarningsPaise += c.driverNetSharePaise;
      totalCashCommissionOwedPaise += c.platformCommissionPaise;
    }
  }

  const unpaidCompletedBalancePaise = unpaidCompletedRides.reduce(
    (s, u) => s + u.amountDuePaise,
    0,
  );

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
      totalUpiCapturedPaise,
      totalCashConfirmedPaise,
      totalPlatformCommissionPaise,
      totalDriverEarningsPaise,
      totalCashCommissionOwedPaise,
      totalRefundedPaise,
      totalSettledDriverPayoutsPaise,
      pendingDeferredPayoutsPaise,
      capturedPaymentCount,
      failedPaymentCount,
      refundedCount,
      failedSettlementCount,
      unpaidCompletedMemberCount: unpaidCompletedRides.length,
      unpaidCompletedBalancePaise,
      openDisputeCount: params.openDisputeCount ?? 0,
      discrepancyCount: discrepancies.length,
    },
    payments: params.payments,
    cashTransactions,
    unpaidCompletedRides,
    driverCommissionBalances,
    refunds: params.refunds,
    settlements: params.settlements,
    discrepancies,
    recentPaymentAuditLogs,
  };
}

export class PrismaPaymentsRepository implements PaymentsRepository {
  constructor(private readonly prisma: PrismaClient) {}

  public async getBookingPaymentContext(bookingId: string): Promise<BookingPaymentContext | null> {
    const b = await this.prisma.rideBooking.findUnique({
      where: { id: bookingId },
      include: {
        assignments: {
          where: { status: { in: ["ACCEPTED", "COMPLETED"] } },
          orderBy: { createdAt: "desc" },
          take: 1,
          include: { driverProfile: { select: { id: true, userId: true } } },
        },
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
    const assigned = b.assignments[0] ?? null;
    return {
      id: b.id,
      status: b.status as RideBookingStatus,
      pickupTerminal: b.pickupTerminal as "T1" | "T2",
      vehicleCategory: category,
      vehicleLabel: VEHICLE_SPECS[category].label,
      quoteVersion: b.quoteVersion,
      reservationExpiresAt: b.reservationExpiresAt,
      quotedGroupFarePaise: b.quotedGroupFarePaise,
      platformCommissionBps: b.platformCommissionBps,
      platformCommissionPaise: b.platformCommissionPaise,
      driverPayoutPaise: b.driverPayoutPaise,
      assignedDriverProfileId: assigned?.driverProfile.id ?? b.assignedDriverProfileId ?? null,
      assignedDriverUserId: assigned?.driverProfile.userId ?? null,
      assignedDriverAssignmentId: assigned?.id ?? null,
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
        preferredPaymentMethod: m.preferredPaymentMethod as PreferredPaymentMethod,
        paymentStatus: m.paymentStatus as MemberPaymentStatus,
        droppedOffAt: m.droppedOffAt,
        paymentDueAt: m.paymentDueAt,
        paidAt: m.paidAt,
        cashMarkedPaidByPassengerAt: m.cashMarkedPaidByPassengerAt,
        cashConfirmedByDriverAt: m.cashConfirmedByDriverAt,
        cashReceiptNumber: m.cashReceiptNumber,
        cashReceiptSnapshot: (m.cashReceiptSnapshotJson as PaymentReceiptDto | null) ?? null,
        noShowAt: m.noShowAt,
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
    await this.prisma.rideBookingMember.updateMany({
      where: {
        id: existing.bookingMemberId,
        paymentStatus: { in: ["NOT_YET_DUE", "AWAITING_PAYMENT", "UPI_PENDING"] },
      },
      data: { paymentStatus: "FAILED" },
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
    await this.prisma.rideBookingMember.updateMany({
      where: { id: existing.bookingMemberId, paymentStatus: "UPI_PENDING" },
      data: { paymentStatus: "AWAITING_PAYMENT" },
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

      const targetMember = await tx.rideBookingMember.findUnique({
        where: { id: freshPayment.bookingMemberId },
      });
      if (targetMember?.paymentStatus === "PAID_CASH") {
        throw new AppError(
          "This journey fare has already been confirmed as paid via Cash.",
          409,
          "PAYMENT_ALREADY_COMPLETED",
        );
      }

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

      await tx.rideBookingMember.updateMany({
        where: {
          id: freshPayment.bookingMemberId,
          paymentStatus: { notIn: ["PAID_CASH", "REFUNDED"] },
        },
        data: {
          preferredPaymentMethod: "UPI",
          paymentStatus: "PAID_UPI",
          paidAt: input.now,
          cashMarkedPaidByPassengerAt: null,
          cashMarkedPaidByUserId: null,
        },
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
        rideBooking: { include: { payments: true, members: true } },
      },
    });
    if (!a) return null;

    const activeMembers = a.rideBooking.members.filter(
      (m) =>
        !m.noShowAt &&
        ACTIVE_RIDE_MEMBER_STATUSES.includes(m.status as RideMemberStatus),
    );
    const splitMap = computeMemberCommissionMap(
      activeMembers.map((m) => ({ id: m.id, totalFarePaise: m.totalFarePaise })),
      a.rideBooking.platformCommissionPaise,
      a.rideBooking.driverPayoutPaise,
    );
    let upiCollectedByPlatformPaise = 0;
    let cashCollectedByDriverPaise = 0;
    let commissionOwedByDriverPaise = 0;
    let upiDriverSharePaise = 0;
    let allActiveMembersPaid = activeMembers.length > 0;

    for (const m of activeMembers) {
      const sp = splitMap.get(m.id)!;
      if (m.paymentStatus === "PAID_UPI") {
        upiCollectedByPlatformPaise += m.totalFarePaise;
        upiDriverSharePaise += sp.driverPayoutSharePaise;
      } else if (m.paymentStatus === "PAID_CASH") {
        cashCollectedByDriverPaise += m.totalFarePaise;
        commissionOwedByDriverPaise += sp.platformCommissionPaise;
      } else if (m.paymentStatus !== "WAIVED") {
        allActiveMembersPaid = false;
      }
    }
    const netDriverPayablePaise = upiDriverSharePaise - commissionOwedByDriverPaise;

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
      upiCollectedByPlatformPaise,
      cashCollectedByDriverPaise,
      commissionOwedByDriverPaise,
      netDriverPayablePaise,
      allActiveMembersPaid,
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
          upiCollectedByPlatformPaise: input.upiCollectedByPlatformPaise ?? 0,
          cashCollectedByDriverPaise: input.cashCollectedByDriverPaise ?? 0,
          commissionOwedByDriverPaise: input.commissionOwedByDriverPaise ?? 0,
          netDriverPayablePaise: input.netDriverPayablePaise ?? input.driverPayoutPaise,
          commissionSettledAt: input.commissionSettledAt ?? null,
          linkedAccountId: input.linkedAccountId,
          razorpayTransferId: input.razorpayTransferId,
          deferralReason: input.deferralReason,
          failureReason: input.failureReason,
          settledAt: input.settledAt,
        },
        update: {
          status: input.status,
          upiCollectedByPlatformPaise: input.upiCollectedByPlatformPaise ?? 0,
          cashCollectedByDriverPaise: input.cashCollectedByDriverPaise ?? 0,
          commissionOwedByDriverPaise: input.commissionOwedByDriverPaise ?? 0,
          netDriverPayablePaise: input.netDriverPayablePaise ?? input.driverPayoutPaise,
          commissionSettledAt: input.commissionSettledAt ?? null,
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

  public async updateMemberPaymentState(
    bookingMemberId: string,
    patch: UpdateMemberPaymentStateInput,
  ): Promise<void> {
    await this.prisma.rideBookingMember.update({
      where: { id: bookingMemberId },
      data: {
        ...(patch.preferredPaymentMethod !== undefined
          ? { preferredPaymentMethod: patch.preferredPaymentMethod }
          : {}),
        ...(patch.paymentStatus !== undefined ? { paymentStatus: patch.paymentStatus } : {}),
        ...(patch.paymentDueAt !== undefined ? { paymentDueAt: patch.paymentDueAt } : {}),
        ...(patch.paidAt !== undefined ? { paidAt: patch.paidAt } : {}),
        ...(patch.cashMarkedPaidByPassengerAt !== undefined
          ? { cashMarkedPaidByPassengerAt: patch.cashMarkedPaidByPassengerAt }
          : {}),
        ...(patch.cashMarkedPaidByUserId !== undefined
          ? { cashMarkedPaidByUserId: patch.cashMarkedPaidByUserId }
          : {}),
        ...(patch.cashConfirmedByDriverAt !== undefined
          ? { cashConfirmedByDriverAt: patch.cashConfirmedByDriverAt }
          : {}),
        ...(patch.cashConfirmedByUserId !== undefined
          ? { cashConfirmedByUserId: patch.cashConfirmedByUserId }
          : {}),
        ...(patch.cashReceiptNumber !== undefined
          ? { cashReceiptNumber: patch.cashReceiptNumber }
          : {}),
        ...(patch.cashReceiptSnapshot !== undefined
          ? {
              cashReceiptSnapshotJson: patch.cashReceiptSnapshot
                ? (patch.cashReceiptSnapshot as unknown as object)
                : undefined,
            }
          : {}),
        ...(patch.unpaidReviewStatus !== undefined
          ? { unpaidReviewStatus: patch.unpaidReviewStatus }
          : {}),
        ...(patch.unpaidReviewNotes !== undefined
          ? { unpaidReviewNotes: patch.unpaidReviewNotes }
          : {}),
      },
    });
  }

  public async createPaymentDisputeRecord(input: CreateDisputeInput): Promise<{ id: string }> {
    return this.prisma.$transaction(async (tx) => {
      const dispute = await tx.paymentDispute.create({
        data: {
          paymentId: input.paymentId,
          bookingMemberId: input.bookingMemberId,
          rideBookingId: input.rideBookingId,
          paymentChannel: input.paymentChannel,
          openedByUserId: input.openedByUserId,
          openedByRole: input.openedByRole,
          reason: input.reason,
          status: "OPEN",
        },
      });
      await tx.rideBookingMember.update({
        where: { id: input.bookingMemberId },
        data: { paymentStatus: "DISPUTED" },
      });
      return { id: dispute.id };
    });
  }

  public async syncRideSettlementLedger(
    rideBookingId: string,
    providerMode: PaymentProviderMode,
    _now: Date = new Date(),
  ): Promise<DriverSettlementDto | null> {
    return this.prisma.$transaction(async (tx) => {
      const booking = await tx.rideBooking.findUnique({
        where: { id: rideBookingId },
        include: {
          members: true,
          assignments: {
            where: { status: { in: ["ACCEPTED", "COMPLETED"] } },
            orderBy: { createdAt: "desc" },
            take: 1,
            include: { settlement: true, driverProfile: true },
          },
        },
      });
      const assignment = booking?.assignments[0];
      if (!booking || !assignment) return null;
      if (assignment.settlement?.status === "SETTLED") {
        return mapSettlementDto(assignment.settlement);
      }

      const activeMembers = booking.members.filter(
        (m) =>
          !m.noShowAt &&
          ACTIVE_RIDE_MEMBER_STATUSES.includes(m.status as RideMemberStatus),
      );
      const splitMap = computeMemberCommissionMap(
        activeMembers.map((m) => ({ id: m.id, totalFarePaise: m.totalFarePaise })),
        booking.platformCommissionPaise,
        booking.driverPayoutPaise,
      );
      let upiCollectedByPlatformPaise = 0;
      let cashCollectedByDriverPaise = 0;
      let commissionOwedByDriverPaise = 0;
      let upiDriverSharePaise = 0;

      for (const m of activeMembers) {
        const sp = splitMap.get(m.id)!;
        if (m.paymentStatus === "PAID_UPI") {
          upiCollectedByPlatformPaise += m.totalFarePaise;
          upiDriverSharePaise += sp.driverPayoutSharePaise;
        } else if (m.paymentStatus === "PAID_CASH") {
          cashCollectedByDriverPaise += m.totalFarePaise;
          commissionOwedByDriverPaise += sp.platformCommissionPaise;
        }
      }
      const netDriverPayablePaise = upiDriverSharePaise - commissionOwedByDriverPaise;
      const allPaid = activeMembers.every(
        (m) =>
          m.paymentStatus === "PAID_UPI" ||
          m.paymentStatus === "PAID_CASH" ||
          m.paymentStatus === "WAIVED",
      );

      const deferralReason = !allPaid
        ? "Awaiting post-ride passenger payment(s) before final settlement."
        : netDriverPayablePaise < 0
          ? `Driver owes ${Math.abs(netDriverPayablePaise)} paise platform commission from cash collections.`
          : netDriverPayablePaise === 0
            ? "Net balance is zero after cash commission offset; awaiting admin reconciliation."
            : "Awaiting Razorpay Route payout approval/settlement.";

      const row = await tx.driverSettlement.upsert({
        where: { driverAssignmentId: assignment.id },
        create: {
          driverAssignmentId: assignment.id,
          rideBookingId: booking.id,
          driverProfileId: assignment.driverProfileId,
          providerMode,
          status: "DEFERRED",
          grossBookingFarePaise: booking.quotedGroupFarePaise,
          platformCommissionPaise: booking.platformCommissionPaise,
          driverPayoutPaise: assignment.guaranteedPayoutPaise,
          upiCollectedByPlatformPaise,
          cashCollectedByDriverPaise,
          commissionOwedByDriverPaise,
          netDriverPayablePaise,
          linkedAccountId: assignment.driverProfile.razorpayAccountId,
          deferralReason,
        },
        update: {
          upiCollectedByPlatformPaise,
          cashCollectedByDriverPaise,
          commissionOwedByDriverPaise,
          netDriverPayablePaise,
          deferralReason:
            assignment.settlement?.status === "FAILED"
              ? assignment.settlement.deferralReason
              : deferralReason,
        },
      });
      return mapSettlementDto(row);
    });
  }

  public async markCommissionSettled(params: {
    assignmentId: string;
    adminUserId: string;
    adminEmail: string | null;
    notes: string;
    now?: Date;
  }): Promise<DriverSettlementDto> {
    const now = params.now ?? new Date();
    return this.prisma.$transaction(async (tx) => {
      const s = await tx.driverSettlement.findUnique({
        where: { driverAssignmentId: params.assignmentId },
      });
      if (!s) throw new AppError("Driver settlement record not found.", 404, "NOT_FOUND");
      if (s.status === "SETTLED") {
        throw new AppError("Settlement is already marked SETTLED.", 409, "ALREADY_SETTLED");
      }
      if (s.netDriverPayablePaise > 0) {
        throw new AppError(
          "Positive net driver payout must be settled via Razorpay Route or bank transfer, not cash commission receipt.",
          409,
          "SETTLEMENT_NOT_ELIGIBLE",
        );
      }
      const updated = await tx.driverSettlement.update({
        where: { id: s.id },
        data: {
          status: "SETTLED",
          commissionSettledAt: now,
          settledAt: now,
          deferralReason: null,
          failureReason: null,
        },
      });
      await tx.driverAssignment.update({
        where: { id: params.assignmentId },
        data: { payoutStatus: "SETTLED" },
      });
      await tx.adminAuditLog.create({
        data: {
          adminUserId: params.adminUserId,
          adminEmail: params.adminEmail,
          action: "MARK_COMMISSION_SETTLED",
          entityType: "DriverSettlement",
          entityId: s.id,
          reason: params.notes,
          metadataJson: {
            driverAssignmentId: params.assignmentId,
            commissionOwedByDriverPaise: s.commissionOwedByDriverPaise,
            netDriverPayablePaise: s.netDriverPayablePaise,
          },
        },
      });
      return mapSettlementDto(updated);
    });
  }

  public async updateMemberUnpaidReview(params: {
    bookingMemberId: string;
    status: "FLAGGED" | "UNDER_REVIEW" | "RESOLVED" | "WAIVED";
    notes: string;
    adminUserId: string;
    adminEmail: string | null;
  }): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const m = await tx.rideBookingMember.findUnique({ where: { id: params.bookingMemberId } });
      if (!m) throw new AppError("Booking member not found.", 404, "NOT_FOUND");
      await tx.rideBookingMember.update({
        where: { id: m.id },
        data: {
          unpaidReviewStatus: params.status,
          unpaidReviewNotes: params.notes,
          ...(params.status === "WAIVED" ? { paymentStatus: "WAIVED" } : {}),
        },
      });
      await tx.adminAuditLog.create({
        data: {
          adminUserId: params.adminUserId,
          adminEmail: params.adminEmail,
          action: "UNPAID_BOOKING_REVIEW",
          entityType: "RideBookingMember",
          entityId: m.id,
          reason: params.notes,
          metadataJson: { status: params.status, rideBookingId: m.rideBookingId },
        },
      });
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
    const [payments, refunds, settlements, bookings, members, openDisputeCount, auditLogs] =
      await Promise.all([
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
        this.prisma.rideBookingMember.findMany({
          where: {
            OR: [
              { preferredPaymentMethod: "CASH" },
              {
                paymentStatus: {
                  in: [
                    "PAID_CASH",
                    "AWAITING_CASH_CONFIRMATION",
                    "AWAITING_PAYMENT",
                    "UPI_PENDING",
                    "FAILED",
                    "DISPUTED",
                  ],
                },
              },
            ],
          },
          include: {
            passengerProfile: { include: { user: { select: { fullName: true } } } },
            rideBooking: {
              include: {
                members: { select: { id: true, totalFarePaise: true } },
                assignments: {
                  where: { status: { in: ["ACCEPTED", "COMPLETED"] } },
                  orderBy: { createdAt: "desc" },
                  take: 1,
                  include: {
                    driverProfile: { include: { user: { select: { fullName: true } } } },
                  },
                },
              },
            },
          },
          orderBy: { updatedAt: "desc" },
          take: 120,
        }),
        this.prisma.paymentDispute.count({
          where: { status: { in: ["OPEN", "UNDER_REVIEW"] } },
        }),
        this.prisma.adminAuditLog.findMany({
          where: {
            action: {
              in: [
                "INITIATE_REFUND",
                "SETTLE_DRIVER_PAYOUT",
                "MARK_COMMISSION_SETTLED",
                "UNPAID_BOOKING_REVIEW",
                "RESOLVE_DISPUTE",
                "EXPIRE_PAYMENT_TIMEOUTS",
              ],
            },
          },
          orderBy: { createdAt: "desc" },
          take: 40,
        }),
      ]);

    const cashTransactions: AdminCashTransactionDto[] = [];
    const unpaidCompletedRides: AdminUnpaidRideMemberDto[] = [];

    for (const m of members) {
      const driverName =
        m.rideBooking.assignments[0]?.driverProfile.user.fullName ?? null;
      const splitMap = computeMemberCommissionMap(
        m.rideBooking.members.map((x) => ({ id: x.id, totalFarePaise: x.totalFarePaise })),
        m.rideBooking.platformCommissionPaise,
        m.rideBooking.driverPayoutPaise,
      );
      const sp = splitMap.get(m.id) ?? {
        platformCommissionPaise: 0,
        driverPayoutSharePaise: m.totalFarePaise,
      };
      if (
        m.paymentStatus === "PAID_CASH" ||
        m.paymentStatus === "AWAITING_CASH_CONFIRMATION" ||
        (m.preferredPaymentMethod === "CASH" && m.droppedOffAt)
      ) {
        cashTransactions.push({
          bookingMemberId: m.id,
          rideBookingId: m.rideBookingId,
          passengerName: m.passengerProfile.user.fullName,
          driverName,
          amountPaise: m.totalFarePaise,
          platformCommissionPaise: sp.platformCommissionPaise,
          driverNetSharePaise: sp.driverPayoutSharePaise,
          paymentStatus: m.paymentStatus as MemberPaymentStatus,
          cashMarkedPaidByPassengerAt: m.cashMarkedPaidByPassengerAt
            ? m.cashMarkedPaidByPassengerAt.toISOString()
            : null,
          cashConfirmedByDriverAt: m.cashConfirmedByDriverAt
            ? m.cashConfirmedByDriverAt.toISOString()
            : null,
          cashReceiptNumber: m.cashReceiptNumber,
          droppedOffAt: m.droppedOffAt ? m.droppedOffAt.toISOString() : null,
        });
      }
      if (
        m.droppedOffAt &&
        !m.noShowAt &&
        (m.paymentStatus === "AWAITING_PAYMENT" ||
          m.paymentStatus === "UPI_PENDING" ||
          m.paymentStatus === "AWAITING_CASH_CONFIRMATION" ||
          m.paymentStatus === "FAILED" ||
          m.paymentStatus === "DISPUTED")
      ) {
        unpaidCompletedRides.push({
          bookingMemberId: m.id,
          rideBookingId: m.rideBookingId,
          bookingStatus: m.rideBooking.status,
          passengerName: m.passengerProfile.user.fullName,
          driverName,
          generalArea: m.generalArea,
          preferredPaymentMethod: m.preferredPaymentMethod as PreferredPaymentMethod,
          paymentStatus: m.paymentStatus as MemberPaymentStatus,
          amountDuePaise: m.totalFarePaise,
          droppedOffAt: m.droppedOffAt.toISOString(),
          paymentDueAt: m.paymentDueAt ? m.paymentDueAt.toISOString() : null,
          unpaidReviewStatus: m.unpaidReviewStatus,
          unpaidReviewNotes: m.unpaidReviewNotes,
        });
      }
    }

    const driverProfiles = await this.prisma.driverProfile.findMany({
      where: { id: { in: [...new Set(settlements.map((s) => s.driverProfileId))] } },
      include: { user: { select: { fullName: true } } },
    });
    const driverMeta = new Map(driverProfiles.map((d) => [d.id, d]));
    const balMap = new Map<string, AdminDriverCommissionBalanceDto>();
    for (const s of settlements) {
      const dm = driverMeta.get(s.driverProfileId);
      const cur = balMap.get(s.driverProfileId) ?? {
        driverProfileId: s.driverProfileId,
        driverName: dm?.user.fullName ?? null,
        vehiclePlateNumber: dm?.vehiclePlateNumber ?? "UNKNOWN",
        completedRides: 0,
        upiCollectedByPlatformPaise: 0,
        cashCollectedByDriverPaise: 0,
        totalPlatformCommissionPaise: 0,
        commissionOwedByDriverPaise: 0,
        netPayableToDriverPaise: 0,
        unsettledCount: 0,
      };
      cur.completedRides += 1;
      cur.upiCollectedByPlatformPaise += s.upiCollectedByPlatformPaise;
      cur.cashCollectedByDriverPaise += s.cashCollectedByDriverPaise;
      cur.totalPlatformCommissionPaise += s.platformCommissionPaise;
      if (s.status !== "SETTLED" && s.status !== "CANCELLED") {
        cur.commissionOwedByDriverPaise += s.commissionOwedByDriverPaise;
        cur.netPayableToDriverPaise += s.netDriverPayablePaise;
        cur.unsettledCount += 1;
      }
      balMap.set(s.driverProfileId, cur);
    }

    return buildReconciliationResponse({
      providerMode,
      routeEnabled,
      payments: payments.map(mapPaymentDto),
      cashTransactions,
      unpaidCompletedRides,
      driverCommissionBalances: [...balMap.values()],
      openDisputeCount,
      recentPaymentAuditLogs: auditLogs.map((a) => ({
        id: a.id,
        action: a.action,
        entityType: a.entityType,
        entityId: a.entityId,
        reason: a.reason,
        adminEmail: a.adminEmail,
        createdAt: a.createdAt.toISOString(),
      })),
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
  upiCollectedByPlatformPaise: number;
  cashCollectedByDriverPaise: number;
  commissionOwedByDriverPaise: number;
  netDriverPayablePaise: number;
  commissionSettledAt: Date | null;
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
  public readonly disputes = new Map<string, CreateDisputeInput & { id: string; status: string; createdAt: Date }>();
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
    const assigned = [...this.dispatchRepo.assignments.values()]
      .filter((a) => a.rideBookingId === b.id && (a.status === "ACCEPTED" || a.status === "COMPLETED"))
      .sort((a, x) => x.createdAt.getTime() - a.createdAt.getTime())[0];
    const driver = assigned ? this.authRepo.drivers.get(assigned.driverProfileId) : undefined;
    return {
      id: b.id,
      status: b.status,
      pickupTerminal: b.pickupTerminal,
      vehicleCategory: b.vehicleCategory,
      vehicleLabel: VEHICLE_SPECS[b.vehicleCategory].label,
      quoteVersion: b.quoteVersion,
      reservationExpiresAt: b.reservationExpiresAt,
      quotedGroupFarePaise: b.quotedGroupFarePaise,
      platformCommissionBps: b.platformCommissionBps,
      platformCommissionPaise: b.platformCommissionPaise,
      driverPayoutPaise: b.driverPayoutPaise,
      assignedDriverProfileId: assigned?.driverProfileId ?? b.assignedDriverProfileId ?? null,
      assignedDriverUserId: driver?.userId ?? null,
      assignedDriverAssignmentId: assigned?.id ?? null,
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
          preferredPaymentMethod: m.preferredPaymentMethod ?? "UPI",
          paymentStatus: m.paymentStatus ?? "NOT_YET_DUE",
          droppedOffAt: m.droppedOffAt ?? null,
          paymentDueAt: m.paymentDueAt ?? null,
          paidAt: m.paidAt ?? null,
          cashMarkedPaidByPassengerAt: m.cashMarkedPaidByPassengerAt ?? null,
          cashConfirmedByDriverAt: m.cashConfirmedByDriverAt ?? null,
          cashReceiptNumber: m.cashReceiptNumber ?? null,
          cashReceiptSnapshot: (m.cashReceiptSnapshotJson as PaymentReceiptDto | null) ?? null,
          noShowAt: m.noShowAt ?? null,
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
    const b = this.bookingsRepo.bookings.get(p.rideBookingId);
    const m = b?.members.find((x) => x.id === p.bookingMemberId);
    if (
      m &&
      (m.paymentStatus === "NOT_YET_DUE" ||
        m.paymentStatus === "AWAITING_PAYMENT" ||
        m.paymentStatus === "UPI_PENDING" ||
        !m.paymentStatus)
    ) {
      m.paymentStatus = "FAILED";
    }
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
    const b = this.bookingsRepo.bookings.get(p.rideBookingId);
    const m = b?.members.find((x) => x.id === p.bookingMemberId);
    if (m && m.paymentStatus === "UPI_PENDING") {
      m.paymentStatus = "AWAITING_PAYMENT";
    }
    return this.toDto(p);
  }

  public async markPaymentCapturedAndMaybeConfirmBooking(
    input: CapturePaymentInput,
  ): Promise<{ payment: PassengerPaymentDto; bookingConfirmed: boolean }> {
    const p = this.payments.get(input.paymentId);
    if (!p) throw new AppError("Payment record not found.", 404, "PAYMENT_NOT_FOUND");

    const booking = this.bookingsRepo.bookings.get(p.rideBookingId)!;
    const targetMember = booking.members.find((m) => m.id === p.bookingMemberId);
    if (targetMember?.paymentStatus === "PAID_CASH") {
      throw new AppError(
        "This journey fare has already been confirmed as paid via Cash.",
        409,
        "PAYMENT_ALREADY_COMPLETED",
      );
    }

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

    if (targetMember && targetMember.paymentStatus !== "REFUNDED") {
      targetMember.preferredPaymentMethod = "UPI";
      targetMember.paymentStatus = "PAID_UPI";
      targetMember.paidAt = input.now;
      targetMember.cashMarkedPaidByPassengerAt = null;
      targetMember.cashMarkedPaidByUserId = null;
    }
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

    const activeMembers = b.members.filter(
      (m) => !m.noShowAt && ACTIVE_RIDE_MEMBER_STATUSES.includes(m.status),
    );
    const splitMap = computeMemberCommissionMap(
      activeMembers.map((m) => ({ id: m.id, totalFarePaise: m.totalFarePaise })),
      b.platformCommissionPaise,
      b.driverPayoutPaise,
    );
    let upiCollectedByPlatformPaise = 0;
    let cashCollectedByDriverPaise = 0;
    let commissionOwedByDriverPaise = 0;
    let upiDriverSharePaise = 0;
    let allActiveMembersPaid = activeMembers.length > 0;
    for (const m of activeMembers) {
      const sp = splitMap.get(m.id)!;
      if (m.paymentStatus === "PAID_UPI") {
        upiCollectedByPlatformPaise += m.totalFarePaise;
        upiDriverSharePaise += sp.driverPayoutSharePaise;
      } else if (m.paymentStatus === "PAID_CASH") {
        cashCollectedByDriverPaise += m.totalFarePaise;
        commissionOwedByDriverPaise += sp.platformCommissionPaise;
      } else if (m.paymentStatus !== "WAIVED") {
        allActiveMembersPaid = false;
      }
    }
    const netDriverPayablePaise = upiDriverSharePaise - commissionOwedByDriverPaise;

    return {
      assignmentId: a.id,
      assignmentStatus: a.status,
      rideBookingId: b.id,
      bookingStatus: b.status,
      driverProfileId: a.driverProfileId,
      quotedGroupFarePaise: b.quotedGroupFarePaise,
      platformCommissionPaise: b.platformCommissionPaise,
      driverPayoutPaise: a.guaranteedPayoutPaise,
      upiCollectedByPlatformPaise,
      cashCollectedByDriverPaise,
      commissionOwedByDriverPaise,
      netDriverPayablePaise,
      allActiveMembersPaid,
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
          upiCollectedByPlatformPaise:
            input.upiCollectedByPlatformPaise ?? existing.upiCollectedByPlatformPaise,
          cashCollectedByDriverPaise:
            input.cashCollectedByDriverPaise ?? existing.cashCollectedByDriverPaise,
          commissionOwedByDriverPaise:
            input.commissionOwedByDriverPaise ?? existing.commissionOwedByDriverPaise,
          netDriverPayablePaise: input.netDriverPayablePaise ?? existing.netDriverPayablePaise,
          commissionSettledAt:
            input.commissionSettledAt !== undefined
              ? input.commissionSettledAt
              : existing.commissionSettledAt,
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
          upiCollectedByPlatformPaise: input.upiCollectedByPlatformPaise ?? 0,
          cashCollectedByDriverPaise: input.cashCollectedByDriverPaise ?? 0,
          commissionOwedByDriverPaise: input.commissionOwedByDriverPaise ?? 0,
          netDriverPayablePaise: input.netDriverPayablePaise ?? input.driverPayoutPaise,
          commissionSettledAt: input.commissionSettledAt ?? null,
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

  public async updateMemberPaymentState(
    bookingMemberId: string,
    patch: UpdateMemberPaymentStateInput,
  ): Promise<void> {
    for (const b of this.bookingsRepo.bookings.values()) {
      const m = b.members.find((x) => x.id === bookingMemberId);
      if (!m) continue;
      if (patch.preferredPaymentMethod !== undefined) {
        m.preferredPaymentMethod = patch.preferredPaymentMethod;
      }
      if (patch.paymentStatus !== undefined) m.paymentStatus = patch.paymentStatus;
      if (patch.paymentDueAt !== undefined) m.paymentDueAt = patch.paymentDueAt;
      if (patch.paidAt !== undefined) m.paidAt = patch.paidAt;
      if (patch.cashMarkedPaidByPassengerAt !== undefined) {
        m.cashMarkedPaidByPassengerAt = patch.cashMarkedPaidByPassengerAt;
      }
      if (patch.cashMarkedPaidByUserId !== undefined) {
        m.cashMarkedPaidByUserId = patch.cashMarkedPaidByUserId;
      }
      if (patch.cashConfirmedByDriverAt !== undefined) {
        m.cashConfirmedByDriverAt = patch.cashConfirmedByDriverAt;
      }
      if (patch.cashConfirmedByUserId !== undefined) {
        m.cashConfirmedByUserId = patch.cashConfirmedByUserId;
      }
      if (patch.cashReceiptNumber !== undefined) m.cashReceiptNumber = patch.cashReceiptNumber;
      if (patch.cashReceiptSnapshot !== undefined) {
        m.cashReceiptSnapshotJson = patch.cashReceiptSnapshot;
      }
      if (patch.unpaidReviewStatus !== undefined) m.unpaidReviewStatus = patch.unpaidReviewStatus;
      if (patch.unpaidReviewNotes !== undefined) m.unpaidReviewNotes = patch.unpaidReviewNotes;
      return;
    }
    throw new AppError("Booking member not found.", 404, "NOT_FOUND");
  }

  public async createPaymentDisputeRecord(input: CreateDisputeInput): Promise<{ id: string }> {
    const id = crypto.randomUUID();
    this.disputes.set(id, { ...input, id, status: "OPEN", createdAt: new Date() });
    await this.updateMemberPaymentState(input.bookingMemberId, { paymentStatus: "DISPUTED" });
    return { id };
  }

  public async syncRideSettlementLedger(
    rideBookingId: string,
    providerMode: PaymentProviderMode,
    _now: Date = new Date(),
  ): Promise<DriverSettlementDto | null> {
    const assignment = [...this.dispatchRepo.assignments.values()]
      .filter((a) => a.rideBookingId === rideBookingId && (a.status === "ACCEPTED" || a.status === "COMPLETED"))
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0];
    const b = this.bookingsRepo.bookings.get(rideBookingId);
    if (!assignment || !b) return null;
    const existing = [...this.settlements.values()].find(
      (s) => s.driverAssignmentId === assignment.id,
    );
    if (existing?.status === "SETTLED") return mapSettlementDto(existing);

    const ctx = await this.getDriverAssignmentForSettlement(assignment.id);
    if (!ctx) return null;
    const deferralReason = !ctx.allActiveMembersPaid
      ? "Awaiting post-ride passenger payment(s) before final settlement."
      : ctx.netDriverPayablePaise < 0
        ? `Driver owes ${Math.abs(ctx.netDriverPayablePaise)} paise platform commission from cash collections.`
        : "Awaiting settlement confirmation.";
    return this.upsertDriverSettlement({
      driverAssignmentId: assignment.id,
      rideBookingId: b.id,
      driverProfileId: assignment.driverProfileId,
      providerMode,
      status: existing?.status === "FAILED" ? "FAILED" : "DEFERRED",
      grossBookingFarePaise: b.quotedGroupFarePaise,
      platformCommissionPaise: b.platformCommissionPaise,
      driverPayoutPaise: assignment.guaranteedPayoutPaise,
      upiCollectedByPlatformPaise: ctx.upiCollectedByPlatformPaise,
      cashCollectedByDriverPaise: ctx.cashCollectedByDriverPaise,
      commissionOwedByDriverPaise: ctx.commissionOwedByDriverPaise,
      netDriverPayablePaise: ctx.netDriverPayablePaise,
      linkedAccountId: ctx.driverRazorpayAccountId,
      razorpayTransferId: existing?.razorpayTransferId ?? null,
      deferralReason,
      failureReason: existing?.failureReason ?? null,
      settledAt: null,
    });
  }

  public async markCommissionSettled(params: {
    assignmentId: string;
    adminUserId: string;
    adminEmail: string | null;
    notes: string;
    now?: Date;
  }): Promise<DriverSettlementDto> {
    const s = [...this.settlements.values()].find((x) => x.driverAssignmentId === params.assignmentId);
    if (!s) throw new AppError("Driver settlement record not found.", 404, "NOT_FOUND");
    if (s.status === "SETTLED") {
      throw new AppError("Settlement is already marked SETTLED.", 409, "ALREADY_SETTLED");
    }
    if (s.netDriverPayablePaise > 0) {
      throw new AppError(
        "Positive net driver payout must be settled via Razorpay Route or bank transfer.",
        409,
        "SETTLEMENT_NOT_ELIGIBLE",
      );
    }
    const now = params.now ?? new Date();
    s.status = "SETTLED";
    s.commissionSettledAt = now;
    s.settledAt = now;
    s.deferralReason = null;
    s.failureReason = null;
    s.updatedAt = now;
    const a = this.dispatchRepo.assignments.get(params.assignmentId);
    if (a) a.payoutStatus = "SETTLED";
    return mapSettlementDto(s);
  }

  public async updateMemberUnpaidReview(params: {
    bookingMemberId: string;
    status: "FLAGGED" | "UNDER_REVIEW" | "RESOLVED" | "WAIVED";
    notes: string;
  }): Promise<void> {
    await this.updateMemberPaymentState(params.bookingMemberId, {
      unpaidReviewStatus: params.status,
      unpaidReviewNotes: params.notes,
      ...(params.status === "WAIVED" ? { paymentStatus: "WAIVED" } : {}),
    });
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
    const cashTransactions: AdminCashTransactionDto[] = [];
    const unpaidCompletedRides: AdminUnpaidRideMemberDto[] = [];

    for (const b of this.bookingsRepo.bookings.values()) {
      const splitMap = computeMemberCommissionMap(
        b.members.map((x) => ({ id: x.id, totalFarePaise: x.totalFarePaise })),
        b.platformCommissionPaise,
        b.driverPayoutPaise,
      );
      const assigned = [...this.dispatchRepo.assignments.values()].find(
        (a) => a.rideBookingId === b.id && (a.status === "ACCEPTED" || a.status === "COMPLETED"),
      );
      const driver = assigned ? this.authRepo.drivers.get(assigned.driverProfileId) : undefined;
      const driverName = driver ? this.authRepo.users.get(driver.userId)?.fullName ?? null : null;

      for (const m of b.members) {
        const sp = splitMap.get(m.id) ?? { platformCommissionPaise: 0, driverPayoutSharePaise: m.totalFarePaise };
        const pName = this.authRepo.users.get(
          this.authRepo.passengers.get(m.passengerProfileId)?.userId ?? "",
        )?.fullName ?? null;
        if (
          m.paymentStatus === "PAID_CASH" ||
          m.paymentStatus === "AWAITING_CASH_CONFIRMATION" ||
          (m.preferredPaymentMethod === "CASH" && m.droppedOffAt)
        ) {
          cashTransactions.push({
            bookingMemberId: m.id,
            rideBookingId: b.id,
            passengerName: pName,
            driverName,
            amountPaise: m.totalFarePaise,
            platformCommissionPaise: sp.platformCommissionPaise,
            driverNetSharePaise: sp.driverPayoutSharePaise,
            paymentStatus: m.paymentStatus ?? "NOT_YET_DUE",
            cashMarkedPaidByPassengerAt: m.cashMarkedPaidByPassengerAt
              ? m.cashMarkedPaidByPassengerAt.toISOString()
              : null,
            cashConfirmedByDriverAt: m.cashConfirmedByDriverAt
              ? m.cashConfirmedByDriverAt.toISOString()
              : null,
            cashReceiptNumber: m.cashReceiptNumber ?? null,
            droppedOffAt: m.droppedOffAt ? m.droppedOffAt.toISOString() : null,
          });
        }
        if (
          m.droppedOffAt &&
          !m.noShowAt &&
          (m.paymentStatus === "AWAITING_PAYMENT" ||
            m.paymentStatus === "UPI_PENDING" ||
            m.paymentStatus === "AWAITING_CASH_CONFIRMATION" ||
            m.paymentStatus === "FAILED" ||
            m.paymentStatus === "DISPUTED")
        ) {
          unpaidCompletedRides.push({
            bookingMemberId: m.id,
            rideBookingId: b.id,
            bookingStatus: b.status,
            passengerName: pName,
            driverName,
            generalArea: m.generalArea,
            preferredPaymentMethod: m.preferredPaymentMethod ?? "UPI",
            paymentStatus: m.paymentStatus ?? "AWAITING_PAYMENT",
            amountDuePaise: m.totalFarePaise,
            droppedOffAt: m.droppedOffAt.toISOString(),
            paymentDueAt: m.paymentDueAt ? m.paymentDueAt.toISOString() : null,
            unpaidReviewStatus: m.unpaidReviewStatus ?? null,
            unpaidReviewNotes: m.unpaidReviewNotes ?? null,
          });
        }
      }
    }

    const settlements = [...this.settlements.values()]
      .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())
      .map(mapSettlementDto);
    const balMap = new Map<string, AdminDriverCommissionBalanceDto>();
    for (const s of settlements) {
      const d = this.authRepo.drivers.get(s.driverProfileId);
      const u = d ? this.authRepo.users.get(d.userId) : undefined;
      const cur = balMap.get(s.driverProfileId) ?? {
        driverProfileId: s.driverProfileId,
        driverName: u?.fullName ?? null,
        vehiclePlateNumber: d?.vehiclePlateNumber ?? "UNKNOWN",
        completedRides: 0,
        upiCollectedByPlatformPaise: 0,
        cashCollectedByDriverPaise: 0,
        totalPlatformCommissionPaise: 0,
        commissionOwedByDriverPaise: 0,
        netPayableToDriverPaise: 0,
        unsettledCount: 0,
      };
      cur.completedRides += 1;
      cur.upiCollectedByPlatformPaise += s.upiCollectedByPlatformPaise;
      cur.cashCollectedByDriverPaise += s.cashCollectedByDriverPaise;
      cur.totalPlatformCommissionPaise += s.platformCommissionPaise;
      if (s.status !== "SETTLED" && s.status !== "CANCELLED") {
        cur.commissionOwedByDriverPaise += s.commissionOwedByDriverPaise;
        cur.netPayableToDriverPaise += s.netDriverPayablePaise;
        cur.unsettledCount += 1;
      }
      balMap.set(s.driverProfileId, cur);
    }

    return buildReconciliationResponse({
      providerMode,
      routeEnabled,
      payments: [...this.payments.values()]
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
        .map((p) => this.toDto(p)),
      cashTransactions,
      unpaidCompletedRides,
      driverCommissionBalances: [...balMap.values()],
      openDisputeCount: [...this.disputes.values()].filter(
        (d) => d.status === "OPEN" || d.status === "UNDER_REVIEW",
      ).length,
      refunds: [...this.refunds.values()]
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
        .map(mapRefundDto),
      settlements,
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
