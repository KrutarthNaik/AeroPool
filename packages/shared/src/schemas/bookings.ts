import { z } from "zod";
import type { VehicleCategory } from "./matching.js";

export const RIDE_BOOKING_STATUSES = [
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
] as const;
export type RideBookingStatus = (typeof RIDE_BOOKING_STATUSES)[number];

export const ALLOWED_RIDE_STATE_TRANSITIONS: Readonly<
  Record<RideBookingStatus, readonly RideBookingStatus[]>
> = {
  SEARCHING: ["MATCHED", "CANCELLED", "EXPIRED"],
  MATCHED: ["AWAITING_ACCEPTANCE", "CANCELLED", "EXPIRED"],
  AWAITING_ACCEPTANCE: ["AWAITING_PAYMENT", "CONFIRMED", "CANCELLED", "EXPIRED"],
  AWAITING_PAYMENT: ["AWAITING_ACCEPTANCE", "CONFIRMED", "CANCELLED", "EXPIRED"],
  CONFIRMED: ["AWAITING_ACCEPTANCE", "DRIVER_ASSIGNED", "CANCELLED"],
  DRIVER_ASSIGNED: ["PICKUP", "CANCELLED"],
  PICKUP: ["IN_PROGRESS", "CANCELLED"],
  IN_PROGRESS: ["COMPLETED"],
  COMPLETED: [],
  CANCELLED: [],
  EXPIRED: [],
};

export function isValidRideTransition(
  from: RideBookingStatus,
  to: RideBookingStatus,
): boolean {
  return ALLOWED_RIDE_STATE_TRANSITIONS[from].includes(to);
}

export const DEPARTURE_MODES = ["DEPART_IMMEDIATELY", "WAIT_FOR_MORE"] as const;
export type DepartureMode = (typeof DEPARTURE_MODES)[number];

export const RIDE_MEMBER_STATUSES = [
  "RESERVED",
  "ACCEPTED",
  "REACCEPTANCE_REQUIRED",
  "DECLINED",
  "CANCELLED",
  "EXPIRED",
] as const;
export type RideMemberStatus = (typeof RIDE_MEMBER_STATUSES)[number];

export const ACTIVE_RIDE_MEMBER_STATUSES: readonly RideMemberStatus[] = [
  "RESERVED",
  "ACCEPTED",
  "REACCEPTANCE_REQUIRED",
];

export const PREFERRED_PAYMENT_METHODS = ["UPI", "CASH"] as const;
export type PreferredPaymentMethod = (typeof PREFERRED_PAYMENT_METHODS)[number];

export const MEMBER_PAYMENT_STATUSES = [
  "NOT_YET_DUE",
  "AWAITING_PAYMENT",
  "UPI_PENDING",
  "AWAITING_CASH_CONFIRMATION",
  "PAID_UPI",
  "PAID_CASH",
  "FAILED",
  "DISPUTED",
  "REFUNDED",
  "WAIVED",
] as const;
export type MemberPaymentStatus = (typeof MEMBER_PAYMENT_STATUSES)[number];

export interface OperatorRateCardPaise {
  category: VehicleCategory;
  label: string;
  maxSeats: number;
  maxLuggageUnits: number;
  baseFarePaise: number;
  perKmPaise: number;
  perMinPaise: number;
  airportPickupChargePaise: number;
  tollEstimatePaise: number;
}

/**
 * Operator-approved Mumbai Airport (BOM) rate cards stored strictly in integer paise
 * (1 INR = 100 paise) to prevent floating-point rounding drift.
 */
export const OPERATOR_RATE_CARDS_PAISE: Readonly<
  Record<VehicleCategory, OperatorRateCardPaise>
> = {
  SEDAN: {
    category: "SEDAN",
    label: "Premium Sedan",
    maxSeats: 3,
    maxLuggageUnits: 4,
    baseFarePaise: 24000, // ₹240.00
    perKmPaise: 2200, // ₹22.00/km
    perMinPaise: 250, // ₹2.50/min
    airportPickupChargePaise: 12000, // ₹120.00 BOM parking/pickup fee
    tollEstimatePaise: 4500, // ₹45.00 default corridor toll estimate
  },
  SUV: {
    category: "SUV",
    label: "Premium SUV",
    maxSeats: 4,
    maxLuggageUnits: 6,
    baseFarePaise: 36000, // ₹360.00
    perKmPaise: 2800, // ₹28.00/km
    perMinPaise: 300, // ₹3.00/min
    airportPickupChargePaise: 15000, // ₹150.00
    tollEstimatePaise: 4500,
  },
  XL_VAN: {
    category: "XL_VAN",
    label: "Executive MPV / XL",
    maxSeats: 6,
    maxLuggageUnits: 9,
    baseFarePaise: 52000, // ₹520.00
    perKmPaise: 3400, // ₹34.00/km
    perMinPaise: 350, // ₹3.50/min
    airportPickupChargePaise: 18000, // ₹180.00
    tollEstimatePaise: 4500,
  },
};

export function formatPaiseToInr(paise: number): string {
  const safe = Number.isFinite(paise) ? Math.round(paise) : 0;
  const sign = safe < 0 ? "-" : "";
  const abs = Math.abs(safe);
  const rupees = Math.floor(abs / 100);
  const rem = abs % 100;
  return `${sign}₹${rupees.toLocaleString("en-IN")}.${String(rem).padStart(2, "0")}`;
}

export const CreateBookingRequestSchema = z
  .object({
    tripId: z.string().trim().min(1),
    candidateTripIds: z.array(z.string().trim().min(1)).min(1).max(5),
    departureMode: z.enum(DEPARTURE_MODES).default("DEPART_IMMEDIATELY"),
    preferredPaymentMethod: z.enum(PREFERRED_PAYMENT_METHODS).optional(),
    tollPaiseOverride: z.coerce.number().int().min(0).max(200000).optional(),
  })
  .strict();

export const RespondBookingRequestSchema = z
  .object({
    action: z.enum(["ACCEPT", "DECLINE"]),
    expectedQuoteVersion: z.coerce.number().int().min(1),
    preferredPaymentMethod: z.enum(PREFERRED_PAYMENT_METHODS).optional(),
  })
  .strict();

export const UpdatePaymentPreferenceSchema = z
  .object({
    preferredPaymentMethod: z.enum(PREFERRED_PAYMENT_METHODS),
  })
  .strict();

export const JoinWaitingBookingSchema = z
  .object({
    tripId: z.string().trim().min(1),
  })
  .strict();

export const UpdateBookingDepartureModeSchema = z
  .object({
    departureMode: z.enum(DEPARTURE_MODES),
  })
  .strict();

export const TransitionRideStateSchema = z
  .object({
    targetStatus: z.enum(RIDE_BOOKING_STATUSES),
    reason: z.string().trim().min(2).max(240).optional(),
  })
  .strict();

export interface FareSegmentAllocationDto {
  segmentIndex: number;
  label: string;
  distanceMeters: number;
  durationSeconds: number;
  ridersSharingCount: number;
  segmentTotalPaise: number;
  allocatedPaise: number;
  isExclusiveDetour: boolean;
}

export interface PassengerFareBreakdownDto {
  baseAndPickupSharePaise: number;
  sharedSegmentsPaise: number;
  exclusiveDetourPaise: number;
  tollSharePaise: number;
  totalFarePaise: number;
  soloFarePaise: number;
  savingsPaise: number;
  savingsPercent: number;
  segments: FareSegmentAllocationDto[];
}

export interface RideBookingMemberDto {
  id?: string;
  isCurrentUser: boolean;
  maskedFirstName?: string;
  completedJourneyCount?: number;
  companionsVerified?: boolean;
  manifestAcceptedVersion?: number | null;
  arrivalConfirmedAt?: string | null;
  status: RideMemberStatus;
  verificationStatus: "VERIFIED";
  generalArea: string;
  terminalCode: "T1" | "T2";
  seatCount: number;
  luggageCount: number;
  dropOffOrder: number;
  estimatedWaitingMinutes: number;
  additionalTravelMinutes: number;
  acceptedQuoteVersion: number | null;
  quoteLockedAt: string | null;
  boardingOtp?: string | null;
  boardedAt?: string | null;
  droppedOffAt?: string | null;
  preferredPaymentMethod: PreferredPaymentMethod;
  paymentStatus: MemberPaymentStatus;
  paymentDueAt: string | null;
  paidAt: string | null;
  cashMarkedPaidByPassengerAt: string | null;
  cashConfirmedByDriverAt: string | null;
  cashReceiptNumber: string | null;
  noShowAt: string | null;
  fareBreakdown: PassengerFareBreakdownDto;
}

export interface RideBookingDto {
  id: string;
  status: RideBookingStatus;
  departureMode: DepartureMode;
  airportCode: "BOM";
  pickupTerminal: "T1" | "T2";
  crossTerminal: boolean;
  vehicleCategory: VehicleCategory;
  vehicleLabel: string;
  quoteVersion: number;
  plannedPickupAt: string;
  waitDeadlineAt: string;
  reservationExpiresAt: string;
  totalSeatsUsed: number;
  maxSeats: number;
  totalLuggageUnits: number;
  maxLuggageUnits: number;
  totalDistanceMeters: number;
  totalDurationSeconds: number;
  quotedGroupFarePaise: number;
  baseFarePaise: number;
  pickupChargePaise: number;
  tollPaise: number;
  distanceChargePaise: number;
  timeChargePaise: number;
  platformCommissionBps: number;
  platformCommissionPaise: number;
  driverPayoutPaise: number;
  activeMemberCount: number;
  acceptedMemberCount: number;
  reacceptanceRequiredCount: number;
  manifestVersion?: number;
  safetyPreferences?: {
    womenOnlyPassengers: boolean;
    womanDriverRequired: boolean;
    noSoloLegRequired: boolean;
  };
  driverVerificationSummary?: {
    verified: boolean;
    displayName: string;
    vehicleMakeModel: string;
    vehiclePlateNumber: string;
    vehicleCategory: VehicleCategory;
    womanDriverVerified: boolean;
  } | null;
  cancellationReason: string | null;
  currentUserTripId: string;
  currentUserMemberStatus: RideMemberStatus;
  currentUserSummary: RideBookingMemberDto;
  members: RideBookingMemberDto[];
  createdAt: string;
  updatedAt: string;
}
