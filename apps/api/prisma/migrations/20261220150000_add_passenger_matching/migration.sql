-- Additive migration for deterministic flight-aware passenger matching.
-- Adds opt-in pooling preferences to PassengerTripRequest and creates
-- MatchGroup / MatchGroupMember with a partial unique index preventing
-- duplicate active allocation of the same trip request.

ALTER TABLE "PassengerTripRequest"
  ADD COLUMN IF NOT EXISTS "optInPooling" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS "allowCrossTerminal" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "maxCoPassengers" INTEGER NOT NULL DEFAULT 3;

CREATE TYPE "MatchGroupStatus" AS ENUM ('PROPOSED', 'CONFIRMED', 'EXPIRED', 'CANCELLED');
CREATE TYPE "MatchMemberStatus" AS ENUM ('ALLOCATED', 'CANCELLED', 'EXPIRED');
CREATE TYPE "VehicleCategory" AS ENUM ('SEDAN', 'SUV', 'XL_VAN');

CREATE TABLE IF NOT EXISTS "MatchGroup" (
    "id" TEXT NOT NULL,
    "status" "MatchGroupStatus" NOT NULL DEFAULT 'CONFIRMED',
    "airportCode" TEXT NOT NULL DEFAULT 'BOM',
    "pickupTerminal" TEXT NOT NULL,
    "crossTerminal" BOOLEAN NOT NULL DEFAULT false,
    "vehicleCategory" "VehicleCategory" NOT NULL,
    "plannedPickupAt" TIMESTAMP(3) NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "totalDistanceMeters" INTEGER NOT NULL,
    "totalDurationSeconds" INTEGER NOT NULL,
    "totalFareInr" INTEGER NOT NULL,
    "matchScore" DOUBLE PRECISION NOT NULL,
    "scoreBreakdownJson" JSONB NOT NULL,
    "totalSeatsUsed" INTEGER NOT NULL,
    "totalLuggageUnits" DOUBLE PRECISION NOT NULL,
    "cancellationReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MatchGroup_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "MatchGroupMember" (
    "id" TEXT NOT NULL,
    "matchGroupId" TEXT NOT NULL,
    "tripRequestId" TEXT NOT NULL,
    "passengerProfileId" TEXT NOT NULL,
    "status" "MatchMemberStatus" NOT NULL DEFAULT 'ALLOCATED',
    "dropOffOrder" INTEGER NOT NULL,
    "generalArea" TEXT NOT NULL,
    "estimatedWaitingMinutes" INTEGER NOT NULL,
    "additionalTravelMinutes" INTEGER NOT NULL,
    "soloFareInr" INTEGER NOT NULL,
    "sharedFareInr" INTEGER NOT NULL,
    "estimatedSavingsInr" INTEGER NOT NULL,
    "savingsPercent" DOUBLE PRECISION NOT NULL,
    "estimatedDropoffAt" TIMESTAMP(3) NOT NULL,
    "legDistanceMeters" INTEGER NOT NULL,
    "legDurationSeconds" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MatchGroupMember_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "MatchGroup_status_expiresAt_idx" ON "MatchGroup"("status", "expiresAt");
CREATE INDEX IF NOT EXISTS "MatchGroup_airportCode_status_idx" ON "MatchGroup"("airportCode", "status");
CREATE INDEX IF NOT EXISTS "MatchGroupMember_matchGroupId_idx" ON "MatchGroupMember"("matchGroupId");
CREATE INDEX IF NOT EXISTS "MatchGroupMember_passengerProfileId_status_idx" ON "MatchGroupMember"("passengerProfileId", "status");
CREATE INDEX IF NOT EXISTS "MatchGroupMember_tripRequestId_status_idx" ON "MatchGroupMember"("tripRequestId", "status");

-- Enforce at the database layer that a trip request can belong to at most ONE active ALLOCATED match group.
CREATE UNIQUE INDEX IF NOT EXISTS "MatchGroupMember_tripRequestId_active_key"
    ON "MatchGroupMember"("tripRequestId")
    WHERE "status" = 'ALLOCATED';

ALTER TABLE "MatchGroupMember"
    ADD CONSTRAINT "MatchGroupMember_matchGroupId_fkey"
    FOREIGN KEY ("matchGroupId") REFERENCES "MatchGroup"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "MatchGroupMember"
    ADD CONSTRAINT "MatchGroupMember_tripRequestId_fkey"
    FOREIGN KEY ("tripRequestId") REFERENCES "PassengerTripRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "MatchGroupMember"
    ADD CONSTRAINT "MatchGroupMember_passengerProfileId_fkey"
    FOREIGN KEY ("passengerProfileId") REFERENCES "PassengerProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;
