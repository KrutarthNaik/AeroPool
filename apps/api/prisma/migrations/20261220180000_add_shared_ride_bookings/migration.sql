-- Additive migration for shared ride bookings, time-limited seat reservations,
-- smart waiting, ride lifecycle state machine, and integer-paise fair fare splitting.

CREATE TYPE "RideBookingStatus" AS ENUM (
  'SEARCHING',
  'MATCHED',
  'AWAITING_ACCEPTANCE',
  'AWAITING_PAYMENT',
  'CONFIRMED',
  'DRIVER_ASSIGNED',
  'PICKUP',
  'IN_PROGRESS',
  'COMPLETED',
  'CANCELLED',
  'EXPIRED'
);

CREATE TYPE "DepartureMode" AS ENUM ('DEPART_IMMEDIATELY', 'WAIT_FOR_MORE');

CREATE TYPE "RideMemberStatus" AS ENUM (
  'RESERVED',
  'ACCEPTED',
  'REACCEPTANCE_REQUIRED',
  'DECLINED',
  'CANCELLED',
  'EXPIRED'
);

CREATE TABLE IF NOT EXISTS "RideBooking" (
    "id" TEXT NOT NULL,
    "status" "RideBookingStatus" NOT NULL DEFAULT 'AWAITING_ACCEPTANCE',
    "departureMode" "DepartureMode" NOT NULL DEFAULT 'DEPART_IMMEDIATELY',
    "airportCode" TEXT NOT NULL DEFAULT 'BOM',
    "pickupTerminal" TEXT NOT NULL,
    "crossTerminal" BOOLEAN NOT NULL DEFAULT false,
    "vehicleCategory" "VehicleCategory" NOT NULL,
    "quoteVersion" INTEGER NOT NULL DEFAULT 1,
    "plannedPickupAt" TIMESTAMP(3) NOT NULL,
    "waitDeadlineAt" TIMESTAMP(3) NOT NULL,
    "reservationExpiresAt" TIMESTAMP(3) NOT NULL,
    "totalSeatsUsed" INTEGER NOT NULL,
    "maxSeats" INTEGER NOT NULL,
    "totalLuggageUnits" DOUBLE PRECISION NOT NULL,
    "maxLuggageUnits" DOUBLE PRECISION NOT NULL,
    "totalDistanceMeters" INTEGER NOT NULL,
    "totalDurationSeconds" INTEGER NOT NULL,
    "quotedGroupFarePaise" INTEGER NOT NULL,
    "baseFarePaise" INTEGER NOT NULL,
    "pickupChargePaise" INTEGER NOT NULL,
    "tollPaise" INTEGER NOT NULL,
    "distanceChargePaise" INTEGER NOT NULL,
    "timeChargePaise" INTEGER NOT NULL,
    "platformCommissionBps" INTEGER NOT NULL,
    "platformCommissionPaise" INTEGER NOT NULL,
    "driverPayoutPaise" INTEGER NOT NULL,
    "cancellationReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RideBooking_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "RideBookingMember" (
    "id" TEXT NOT NULL,
    "rideBookingId" TEXT NOT NULL,
    "tripRequestId" TEXT NOT NULL,
    "passengerProfileId" TEXT NOT NULL,
    "status" "RideMemberStatus" NOT NULL DEFAULT 'RESERVED',
    "dropOffOrder" INTEGER NOT NULL,
    "generalArea" TEXT NOT NULL,
    "estimatedWaitingMinutes" INTEGER NOT NULL,
    "additionalTravelMinutes" INTEGER NOT NULL,
    "baseAndPickupSharePaise" INTEGER NOT NULL,
    "sharedSegmentsPaise" INTEGER NOT NULL,
    "exclusiveDetourPaise" INTEGER NOT NULL,
    "tollSharePaise" INTEGER NOT NULL,
    "totalFarePaise" INTEGER NOT NULL,
    "soloFarePaise" INTEGER NOT NULL,
    "savingsPaise" INTEGER NOT NULL,
    "savingsPercent" DOUBLE PRECISION NOT NULL,
    "fareBreakdownJson" JSONB NOT NULL,
    "acceptedQuoteVersion" INTEGER,
    "quoteLockedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RideBookingMember_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "RideBookingMember_rideBookingId_passengerProfileId_key"
    ON "RideBookingMember"("rideBookingId", "passengerProfileId");

CREATE INDEX IF NOT EXISTS "RideBooking_status_reservationExpiresAt_idx"
    ON "RideBooking"("status", "reservationExpiresAt");
CREATE INDEX IF NOT EXISTS "RideBooking_airportCode_status_departureMode_idx"
    ON "RideBooking"("airportCode", "status", "departureMode");
CREATE INDEX IF NOT EXISTS "RideBookingMember_rideBookingId_idx"
    ON "RideBookingMember"("rideBookingId");
CREATE INDEX IF NOT EXISTS "RideBookingMember_passengerProfileId_status_idx"
    ON "RideBookingMember"("passengerProfileId", "status");
CREATE INDEX IF NOT EXISTS "RideBookingMember_tripRequestId_status_idx"
    ON "RideBookingMember"("tripRequestId", "status");

-- Enforce at DB layer that a trip request can hold at most ONE active booking reservation.
CREATE UNIQUE INDEX IF NOT EXISTS "RideBookingMember_tripRequestId_active_key"
    ON "RideBookingMember"("tripRequestId")
    WHERE "status" IN ('RESERVED', 'ACCEPTED', 'REACCEPTANCE_REQUIRED');

ALTER TABLE "RideBookingMember"
    ADD CONSTRAINT "RideBookingMember_rideBookingId_fkey"
    FOREIGN KEY ("rideBookingId") REFERENCES "RideBooking"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "RideBookingMember"
    ADD CONSTRAINT "RideBookingMember_tripRequestId_fkey"
    FOREIGN KEY ("tripRequestId") REFERENCES "PassengerTripRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "RideBookingMember"
    ADD CONSTRAINT "RideBookingMember_passengerProfileId_fkey"
    FOREIGN KEY ("passengerProfileId") REFERENCES "PassengerProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;
