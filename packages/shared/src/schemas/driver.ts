import { z } from "zod";
import { TerminalCodeSchema } from "./auth.js";
import type {
  MemberPaymentStatus,
  PreferredPaymentMethod,
  RideBookingStatus,
} from "./bookings.js";
import { VEHICLE_CATEGORIES, type VehicleCategory } from "./matching.js";
import type { DriverSettlementDto } from "./payments.js";

export const DRIVER_AVAILABILITY_STATUSES = ["OFFLINE", "ONLINE", "ON_TRIP"] as const;
export type DriverAvailabilityStatus = (typeof DRIVER_AVAILABILITY_STATUSES)[number];

export const DRIVER_ASSIGNMENT_STATUSES = [
  "OFFERED",
  "ACCEPTED",
  "DECLINED",
  "TIMED_OUT",
  "CANCELLED",
  "COMPLETED",
] as const;
export type DriverAssignmentStatus = (typeof DRIVER_ASSIGNMENT_STATUSES)[number];

export const DRIVER_PAYOUT_STATUSES = [
  "PENDING",
  "SCHEDULED",
  "SETTLED",
  "CANCELLED",
] as const;
export type DriverPayoutStatus = (typeof DRIVER_PAYOUT_STATUSES)[number];

export const UpdateDriverVehicleSchema = z
  .object({
    partnerOperatorName: z
      .union([z.literal("").transform(() => undefined), z.string().trim().min(2).max(100)])
      .optional(),
    vehicleCategory: z.enum(VEHICLE_CATEGORIES),
    vehicleMakeModel: z.string().trim().min(2).max(80),
    vehicleColor: z
      .union([z.literal("").transform(() => undefined), z.string().trim().min(2).max(40)])
      .optional(),
    seatCapacity: z.coerce.number().int().min(1).max(6),
    luggageCapacity: z.coerce.number().int().min(1).max(9),
  })
  .strict();

export const UpdateDriverAvailabilitySchema = z
  .object({
    availabilityStatus: z.enum(["ONLINE", "OFFLINE"]),
    preferredTerminal: TerminalCodeSchema.optional(),
    currentLatitude: z.coerce.number().finite().min(-90).max(90).optional(),
    currentLongitude: z.coerce.number().finite().min(-180).max(180).optional(),
  })
  .strict()
  .superRefine((data, ctx) => {
    const hasLat = data.currentLatitude !== undefined;
    const hasLng = data.currentLongitude !== undefined;
    if (hasLat !== hasLng) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["currentLatitude"],
        message: "Both currentLatitude and currentLongitude must be provided together.",
      });
    }

  });

export const RespondAssignmentSchema = z
  .object({
    action: z.enum(["ACCEPT", "DECLINE"]),
    reason: z.string().trim().min(2).max(240).optional(),
  })
  .strict();

export const VerifyBoardingOtpSchema = z
  .object({
    bookingMemberId: z.string().trim().min(1),
    otp: z
      .string()
      .trim()
      .regex(/^\d{4,6}$/, "Boarding OTP must be a 4-6 digit numeric code."),
  })
  .strict();

export const MarkPassengerDropoffSchema = z
  .object({
    bookingMemberId: z.string().trim().min(1),
  })
  .strict();

export const DriverCancelAssignmentSchema = z
  .object({
    reason: z.string().trim().min(3).max(240),
  })
  .strict();

export interface DriverStopNavigationDto {
  bookingMemberId: string;
  dropOffOrder: number;
  generalArea: string;
  seatCount: number;
  luggageCount: number;
  boardedAt: string | null;
  droppedOffAt: string | null;
  estimatedAdditionalMinutes: number;
  lockedFarePaise: number;
  preferredPaymentMethod: PreferredPaymentMethod;
  paymentStatus: MemberPaymentStatus;
  paymentDueAt: string | null;
  paidAt: string | null;
  cashMarkedPaidByPassengerAt: string | null;
  cashConfirmedByDriverAt: string | null;
  cashReceiptNumber: string | null;
  platformCommissionPaise: number;
  driverNetSharePaise: number;
  noShowAt: string | null;
}

export interface DriverAssignmentDto {
  id: string;
  rideBookingId: string;
  driverProfileId: string;
  bookingStatus: RideBookingStatus;
  status: DriverAssignmentStatus;
  pickupTerminal: "T1" | "T2";
  pickupInstructions: string;
  vehicleCategory: VehicleCategory;
  vehicleLabel: string;
  passengerCount: number;
  totalSeatsUsed: number;
  totalLuggageUnits: number;
  totalDistanceMeters: number;
  totalDurationSeconds: number;
  estimatedPickupEtaMinutes: number;
  dispatchScore: number;
  guaranteedPayoutPaise: number;
  payoutStatus: DriverPayoutStatus;
  offerExpiresAt: string;
  acceptedAt: string | null;
  completedAt: string | null;
  cancellationReason: string | null;
  plannedPickupAt: string;
  consolidatedAreas: string[];
  stops: DriverStopNavigationDto[];
  createdAt: string;
  updatedAt: string;
}

export interface DriverCandidateRankDto {
  driverProfileId: string;
  vehicleCategory: VehicleCategory;
  pickupEtaMinutes: number;
  distanceToTerminalMeters: number;
  suitabilityScore: number;
  terminalReadinessScore: number;
  totalScore: number;
}

export interface DriverEarningsSummaryDto {
  completedTrips: number;
  totalEarnedPaise: number;
  dailyEarnedPaise: number;
  monthlyEarnedPaise: number;
  totalGrossFarePaise: number;
  totalPlatformCommissionPaise: number;
  totalDriverNetEarningsPaise: number;
  totalUpiCollectedPaise: number;
  totalCashCollectedPaise: number;
  outstandingCommissionPayablePaise: number;
  outstandingDriverPayoutReceivablePaise: number;
  unpaidPassengerCount: number;
  unpaidPassengerBalancePaise: number;
  pendingPayoutPaise: number;
  scheduledPayoutPaise: number;
  settledPayoutPaise: number;
  settlements: DriverSettlementDto[];
}

export interface DriverDispatchConsoleDto {
  success: true;
  activeAirport: "BOM";
  availabilityStatus: DriverAvailabilityStatus;
  preferredTerminal: "T1" | "T2";
  partnerOperatorName: string | null;
  vehicleCategory: VehicleCategory;
  vehicleColor?: string | null;
  seatCapacity: number;
  luggageCapacity: number;
  compliant: boolean;
  complianceReasons: string[];
  currentOffer: DriverAssignmentDto | null;
  activeAssignment: DriverAssignmentDto | null;
  tripHistory: DriverAssignmentDto[];
  earnings: DriverEarningsSummaryDto;
}
