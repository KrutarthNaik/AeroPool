import { z } from "zod";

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
  paymentStatus: PaymentStatus;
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
  linkedAccountId: string | null;
  razorpayTransferId: string | null;
  deferralReason: string | null;
  failureReason: string | null;
  settledAt: string | null;
  createdAt: string;
  updatedAt: string;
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
    totalPlatformCommissionPaise: number;
    totalDriverEarningsPaise: number;
    totalRefundedPaise: number;
    totalSettledDriverPayoutsPaise: number;
    pendingDeferredPayoutsPaise: number;
    capturedPaymentCount: number;
    failedPaymentCount: number;
    refundedCount: number;
    failedSettlementCount: number;
    discrepancyCount: number;
  };
  payments: PassengerPaymentDto[];
  refunds: PaymentRefundDto[];
  settlements: DriverSettlementDto[];
  discrepancies: AdminReconciliationDiscrepancyDto[];
}
