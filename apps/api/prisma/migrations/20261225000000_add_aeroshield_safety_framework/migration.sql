-- AeroShield Passenger Safety Framework (non-destructive, additive migration)

-- 1. New enums
DO $$ BEGIN
  CREATE TYPE "GenderEligibilityStatus" AS ENUM ('NOT_REQUESTED', 'PENDING_REVIEW', 'VERIFIED_WOMAN', 'REJECTED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "SafetyPoolingPreference" AS ENUM ('STANDARD_VERIFIED', 'WOMEN_ONLY_PASSENGERS', 'WOMAN_DRIVER_PREFERRED', 'WOMEN_ONLY_AND_WOMAN_DRIVER');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "CompanionVerificationStatus" AS ENUM ('PENDING', 'VERIFIED', 'REJECTED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "SafetyIncidentSeverity" AS ENUM ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "SafetyIncidentStatus" AS ENUM ('OPEN', 'ACKNOWLEDGED', 'INVESTIGATING', 'RESOLVED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "SafetyIncidentType" AS ENUM (
    'ROUTE_DEVIATION',
    'UNEXPECTED_STOP',
    'SIGNIFICANT_DELAY',
    'STALE_GPS',
    'DROPOFF_ORDER_CHANGE',
    'MISSED_CHECKIN',
    'UNSAFE_DRIVING',
    'HARASSMENT_CO_PASSENGER',
    'HARASSMENT_DRIVER',
    'SAFE_EXIT_REQUEST',
    'DISCREET_ASSISTANCE',
    'EMERGENCY_SOS',
    'DRIVER_SUBSTITUTION_REPORT',
    'POST_RIDE_CONCERN'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "SafetyCheckInResponse" AS ENUM ('SAFE', 'NEED_ASSISTANCE', 'EMERGENCY');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "SafetyBlockScope" AS ENUM ('CO_PASSENGER', 'DRIVER', 'ANY');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "AppealStatus" AS ENUM ('OPEN', 'UNDER_REVIEW', 'APPROVED', 'REJECTED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "GuardianDeliveryStatus" AS ENUM ('SENT', 'FAILED', 'NOT_CONFIGURED', 'MANUAL_SHARE_ONLY');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- 2. Extend existing enums safely
ALTER TYPE "SosAlertStatus" ADD VALUE IF NOT EXISTS 'INVESTIGATING';

ALTER TYPE "NotificationEventType" ADD VALUE IF NOT EXISTS 'GUARDIAN_BOARDED';
ALTER TYPE "NotificationEventType" ADD VALUE IF NOT EXISTS 'GUARDIAN_TRIP_STARTED';
ALTER TYPE "NotificationEventType" ADD VALUE IF NOT EXISTS 'GUARDIAN_DELAY';
ALTER TYPE "NotificationEventType" ADD VALUE IF NOT EXISTS 'GUARDIAN_DROPPED_OFF';
ALTER TYPE "NotificationEventType" ADD VALUE IF NOT EXISTS 'GUARDIAN_SAFETY_ALERT';
ALTER TYPE "NotificationEventType" ADD VALUE IF NOT EXISTS 'SAFETY_CHECKIN';
ALTER TYPE "NotificationEventType" ADD VALUE IF NOT EXISTS 'SAFETY_ANOMALY';
ALTER TYPE "NotificationEventType" ADD VALUE IF NOT EXISTS 'MANIFEST_CHANGED';
ALTER TYPE "NotificationEventType" ADD VALUE IF NOT EXISTS 'SAFE_EXIT_REQUESTED';

-- 3. Additive columns on existing tables
ALTER TABLE "User"
  ADD COLUMN IF NOT EXISTS "codeOfConductVersion" TEXT,
  ADD COLUMN IF NOT EXISTS "codeOfConductAcceptedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "genderEligibilityStatus" "GenderEligibilityStatus" NOT NULL DEFAULT 'NOT_REQUESTED',
  ADD COLUMN IF NOT EXISTS "genderEligibilityConsentAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "genderEligibilityReviewedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "genderEligibilityNotes" TEXT;

ALTER TABLE "PassengerTripRequest"
  ADD COLUMN IF NOT EXISTS "safetyPreference" "SafetyPoolingPreference" NOT NULL DEFAULT 'STANDARD_VERIFIED',
  ADD COLUMN IF NOT EXISTS "noSoloLegPreference" BOOLEAN NOT NULL DEFAULT false;

-- Backfill legacy womenOnlyPreference rows into safetyPreference without altering other data
UPDATE "PassengerTripRequest"
SET "safetyPreference" = 'WOMEN_ONLY_PASSENGERS'
WHERE "womenOnlyPreference" = true AND "safetyPreference" = 'STANDARD_VERIFIED';

ALTER TABLE "RideBooking"
  ADD COLUMN IF NOT EXISTS "manifestVersion" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS "safetyPreferencesJson" JSONB,
  ADD COLUMN IF NOT EXISTS "plannedDropoffSequenceJson" JSONB;

ALTER TABLE "RideBookingMember"
  ADD COLUMN IF NOT EXISTS "manifestAcceptedVersion" INTEGER,
  ADD COLUMN IF NOT EXISTS "manifestAcceptedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "arrivalConfirmedAt" TIMESTAMP(3);

ALTER TABLE "TripShareLink"
  ADD COLUMN IF NOT EXISTS "passengerProfileId" TEXT,
  ADD COLUMN IF NOT EXISTS "shareOwnAreaOnly" BOOLEAN NOT NULL DEFAULT true;

CREATE INDEX IF NOT EXISTS "TripShareLink_passengerProfileId_idx" ON "TripShareLink"("passengerProfileId");

ALTER TABLE "SafetySosAlert"
  ADD COLUMN IF NOT EXISTS "incidentType" "SafetyIncidentType" NOT NULL DEFAULT 'EMERGENCY_SOS',
  ADD COLUMN IF NOT EXISTS "severity" "SafetyIncidentSeverity" NOT NULL DEFAULT 'CRITICAL',
  ADD COLUMN IF NOT EXISTS "subjectType" TEXT,
  ADD COLUMN IF NOT EXISTS "subjectUserId" TEXT,
  ADD COLUMN IF NOT EXISTS "ownerAdminId" TEXT,
  ADD COLUMN IF NOT EXISTS "escalationHistoryJson" JSONB,
  ADD COLUMN IF NOT EXISTS "isConfidential" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS "safetyRefundStatus" TEXT,
  ADD COLUMN IF NOT EXISTS "safetyRefundNotes" TEXT,
  ADD COLUMN IF NOT EXISTS "acknowledgedAt" TIMESTAMP(3);

CREATE INDEX IF NOT EXISTS "SafetySosAlert_status_severity_createdAt_idx" ON "SafetySosAlert"("status", "severity", "createdAt");
CREATE INDEX IF NOT EXISTS "SafetySosAlert_incidentType_idx" ON "SafetySosAlert"("incidentType");

-- 4. New AeroShield tables
CREATE TABLE IF NOT EXISTS "TripCompanion" (
  "id" TEXT NOT NULL,
  "tripRequestId" TEXT NOT NULL,
  "linkedUserId" TEXT,
  "fullNameEncrypted" TEXT NOT NULL,
  "maskedName" TEXT NOT NULL,
  "isAdult" BOOLEAN NOT NULL DEFAULT true,
  "documentType" "IdentityDocumentType",
  "documentReferenceMasked" TEXT,
  "verificationStatus" "CompanionVerificationStatus" NOT NULL DEFAULT 'PENDING',
  "consentConfirmedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "rejectionReason" TEXT,
  "reviewedById" TEXT,
  "reviewedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "TripCompanion_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "TripCompanion_tripRequestId_fkey" FOREIGN KEY ("tripRequestId") REFERENCES "PassengerTripRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "TripCompanion_tripRequestId_verificationStatus_idx" ON "TripCompanion"("tripRequestId", "verificationStatus");
CREATE INDEX IF NOT EXISTS "TripCompanion_verificationStatus_idx" ON "TripCompanion"("verificationStatus");

CREATE TABLE IF NOT EXISTS "TrustedContact" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "relationship" TEXT,
  "phoneEncrypted" TEXT NOT NULL,
  "phoneMasked" TEXT NOT NULL,
  "emailEncrypted" TEXT,
  "emailMasked" TEXT,
  "linkedUserId" TEXT,
  "consentGrantedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "notifyOnBoarding" BOOLEAN NOT NULL DEFAULT true,
  "notifyOnStart" BOOLEAN NOT NULL DEFAULT true,
  "notifyOnDelay" BOOLEAN NOT NULL DEFAULT true,
  "notifyOnSafetyAlert" BOOLEAN NOT NULL DEFAULT true,
  "notifyOnDropoff" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "TrustedContact_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "TrustedContact_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "TrustedContact_userId_idx" ON "TrustedContact"("userId");

CREATE TABLE IF NOT EXISTS "GuardianNotificationLog" (
  "id" TEXT NOT NULL,
  "rideBookingId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "trustedContactId" TEXT,
  "contactName" TEXT NOT NULL,
  "eventType" "NotificationEventType" NOT NULL,
  "deliveryStatus" "GuardianDeliveryStatus" NOT NULL,
  "channelUsed" TEXT NOT NULL,
  "detailMessage" TEXT NOT NULL,
  "dedupeKey" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "GuardianNotificationLog_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "GuardianNotificationLog_rideBookingId_fkey" FOREIGN KEY ("rideBookingId") REFERENCES "RideBooking"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "GuardianNotificationLog_trustedContactId_fkey" FOREIGN KEY ("trustedContactId") REFERENCES "TrustedContact"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "GuardianNotificationLog_dedupeKey_key" ON "GuardianNotificationLog"("dedupeKey");
CREATE INDEX IF NOT EXISTS "GuardianNotificationLog_rideBookingId_userId_idx" ON "GuardianNotificationLog"("rideBookingId", "userId");

CREATE TABLE IF NOT EXISTS "SafetyCheckIn" (
  "id" TEXT NOT NULL,
  "rideBookingId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "triggerReason" TEXT NOT NULL,
  "response" "SafetyCheckInResponse",
  "notes" TEXT,
  "dueAt" TIMESTAMP(3) NOT NULL,
  "respondedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SafetyCheckIn_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SafetyCheckIn_rideBookingId_fkey" FOREIGN KEY ("rideBookingId") REFERENCES "RideBooking"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "SafetyCheckIn_rideBookingId_userId_idx" ON "SafetyCheckIn"("rideBookingId", "userId");
CREATE INDEX IF NOT EXISTS "SafetyCheckIn_response_dueAt_idx" ON "SafetyCheckIn"("response", "dueAt");

CREATE TABLE IF NOT EXISTS "SafetyAnomalyAlert" (
  "id" TEXT NOT NULL,
  "rideBookingId" TEXT NOT NULL,
  "incidentType" "SafetyIncidentType" NOT NULL,
  "severity" "SafetyIncidentSeverity" NOT NULL DEFAULT 'MEDIUM',
  "status" "SafetyIncidentStatus" NOT NULL DEFAULT 'OPEN',
  "summary" TEXT NOT NULL,
  "metadataJson" JSONB,
  "dedupeKey" TEXT,
  "acknowledgedBy" TEXT,
  "acknowledgedAt" TIMESTAMP(3),
  "resolvedBy" TEXT,
  "resolvedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SafetyAnomalyAlert_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SafetyAnomalyAlert_rideBookingId_fkey" FOREIGN KEY ("rideBookingId") REFERENCES "RideBooking"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "SafetyAnomalyAlert_dedupeKey_key" ON "SafetyAnomalyAlert"("dedupeKey");
CREATE INDEX IF NOT EXISTS "SafetyAnomalyAlert_rideBookingId_status_idx" ON "SafetyAnomalyAlert"("rideBookingId", "status");
CREATE INDEX IF NOT EXISTS "SafetyAnomalyAlert_status_severity_createdAt_idx" ON "SafetyAnomalyAlert"("status", "severity", "createdAt");

CREATE TABLE IF NOT EXISTS "SafetyBlock" (
  "id" TEXT NOT NULL,
  "blockerUserId" TEXT NOT NULL,
  "blockedUserId" TEXT NOT NULL,
  "scope" "SafetyBlockScope" NOT NULL DEFAULT 'ANY',
  "note" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SafetyBlock_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SafetyBlock_blockerUserId_fkey" FOREIGN KEY ("blockerUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "SafetyBlock_blockedUserId_fkey" FOREIGN KEY ("blockedUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "SafetyBlock_blockerUserId_blockedUserId_key" ON "SafetyBlock"("blockerUserId", "blockedUserId");
CREATE INDEX IF NOT EXISTS "SafetyBlock_blockedUserId_idx" ON "SafetyBlock"("blockedUserId");

CREATE TABLE IF NOT EXISTS "SafetyRestrictionAppeal" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "status" "AppealStatus" NOT NULL DEFAULT 'OPEN',
  "reason" TEXT NOT NULL,
  "resolutionNotes" TEXT,
  "reviewedById" TEXT,
  "reviewedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SafetyRestrictionAppeal_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SafetyRestrictionAppeal_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "SafetyRestrictionAppeal_userId_status_idx" ON "SafetyRestrictionAppeal"("userId", "status");
CREATE INDEX IF NOT EXISTS "SafetyRestrictionAppeal_status_createdAt_idx" ON "SafetyRestrictionAppeal"("status", "createdAt");
