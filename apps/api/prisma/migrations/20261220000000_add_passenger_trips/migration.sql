-- Additive migration adding passenger trip registration, flight status tracking,
-- route estimates, PostGIS destination coordinates, and optional consent-based
-- travel proof (distinct from PassengerVerification identity KYC).

-- CreateEnum
CREATE TYPE "TripRequestStatus" AS ENUM ('UNMATCHED', 'MATCHED', 'CANCELLED', 'COMPLETED');

-- CreateEnum
CREATE TYPE "FlightStatus" AS ENUM ('SCHEDULED', 'EN_ROUTE', 'DELAYED', 'LANDED', 'CANCELLED', 'UNKNOWN');

-- CreateEnum
CREATE TYPE "ArrivalTimeSource" AS ENUM ('FLIGHTAWARE', 'MANUAL');

-- CreateEnum
CREATE TYPE "LuggageSize" AS ENUM ('SMALL', 'MEDIUM', 'LARGE', 'MIXED');

-- CreateEnum
CREATE TYPE "MatchingPreference" AS ENUM ('SAME_FLIGHT_ONLY', 'SAME_OR_DIFFERENT_FLIGHT');

-- CreateEnum
CREATE TYPE "TravelProofStatus" AS ENUM ('NOT_SUBMITTED', 'CONSENT_RECORDED', 'VERIFIED', 'REJECTED');

-- CreateTable
CREATE TABLE "PassengerTripRequest" (
    "id" TEXT NOT NULL,
    "passengerProfileId" TEXT NOT NULL,
    "status" "TripRequestStatus" NOT NULL DEFAULT 'UNMATCHED',
    "airportCode" TEXT NOT NULL DEFAULT 'BOM',
    "terminalCode" TEXT NOT NULL,
    "flightNumber" TEXT NOT NULL,
    "arrivalDate" TEXT NOT NULL,
    "flightStatus" "FlightStatus" NOT NULL DEFAULT 'UNKNOWN',
    "flightProviderMode" TEXT NOT NULL DEFAULT 'mock',
    "arrivalTimeSource" "ArrivalTimeSource" NOT NULL DEFAULT 'FLIGHTAWARE',
    "scheduledArrivalAt" TIMESTAMP(3),
    "estimatedArrivalAt" TIMESTAMP(3) NOT NULL,
    "delayMinutes" INTEGER NOT NULL DEFAULT 0,
    "destinationPlaceId" TEXT,
    "destinationAddress" TEXT NOT NULL,
    "destinationLatitude" DOUBLE PRECISION NOT NULL,
    "destinationLongitude" DOUBLE PRECISION NOT NULL,
    "destinationLocation" geography(Point, 4326),
    "routeDistanceMeters" INTEGER NOT NULL DEFAULT 0,
    "routeDurationSeconds" INTEGER NOT NULL DEFAULT 0,
    "routeSummary" TEXT NOT NULL DEFAULT '',
    "routePolyline" TEXT,
    "seatCount" INTEGER NOT NULL DEFAULT 1,
    "luggageCount" INTEGER NOT NULL DEFAULT 1,
    "luggageSize" "LuggageSize" NOT NULL DEFAULT 'MEDIUM',
    "pickupReadinessMinutes" INTEGER NOT NULL DEFAULT 30,
    "maxWaitingMinutes" INTEGER NOT NULL DEFAULT 45,
    "maxAdditionalTravelMinutes" INTEGER NOT NULL DEFAULT 30,
    "pickupWindowStart" TIMESTAMP(3) NOT NULL,
    "pickupWindowEnd" TIMESTAMP(3) NOT NULL,
    "matchingPreference" "MatchingPreference" NOT NULL DEFAULT 'SAME_OR_DIFFERENT_FLIGHT',
    "travelProofStatus" "TravelProofStatus" NOT NULL DEFAULT 'NOT_SUBMITTED',
    "travelProofConsentAt" TIMESTAMP(3),
    "travelProofMethod" TEXT,
    "travelProofFlightHash" TEXT,
    "cancelledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PassengerTripRequest_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PassengerTripRequest_passengerProfileId_status_idx" ON "PassengerTripRequest"("passengerProfileId", "status");

-- CreateIndex
CREATE INDEX "PassengerTripRequest_airportCode_terminalCode_arrivalDate_status_idx" ON "PassengerTripRequest"("airportCode", "terminalCode", "arrivalDate", "status");

-- CreateIndex
CREATE INDEX "PassengerTripRequest_flightNumber_arrivalDate_idx" ON "PassengerTripRequest"("flightNumber", "arrivalDate");

-- Spatial index for PostGIS drop-off proximity & corridor matching
CREATE INDEX "PassengerTripRequest_destinationLocation_gix" ON "PassengerTripRequest" USING GIST ("destinationLocation");

-- AddForeignKey
ALTER TABLE "PassengerTripRequest" ADD CONSTRAINT "PassengerTripRequest_passengerProfileId_fkey" FOREIGN KEY ("passengerProfileId") REFERENCES "PassengerProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;
