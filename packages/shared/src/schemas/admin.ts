import { z } from "zod";
import type { VerificationStatus } from "./auth.js";
import type { RideBookingStatus } from "./bookings.js";
import type { DriverAvailabilityStatus } from "./driver.js";
import type { VehicleCategory } from "./matching.js";
import type { PaymentProviderMode, SettlementStatus } from "./payments.js";
import type { SafetyIncidentCategory, SosAlertStatus } from "./realtime-safety.js";

/**
 * Masks sensitive identity or vehicle document references so administrators
 * see only a short suffix unless specifically reviewing the masked submission.
 */
export function maskDocumentReference(reference: string | null | undefined): string {
  const cleaned = (reference ?? "").trim();
  if (!cleaned) return "N/A";
  const compact = cleaned.replace(/\s+/g, "");
  if (compact.length <= 4) return "••••";
  return `••••${compact.slice(-4)}`;
}

export const PAYMENT_DISPUTE_STATUSES = [
  "OPEN",
  "UNDER_REVIEW",
  "RESOLVED_REFUNDED",
  "REJECTED",
] as const;
export type PaymentDisputeStatus = (typeof PAYMENT_DISPUTE_STATUSES)[number];

export const AIRPORT_TERMINAL_TYPES = ["DOMESTIC", "INTERNATIONAL", "MIXED"] as const;
export type AirportTerminalType = (typeof AIRPORT_TERMINAL_TYPES)[number];

export const AdminPaginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(10),
  search: z
    .string()
    .trim()
    .max(120)
    .optional()
    .transform((v) => (v && v.length > 0 ? v : undefined)),
});

export interface PaginatedResultDto<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export const AdminVerificationsQuerySchema = AdminPaginationQuerySchema.extend({
  kind: z.enum(["passenger", "driver"]).default("passenger"),
  status: z.enum(["PENDING", "VERIFIED", "REJECTED"]).optional(),
  accountState: z.enum(["all", "active", "suspended"]).default("all"),
});

export const SuspendUserSchema = z
  .object({
    suspended: z.boolean(),
    reason: z.string().trim().min(3, "Reason must be at least 3 characters.").max(500),
  })
  .strict();

export const AdminVehiclesQuerySchema = AdminPaginationQuerySchema.extend({
  category: z.enum(["SEDAN", "SUV", "XL_VAN"]).optional(),
  status: z.enum(["PENDING", "VERIFIED", "REJECTED"]).optional(),
});

const OptionalDateString = z
  .union([
    z.literal("").transform(() => null),
    z.null(),
    z
      .string()
      .trim()
      .refine((v) => !Number.isNaN(Date.parse(v)), "Valid ISO date is required."),
  ])
  .optional();

export const AdminUpdateVehicleSchema = z
  .object({
    partnerOperatorName: z.string().trim().max(100).optional().nullable(),
    vehicleCategory: z.enum(["SEDAN", "SUV", "XL_VAN"]).optional(),
    vehicleMakeModel: z.string().trim().min(2).max(80).optional(),
    seatCapacity: z.coerce.number().int().min(1).max(8).optional(),
    luggageCapacity: z.coerce.number().int().min(1).max(12).optional(),
    preferredTerminal: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z0-9]{1,10}$/, "Terminal code must be 1-10 alphanumeric characters.")
      .optional(),
    licenseExpiryDate: OptionalDateString,
    insuranceExpiryDate: OptionalDateString,
    permitExpiryDate: OptionalDateString,
    verificationStatus: z.enum(["PENDING", "VERIFIED", "REJECTED"]).optional(),
    rejectionReason: z.string().trim().min(3).max(500).optional(),
    reason: z.string().trim().min(3, "Audit reason must be at least 3 characters.").max(500),
  })
  .strict()
  .refine(
    (d) => d.verificationStatus !== "REJECTED" || Boolean(d.rejectionReason?.trim()),
    {
      message: "rejectionReason is required when rejecting vehicle approval.",
      path: ["rejectionReason"],
    },
  );

export const AdminAirportZonesQuerySchema = AdminPaginationQuerySchema.extend({
  airportCode: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{3}$/)
    .optional(),
  activeOnly: z
    .enum(["true", "false"])
    .optional()
    .transform((v) => v === "true"),
});

export const CreateAirportZoneSchema = z
  .object({
    airportCode: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z]{3}$/, "Airport code must be a 3-letter IATA code (e.g. BOM)."),
    terminalCode: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z0-9]{1,10}$/, "Terminal code must be 1-10 alphanumeric characters (e.g. T2)."),
    name: z.string().trim().min(3).max(120),
    terminalType: z.enum(AIRPORT_TERMINAL_TYPES).default("INTERNATIONAL"),
    pickupZoneLabel: z.string().trim().min(3).max(140),
    latitude: z.coerce.number().finite().min(-90).max(90),
    longitude: z.coerce.number().finite().min(-180).max(180),
    isActive: z.boolean().default(true),
  })
  .strict();

export const UpdateAirportZoneSchema = z
  .object({
    name: z.string().trim().min(3).max(120).optional(),
    terminalType: z.enum(AIRPORT_TERMINAL_TYPES).optional(),
    pickupZoneLabel: z.string().trim().min(3).max(140).optional(),
    latitude: z.coerce.number().finite().min(-90).max(90).optional(),
    longitude: z.coerce.number().finite().min(-180).max(180).optional(),
    isActive: z.boolean().optional(),
  })
  .strict();

export const UpdatePricingRuleSchema = z
  .object({
    baseFarePaise: z.coerce.number().int().min(0).max(5_000_000),
    perKmPaise: z.coerce.number().int().min(0).max(500_000),
    perMinutePaise: z.coerce.number().int().min(0).max(100_000),
    airportPickupChargePaise: z.coerce.number().int().min(0).max(500_000),
    tollEstimatePaise: z.coerce.number().int().min(0).max(500_000),
    platformCommissionBps: z.coerce.number().int().min(0).max(5000),
    minSavingsBps: z.coerce.number().int().min(0).max(5000),
    reservationTtlMinutes: z.coerce.number().int().min(2).max(60),
    reason: z.string().trim().min(3, "Audit reason must be at least 3 characters.").max(300),
  })
  .strict();

export const AdminRidesQuerySchema = AdminPaginationQuerySchema.extend({
  status: z
    .enum([
      "SEARCHING",
      "MATCHED",
      "AWAITING_ACCEPTANCE",
      "AWAITING_PAYMENT",
      "CONFIRMED",
      "DRIVER_ASSIGNED",
      "PICKUP",
      "IN_PROGRESS",
      "COMPLETED",
      "CANCELLED",
      "EXPIRED",
    ])
    .optional(),
  activeOnly: z
    .enum(["true", "false"])
    .optional()
    .transform((v) => v === "true"),
  terminalCode: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9]{1,10}$/)
    .optional(),
});

export const AdminLiveDriversQuerySchema = AdminPaginationQuerySchema.extend({
  availability: z.enum(["OFFLINE", "ONLINE", "ON_TRIP"]).optional(),
  terminalCode: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9]{1,10}$/)
    .optional(),
});

export const AdminCancelRideSchema = z
  .object({
    reason: z.string().trim().min(3).max(300),
  })
  .strict();

export const AdminDisputesQuerySchema = AdminPaginationQuerySchema.extend({
  status: z.enum(PAYMENT_DISPUTE_STATUSES).optional(),
});

export const CreatePaymentDisputeSchema = z
  .object({
    paymentId: z.string().trim().min(1),
    reason: z.string().trim().min(3).max(500),
  })
  .strict();

export const ResolvePaymentDisputeSchema = z
  .object({
    status: z.enum(["UNDER_REVIEW", "RESOLVED_REFUNDED", "REJECTED"]),
    resolutionNotes: z.string().trim().min(3).max(500),
    issueRefundAmountPaise: z.coerce.number().int().min(1).max(50_000_000).optional(),
    memberPaymentResolution: z.enum(["PAID_CASH", "AWAITING_PAYMENT", "WAIVED"]).optional(),
  })
  .strict();

export const AdminIncidentsQuerySchema = AdminPaginationQuerySchema.extend({
  type: z.enum(["all", "sos", "complaints"]).default("all"),
  status: z.enum(["OPEN", "ACKNOWLEDGED", "RESOLVED"]).optional(),
  category: z
    .enum([
      "NONE",
      "UNSAFE_DRIVING",
      "HARASSMENT",
      "ROUTE_DEVIATION",
      "OVERCHARGING",
      "VEHICLE_CONDITION",
      "OTHER",
    ])
    .optional(),
});

export const AdminAuditLogsQuerySchema = AdminPaginationQuerySchema.extend({
  action: z.string().trim().max(80).optional(),
  entityType: z.string().trim().max(60).optional(),
});

export const AdminAnalyticsQuerySchema = z.object({
  airportCode: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{3}$/)
    .optional(),
  from: z
    .string()
    .trim()
    .refine((v) => !Number.isNaN(Date.parse(v)), "Invalid 'from' date.")
    .optional(),
  to: z
    .string()
    .trim()
    .refine((v) => !Number.isNaN(Date.parse(v)), "Invalid 'to' date.")
    .optional(),
});

export interface AdminVerificationRecordDto {
  kind: "passenger" | "driver";
  profileId: string;
  userId: string;
  fullName: string | null;
  email: string | null;
  phoneMasked: string | null;
  isActive: boolean;
  isMockIdentity: boolean;
  status: VerificationStatus;
  documentLabel: string;
  documentReferenceMasked: string;
  vehicleSummary: string | null;
  hasExpiredDocuments: boolean;
  submittedAt: string;
  reviewedAt: string | null;
  rejectionReason: string | null;
}

export interface AdminVehicleRecordDto {
  driverProfileId: string;
  userId: string;
  driverName: string | null;
  driverActive: boolean;
  isMockIdentity: boolean;
  partnerOperatorName: string | null;
  vehicleCategory: VehicleCategory;
  vehicleMakeModel: string;
  vehiclePlateNumber: string;
  seatCapacity: number;
  luggageCapacity: number;
  preferredTerminal: string;
  availabilityStatus: DriverAvailabilityStatus;
  verificationStatus: VerificationStatus;
  licenseExpiryDate: string;
  insuranceExpiryDate: string | null;
  permitExpiryDate: string | null;
  rcReferenceMasked: string;
  permitReferenceMasked: string | null;
  hasExpiredDocuments: boolean;
  rejectionReason: string | null;
  updatedAt: string;
}

export interface AdminAirportZoneDto {
  id: string;
  airportCode: string;
  terminalCode: string;
  name: string;
  terminalType: AirportTerminalType;
  pickupZoneLabel: string;
  latitude: number;
  longitude: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AdminPricingRuleDto {
  vehicleCategory: VehicleCategory;
  baseFarePaise: number;
  perKmPaise: number;
  perMinutePaise: number;
  airportPickupChargePaise: number;
  tollEstimatePaise: number;
  platformCommissionBps: number;
  minSavingsBps: number;
  reservationTtlMinutes: number;
  source: "database" | "default";
  updatedById: string | null;
  updatedAt: string | null;
}

export interface AdminRideMonitorDto {
  bookingId: string;
  status: RideBookingStatus;
  airportCode: string;
  pickupTerminal: string;
  vehicleCategory: VehicleCategory;
  passengerCount: number;
  totalSeatsUsed: number;
  maxSeats: number;
  quotedGroupFarePaise: number;
  platformCommissionPaise: number;
  driverPayoutPaise: number;
  dropOffAreas: string[];
  driverName: string | null;
  driverPhoneMasked: string | null;
  vehiclePlateNumber: string | null;
  plannedPickupAt: string;
  cancellationReason: string | null;
  updatedAt: string;
}

export interface AdminLiveDriverDto {
  driverProfileId: string;
  userId: string;
  fullName: string | null;
  phoneMasked: string | null;
  isActive: boolean;
  vehicleCategory: VehicleCategory;
  vehicleMakeModel: string;
  vehiclePlateNumber: string;
  seatCapacity: number;
  luggageCapacity: number;
  availabilityStatus: DriverAvailabilityStatus;
  preferredTerminal: string;
  verificationStatus: VerificationStatus;
  lastLocationAt: string | null;
  hasActiveAssignment: boolean;
}

export interface AdminPaymentDisputeDto {
  id: string;
  paymentId: string | null;
  bookingMemberId?: string | null;
  paymentChannel?: "UPI" | "CASH";
  openedByRole?: string;
  rideBookingId: string;
  razorpayOrderId: string;
  amountPaise: number;
  refundedAmountPaise: number;
  paymentStatus: string;
  status: PaymentDisputeStatus;
  reason: string;
  resolutionNotes: string | null;
  openedByUserId: string;
  resolvedById: string | null;
  createdAt: string;
  resolvedAt: string | null;
  updatedAt: string;
}

export interface AdminIncidentItemDto {
  id: string;
  kind: "SOS" | "COMPLAINT";
  rideBookingId: string | null;
  status: SosAlertStatus | "REPORTED";
  safetyCategory: SafetyIncidentCategory;
  rating: number | null;
  summary: string;
  reporterRole: string;
  trustedContactShared: boolean;
  createdAt: string;
  resolvedAt: string | null;
}

export interface AdminAuditLogDto {
  id: string;
  adminUserId: string;
  adminEmail: string | null;
  action: string;
  entityType: string;
  entityId: string;
  reason: string | null;
  metadata: Record<string, unknown> | null;
  createdAt: string;
}

export interface AdminDemandRouteDto {
  airportCode: string;
  terminalCode: string;
  generalArea: string;
  tripCount: number;
  completedCount: number;
  cancelledCount: number;
}

export interface AdminBusinessAnalyticsDto {
  success: true;
  generatedAt: string;
  filters: {
    airportCode: string | null;
    from: string | null;
    to: string | null;
  };
  totalPassengers: number;
  activePassengers: number;
  totalDrivers: number;
  verifiedDrivers: number;
  completedRides: number;
  cancelledRides: number;
  activeRides: number;
  totalTrips: number;
  matchedOrCompletedTrips: number;
  matchingSuccessRatePercent: number | null;
  averageWaitingMinutes: number | null;
  waitingSampleCount: number;
  averagePassengerSavingsPaise: number | null;
  averagePassengerSavingsPercent: number | null;
  savingsSampleCount: number;
  averageVehicleOccupancyPercent: number | null;
  occupancySampleCount: number;
  grossBookingValuePaise: number;
  platformGrossCommissionPaise: number;
  driverPayouts: {
    totalPaise: number;
    settledPaise: number;
    deferredOrPendingPaise: number;
    byStatus: Partial<Record<SettlementStatus, number>>;
  };
  refundedTotalPaise: number;
  paymentProviderModes: PaymentProviderMode[];
  topDemandRoutes: AdminDemandRouteDto[];
}
