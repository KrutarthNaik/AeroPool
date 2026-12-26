import { z } from "zod";
import type { RideBookingStatus, RideMemberStatus } from "./bookings.js";
import type { VehicleCategory } from "./matching.js";

export const SAFETY_INCIDENT_CATEGORIES = [
  "NONE",
  "UNSAFE_DRIVING",
  "HARASSMENT",
  "ROUTE_DEVIATION",
  "OVERCHARGING",
  "VEHICLE_CONDITION",
  "OTHER",
] as const;
export type SafetyIncidentCategory = (typeof SAFETY_INCIDENT_CATEGORIES)[number];

export const SOS_ALERT_STATUSES = ["OPEN", "ACKNOWLEDGED", "INVESTIGATING", "RESOLVED"] as const;
export type SosAlertStatus = (typeof SOS_ALERT_STATUSES)[number];

export const NOTIFICATION_EVENT_TYPES = [
  "MATCH_FOUND",
  "RIDE_REQUEST",
  "BOOKING_CONFIRMED",
  "DRIVER_ARRIVED",
  "FLIGHT_DELAY",
  "RIDE_REMINDER",
  "PAYMENT_VERIFIED",
  "RIDE_CANCELLED",
  "RIDE_COMPLETED",
  "SOS_ALERT",
  "GUARDIAN_BOARDED",
  "GUARDIAN_TRIP_STARTED",
  "GUARDIAN_DELAY",
  "GUARDIAN_DROPPED_OFF",
  "GUARDIAN_SAFETY_ALERT",
  "SAFETY_CHECKIN",
  "SAFETY_ANOMALY",
  "MANIFEST_CHANGED",
  "SAFE_EXIT_REQUESTED",
  "PAYMENT_DUE",
  "CASH_PAYMENT_CLAIMED",
  "CASH_PAYMENT_CONFIRMED",
  "PAYMENT_DISPUTED",
] as const;
export type NotificationEventType = (typeof NOTIFICATION_EVENT_TYPES)[number];

export const EMERGENCY_CONTACTS_INDIA = [
  { label: "National Emergency", number: "112", description: "All-in-one India emergency response" },
  { label: "Mumbai Police", number: "100", description: "Direct Mumbai Police helpline" },
  { label: "Women's Helpline", number: "1091", description: "24x7 women safety assistance" },
  { label: "Ambulance", number: "108", description: "Medical emergency response" },
] as const;

export const DriverLocationPingSchema = z
  .object({
    latitude: z
      .number()
      .finite()
      .min(-90)
      .max(90),
    longitude: z
      .number()
      .finite()
      .min(-180)
      .max(180),
    heading: z.number().finite().min(0).max(360).optional(),
    speedKmh: z.number().finite().min(0).max(180).optional(),
    accuracyMeters: z.number().finite().min(0).max(5000).optional(),
    consentGranted: z.literal(true, {
      errorMap: () => ({ message: "Explicit driver GPS sharing consent is required." }),
    }),
  })
  .strict();

export const CreateTripShareLinkSchema = z
  .object({
    expiresInMinutes: z.coerce.number().int().min(15).max(360).default(120),
    recipientLabel: z.string().trim().max(80).optional(),
  })
  .strict();

export const TriggerSosAlertSchema = z
  .object({
    rideBookingId: z.string().trim().min(1).optional(),
    latitude: z.number().finite().min(-90).max(90).optional(),
    longitude: z.number().finite().min(-180).max(180).optional(),
    notes: z.string().trim().min(3).max(500),
    trustedContactShared: z.boolean().default(false),
  })
  .strict();

export const UpdateSosAlertStatusSchema = z
  .object({
    status: z.enum(["ACKNOWLEDGED", "RESOLVED"]),
  })
  .strict();

export const SubmitRideFeedbackSchema = z
  .object({
    targetUserId: z.string().trim().min(1).optional(),
    rating: z.coerce.number().int().min(1).max(5),
    safetyCategory: z.enum(SAFETY_INCIDENT_CATEGORIES).default("NONE"),
    comment: z.string().trim().max(500).optional(),
  })
  .strict();

export const RegisterPushTokenSchema = z
  .object({
    provider: z.enum(["FCM", "ONESIGNAL"]).default("FCM"),
    token: z.string().trim().min(16).max(512),
    platform: z.enum(["WEB", "ANDROID", "IOS"]).default("WEB"),
  })
  .strict();

/**
 * Masks full personal names for co-passengers and public share viewers.
 * Example: "Asha Mehta" -> "Asha M."
 */
export function maskPersonName(fullName: string | null | undefined): string {
  const cleaned = (fullName ?? "").trim();
  if (!cleaned) return "Verified Rider";
  const parts = cleaned.split(/\s+/);
  const first = parts[0]!;
  if (parts.length === 1) return first;
  const lastInitial = parts[parts.length - 1]![0]?.toUpperCase() ?? "";
  return lastInitial ? `${first} ${lastInitial}.` : first;
}

/**
 * Masks phone numbers so unnecessary personal contact info is never exposed.
 * Example: "+919876543210" -> "+91******3210"
 */
export function maskPhoneNumber(phone: string | null | undefined): string {
  const cleaned = (phone ?? "").trim();
  if (!cleaned) return "";
  if (cleaned.length <= 4) return "****";
  const tail = cleaned.slice(-4);
  const prefix = cleaned.startsWith("+91") ? "+91" : cleaned.slice(0, 2);
  const maskedLen = Math.max(4, cleaned.length - prefix.length - 4);
  return `${prefix}${"*".repeat(maskedLen)}${tail}`;
}

export interface LiveLocationPointDto {
  latitude: number;
  longitude: number;
  heading: number | null;
  speedKmh: number | null;
  accuracyMeters: number | null;
  estimatedEtaMinutes: number | null;
  lastPingAt: string;
}

export interface TrackingPassengerProgressDto {
  dropOffOrder: number;
  displayName: string;
  generalArea: string;
  verificationStatus: "VERIFIED" | "PENDING" | "REJECTED";
  memberStatus: RideMemberStatus;
  boardedAt: string | null;
  droppedOffAt: string | null;
  isCurrentUser: boolean;
}

export interface LiveRideTrackingDto {
  bookingId: string;
  bookingStatus: RideBookingStatus;
  airportCode: "BOM";
  pickupTerminal: "T1" | "T2";
  vehicleCategory: VehicleCategory;
  vehicleLabel: string;
  vehicleMakeModel: string | null;
  vehicleColor?: string | null;
  vehiclePlateNumber: string | null;
  driverVerified: boolean;
  driverDisplayName: string | null;
  driverPhoneMasked: string | null;
  trackingActive: boolean;
  driverConsentGranted: boolean;
  gpsAgeSeconds: number | null;
  isGpsStale: boolean;
  staleThresholdSeconds: number;
  estimatedEtaMinutes: number | null;
  lastLocation: LiveLocationPointDto | null;
  passengers: TrackingPassengerProgressDto[];
  backgroundGpsNotice: string;
  monitoringHonestyNotice?: string;
  stoppedAt: string | null;
}

export interface TripShareLinkDto {
  id: string;
  rideBookingId: string;
  recipientLabel: string | null;
  expiresAt: string;
  revokedAt: string | null;
  createdAt: string;
  shareUrl?: string;
}

export interface PublicSharedTripDto {
  bookingId: string;
  bookingStatus: RideBookingStatus;
  airportCode: "BOM";
  pickupTerminal: "T1" | "T2";
  vehicleLabel: string;
  vehicleColor?: string | null;
  vehiclePlateNumber: string | null;
  driverVerified: boolean;
  driverDisplayName: string | null;
  trackingActive: boolean;
  gpsAgeSeconds: number | null;
  isGpsStale: boolean;
  estimatedEtaMinutes: number | null;
  lastLocation: LiveLocationPointDto | null;
  emergencyPostExitLocation?: LiveLocationPointDto | null;
  dropOffAreas: string[];
  passengerJourneyEnded?: boolean;
  continueOnEmergencyExit?: boolean;
  expiresAt: string;
}

export interface SafetySosAlertDto {
  id: string;
  rideBookingId: string | null;
  reporterRole: string;
  latitude: number | null;
  longitude: number | null;
  notes: string;
  trustedContactShared: boolean;
  emergencyServicesAutoContacted: boolean;
  status: SosAlertStatus;
  createdAt: string;
  resolvedAt: string | null;
  emergencyDisclaimer: string;
  emergencyContacts: typeof EMERGENCY_CONTACTS_INDIA;
}

export interface RideFeedbackDto {
  id: string;
  rideBookingId: string;
  targetUserId: string;
  rating: number;
  safetyCategory: SafetyIncidentCategory;
  comment: string | null;
  createdAt: string;
}

export interface NotificationLogDto {
  id: string;
  rideBookingId: string | null;
  eventType: NotificationEventType;
  title: string;
  body: string;
  providerMode: string;
  deliveryStatus: string;
  createdAt: string;
}

export interface OneSignalIdentityDto {
  enabled: boolean;
  appId: string | null;
  externalId: string;
  identityVerificationEnabled: boolean;
  identityJwt: string | null;
}

export interface AdminSafetyOverviewDto {
  success: true;
  openSosCount: number;
  alerts: SafetySosAlertDto[];
  safetyReports: Array<{
    id: string;
    rideBookingId: string;
    rating: number;
    safetyCategory: SafetyIncidentCategory;
    comment: string | null;
    createdAt: string;
  }>;
}
