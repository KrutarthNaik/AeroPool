import { z } from "zod";
import type { SafetyPoolingPreference } from "./aeroshield.js";
import type { LuggageSize, MatchingPreference } from "./trips.js";

export const VEHICLE_CATEGORIES = ["SEDAN", "SUV", "XL_VAN"] as const;
export type VehicleCategory = (typeof VEHICLE_CATEGORIES)[number];

export interface VehicleSpec {
  category: VehicleCategory;
  label: string;
  maxSeats: number;
  maxLuggageUnits: number;
  baseFareInr: number;
  perKmInr: number;
  perMinInr: number;
}

export const VEHICLE_SPECS: Readonly<Record<VehicleCategory, VehicleSpec>> = {
  SEDAN: {
    category: "SEDAN",
    label: "Premium Sedan",
    maxSeats: 3,
    maxLuggageUnits: 4,
    baseFareInr: 300,
    perKmInr: 22,
    perMinInr: 2.5,
  },
  SUV: {
    category: "SUV",
    label: "Premium SUV",
    maxSeats: 4,
    maxLuggageUnits: 6,
    baseFareInr: 450,
    perKmInr: 28,
    perMinInr: 3.0,
  },
  XL_VAN: {
    category: "XL_VAN",
    label: "Executive MPV / XL",
    maxSeats: 6,
    maxLuggageUnits: 9,
    baseFareInr: 650,
    perKmInr: 34,
    perMinInr: 3.5,
  },
};

export const LUGGAGE_UNIT_WEIGHTS: Readonly<Record<LuggageSize, number>> = {
  SMALL: 0.75,
  MEDIUM: 1.0,
  LARGE: 1.5,
  MIXED: 1.2,
};

export function computeLuggageUnits(luggageCount: number, luggageSize: LuggageSize): number {
  if (luggageCount <= 0) return 0;
  return Number((luggageCount * LUGGAGE_UNIT_WEIGHTS[luggageSize]).toFixed(2));
}

export const MATCH_GROUP_STATUSES = [
  "PROPOSED",
  "CONFIRMED",
  "EXPIRED",
  "CANCELLED",
] as const;
export type MatchGroupStatus = (typeof MATCH_GROUP_STATUSES)[number];

export const MATCH_MEMBER_STATUSES = ["ALLOCATED", "CANCELLED", "EXPIRED"] as const;
export type MatchMemberStatus = (typeof MATCH_MEMBER_STATUSES)[number];

export const DEFAULT_MATCHING_WEIGHTS = {
  routeCompatibility: 0.45,
  pickupTiming: 0.25,
  additionalTravelTime: 0.15,
  luggageCompatibility: 0.1,
  sameFlightPreference: 0.05,
} as const;

export const MatchingWeightsSchema = z
  .object({
    routeCompatibility: z.coerce.number().finite().min(0).max(1),
    pickupTiming: z.coerce.number().finite().min(0).max(1),
    additionalTravelTime: z.coerce.number().finite().min(0).max(1),
    luggageCompatibility: z.coerce.number().finite().min(0).max(1),
    sameFlightPreference: z.coerce.number().finite().min(0).max(1),
  })
  .refine(
    (w) => {
      const sum =
        w.routeCompatibility +
        w.pickupTiming +
        w.additionalTravelTime +
        w.luggageCompatibility +
        w.sameFlightPreference;
      return Math.abs(sum - 1) <= 0.001;
    },
    { message: "Matching score weights must sum to 1.0." },
  );
export type MatchingWeights = z.infer<typeof MatchingWeightsSchema>;

/**
 * Strips street/flat/building identifiers so co-passengers only see a general
 * neighborhood/area (e.g. "Bandra West, Mumbai") and never an exact home address.
 */
export function extractGeneralDestinationArea(address: string): string {
  // Pin-only labels can contain exact coordinate pairs; never expose them in match previews.
  if (/[-+]?\d{1,3}\.\d+\s*,\s*[-+]?\d{1,3}\.\d+/.test(address)) return "Pinned destination";
  const cleaned = address
    .replace(/\b(flat|apt|apartment|unit|floor|flr|plot|shop|house|room|suite|wing|building|bldg|tower|block|gate|door|no\.?)\s*[a-z0-9\-\/]+/gi, "")
    .replace(/^\s*#?\d+[a-z\-\/]*\s*,?\s*/i, "")
    .trim();

  const parts = cleaned
    .split(",")
    .map((p) => p.replace(/\b\d{6}\b/g, "").trim())
    .filter((p) => p.length > 0 && !/^(india|maharashtra|in)$/i.test(p));

  if (parts.length === 0) return "Destination area";
  if (parts.length === 1) return parts[0]!;

  // Remove overly granular road/lane prefix if a neighborhood and city follow.
  const filtered = parts.filter(
    (p, idx) =>
      idx === parts.length - 1 ||
      !/\b(road|rd|street|st|lane|ln|marg|avenue|ave|cross|gali|sector\s+\d+\s+block)\b/i.test(p),
  );
  const chosen = filtered.length >= 2 ? filtered : parts;
  return chosen.slice(-2).join(", ");
}

export const FindMatchesQuerySchema = z.object({
  maxGroups: z.coerce.number().int().min(1).max(5).default(5),
});

export const ConfirmMatchRequestSchema = z
  .object({
    tripId: z.string().trim().min(1),
    candidateTripIds: z.array(z.string().trim().min(1)).min(1).max(5),
  })
  .strict();

export interface MatchStopDto {
  sequenceOrder: number;
  generalArea: string;
  isCurrentUser: boolean;
  estimatedDropoffAt: string;
  legDurationSeconds: number;
  legDistanceMeters: number;
}

export interface MatchScoreBreakdownDto {
  totalScore: number;
  routeCompatibility: number;
  pickupTiming: number;
  additionalTravelTime: number;
  luggageCompatibility: number;
  sameFlightPreference: number;
  weights: MatchingWeights;
}

export interface MatchPassengerSummaryDto {
  isCurrentUser: boolean;
  maskedFirstName?: string;
  completedJourneyCount?: number;
  companionsVerified?: boolean;
  safetyPreference?: SafetyPoolingPreference;
  noSoloLegPreference?: boolean;
  verificationStatus: "VERIFIED";
  terminalCode: "T1" | "T2";
  flightBand: "SAME_FLIGHT" | "DIFFERENT_FLIGHT";
  seatCount: number;
  luggageCount: number;
  luggageSize: LuggageSize;
  generalArea: string;
  estimatedWaitingMinutes: number;
  additionalTravelMinutes: number;
  soloFareInr: number;
  sharedFareInr: number;
  estimatedSavingsInr: number;
  savingsPercent: number;
  dropOffOrder: number;
  matchingPreference: MatchingPreference;
}

export interface MatchCandidateDto {
  candidateKey: string;
  candidateTripIds: string[];
  compatiblePassengerCount: number;
  totalPassengers: number;
  allVerified: true;
  airportCode: "BOM";
  pickupTerminal: "T1" | "T2";
  crossTerminal: boolean;
  plannedPickupAt: string;
  expiresAt: string;
  vehicleCategory: VehicleCategory;
  vehicleLabel: string;
  totalSeatsUsed: number;
  maxSeats: number;
  totalLuggageUnits: number;
  maxLuggageUnits: number;
  totalDistanceMeters: number;
  totalDurationSeconds: number;
  groupTotalFareInr: number;
  sameFlightCount: number;
  differentFlightCount: number;
  generalAreas: string[];
  score: MatchScoreBreakdownDto;
  stops: MatchStopDto[];
  passengers: MatchPassengerSummaryDto[];
  currentUserSummary: MatchPassengerSummaryDto;
  attribution: string;
  estimationNote: string;
}

export interface MatchCandidatesResponseDto {
  success: true;
  eligible: boolean;
  ineligibleReason?: string;
  safetyAdvisory?: string;
  tripId: string;
  candidatesEvaluated: number;
  providerMode: "mock" | "live";
  matches: MatchCandidateDto[];
}

export interface MatchGroupDto {
  id: string;
  status: MatchGroupStatus;
  airportCode: "BOM";
  pickupTerminal: "T1" | "T2";
  crossTerminal: boolean;
  vehicleCategory: VehicleCategory;
  vehicleLabel: string;
  plannedPickupAt: string;
  expiresAt: string;
  totalDistanceMeters: number;
  totalDurationSeconds: number;
  totalFareInr: number;
  matchScore: number;
  scoreBreakdown: MatchScoreBreakdownDto;
  totalSeatsUsed: number;
  totalLuggageUnits: number;
  compatiblePassengerCount: number;
  generalAreas: string[];
  stops: MatchStopDto[];
  passengers: MatchPassengerSummaryDto[];
  currentUserTripId: string;
  currentUserMemberStatus: MatchMemberStatus;
  currentUserSummary: MatchPassengerSummaryDto;
  createdAt: string;
  updatedAt: string;
}
