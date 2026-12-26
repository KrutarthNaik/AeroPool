import { z } from "zod";
import type { MemberPaymentStatus } from "./bookings.js";

export const PAYMENT_STATUSES = [
  "CREATED",
  "AUTHORIZED",
  "CAPTURED",
  "FAILED",
  "CANCELLED",
  "EXPIRED",
  "PARTIALLY_REFUNDED",
  "REFUNDED",
] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export const REFUND_STATUSES = ["INITIATED", "PROCESSED", "FAILED"] as const;
export type RefundStatus = (typeof REFUND_STATUSES)[number];

export const SETTLEMENT_STATUSES = [
  "PENDING",
  "DEFERRED",
  "PROCESSING",
  "SETTLED",
  "FAILED",
  "CANCELLED",
] as const;
export type SettlementStatus = (typeof SETTLEMENT_STATUSES)[number];

export const PAYMENT_PROVIDER_MODES = ["mock", "sandbox", "live"] as const;
export type PaymentProviderMode = (typeof PAYMENT_PROVIDER_MODES)[number];

/**
 * Strict schemas disallow client-supplied amounts, UPI PINs, card PAN/CVV,
 * or raw banking credentials. All payable amounts are computed server-side.
 */
export const CreatePaymentOrderSchema = z
  .object({
    bookingId: z.string().trim().min(1),
  })
  .strict();

export const VerifyPaymentSignatureSchema = z
  .object({
    razorpayOrderId: z.string().trim().min(1),
    razorpayPaymentId: z.string().trim().min(1),
    razorpaySignature: z.string().trim().min(1),
  })
  .strict();

export const CancelCheckoutOrderSchema = z
  .object({
    reason: z.string().trim().min(3).max(240).optional(),
  })
  .strict();

export const SyncPaymentStatusSchema = z
  .object({
    razorpayPaymentId: z.string().trim().min(1).optional(),
  })
  .strict();

export const CancelBookingWithRefundSchema = z
  .object({
    reason: z.string().trim().min(3).max(240).optional(),
  })
  .strict();

export const MarkCashPaidSchema = z
  .object({
    note: z.string().trim().max(240).optional(),
  })
  .strict();

export const ConfirmCashReceiptSchema = z
  .object({
    bookingMemberId: z.string().trim().min(1),
  })
  .strict();

export const OpenMemberPaymentDisputeSchema = z
  .object({
    bookingMemberId: z.string().trim().min(1).optional(),
    reason: z.string().trim().min(5).max(500),
  })
  .strict();

export const MarkNoShowSchema = z
  .object({
    bookingMemberId: z.string().trim().min(1),
    reason: z.string().trim().min(3).max(240).optional(),
  })
  .strict();

export const AdminUnpaidReviewSchema = z
  .object({
    status: z.enum(["FLAGGED", "UNDER_REVIEW", "RESOLVED", "WAIVED"]),
    notes: z.string().trim().min(3).max(500),
  })
  .strict();

export const AdminMarkCommissionSettledSchema = z
  .object({
    notes: z.string().trim().min(3).max(500),
  })
  .strict();

export const AdminInitiateRefundSchema = z
  .object({
    amountPaise: z.number().int().positive().optional(),
    reason: z.string().trim().min(3).max(240),
  })
  .strict();

export const UpdateDriverRouteAccountSchema = z
  .object({
    razorpayAccountId: z
      .string()
      .trim()
      .regex(
        /^acc_[A-Za-z0-9]{8,32}$/,
        "Must be a valid Razorpay Route linked account ID (acc_...).",
      ),
    approved: z.boolean(),
  })
  .strict();

export interface UpiCheckoutConfigDto {
  keyId: string;
  orderId: string;
  amountPaise: number;
  currency: "INR";
  name: "AeroPool";
  description: string;
  methodPreference: "upi";
  enabledMethods: readonly ["upi", "card", "netbanking"];
  method: {
    upi: boolean;
    card: boolean;
    netbanking: boolean;
    wallet: boolean;
  };
  prefill: {
    name: string | null;
    email: string | null;
    contact: string | null;
  };
  config: {
    display: {
      blocks: {
        upi: {
          name: string;
          instruments: Array<{ method: "upi" }>;
        };
        card: {
          name: string;
          instruments: Array<{ method: "card" }>;
        };
        netbanking: {
          name: string;
          instruments: Array<{ method: "netbanking" }>;
        };
      };
      sequence: ["block.upi", "block.card", "block.netbanking"];
      preferences: {
        show_default_blocks: boolean;
      };
    };
  };
  providerMode: PaymentProviderMode;
}

export interface PaymentRefundDto {
  id: string;
  paymentId: string;
  rideBookingId: string;
  providerMode: PaymentProviderMode;
  status: RefundStatus;
  amountPaise: number;
  cancellationFeePaise: number;
  reason: string;
  razorpayRefundId: string | null;
  failureReason: string | null;
  processedAt: string | null;
  createdAt: string;
}

export interface PassengerPaymentDto {
  id: string;
  rideBookingId: string;
  bookingMemberId: string;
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
  failureCode: string | null;
  failureReason: string | null;
  expiresAt: string;
  capturedAt: string | null;
  createdAt: string;
  refunds: PaymentRefundDto[];
}

export interface CreatePaymentOrderResponseDto {
  success: true;
  payment: PassengerPaymentDto;
  checkoutConfig: UpiCheckoutConfigDto;
  reusedExistingOrder: boolean;
}

export interface PaymentReceiptDto {
  receiptNumber: string;
  issuedAt: string;
  paymentId: string;
  rideBookingId: string;
  providerMode: PaymentProviderMode;
  paymentStatus: PaymentStatus | MemberPaymentStatus;
  paymentChannel?: "UPI" | "CASH";
  confirmedByDriverAt?: string | null;
  passengerMarkedCashAt?: string | null;
  currency: "INR";
  razorpayOrderId: string;
  razorpayPaymentId: string | null;
  paymentMethod: string | null;
  airportCode: "BOM";
  pickupTerminal: "T1" | "T2";
  vehicleLabel: string;
  quoteVersion: number;
  fareBreakdown: {
    baseAndPickupSharePaise: number;
    sharedSegmentsPaise: number;
    exclusiveDetourPaise: number;
    tollSharePaise: number;
    totalPaidPaise: number;
    refundedPaise: number;
    netPaidPaise: number;
    soloFarePaise: number;
    savingsPaise: number;
  };
  marketplaceSplit: {
    platformGrossCommissionPaise: number;
    driverEarningsSharePaise: number;
  };
}

export interface DriverSettlementDto {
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
  commissionSettledAt: string | null;
  linkedAccountId: string | null;
  razorpayTransferId: string | null;
  deferralReason: string | null;
  failureReason: string | null;
  settledAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AdminCashTransactionDto {
  bookingMemberId: string;
  rideBookingId: string;
  passengerName: string | null;
  driverName: string | null;
  amountPaise: number;
  platformCommissionPaise: number;
  driverNetSharePaise: number;
  paymentStatus: MemberPaymentStatus;
  cashMarkedPaidByPassengerAt: string | null;
  cashConfirmedByDriverAt: string | null;
  cashReceiptNumber: string | null;
  droppedOffAt: string | null;
}

export interface AdminUnpaidRideMemberDto {
  bookingMemberId: string;
  rideBookingId: string;
  bookingStatus: string;
  passengerName: string | null;
  driverName: string | null;
  generalArea: string;
  preferredPaymentMethod: "UPI" | "CASH";
  paymentStatus: MemberPaymentStatus;
  amountDuePaise: number;
  droppedOffAt: string | null;
  paymentDueAt: string | null;
  unpaidReviewStatus: string | null;
  unpaidReviewNotes: string | null;
}

export interface AdminDriverCommissionBalanceDto {
  driverProfileId: string;
  driverName: string | null;
  vehiclePlateNumber: string;
  completedRides: number;
  upiCollectedByPlatformPaise: number;
  cashCollectedByDriverPaise: number;
  totalPlatformCommissionPaise: number;
  commissionOwedByDriverPaise: number;
  netPayableToDriverPaise: number;
  unsettledCount: number;
}

export interface AdminReconciliationDiscrepancyDto {
  code: string;
  severity: "WARN" | "ERROR";
  bookingId: string | null;
  paymentId: string | null;
  message: string;
}

export interface AdminPaymentReconciliationDto {
  success: true;
  providerMode: PaymentProviderMode;
  routeEnabled: boolean;
  summary: {
    totalGrossCapturedPaise: number;
    totalUpiCapturedPaise: number;
    totalCashConfirmedPaise: number;
    totalPlatformCommissionPaise: number;
    totalDriverEarningsPaise: number;
    totalCashCommissionOwedPaise: number;
    totalRefundedPaise: number;
    totalSettledDriverPayoutsPaise: number;
    pendingDeferredPayoutsPaise: number;
    capturedPaymentCount: number;
    failedPaymentCount: number;
    refundedCount: number;
    failedSettlementCount: number;
    unpaidCompletedMemberCount: number;
    unpaidCompletedBalancePaise: number;
    openDisputeCount: number;
    discrepancyCount: number;
  };
  payments: PassengerPaymentDto[];
  cashTransactions: AdminCashTransactionDto[];
  unpaidCompletedRides: AdminUnpaidRideMemberDto[];
  driverCommissionBalances: AdminDriverCommissionBalanceDto[];
  refunds: PaymentRefundDto[];
  settlements: DriverSettlementDto[];
  discrepancies: AdminReconciliationDiscrepancyDto[];
  recentPaymentAuditLogs: Array<{
    id: string;
    action: string;
    entityType: string;
    entityId: string;
    reason: string | null;
    adminEmail: string | null;
    createdAt: string;
  }>;
}
