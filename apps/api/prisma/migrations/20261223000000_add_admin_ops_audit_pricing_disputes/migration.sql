-- Admin Operations: extend AirportZone, add PricingRuleConfig, PaymentDispute, and AdminAuditLog

ALTER TABLE "AirportZone"
  ADD COLUMN IF NOT EXISTS "terminalType" TEXT NOT NULL DEFAULT 'INTERNATIONAL',
  ADD COLUMN IF NOT EXISTS "pickupZoneLabel" TEXT NOT NULL DEFAULT 'Arrivals Rideshare Zone',
  ADD COLUMN IF NOT EXISTS "isActive" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

CREATE INDEX IF NOT EXISTS "AirportZone_airportCode_isActive_idx"
  ON "AirportZone"("airportCode", "isActive");

-- Backfill known Mumbai Airport (BOM) terminal metadata cleanly if seeded
UPDATE "AirportZone"
  SET "terminalType" = 'DOMESTIC',
      "pickupZoneLabel" = 'T1 Arrivals Rideshare Bay'
  WHERE "airportCode" = 'BOM' AND "terminalCode" = 'T1';

UPDATE "AirportZone"
  SET "terminalType" = 'INTERNATIONAL',
      "pickupZoneLabel" = 'T2 P4 Arrivals Rideshare Zone'
  WHERE "airportCode" = 'BOM' AND "terminalCode" = 'T2';

DO $$
BEGIN
  CREATE TYPE "PaymentDisputeStatus" AS ENUM (
    'OPEN',
    'UNDER_REVIEW',
    'RESOLVED_REFUNDED',
    'REJECTED'
  );
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS "PricingRuleConfig" (
  "id" TEXT NOT NULL,
  "vehicleCategory" "VehicleCategory" NOT NULL,
  "baseFarePaise" INTEGER NOT NULL,
  "perKmPaise" INTEGER NOT NULL,
  "perMinutePaise" INTEGER NOT NULL,
  "airportPickupChargePaise" INTEGER NOT NULL,
  "tollEstimatePaise" INTEGER NOT NULL,
  "platformCommissionBps" INTEGER NOT NULL,
  "minSavingsBps" INTEGER NOT NULL,
  "reservationTtlMinutes" INTEGER NOT NULL,
  "updatedById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PricingRuleConfig_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "PricingRuleConfig_vehicleCategory_key"
  ON "PricingRuleConfig"("vehicleCategory");

CREATE TABLE IF NOT EXISTS "PaymentDispute" (
  "id" TEXT NOT NULL,
  "paymentId" TEXT NOT NULL,
  "rideBookingId" TEXT NOT NULL,
  "status" "PaymentDisputeStatus" NOT NULL DEFAULT 'OPEN',
  "reason" TEXT NOT NULL,
  "resolutionNotes" TEXT,
  "openedByUserId" TEXT NOT NULL,
  "resolvedById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "resolvedAt" TIMESTAMP(3),
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PaymentDispute_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "PaymentDispute_status_createdAt_idx"
  ON "PaymentDispute"("status", "createdAt");
CREATE INDEX IF NOT EXISTS "PaymentDispute_paymentId_idx"
  ON "PaymentDispute"("paymentId");
CREATE INDEX IF NOT EXISTS "PaymentDispute_rideBookingId_idx"
  ON "PaymentDispute"("rideBookingId");

CREATE TABLE IF NOT EXISTS "AdminAuditLog" (
  "id" TEXT NOT NULL,
  "adminUserId" TEXT NOT NULL,
  "adminEmail" TEXT,
  "action" TEXT NOT NULL,
  "entityType" TEXT NOT NULL,
  "entityId" TEXT NOT NULL,
  "reason" TEXT,
  "metadataJson" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "AdminAuditLog_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "AdminAuditLog_createdAt_idx"
  ON "AdminAuditLog"("createdAt");
CREATE INDEX IF NOT EXISTS "AdminAuditLog_entityType_entityId_idx"
  ON "AdminAuditLog"("entityType", "entityId");
CREATE INDEX IF NOT EXISTS "AdminAuditLog_action_idx"
  ON "AdminAuditLog"("action");
CREATE INDEX IF NOT EXISTS "AdminAuditLog_adminUserId_idx"
  ON "AdminAuditLog"("adminUserId");
