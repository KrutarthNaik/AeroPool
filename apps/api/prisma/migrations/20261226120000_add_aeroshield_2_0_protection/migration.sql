-- AeroShield 2.0: Intelligent Passenger Protection (Additive, Non-Destructive)

-- Extend existing enums
ALTER TYPE "SafetyIncidentType" ADD VALUE IF NOT EXISTS 'SILENT_SOS';
ALTER TYPE "SafetyIncidentType" ADD VALUE IF NOT EXISTS 'VEHICLE_CHANGE_ALERT';
ALTER TYPE "SafetyCheckInResponse" ADD VALUE IF NOT EXISTS 'UNCOMFORTABLE';

-- Create new enums idempotently
DO $$ BEGIN
  CREATE TYPE "EmergencyLocationSource" AS ENUM ('PASSENGER', 'CAB');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "SosDeliveryState" AS ENUM (
    'RECEIVED_BY_SERVER',
    'ACKNOWLEDGED_BY_RESPONDER',
    'ASSISTANCE_COORDINATING',
    'RESOLVED'
  );
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

-- Driver vehicle color for passenger & emergency identification
ALTER TABLE "DriverProfile"
  ADD COLUMN IF NOT EXISTS "vehicleColor" TEXT;

-- Guardian Mode Plus: optional post-exit emergency continuity on share links
ALTER TABLE "TripShareLink"
  ADD COLUMN IF NOT EXISTS "continueOnEmergencyExit" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "activeEmergencyIncidentId" TEXT;

-- Enhanced SOS incident dossier, Silent SOS, correlation, escalation & delivery state
ALTER TABLE "SafetySosAlert"
  ADD COLUMN IF NOT EXISTS "isSilent" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "deliveryState" "SosDeliveryState" NOT NULL DEFAULT 'RECEIVED_BY_SERVER',
  ADD COLUMN IF NOT EXISTS "clientIncidentId" TEXT,
  ADD COLUMN IF NOT EXISTS "incidentDossierJson" JSONB,
  ADD COLUMN IF NOT EXISTS "correlationGroupId" TEXT,
  ADD COLUMN IF NOT EXISTS "escalationLevel" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "lastEscalatedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "passengerExitedVehicle" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "postExitLocationConsent" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "safeExitRequested" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "alternativeRideRequested" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "acknowledgedByAdminId" TEXT,
  ADD COLUMN IF NOT EXISTS "coordinatingAt" TIMESTAMP(3);

CREATE UNIQUE INDEX IF NOT EXISTS "SafetySosAlert_clientIncidentId_key"
  ON "SafetySosAlert"("clientIncidentId");

CREATE INDEX IF NOT EXISTS "SafetySosAlert_correlationGroupId_idx"
  ON "SafetySosAlert"("correlationGroupId");

CREATE INDEX IF NOT EXISTS "SafetySosAlert_deliveryState_createdAt_idx"
  ON "SafetySosAlert"("deliveryState", "createdAt");

-- Backfill deliveryState for historical rows safely
UPDATE "SafetySosAlert"
SET "deliveryState" = CASE
  WHEN "status" = 'RESOLVED' THEN 'RESOLVED'::"SosDeliveryState"
  WHEN "status" IN ('ACKNOWLEDGED', 'INVESTIGATING') THEN 'ACKNOWLEDGED_BY_RESPONDER'::"SosDeliveryState"
  ELSE 'RECEIVED_BY_SERVER'::"SosDeliveryState"
END
WHERE "deliveryState" = 'RECEIVED_BY_SERVER' AND "status" <> 'OPEN';

-- Independent passenger & cab emergency location tracking history
CREATE TABLE IF NOT EXISTS "EmergencyLocationPoint" (
  "id" TEXT NOT NULL,
  "incidentId" TEXT NOT NULL,
  "rideBookingId" TEXT,
  "userId" TEXT NOT NULL,
  "source" "EmergencyLocationSource" NOT NULL,
  "latitude" DOUBLE PRECISION NOT NULL,
  "longitude" DOUBLE PRECISION NOT NULL,
  "accuracyMeters" DOUBLE PRECISION,
  "heading" DOUBLE PRECISION,
  "speedKmh" DOUBLE PRECISION,
  "consentGranted" BOOLEAN NOT NULL DEFAULT true,
  "isPostExit" BOOLEAN NOT NULL DEFAULT false,
  "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "EmergencyLocationPoint_pkey" PRIMARY KEY ("id")
);

DO $$ BEGIN
  ALTER TABLE "EmergencyLocationPoint"
    ADD CONSTRAINT "EmergencyLocationPoint_incidentId_fkey"
    FOREIGN KEY ("incidentId") REFERENCES "SafetySosAlert"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

CREATE INDEX IF NOT EXISTS "EmergencyLocationPoint_incidentId_source_recordedAt_idx"
  ON "EmergencyLocationPoint"("incidentId", "source", "recordedAt");

CREATE INDEX IF NOT EXISTS "EmergencyLocationPoint_rideBookingId_recordedAt_idx"
  ON "EmergencyLocationPoint"("rideBookingId", "recordedAt");
