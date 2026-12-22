import { z } from "zod";
import type { IntegrationMode } from "../types/roles.js";
import { TerminalCodeSchema } from "./auth.js";

export const TRIP_REQUEST_STATUSES = [
  "UNMATCHED",
  "MATCHED",
  "CANCELLED",
  "COMPLETED",
] as const;
export type TripRequestStatus = (typeof TRIP_REQUEST_STATUSES)[number];

export const FLIGHT_STATUSES = [
  "SCHEDULED",
  "EN_ROUTE",
  "DELAYED",
  "LANDED",
  "CANCELLED",
  "UNKNOWN",
] as const;
export type FlightStatus = (typeof FLIGHT_STATUSES)[number];

export const ARRIVAL_TIME_SOURCES = ["AVIATIONSTACK", "MANUAL", "FLIGHTAWARE"] as const;
export type ArrivalTimeSource = (typeof ARRIVAL_TIME_SOURCES)[number];

export const FLIGHT_FALLBACK_REASONS = [
  "UNAVAILABLE",
  "QUOTA_EXCEEDED",
  "FUTURE_FLIGHT",
  "MISSING_KEY",
  "API_ERROR",
] as const;
export type FlightFallbackReason = (typeof FLIGHT_FALLBACK_REASONS)[number];

export const LUGGAGE_SIZES = ["SMALL", "MEDIUM", "LARGE", "MIXED"] as const;
export type LuggageSize = (typeof LUGGAGE_SIZES)[number];

export const MATCHING_PREFERENCES = [
  "SAME_FLIGHT_ONLY",
  "SAME_OR_DIFFERENT_FLIGHT",
] as const;
export type MatchingPreference = (typeof MATCHING_PREFERENCES)[number];

export const TRAVEL_PROOF_STATUSES = [
  "NOT_SUBMITTED",
  "CONSENT_RECORDED",
  "VERIFIED",
  "REJECTED",
] as const;
export type TravelProofStatus = (typeof TRAVEL_PROOF_STATUSES)[number];

// Mumbai Metropolitan Region (MMR) bounding box for BOM airport rideshare validation
export const MUMBAI_SERVICE_BOUNDS = {
  minLat: 18.75,
  maxLat: 19.55,
  minLng: 72.65,
  maxLng: 73.35,
} as const;

export function isWithinMumbaiBounds(lat: number, lng: number): boolean {
  return (
    lat >= MUMBAI_SERVICE_BOUNDS.minLat &&
    lat <= MUMBAI_SERVICE_BOUNDS.maxLat &&
    lng >= MUMBAI_SERVICE_BOUNDS.minLng &&
    lng <= MUMBAI_SERVICE_BOUNDS.maxLng
  );
}

export const AirportCodeSchema = z.literal("BOM");

export const FlightNumberSchema = z
  .string()
  .trim()
  .toUpperCase()
  .transform((val) => val.replace(/\s+/g, ""))
  .refine(
    (val) => /^[A-Z0-9]{2,3}\d{1,4}[A-Z]?$/.test(val),
    "Flight number must be valid IATA/ICAO format (e.g. 6E501, AI101, UK945)",
  );

export const ArrivalDateSchema = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Arrival date must be in YYYY-MM-DD format");

const CoordinatesSchema = {
  destinationLatitude: z.coerce
    .number()
    .finite()
    .min(-90)
    .max(90),
  destinationLongitude: z.coerce
    .number()
    .finite()
    .min(-180)
    .max(180),
};

export const FlightLookupQuerySchema = z.object({
  airportCode: AirportCodeSchema.default("BOM"),
  flightNumber: FlightNumberSchema,
  arrivalDate: ArrivalDateSchema,
  forceRefresh: z
    .enum(["true", "false"])
    .optional()
    .transform((v) => v === "true"),
});

export const PlaceAutocompleteQuerySchema = z.object({
  query: z.string().trim().min(2, "Enter at least 2 characters").max(120),
  airportCode: AirportCodeSchema.default("BOM"),
});

export const GeocodeQuerySchema = z
  .object({
    placeId: z.string().trim().min(1).max(200).optional(),
    address: z.string().trim().min(3).max(250).optional(),
    airportCode: AirportCodeSchema.default("BOM"),
  })
  .refine((d) => Boolean(d.placeId || d.address), {
    message: "Either placeId or address is required.",
  });

export const ReverseGeocodeQuerySchema = z.object({
  latitude: z.coerce.number().finite().min(-90).max(90),
  longitude: z.coerce.number().finite().min(-180).max(180),
  airportCode: AirportCodeSchema.default("BOM"),
});

export const RouteMatrixPointSchema = z
  .object({
    latitude: z.coerce.number().finite().min(-90).max(90),
    longitude: z.coerce.number().finite().min(-180).max(180),
  })
  .strict();

export const RouteMatrixRequestSchema = z
  .object({
    airportCode: AirportCodeSchema.default("BOM"),
    sources: z.array(RouteMatrixPointSchema).min(1).max(10),
    targets: z.array(RouteMatrixPointSchema).min(1).max(10),
  })
  .strict()
  .superRefine((data, ctx) => {
    data.sources.forEach((pt, idx) => {
      if (!isWithinMumbaiBounds(pt.latitude, pt.longitude)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["sources", idx],
          message: "Source coordinate must be within the Mumbai Metropolitan Region service area.",
        });
      }
    });
    data.targets.forEach((pt, idx) => {
      if (!isWithinMumbaiBounds(pt.latitude, pt.longitude)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["targets", idx],
          message: "Target coordinate must be within the Mumbai Metropolitan Region service area.",
        });
      }
    });
  });

export const RouteEstimateRequestSchema = z
  .object({
    airportCode: AirportCodeSchema.default("BOM"),
    terminalCode: TerminalCodeSchema,
    ...CoordinatesSchema,
  })
  .strict()
  .refine(
    (d) => isWithinMumbaiBounds(d.destinationLatitude, d.destinationLongitude),
    {
      message: "Destination must be within the Mumbai Metropolitan Region service area.",
      path: ["destinationLatitude"],
    },
  );

export const CreateTripRequestSchema = z
  .object({
    airportCode: AirportCodeSchema.default("BOM"),
    terminalCode: TerminalCodeSchema,
    flightNumber: FlightNumberSchema,
    arrivalDate: ArrivalDateSchema,
    arrivalTimeSource: z.enum(ARRIVAL_TIME_SOURCES).default("AVIATIONSTACK"),
    manualArrivalTime: z
      .string()
      .trim()
      .refine((v) => !Number.isNaN(Date.parse(v)), "Valid ISO arrival datetime is required")
      .optional(),
    destinationPlaceId: z.string().trim().max(200).optional(),
    destinationAddress: z.string().trim().min(3).max(300),
    ...CoordinatesSchema,
    seatCount: z.coerce.number().int().min(1).max(4).default(1),
    luggageCount: z.coerce.number().int().min(0).max(6).default(1),
    luggageSize: z.enum(LUGGAGE_SIZES).default("MEDIUM"),
    pickupReadinessMinutes: z.coerce.number().int().min(10).max(180).default(30),
    maxWaitingMinutes: z.coerce.number().int().min(10).max(180).default(45),
    maxAdditionalTravelMinutes: z.coerce.number().int().min(5).max(120).default(30),
    matchingPreference: z
      .enum(MATCHING_PREFERENCES)
      .default("SAME_OR_DIFFERENT_FLIGHT"),
    optInPooling: z.boolean().optional().default(true),
    womenOnlyPreference: z.boolean().optional().default(false),
    allowCrossTerminal: z.boolean().optional().default(false),
    maxCoPassengers: z.coerce.number().int().min(1).max(5).optional().default(3),
    boardingPassConsent: z.boolean().optional().default(false),
    boardingPassRef: z.string().trim().min(4).max(64).optional().or(z.literal("")),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (!isWithinMumbaiBounds(data.destinationLatitude, data.destinationLongitude)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["destinationLatitude"],
        message: "Destination must be within the Mumbai Metropolitan Region service area.",
      });
    }

    if (data.arrivalTimeSource === "MANUAL" && !data.manualArrivalTime) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["manualArrivalTime"],
        message: "Manual arrival time is required when flight data is entered manually.",
      });
    }

    if (data.boardingPassRef && !data.boardingPassConsent) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["boardingPassConsent"],
        message:
          "Explicit consent is required to submit a boarding-pass travel proof reference.",
      });
    }
  });

export const UpdateTripRequestSchema = z
  .object({
    terminalCode: TerminalCodeSchema.optional(),
    arrivalTimeSource: z.enum(ARRIVAL_TIME_SOURCES).optional(),
    manualArrivalTime: z
      .string()
      .trim()
      .refine((v) => !Number.isNaN(Date.parse(v)), "Valid ISO arrival datetime is required")
      .optional(),
    destinationPlaceId: z.string().trim().max(200).optional(),
    destinationAddress: z.string().trim().min(3).max(300).optional(),
    destinationLatitude: z.coerce.number().finite().min(-90).max(90).optional(),
    destinationLongitude: z.coerce.number().finite().min(-180).max(180).optional(),
    seatCount: z.coerce.number().int().min(1).max(4).optional(),
    luggageCount: z.coerce.number().int().min(0).max(6).optional(),
    luggageSize: z.enum(LUGGAGE_SIZES).optional(),
    pickupReadinessMinutes: z.coerce.number().int().min(10).max(180).optional(),
    maxWaitingMinutes: z.coerce.number().int().min(10).max(180).optional(),
    maxAdditionalTravelMinutes: z.coerce.number().int().min(5).max(120).optional(),
    matchingPreference: z.enum(MATCHING_PREFERENCES).optional(),
    optInPooling: z.boolean().optional(),
    womenOnlyPreference: z.boolean().optional(),
    allowCrossTerminal: z.boolean().optional(),
    maxCoPassengers: z.coerce.number().int().min(1).max(5).optional(),
    boardingPassConsent: z.boolean().optional(),
    boardingPassRef: z.string().trim().min(4).max(64).optional().or(z.literal("")),
  })
  .strict()
  .superRefine((data, ctx) => {
    const hasLat = data.destinationLatitude !== undefined;
    const hasLng = data.destinationLongitude !== undefined;
    if (hasLat !== hasLng) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["destinationLatitude"],
        message: "Both destinationLatitude and destinationLongitude must be provided together.",
      });
    }
    if (
      hasLat &&
      hasLng &&
      !isWithinMumbaiBounds(data.destinationLatitude!, data.destinationLongitude!)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["destinationLatitude"],
        message: "Destination must be within the Mumbai Metropolitan Region service area.",
      });
    }
    if (data.boardingPassRef && data.boardingPassConsent === false) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["boardingPassConsent"],
        message: "Explicit consent is required to submit a boarding-pass reference.",
      });
    }
  });

export interface FlightLookupResultDto {
  available: boolean;
  providerMode: IntegrationMode;
  providerName?: "aviationstack" | "mock";
  cached: boolean;
  airportCode: "BOM";
  flightNumber: string;
  arrivalDate: string;
  terminalCode: "T1" | "T2" | null;
  flightStatus: FlightStatus;
  scheduledArrivalAt: string | null;
  estimatedArrivalAt: string | null;
  delayMinutes: number;
  airlineName: string | null;
  originAirport: string | null;
  departureAirport?: string | null;
  arrivalAirport?: string | null;
  departureScheduledAt?: string | null;
  quotaRemaining?: number | null;
  quotaLimit?: number | null;
  fallbackReason?: FlightFallbackReason | null;
  message: string;
}

export interface PlaceSuggestionDto {
  placeId: string;
  primaryText: string;
  secondaryText: string;
  description: string;
}

export interface PlaceAutocompleteResponseDto {
  success: true;
  providerMode: "mock" | "live";
  cached: boolean;
  suggestions: PlaceSuggestionDto[];
}

export interface GeocodeResultDto {
  success: true;
  providerMode: "mock" | "live";
  cached: boolean;
  placeId: string;
  formattedAddress: string;
  latitude: number;
  longitude: number;
  withinServiceArea: boolean;
}

export interface RouteEstimateDto {
  success: true;
  providerMode: "mock" | "live";
  cached: boolean;
  originTerminal: "T1" | "T2";
  distanceMeters: number;
  durationSeconds: number;
  summary: string;
  polyline: string | null;
  coordinates?: [number, number][];
  attribution: string;
  estimationNote: string;
}

export interface RouteMatrixCellDto {
  sourceIndex: number;
  targetIndex: number;
  distanceMeters: number;
  durationSeconds: number;
}

export interface RouteMatrixResponseDto {
  success: true;
  providerMode: "mock" | "live";
  cached: boolean;
  units: "metric";
  cells: RouteMatrixCellDto[];
  attribution: string;
  estimationNote: string;
}

export interface PassengerTripDto {
  id: string;
  passengerProfileId: string;
  status: TripRequestStatus;
  airportCode: "BOM";
  terminalCode: "T1" | "T2";
  flightNumber: string;
  arrivalDate: string;
  flightStatus: FlightStatus;
  flightProviderMode: IntegrationMode;
  arrivalTimeSource: ArrivalTimeSource;
  scheduledArrivalAt: string | null;
  estimatedArrivalAt: string;
  delayMinutes: number;
  destinationPlaceId: string | null;
  destinationAddress: string;
  destinationLatitude: number;
  destinationLongitude: number;
  routeDistanceMeters: number;
  routeDurationSeconds: number;
  routeSummary: string;
  routePolyline: string | null;
  seatCount: number;
  luggageCount: number;
  luggageSize: LuggageSize;
  pickupReadinessMinutes: number;
  maxWaitingMinutes: number;
  maxAdditionalTravelMinutes: number;
  pickupWindowStart: string;
  pickupWindowEnd: string;
  matchingPreference: MatchingPreference;
  optInPooling: boolean;
  womenOnlyPreference: boolean;
  allowCrossTerminal: boolean;
  maxCoPassengers: number;
  travelProofStatus: TravelProofStatus;
  travelProofConsentAt: string | null;
  travelProofMethod: string | null;
  cancelledAt: string | null;
  createdAt: string;
  updatedAt: string;
}
