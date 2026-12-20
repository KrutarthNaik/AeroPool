-- Additive migration for partner taxi operator driver/vehicle management,
-- automated cab allocation, timeout-based reassignment, individual boarding OTPs,
-- per-passenger drop-off tracking, and earnings/payout statuses.

CREATE TYPE "DriverAvailabilityStatus" AS ENUM ('OFFLINE', 'ONLINE', 'ON_TRIP');
CREATE TYPE "DriverAssignmentStatus" AS ENUM ('OFFERED', 'ACCEPTED', 'DECLINED', 'TIMED_OUT', 'CANCELLED', 'COMPLETED');
CREATE TYPE "DriverPayoutStatus" AS ENUM ('PENDING', 'SCHEDULED', 'SETTLED', 'CANCELLED');

ALTER TABLE "DriverProfile"
  ADD COLUMN IF NOT EXISTS "partnerOperatorName" TEXT,
  ADD COLUMN IF NOT EXISTS "vehicleCategory" "VehicleCategory" NOT NULL DEFAULT 'SEDAN',
  ADD COLUMN IF NOT EXISTS "availabilityStatus" "DriverAvailabilityStatus" NOT NULL DEFAULT 'OFFLINE',
  ADD COLUMN IF NOT EXISTS "preferredTerminal" TEXT NOT NULL DEFAULT 'T2',
  ADD COLUMN IF NOT EXISTS "currentLatitude" DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS "currentLongitude" DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS "currentLocation" geography(Point, 4326),
  ADD COLUMN IF NOT EXISTS "lastLocationAt" TIMESTAMP(3);

CREATE INDEX IF NOT EXISTS "DriverProfile_currentLocation_gix"
  ON "DriverProfile" USING GIST ("currentLocation");

ALTER TABLE "DriverDocumentVerification"
  ADD COLUMN IF NOT EXISTS "insuranceExpiryDate" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "permitExpiryDate" TIMESTAMP(3);

ALTER TABLE "RideBooking"
  ADD COLUMN IF NOT EXISTS "assignedDriverProfileId" TEXT;

ALTER TABLE "RideBookingMember"
  ADD COLUMN IF NOT EXISTS "boardingOtpCode" TEXT,
  ADD COLUMN IF NOT EXISTS "boardedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "droppedOffAt" TIMESTAMP(3);

CREATE TABLE IF NOT EXISTS "DriverAssignment" (
    "id" TEXT NOT NULL,
    "rideBookingId" TEXT NOT NULL,
    "driverProfileId" TEXT NOT NULL,
    "status" "DriverAssignmentStatus" NOT NULL DEFAULT 'OFFERED',
    "estimatedPickupEtaMinutes" INTEGER NOT NULL,
    "dispatchScore" DOUBLE PRECISION NOT NULL,
    "guaranteedPayoutPaise" INTEGER NOT NULL,
    "payoutStatus" "DriverPayoutStatus" NOT NULL DEFAULT 'PENDING',
    "offerExpiresAt" TIMESTAMP(3) NOT NULL,
    "acceptedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "cancellationReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DriverAssignment_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "DriverAssignment_rideBookingId_status_idx"
  ON "DriverAssignment"("rideBookingId", "status");
CREATE INDEX IF NOT EXISTS "DriverAssignment_driverProfileId_status_idx"
  ON "DriverAssignment"("driverProfileId", "status");
CREATE INDEX IF NOT EXISTS "DriverAssignment_status_offerExpiresAt_idx"
  ON "DriverAssignment"("status", "offerExpiresAt");

-- Enforce at DB layer: at most one ACCEPTED driver per ride booking,
-- and at most one active ACCEPTED assignment per driver.
CREATE UNIQUE INDEX IF NOT EXISTS "DriverAssignment_rideBookingId_accepted_key"
  ON "DriverAssignment"("rideBookingId")
  WHERE "status" = 'ACCEPTED';

CREATE UNIQUE INDEX IF NOT EXISTS "DriverAssignment_driverProfileId_active_key"
  ON "DriverAssignment"("driverProfileId")
  WHERE "status" = 'ACCEPTED';

ALTER TABLE "DriverAssignment"
  ADD CONSTRAINT "DriverAssignment_rideBookingId_fkey"
  FOREIGN KEY ("rideBookingId") REFERENCES "RideBooking"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "DriverAssignment"
  ADD CONSTRAINT "DriverAssignment_driverProfileId_fkey"
  FOREIGN KEY ("driverProfileId") REFERENCES "DriverProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;
