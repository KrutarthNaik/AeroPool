import { z } from "zod";
import type { VerificationStatus } from "./auth.js";
import type { RideBookingStatus } from "./bookings.js";
import type { VehicleCategory } from "./matching.js";

export const AEROSHIELD_CODE_OF_CONDUCT_VERSION = "AEROSHIELD-1.0";

export const AEROSHIELD_CODE_OF_CONDUCT_CLAUSES = [
  {
    id: "NO_HARASSMENT",
    title: "Zero Harassment or Intimidation",
    body: "Unwanted comments, staring, verbal abuse, coercion, threats, or any form of sexual or non-sexual harassment toward drivers or co-passengers is strictly prohibited.",
  },
  {
    id: "NO_DISCRIMINATION",
    title: "No Discrimination",
    body: "Treat every rider and driver with dignity regardless of gender, identity, religion, caste, region, disability, or language.",
  },
  {
    id: "PERSONAL_BOUNDARIES",
    title: "Respect Personal Boundaries",
    body: "Maintain respectful seating space, keep conversations consensual, avoid requesting personal phone numbers or home addresses, and respect silence.",
  },
  {
    id: "NO_UNAUTHORIZED_RECORDING",
    title: "No Unauthorized Photography or Recording",
    body: "Do not photograph, film, audio-record, or livestream drivers, co-passengers, luggage, or boarding credentials without explicit consent.",
  },
  {
    id: "SAFE_CONDUCT_AND_SOBRIETY",
    title: "Safe Conduct & Vehicle Rules",
    body: "Wear seatbelts, never distract the driver, follow agreed drop-off sequence, and comply with legal safety directions.",
  },
  {
    id: "ACCOUNTABILITY",
    title: "Confidential Reporting & Human Review",
    body: "Misconduct may be reported confidentially through the AeroShield Safety Center. Account restrictions follow human review with a documented appeal pathway.",
  },
] as const;

export const GENDER_ELIGIBILITY_STATUSES = [
  "NOT_REQUESTED",
  "PENDING_REVIEW",
  "VERIFIED_WOMAN",
  "REJECTED",
] as const;
export type GenderEligibilityStatus = (typeof GENDER_ELIGIBILITY_STATUSES)[number];

export const SAFETY_POOLING_PREFERENCES = [
  "STANDARD_VERIFIED",
  "WOMEN_ONLY_PASSENGERS",
  "WOMAN_DRIVER_PREFERRED",
  "WOMEN_ONLY_AND_WOMAN_DRIVER",
] as const;
export type SafetyPoolingPreference = (typeof SAFETY_POOLING_PREFERENCES)[number];

export const SAFETY_POOLING_PREFERENCE_LABELS: Readonly<Record<SafetyPoolingPreference, string>> = {
  STANDARD_VERIFIED: "Standard verified pooling",
  WOMEN_ONLY_PASSENGERS: "Women-only co-passengers",
  WOMAN_DRIVER_PREFERRED: "Woman driver (where available)",
  WOMEN_ONLY_AND_WOMAN_DRIVER: "Women-only passengers & woman driver",
};

export const COMPANION_VERIFICATION_STATUSES = ["PENDING", "VERIFIED", "REJECTED"] as const;
export type CompanionVerificationStatus = (typeof COMPANION_VERIFICATION_STATUSES)[number];

export const SAFETY_INCIDENT_SEVERITIES = ["LOW", "MEDIUM", "HIGH", "CRITICAL"] as const;
export type SafetyIncidentSeverity = (typeof SAFETY_INCIDENT_SEVERITIES)[number];

export const SAFETY_INCIDENT_STATUSES = [
  "OPEN",
  "ACKNOWLEDGED",
  "INVESTIGATING",
  "RESOLVED",
] as const;
export type SafetyIncidentStatus = (typeof SAFETY_INCIDENT_STATUSES)[number];

export const SAFETY_INCIDENT_TYPES = [
  "ROUTE_DEVIATION",
  "UNEXPECTED_STOP",
  "SIGNIFICANT_DELAY",
  "STALE_GPS",
  "DROPOFF_ORDER_CHANGE",
  "MISSED_CHECKIN",
  "UNSAFE_DRIVING",
  "HARASSMENT_CO_PASSENGER",
  "HARASSMENT_DRIVER",
  "SAFE_EXIT_REQUEST",
  "DISCREET_ASSISTANCE",
  "EMERGENCY_SOS",
  "SILENT_SOS",
  "DRIVER_SUBSTITUTION_REPORT",
  "VEHICLE_CHANGE_ALERT",
  "POST_RIDE_CONCERN",
] as const;
export type SafetyIncidentType = (typeof SAFETY_INCIDENT_TYPES)[number];

export const SAFETY_CHECKIN_RESPONSES = [
  "SAFE",
  "UNCOMFORTABLE",
  "NEED_ASSISTANCE",
  "EMERGENCY",
] as const;
export type SafetyCheckInResponse = (typeof SAFETY_CHECKIN_RESPONSES)[number];

export const EMERGENCY_LOCATION_SOURCES = ["PASSENGER", "CAB"] as const;
export type EmergencyLocationSource = (typeof EMERGENCY_LOCATION_SOURCES)[number];

export const SOS_DELIVERY_STATES = [
  "NOT_DELIVERED",
  "RECEIVED_BY_SERVER",
  "ACKNOWLEDGED_BY_RESPONDER",
  "ASSISTANCE_COORDINATING",
  "RESOLVED",
] as const;
export type SosDeliveryState = (typeof SOS_DELIVERY_STATES)[number];

export const SOS_DELIVERY_STATE_LABELS: Readonly<Record<SosDeliveryState, string>> = {
  NOT_DELIVERED: "SOS Not Delivered (Offline — Retrying)",
  RECEIVED_BY_SERVER: "SOS Received by Server — Awaiting Human Responder",
  ACKNOWLEDGED_BY_RESPONDER: "SOS Acknowledged by Human Responder",
  ASSISTANCE_COORDINATING: "Assistance Being Coordinated",
  RESOLVED: "Incident Resolved",
};

export function getSosDeliveryStateLabel(state: SosDeliveryState): string {
  return SOS_DELIVERY_STATE_LABELS[state] ?? state;
}

export const ADMIN_EMERGENCY_ACTIONS = [
  "ACKNOWLEDGE",
  "ASSIGN_RESPONDER",
  "MARK_CONTACTED_PASSENGER",
  "MARK_CONTACTED_DRIVER",
  "NOTIFY_TRUSTED_CONTACTS",
  "COORDINATE_EMERGENCY_ASSISTANCE",
  "ESCALATE",
  "ADD_INVESTIGATION_NOTE",
  "RESOLVE",
] as const;
export type AdminEmergencyAction = (typeof ADMIN_EMERGENCY_ACTIONS)[number];

export const SAFE_EXIT_NON_GUARANTEE_DISCLAIMER =
  "Suggested locations are informational public landmarks only. AeroPool cannot guarantee safety at any stopping location; exit only when safe to do so or call 112 directly.";

export const SAFETY_BLOCK_SCOPES = ["CO_PASSENGER", "DRIVER", "ANY"] as const;
export type SafetyBlockScope = (typeof SAFETY_BLOCK_SCOPES)[number];

export const APPEAL_STATUSES = ["OPEN", "UNDER_REVIEW", "APPROVED", "REJECTED"] as const;
export type AppealStatus = (typeof APPEAL_STATUSES)[number];

export const GUARDIAN_DELIVERY_STATUSES = [
  "SENT",
  "FAILED",
  "NOT_CONFIGURED",
  "MANUAL_SHARE_ONLY",
] as const;
export type GuardianDeliveryStatus = (typeof GUARDIAN_DELIVERY_STATUSES)[number];

export const GUARDIAN_EVENT_TYPES = [
  "GUARDIAN_BOARDED",
  "GUARDIAN_TRIP_STARTED",
  "GUARDIAN_DELAY",
  "GUARDIAN_DROPPED_OFF",
  "GUARDIAN_SAFETY_ALERT",
] as const;
export type GuardianEventType = (typeof GUARDIAN_EVENT_TYPES)[number];

export const SAFE_EXIT_GUIDANCE = [
  "Ask to stop only at a well-lit, populated public location where traffic allows a safe pull-over.",
  "Do not exit in an active highway lane, tunnel, flyover, or unlit isolated stretch.",
  "Take all personal belongings and verify your phone battery and location sharing before stepping out.",
  "If you feel in immediate danger, call India's Emergency Response Support System on 112 directly.",
] as const;

export interface SafeExitLandmark {
  id: string;
  name: string;
  area: string;
  category: "POLICE" | "AIRPORT" | "TRANSIT_HUB" | "SECURITY_GATE";
  latitude: number;
  longitude: number;
  note: string;
}

export const SAFE_EXIT_PUBLIC_LANDMARKS_BOM: readonly SafeExitLandmark[] = [
  {
    id: "csmia-t2-police",
    name: "CSMIA Terminal 2 Police Chowki",
    area: "Sahar, Andheri East",
    category: "AIRPORT",
    latitude: 19.0896,
    longitude: 72.8656,
    note: "Airport security and 24x7 staffed arrivals plaza.",
  },
  {
    id: "csmia-t1-police",
    name: "CSMIA Terminal 1 Arrivals Plaza",
    area: "Vile Parle East",
    category: "AIRPORT",
    latitude: 19.0912,
    longitude: 72.8529,
    note: "Airport security presence and public taxi stand.",
  },
  {
    id: "weh-metro",
    name: "Western Express Highway Metro Station",
    area: "Andheri East",
    category: "TRANSIT_HUB",
    latitude: 19.1157,
    longitude: 72.8569,
    note: "Well-lit transit interchange along WEH.",
  },
  {
    id: "andheri-station-hub",
    name: "Andheri Railway / Metro Hub (East)",
    area: "Andheri East",
    category: "TRANSIT_HUB",
    latitude: 19.1197,
    longitude: 72.8464,
    note: "High-footfall public transit hub with nearby police post.",
  },
  {
    id: "bkc-security-gate",
    name: "Bandra Kurla Complex Main Security Gate",
    area: "BKC, Bandra East",
    category: "SECURITY_GATE",
    latitude: 19.0653,
    longitude: 72.8687,
    note: "Staffed commercial complex security perimeter.",
  },
  {
    id: "bandra-police-station",
    name: "Bandra Police Station",
    area: "Bandra West",
    category: "POLICE",
    latitude: 19.0544,
    longitude: 72.8311,
    note: "Staffed Mumbai Police station on Hill Road.",
  },
  {
    id: "dadar-tt-circle",
    name: "Dadar TT Circle Traffic Post",
    area: "Dadar East",
    category: "TRANSIT_HUB",
    latitude: 19.0178,
    longitude: 72.8478,
    note: "Major lit junction with traffic police presence.",
  },
];

// ---------------------------------------------------------------------------
// Pure privacy, eligibility & safety-preference helpers
// ---------------------------------------------------------------------------

/**
 * Returns a privacy-friendly masked first name only (no surname, phone, or ID).
 * Example: "Asha Mehta" -> "Ash***", "Om" -> "O**".
 */
export function maskFirstName(fullName: string | null | undefined): string {
  const cleaned = (fullName ?? "").trim();
  if (!cleaned) return "Rider";
  const first = cleaned.split(/\s+/)[0]!;
  if (first.length <= 1) return `${first}**`;
  if (first.length <= 2) return `${first[0]}**`;
  if (first.length <= 4) return `${first.slice(0, 2)}***`;
  return `${first.slice(0, 3)}***`;
}

export function normalizeSafetyPreference(
  safetyPreference?: SafetyPoolingPreference | null,
  legacyWomenOnly?: boolean | null,
): SafetyPoolingPreference {
  if (safetyPreference && safetyPreference !== "STANDARD_VERIFIED") {
    return safetyPreference;
  }
  if (legacyWomenOnly) {
    return "WOMEN_ONLY_PASSENGERS";
  }
  return safetyPreference ?? "STANDARD_VERIFIED";
}

export function requiresWomenOnlyPool(pref: SafetyPoolingPreference): boolean {
  return pref === "WOMEN_ONLY_PASSENGERS" || pref === "WOMEN_ONLY_AND_WOMAN_DRIVER";
}

export function requiresWomanDriver(pref: SafetyPoolingPreference): boolean {
  return pref === "WOMAN_DRIVER_PREFERRED" || pref === "WOMEN_ONLY_AND_WOMAN_DRIVER";
}

export function haversineDistanceMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  const R = 6371_000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

const SAME_DROPOFF_PROXIMITY_METERS = 150;

/**
 * Checks whether an ordered drop-off sequence leaves any passenger with
 * `noSoloLegPreference = true` travelling alone with the driver on the final leg.
 * Two passengers dropped at effectively the same point (<= 150m) do not create a solo leg.
 */
export function hasSoloLegInDropoffSequence(
  orderedStops: ReadonlyArray<{
    id: string;
    noSoloLegPreference: boolean;
    latitude: number;
    longitude: number;
  }>,
): boolean {
  if (orderedStops.length === 0) return false;
  if (orderedStops.length === 1) {
    return Boolean(orderedStops[0]?.noSoloLegPreference);
  }
  const lastStop = orderedStops[orderedStops.length - 1]!;
  if (!lastStop.noSoloLegPreference) return false;

  const prevStop = orderedStops[orderedStops.length - 2]!;
  const legDist = haversineDistanceMeters(
    prevStop.latitude,
    prevStop.longitude,
    lastStop.latitude,
    lastStop.longitude,
  );
  return legDist > SAME_DROPOFF_PROXIMITY_METERS;
}

/**
 * Approximates minimum distance (meters) from point P to segment AB using a
 * local equirectangular projection (accurate to < 1% across MMR / city scales).
 */
export function pointToSegmentDistanceMeters(
  pLat: number,
  pLng: number,
  aLat: number,
  aLng: number,
  bLat: number,
  bLng: number,
): number {
  const meanLatRad = ((pLat + aLat + bLat) / 3) * (Math.PI / 180);
  const mPerDegLat = 111_132;
  const mPerDegLng = 111_320 * Math.cos(meanLatRad);

  const ax = (aLng - pLng) * mPerDegLng;
  const ay = (aLat - pLat) * mPerDegLat;
  const bx = (bLng - pLng) * mPerDegLng;
  const by = (bLat - pLat) * mPerDegLat;

  const abx = bx - ax;
  const aby = by - ay;
  const abLenSq = abx * abx + aby * aby;
  if (abLenSq <= 1e-6) {
    return Math.hypot(ax, ay);
  }
  const t = Math.max(0, Math.min(1, -(ax * abx + ay * aby) / abLenSq));
  const cx = ax + t * abx;
  const cy = ay + t * aby;
  return Math.hypot(cx, cy);
}

// ---------------------------------------------------------------------------
// Deterministic proactive journey anomaly detector
// ---------------------------------------------------------------------------

export interface JourneyMonitoringConfig {
  routeDeviationMeters: number;
  routeDeviationMinConsecutivePings: number;
  maxAcceptableGpsAccuracyMeters: number;
  prolongedStopSeconds: number;
  airportRadiusMeters: number;
  stopDwellRadiusMeters: number;
  stopDwellGraceSeconds: number;
  delayThresholdMinutes: number;
  delayRatioThreshold: number;
  staleGpsAnomalySeconds: number;
}

export const DEFAULT_JOURNEY_MONITORING_CONFIG: JourneyMonitoringConfig = {
  routeDeviationMeters: 800,
  routeDeviationMinConsecutivePings: 2,
  maxAcceptableGpsAccuracyMeters: 250,
  prolongedStopSeconds: 480,
  airportRadiusMeters: 250,
  stopDwellRadiusMeters: 200,
  stopDwellGraceSeconds: 300,
  delayThresholdMinutes: 20,
  delayRatioThreshold: 0.4,
  staleGpsAnomalySeconds: 90,
};

export interface RoutePoint {
  latitude: number;
  longitude: number;
}

export interface GpsTrackPoint extends RoutePoint {
  accuracyMeters?: number | null;
  speedKmh?: number | null;
  recordedAtMs: number;
}

export interface DetectedAnomalyCandidate {
  type:
    | "ROUTE_DEVIATION"
    | "UNEXPECTED_STOP"
    | "SIGNIFICANT_DELAY"
    | "STALE_GPS"
    | "DROPOFF_ORDER_CHANGE";
  severity: SafetyIncidentSeverity;
  summary: string;
  metadata: Record<string, unknown>;
}

export interface JourneyAnomalyInput {
  bookingStatus: RideBookingStatus;
  airportOrigin: RoutePoint;
  plannedStops: RoutePoint[];
  totalPlannedDurationSeconds: number;
  tripStartedAtMs: number | null;
  recentPings: GpsTrackPoint[];
  nowMs: number;
  lastPingAgeSeconds: number | null;
  dropoffOutOfSequence?: {
    droppedOrder: number;
    expectedMinOrder: number;
  } | null;
  config?: Partial<JourneyMonitoringConfig>;
}

/**
 * Deterministic, explainable anomaly detection accounting for GPS accuracy,
 * airport pickup wait zones, drop-off dwell buffers, and modeled-duration honesty.
 * Does NOT claim live traffic awareness or infer guilt/danger from a single alert.
 */
export function detectJourneyAnomalies(input: JourneyAnomalyInput): DetectedAnomalyCandidate[] {
  const cfg: JourneyMonitoringConfig = {
    ...DEFAULT_JOURNEY_MONITORING_CONFIG,
    ...(input.config ?? {}),
  };
  const anomalies: DetectedAnomalyCandidate[] = [];
  const isActive =
    input.bookingStatus === "DRIVER_ASSIGNED" ||
    input.bookingStatus === "PICKUP" ||
    input.bookingStatus === "IN_PROGRESS";

  if (!isActive) return anomalies;

  // 1. Stale or interrupted GPS updates
  if (input.lastPingAgeSeconds !== null && input.lastPingAgeSeconds > cfg.staleGpsAnomalySeconds) {
    anomalies.push({
      type: "STALE_GPS",
      severity: input.lastPingAgeSeconds > cfg.staleGpsAnomalySeconds * 3 ? "HIGH" : "MEDIUM",
      summary: `Live GPS updates interrupted (${Math.round(input.lastPingAgeSeconds)}s since last ping). Continuous monitoring is temporarily unavailable until signal resumes.`,
      metadata: {
        gpsAgeSeconds: Math.round(input.lastPingAgeSeconds),
        thresholdSeconds: cfg.staleGpsAnomalySeconds,
        honestNote: "May reflect network loss, tunnel, or paused browser tab.",
      },
    });
  }

  // 2. Drop-off sequence change
  if (input.dropoffOutOfSequence) {
    anomalies.push({
      type: "DROPOFF_ORDER_CHANGE",
      severity: "HIGH",
      summary: `Unplanned drop-off sequence change detected (stop #${input.dropoffOutOfSequence.droppedOrder} completed before stop #${input.dropoffOutOfSequence.expectedMinOrder}).`,
      metadata: {
        droppedOrder: input.dropoffOutOfSequence.droppedOrder,
        expectedMinOrder: input.dropoffOutOfSequence.expectedMinOrder,
      },
    });
  }

  if (input.bookingStatus !== "IN_PROGRESS") {
    return anomalies;
  }

  // Filter out excessively noisy GPS readings to reduce false positives
  const reliablePings = input.recentPings.filter(
    (p) => p.accuracyMeters == null || p.accuracyMeters <= cfg.maxAcceptableGpsAccuracyMeters,
  );

  // 3. Sustained route deviation from planned route segments
  const waypoints: RoutePoint[] = [input.airportOrigin, ...input.plannedStops];
  if (waypoints.length >= 2 && reliablePings.length >= cfg.routeDeviationMinConsecutivePings) {
    let consecutiveDeviations = 0;
    let latestEffectiveDeviation = 0;
    for (let i = reliablePings.length - 1; i >= 0; i--) {
      const ping = reliablePings[i]!;
      let minSegDist = Infinity;
      for (let s = 0; s < waypoints.length - 1; s++) {
        const a = waypoints[s]!;
        const b = waypoints[s + 1]!;
        const d = pointToSegmentDistanceMeters(
          ping.latitude,
          ping.longitude,
          a.latitude,
          a.longitude,
          b.latitude,
          b.longitude,
        );
        if (d < minSegDist) minSegDist = d;
      }
      const accuracyBuffer = Math.min(Math.max(0, ping.accuracyMeters ?? 0), 150);
      const effectiveDist = Math.max(0, minSegDist - accuracyBuffer);
      if (effectiveDist > cfg.routeDeviationMeters) {
        consecutiveDeviations += 1;
        if (i === reliablePings.length - 1) {
          latestEffectiveDeviation = effectiveDist;
        }
      } else {
        break;
      }
    }

    if (consecutiveDeviations >= cfg.routeDeviationMinConsecutivePings) {
      anomalies.push({
        type: "ROUTE_DEVIATION",
        severity: latestEffectiveDeviation > cfg.routeDeviationMeters * 2 ? "HIGH" : "MEDIUM",
        summary: `Sustained deviation of ~${Math.round(latestEffectiveDeviation)}m from planned route across ${consecutiveDeviations} reliable GPS updates.`,
        metadata: {
          effectiveDeviationMeters: Math.round(latestEffectiveDeviation),
          consecutivePings: consecutiveDeviations,
          thresholdMeters: cfg.routeDeviationMeters,
          honestNote: "May be an approved detour or traffic diversion; passenger check-in recommended.",
        },
      });
    }
  }

  // 4. Unexpected prolonged stop (excluding airport zone & planned stop dwell)
  if (reliablePings.length >= 2) {
    const latest = reliablePings[reliablePings.length - 1]!;
    let anchor = latest;
    for (let i = reliablePings.length - 2; i >= 0; i--) {
      const pt = reliablePings[i]!;
      const drift = haversineDistanceMeters(pt.latitude, pt.longitude, latest.latitude, latest.longitude);
      if (drift <= 60) {
        anchor = pt;
      } else {
        break;
      }
    }
    const stationarySeconds = Math.max(0, (latest.recordedAtMs - anchor.recordedAtMs) / 1000);
    const nearAirport =
      haversineDistanceMeters(
        latest.latitude,
        latest.longitude,
        input.airportOrigin.latitude,
        input.airportOrigin.longitude,
      ) <= cfg.airportRadiusMeters;
    const nearPlannedStop = input.plannedStops.some(
      (stop) =>
        haversineDistanceMeters(latest.latitude, latest.longitude, stop.latitude, stop.longitude) <=
        cfg.stopDwellRadiusMeters,
    );
    const requiredStopSeconds = nearPlannedStop
      ? Math.max(cfg.prolongedStopSeconds, cfg.stopDwellGraceSeconds + 300)
      : cfg.prolongedStopSeconds;

    if (!nearAirport && stationarySeconds >= requiredStopSeconds) {
      anomalies.push({
        type: "UNEXPECTED_STOP",
        severity: stationarySeconds >= requiredStopSeconds * 2 ? "HIGH" : "MEDIUM",
        summary: `Vehicle has remained stationary (~${Math.round(stationarySeconds / 60)} min) outside approved pickup/drop-off zones.`,
        metadata: {
          stationarySeconds: Math.round(stationarySeconds),
          thresholdSeconds: requiredStopSeconds,
          nearPlannedStop,
          honestNote: "Traffic congestion, railway crossings, or signals may cause extended stops.",
        },
      });
    }
  }

  // 5. Significant delay beyond modeled route duration (no false live-traffic claim)
  if (input.tripStartedAtMs !== null && input.totalPlannedDurationSeconds > 0) {
    const elapsedSeconds = Math.max(0, (input.nowMs - input.tripStartedAtMs) / 1000);
    const overrunSeconds = elapsedSeconds - input.totalPlannedDurationSeconds;
    const overrunMinutes = overrunSeconds / 60;
    const overrunRatio = overrunSeconds / input.totalPlannedDurationSeconds;
    if (overrunMinutes >= cfg.delayThresholdMinutes && overrunRatio >= cfg.delayRatioThreshold) {
      anomalies.push({
        type: "SIGNIFICANT_DELAY",
        severity: overrunMinutes >= cfg.delayThresholdMinutes * 2 ? "HIGH" : "MEDIUM",
        summary: `Journey is ~${Math.round(overrunMinutes)} min over the modeled route duration (${Math.round(input.totalPlannedDurationSeconds / 60)} min baseline). Live traffic data is not connected.`,
        metadata: {
          elapsedSeconds: Math.round(elapsedSeconds),
          modeledDurationSeconds: input.totalPlannedDurationSeconds,
          overrunMinutes: Math.round(overrunMinutes),
          liveTrafficAvailable: false,
        },
      });
    }
  }

  return anomalies;
}

// ---------------------------------------------------------------------------
// Strict Zod schemas
// ---------------------------------------------------------------------------

export const AcceptCodeOfConductSchema = z
  .object({
    version: z.literal(AEROSHIELD_CODE_OF_CONDUCT_VERSION),
    accepted: z.literal(true, {
      errorMap: () => ({ message: "You must accept the AeroShield Code of Conduct." }),
    }),
  })
  .strict();

export const RequestGenderEligibilitySchema = z
  .object({
    consentGranted: z.literal(true, {
      errorMap: () => ({
        message: "Explicit consent is required to request women's safety pooling eligibility.",
      }),
    }),
    attestationMethod: z
      .enum(["SELF_ATTESTATION_PENDING_REVIEW", "MANUAL_KYC_REVIEW"])
      .default("MANUAL_KYC_REVIEW"),
    notes: z.string().trim().max(300).optional(),
  })
  .strict();

export const ReviewGenderEligibilitySchema = z
  .object({
    status: z.enum(["VERIFIED_WOMAN", "REJECTED"]),
    notes: z.string().trim().max(300).optional(),
  })
  .strict();

export const CreateTripCompanionSchema = z
  .object({
    fullName: z.string().trim().min(2).max(100),
    isAdult: z.boolean().default(true),
    linkedUserEmail: z.string().trim().email().optional().or(z.literal("")),
    documentType: z
      .enum(["PASSPORT", "AADHAAR_REDACTED", "PAN", "DRIVING_LICENSE", "NATIONAL_ID"])
      .optional(),
    documentReferenceMasked: z.string().trim().min(4).max(40).optional().or(z.literal("")),
    consentConfirmed: z.literal(true, {
      errorMap: () => ({
        message: "Confirm that this traveller consented to individual identity verification.",
      }),
    }),
  })
  .strict();

export const ReviewTripCompanionSchema = z
  .object({
    status: z.enum(["VERIFIED", "REJECTED"]),
    rejectionReason: z.string().trim().max(240).optional(),
  })
  .strict();

export const CreateTrustedContactSchema = z
  .object({
    name: z.string().trim().min(2).max(80),
    relationship: z.string().trim().min(2).max(50).optional(),
    phone: z
      .string()
      .trim()
      .regex(/^\+?[0-9]{10,14}$/, "Enter a valid phone number (10-14 digits)."),
    email: z.string().trim().email().optional().or(z.literal("")),
    consentConfirmed: z.literal(true, {
      errorMap: () => ({
        message: "Confirm you have this trusted contact's consent to receive trip alerts.",
      }),
    }),
    notifyOnBoarding: z.boolean().default(true),
    notifyOnStart: z.boolean().default(true),
    notifyOnDelay: z.boolean().default(true),
    notifyOnSafetyAlert: z.boolean().default(true),
    notifyOnDropoff: z.boolean().default(true),
  })
  .strict();

export const UpdateTrustedContactSchema = z
  .object({
    name: z.string().trim().min(2).max(80).optional(),
    relationship: z.string().trim().min(2).max(50).optional(),
    notifyOnBoarding: z.boolean().optional(),
    notifyOnStart: z.boolean().optional(),
    notifyOnDelay: z.boolean().optional(),
    notifyOnSafetyAlert: z.boolean().optional(),
    notifyOnDropoff: z.boolean().optional(),
  })
  .strict();

export const ActivateGuardianShareSchema = z
  .object({
    trustedContactIds: z.array(z.string().trim().min(1)).max(5).optional(),
    expiresInMinutes: z.coerce.number().int().min(15).max(360).default(180),
    shareOwnAreaOnly: z.boolean().default(true),
    continueOnEmergencyExit: z.boolean().default(false),
  })
  .strict();

export const TriggerAeroShieldSosSchema = z
  .object({
    rideBookingId: z.string().trim().min(1).optional(),
    mode: z.enum(["EMERGENCY_SOS", "SILENT_SOS"]).default("EMERGENCY_SOS"),
    clientIncidentId: z.string().trim().min(6).max(80).optional(),
    notes: z.string().trim().max(600).optional(),
    latitude: z.number().finite().min(-90).max(90).optional(),
    longitude: z.number().finite().min(-180).max(180).optional(),
    accuracyMeters: z.number().finite().min(0).max(50000).optional(),
    heading: z.number().finite().min(0).max(360).optional(),
    speedKmh: z.number().finite().min(0).max(300).optional(),
    gpsUnavailableReason: z.string().trim().max(160).optional(),
    notifyTrustedContacts: z.boolean().default(true),
    safeExitRequested: z.boolean().default(false),
    alternativeRideRequested: z.boolean().default(false),
    passengerExitedVehicle: z.boolean().default(false),
    postExitLocationConsent: z.boolean().default(false),
  })
  .strict();

export const EmergencyLocationUpdateSchema = z
  .object({
    latitude: z.number().finite().min(-90).max(90),
    longitude: z.number().finite().min(-180).max(180),
    accuracyMeters: z.number().finite().min(0).max(50000).optional(),
    heading: z.number().finite().min(0).max(360).optional(),
    speedKmh: z.number().finite().min(0).max(300).optional(),
    consentGranted: z.literal(true, {
      errorMap: () => ({ message: "Explicit consent is required to share emergency location." }),
    }),
    isPostExit: z.boolean().default(false),
  })
  .strict();

export const EmergencyLocationConsentSchema = z
  .object({
    consentGranted: z.boolean(),
    passengerExitedVehicle: z.boolean().optional(),
  })
  .strict();

export const PostRideArrivalCheckInSchema = z
  .object({
    reachedSafely: z.boolean().default(true),
    experiencedUncomfortableBehavior: z.boolean().default(false),
    reportConcern: z.boolean().default(false),
    concernNotes: z.string().trim().max(600).optional(),
    blockDriver: z.boolean().default(false),
    blockCoPassengerDropOffOrder: z.coerce.number().int().min(1).max(6).optional(),
    notifyTrustedContacts: z.boolean().default(false),
  })
  .strict();

export const AdminEmergencyActionSchema = z
  .object({
    action: z.enum(ADMIN_EMERGENCY_ACTIONS),
    note: z.string().trim().max(500).optional(),
    assignAdminId: z.string().trim().min(1).optional(),
    severity: z.enum(SAFETY_INCIDENT_SEVERITIES).optional(),
  })
  .strict();

export const AdminDismissAnomalySchema = z
  .object({
    resolution: z.enum(["LEGITIMATE_DETOUR", "RESOLVED"]),
    note: z.string().trim().min(3).max(500),
  })
  .strict();

export const ConfirmManifestSchema = z
  .object({
    manifestVersion: z.coerce.number().int().min(1),
    confirmed: z.literal(true, {
      errorMap: () => ({ message: "Explicit manifest confirmation is required." }),
    }),
  })
  .strict();

export const SafetyCheckInRespondSchema = z
  .object({
    response: z.enum(SAFETY_CHECKIN_RESPONSES),
    notes: z.string().trim().max(300).optional(),
  })
  .strict();

export const SAFETY_CENTER_ACTIONS = [
  "DISCREET_ASSISTANCE",
  "REPORT_UNSAFE_DRIVING",
  "REPORT_HARASSMENT",
  "REQUEST_SAFE_EXIT",
  "REQUEST_ALTERNATIVE_RIDE",
  "REPORT_DRIVER_SUBSTITUTION",
  "SAFETY_CANCEL_AND_REFUND",
] as const;
export type SafetyCenterAction = (typeof SAFETY_CENTER_ACTIONS)[number];

export const SafetyCenterActionSchema = z
  .object({
    action: z.enum(SAFETY_CENTER_ACTIONS),
    rideBookingId: z.string().trim().min(1),
    subjectType: z.enum(["DRIVER", "CO_PASSENGER", "UNKNOWN"]).default("UNKNOWN"),
    subjectMemberDropOffOrder: z.coerce.number().int().min(1).max(6).optional(),
    latitude: z.number().finite().min(-90).max(90).optional(),
    longitude: z.number().finite().min(-180).max(180).optional(),
    notes: z.string().trim().min(3).max(600),
    notifyGuardians: z.boolean().default(false),
    discreet: z.boolean().default(true),
  })
  .strict();

export const CreateSafetyBlockSchema = z
  .object({
    blockedUserId: z.string().trim().min(1).optional(),
    rideBookingId: z.string().trim().min(1).optional(),
    targetRole: z.enum(["DRIVER", "CO_PASSENGER"]).optional(),
    targetDropOffOrder: z.coerce.number().int().min(1).max(6).optional(),
    scope: z.enum(SAFETY_BLOCK_SCOPES).default("ANY"),
    note: z.string().trim().max(240).optional(),
  })
  .strict()
  .refine(
    (d) => Boolean(d.blockedUserId || (d.rideBookingId && d.targetRole)),
    { message: "Provide blockedUserId or rideBookingId with targetRole." },
  );

export const CreateRestrictionAppealSchema = z
  .object({
    reason: z.string().trim().min(10).max(800),
  })
  .strict();

export const ReviewRestrictionAppealSchema = z
  .object({
    status: z.enum(["UNDER_REVIEW", "APPROVED", "REJECTED"]),
    resolutionNotes: z.string().trim().min(3).max(500),
    reactivateAccount: z.boolean().optional(),
  })
  .strict();

export const AdminUpdateSafetyIncidentSchema = z
  .object({
    status: z.enum(SAFETY_INCIDENT_STATUSES).optional(),
    severity: z.enum(SAFETY_INCIDENT_SEVERITIES).optional(),
    ownerAdminId: z.string().trim().min(1).optional(),
    escalationNote: z.string().trim().min(2).max(500).optional(),
  })
  .strict();

export const AdminSafetyRefundReviewSchema = z
  .object({
    decision: z.enum(["APPROVED_FULL", "APPROVED_PARTIAL", "DENIED"]),
    refundAmountPaise: z.coerce.number().int().min(1).optional(),
    notes: z.string().trim().min(3).max(500),
  })
  .strict();

export const AdminAeroShieldQuerySchema = z.object({
  status: z.enum(SAFETY_INCIDENT_STATUSES).optional(),
  severity: z.enum(SAFETY_INCIDENT_SEVERITIES).optional(),
  incidentType: z.enum(SAFETY_INCIDENT_TYPES).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
});

// ---------------------------------------------------------------------------
// DTO interfaces
// ---------------------------------------------------------------------------

export interface AeroShieldProfileDto {
  codeOfConductVersion: string | null;
  codeOfConductAcceptedAt: string | null;
  codeOfConductRequiredVersion: string;
  codeOfConductAccepted: boolean;
  clauses: typeof AEROSHIELD_CODE_OF_CONDUCT_CLAUSES;
  genderEligibilityStatus: GenderEligibilityStatus;
  genderEligibilityConsentAt: string | null;
  genderEligibilityReviewedAt: string | null;
  genderEligibilityNotes: string | null;
  genderEligibilityPrivacyNote: string;
  trustedContactsCount: number;
  activeBlocksCount: number;
}

export interface TripCompanionDto {
  id: string;
  tripRequestId: string;
  maskedName: string;
  isAdult: boolean;
  hasLinkedAccount: boolean;
  documentType: string | null;
  documentReferenceMasked: string | null;
  verificationStatus: CompanionVerificationStatus;
  rejectionReason: string | null;
  createdAt: string;
}

export interface TrustedContactDto {
  id: string;
  name: string;
  relationship: string | null;
  phoneMasked: string;
  emailMasked: string | null;
  hasLinkedAccount: boolean;
  consentGrantedAt: string;
  notifyOnBoarding: boolean;
  notifyOnStart: boolean;
  notifyOnDelay: boolean;
  notifyOnSafetyAlert: boolean;
  notifyOnDropoff: boolean;
  createdAt: string;
}

export interface GuardianNotificationDto {
  id: string;
  rideBookingId: string;
  trustedContactId: string | null;
  contactName: string;
  eventType: GuardianEventType;
  deliveryStatus: GuardianDeliveryStatus;
  channelUsed: string;
  detailMessage: string;
  createdAt: string;
}

export interface GuardianActivationResponseDto {
  shareLink: {
    id: string;
    expiresAt: string;
    shareUrl: string;
    shareOwnAreaOnly: boolean;
  };
  notifications: GuardianNotificationDto[];
  manualShareMessage: string;
  emergencyNote: string;
}

export interface RideManifestDto {
  bookingId: string;
  manifestVersion: number;
  requiresReconsent: boolean;
  safetyPreferences: {
    womenOnlyPassengers: boolean;
    womanDriverRequired: boolean;
    noSoloLegRequired: boolean;
  };
  driver: {
    verified: boolean;
    displayName: string;
    vehicleCategory: VehicleCategory;
    vehicleMakeModel: string;
    vehicleColor: string | null;
    vehiclePlateNumber: string;
    genderEligibilityStatus: GenderEligibilityStatus;
    codeOfConductAccepted: boolean;
  } | null;
  passengers: Array<{
    dropOffOrder: number;
    maskedFirstName: string;
    verificationStatus: VerificationStatus;
    completedJourneyCount: number;
    seatCount: number;
    companionsRequired: number;
    companionsVerified: number;
    allCompanionsVerified: boolean;
    confirmedParticipation: boolean;
    manifestAcceptedVersion: number | null;
    isCurrentUser: boolean;
  }>;
  currentUserConfirmedVersion: number | null;
  updatedAt: string;
}

export interface SafetyCheckInDto {
  id: string;
  rideBookingId: string;
  triggerReason: string;
  response: SafetyCheckInResponse | null;
  notes: string | null;
  dueAt: string;
  respondedAt: string | null;
  createdAt: string;
  nonAccusatoryNote: string;
}

export interface SafetyAnomalyAlertDto {
  id: string;
  rideBookingId: string;
  incidentType: SafetyIncidentType;
  severity: SafetyIncidentSeverity;
  status: SafetyIncidentStatus;
  summary: string;
  metadata: Record<string, unknown> | null;
  acknowledgedAt: string | null;
  resolvedAt: string | null;
  createdAt: string;
}

export interface RideMonitoringDto {
  bookingId: string;
  monitoringHonestyNotice: string;
  liveTrafficAvailable: false;
  gpsActive: boolean;
  isGpsStale: boolean;
  anomalies: SafetyAnomalyAlertDto[];
  checkIns: SafetyCheckInDto[];
  safeExitLandmarks: SafeExitLandmark[];
  safeExitGuidance: readonly string[];
}

export interface SafetyBlockDto {
  id: string;
  scope: SafetyBlockScope;
  counterPartyMaskedName: string;
  counterPartyRole: string;
  note: string | null;
  createdAt: string;
}

export interface SafetyRestrictionAppealDto {
  id: string;
  status: AppealStatus;
  reason: string;
  resolutionNotes: string | null;
  reviewedAt: string | null;
  createdAt: string;
  userId?: string;
  userMaskedEmail?: string;
}

export interface EscalationEntryDto {
  at: string;
  actorId: string;
  actorRole: string;
  note: string;
  status?: SafetyIncidentStatus;
  severity?: SafetyIncidentSeverity;
}

export interface AdminSafetyIncidentDto {
  id: string;
  rideBookingId: string | null;
  incidentType: SafetyIncidentType;
  severity: SafetyIncidentSeverity;
  status: SafetyIncidentStatus;
  reporterRole: string;
  subjectType: string | null;
  notes: string;
  latitude: number | null;
  longitude: number | null;
  ownerAdminId: string | null;
  trustedContactShared: boolean;
  emergencyServicesAutoContacted: boolean;
  isSilent: boolean;
  deliveryState: SosDeliveryState;
  escalationLevel: number;
  lastEscalatedAt: string | null;
  correlationGroupId: string | null;
  correlatedIncidentCount: number;
  safeExitRequested: boolean;
  alternativeRideRequested: boolean;
  passengerExitedVehicle: boolean;
  postExitLocationConsent: boolean;
  safetyRefundStatus: string | null;
  safetyRefundNotes: string | null;
  escalationHistory: EscalationEntryDto[];
  gpsStale: boolean;
  hasOverdueCheckIn: boolean;
  createdAt: string;
  acknowledgedAt: string | null;
  resolvedAt: string | null;
  coordinatingAt: string | null;
}

export interface EmergencyLocationPointDto {
  id: string;
  incidentId: string;
  source: EmergencyLocationSource;
  latitude: number;
  longitude: number;
  accuracyMeters: number | null;
  heading: number | null;
  speedKmh: number | null;
  consentGranted: boolean;
  isPostExit: boolean;
  recordedAt: string;
}

export interface EmergencyTrackSnapshotDto {
  source: EmergencyLocationSource;
  latest: EmergencyLocationPointDto | null;
  isStale: boolean;
  ageSeconds: number | null;
  history: EmergencyLocationPointDto[];
}

export interface EmergencyIncidentDossierDto {
  capturedAt: string;
  passenger: {
    userId: string;
    passengerProfileId: string | null;
    fullName: string | null;
    verifiedPhone: string | null;
    verificationStatus: VerificationStatus;
    bookingId: string | null;
    individualDestination: string | null;
    generalArea: string | null;
  };
  driver: {
    userId: string;
    driverProfileId: string;
    fullName: string | null;
    verifiedPhone: string | null;
    verificationStatus: VerificationStatus;
  } | null;
  vehicle: {
    registrationNumber: string;
    makeModel: string;
    color: string | null;
    category: VehicleCategory;
    verificationStatus: VerificationStatus;
  } | null;
  journey: {
    rideBookingId: string;
    status: RideBookingStatus;
    pickupTerminal: "T1" | "T2";
    pickupLocationLabel: string;
    pickupCoordinates: RoutePoint;
    approvedRoutePoints: RoutePoint[];
    dropOffSequence: Array<{
      dropOffOrder: number;
      generalArea: string;
      status: string;
      boardedAt: string | null;
      droppedOffAt: string | null;
    }>;
    authorizedManifest: Array<{
      userId: string;
      maskedFirstName: string;
      verificationStatus: VerificationStatus;
      seatCount: number;
      companionsVerified: number;
      dropOffOrder: number;
    }>;
    sosActivatedAt: string;
    recentAnomalies: Array<{
      id: string;
      incidentType: SafetyIncidentType;
      severity: SafetyIncidentSeverity;
      summary: string;
      createdAt: string;
    }>;
  } | null;
}

export interface PassengerEmergencyIncidentDto {
  id: string;
  rideBookingId: string | null;
  clientIncidentId: string | null;
  incidentType: SafetyIncidentType;
  severity: SafetyIncidentSeverity;
  status: SafetyIncidentStatus;
  isSilent: boolean;
  deliveryState: SosDeliveryState;
  deliveryStateLabel: string;
  escalationLevel: number;
  safeExitRequested: boolean;
  alternativeRideRequested: boolean;
  passengerExitedVehicle: boolean;
  postExitLocationConsent: boolean;
  trustedContactShared: boolean;
  emergencyServicesAutoContacted: false;
  latitude: number | null;
  longitude: number | null;
  acknowledgedAt: string | null;
  coordinatingAt: string | null;
  resolvedAt: string | null;
  createdAt: string;
  responderAvailability: ResponderAvailabilityDto;
  safeExitLandmarks: SafeExitLandmark[];
  safeExitNonGuaranteeDisclaimer: string;
  emergencyNote: string;
  guardianNotifications?: GuardianNotificationDto[];
}

export interface AdminEmergencyIncidentDetailDto extends AdminSafetyIncidentDto {
  dossier: EmergencyIncidentDossierDto | null;
  passengerTrack: EmergencyTrackSnapshotDto;
  cabTrack: EmergencyTrackSnapshotDto;
  sosActivationLocation: {
    latitude: number | null;
    longitude: number | null;
    recordedAt: string;
  };
  correlatedIncidentIds: string[];
  correlatedPassengerCount: number;
  multiPassengerReviewNote: string | null;
  safetyPaymentDisputes: Array<{
    id: string;
    status: string;
    paymentChannel: string;
    reason: string;
    createdAt: string;
  }>;
}

export interface ResponderAvailabilityDto {
  humanResponderAvailable: boolean;
  hoursNote: string;
  is24x7Monitored: false;
}

export interface AdminSafetyControlCenterDto {
  success: true;
  responderAvailability: ResponderAvailabilityDto;
  onlineRespondersCount: number;
  analytics: {
    openIncidents: number;
    unacknowledgedSosCount: number;
    multiPassengerSosRides: number;
    acknowledgedIncidents: number;
    investigatingIncidents: number;
    resolvedIncidents: number;
    criticalOpenCount: number;
    staleGpsActiveRides: number;
    overdueCheckIns: number;
    safetyPaymentDisputesCount: number;
    avgAcknowledgeMinutes: number | null;
    avgResolveMinutes: number | null;
  };
  incidents: AdminSafetyIncidentDto[];
  anomalies: SafetyAnomalyAlertDto[];
  genderEligibilityRequests: Array<{
    userId: string;
    maskedFirstName: string;
    role: string;
    status: GenderEligibilityStatus;
    consentAt: string | null;
    notes: string | null;
  }>;
  pendingCompanions: Array<{
    id: string;
    tripRequestId: string;
    maskedName: string;
    isAdult: boolean;
    documentType: string | null;
    documentReferenceMasked: string | null;
    verificationStatus: CompanionVerificationStatus;
    createdAt: string;
  }>;
  appeals: SafetyRestrictionAppealDto[];
}
