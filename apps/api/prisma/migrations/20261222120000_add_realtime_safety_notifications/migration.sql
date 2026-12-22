-- AlterTable
ALTER TABLE "PassengerTripRequest"
  ADD COLUMN "womenOnlyPreference" BOOLEAN NOT NULL DEFAULT false;

-- CreateEnum
CREATE TYPE "SafetyIncidentCategory" AS ENUM ('NONE', 'UNSAFE_DRIVING', 'HARASSMENT', 'ROUTE_DEVIATION', 'OVERCHARGING', 'VEHICLE_CONDITION', 'OTHER');

-- CreateEnum
CREATE TYPE "SosAlertStatus" AS ENUM ('OPEN', 'ACKNOWLEDGED', 'RESOLVED');

-- CreateEnum
CREATE TYPE "NotificationEventType" AS ENUM ('MATCH_FOUND', 'BOOKING_CONFIRMED', 'DRIVER_ARRIVED', 'FLIGHT_DELAY', 'RIDE_CANCELLED', 'RIDE_COMPLETED', 'SOS_ALERT');

-- CreateTable
CREATE TABLE "RideLiveLocation" (
    "id" TEXT NOT NULL,
    "rideBookingId" TEXT NOT NULL,
    "driverProfileId" TEXT NOT NULL,
    "latitude" DOUBLE PRECISION NOT NULL,
    "longitude" DOUBLE PRECISION NOT NULL,
    "heading" DOUBLE PRECISION,
    "speedKmh" DOUBLE PRECISION,
    "accuracyMeters" DOUBLE PRECISION,
    "driverConsentGranted" BOOLEAN NOT NULL DEFAULT true,
    "trackingActive" BOOLEAN NOT NULL DEFAULT true,
    "estimatedEtaMinutes" INTEGER,
    "lastPingAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "stoppedAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RideLiveLocation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TripShareLink" (
    "id" TEXT NOT NULL,
    "rideBookingId" TEXT NOT NULL,
    "createdByUserId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "recipientLabel" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TripShareLink_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SafetySosAlert" (
    "id" TEXT NOT NULL,
    "rideBookingId" TEXT,
    "reporterUserId" TEXT NOT NULL,
    "reporterRole" TEXT NOT NULL,
    "latitude" DOUBLE PRECISION,
    "longitude" DOUBLE PRECISION,
    "notes" TEXT NOT NULL,
    "trustedContactShared" BOOLEAN NOT NULL DEFAULT false,
    "emergencyServicesAutoContacted" BOOLEAN NOT NULL DEFAULT false,
    "status" "SosAlertStatus" NOT NULL DEFAULT 'OPEN',
    "resolvedById" TEXT,
    "resolvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SafetySosAlert_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RideFeedback" (
    "id" TEXT NOT NULL,
    "rideBookingId" TEXT NOT NULL,
    "raterUserId" TEXT NOT NULL,
    "targetUserId" TEXT NOT NULL,
    "rating" INTEGER NOT NULL,
    "safetyCategory" "SafetyIncidentCategory" NOT NULL DEFAULT 'NONE',
    "comment" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RideFeedback_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "NotificationDeviceToken" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "provider" TEXT NOT NULL DEFAULT 'FCM',
    "token" TEXT NOT NULL,
    "platform" TEXT NOT NULL DEFAULT 'WEB',
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "NotificationDeviceToken_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "NotificationLog" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "rideBookingId" TEXT,
    "eventType" "NotificationEventType" NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "providerMode" TEXT NOT NULL,
    "deliveryStatus" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "NotificationLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "RideLiveLocation_rideBookingId_key" ON "RideLiveLocation"("rideBookingId");
CREATE INDEX "RideLiveLocation_driverProfileId_trackingActive_idx" ON "RideLiveLocation"("driverProfileId", "trackingActive");

CREATE UNIQUE INDEX "TripShareLink_tokenHash_key" ON "TripShareLink"("tokenHash");
CREATE INDEX "TripShareLink_rideBookingId_expiresAt_idx" ON "TripShareLink"("rideBookingId", "expiresAt");

CREATE INDEX "SafetySosAlert_status_createdAt_idx" ON "SafetySosAlert"("status", "createdAt");
CREATE INDEX "SafetySosAlert_rideBookingId_idx" ON "SafetySosAlert"("rideBookingId");

CREATE UNIQUE INDEX "RideFeedback_rideBookingId_raterUserId_targetUserId_key" ON "RideFeedback"("rideBookingId", "raterUserId", "targetUserId");
CREATE INDEX "RideFeedback_rideBookingId_idx" ON "RideFeedback"("rideBookingId");
CREATE INDEX "RideFeedback_safetyCategory_idx" ON "RideFeedback"("safetyCategory");

CREATE UNIQUE INDEX "NotificationDeviceToken_token_key" ON "NotificationDeviceToken"("token");
CREATE INDEX "NotificationDeviceToken_userId_provider_idx" ON "NotificationDeviceToken"("userId", "provider");

CREATE INDEX "NotificationLog_userId_createdAt_idx" ON "NotificationLog"("userId", "createdAt");
CREATE INDEX "NotificationLog_rideBookingId_idx" ON "NotificationLog"("rideBookingId");

-- AddForeignKey
ALTER TABLE "RideLiveLocation" ADD CONSTRAINT "RideLiveLocation_rideBookingId_fkey" FOREIGN KEY ("rideBookingId") REFERENCES "RideBooking"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "TripShareLink" ADD CONSTRAINT "TripShareLink_rideBookingId_fkey" FOREIGN KEY ("rideBookingId") REFERENCES "RideBooking"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SafetySosAlert" ADD CONSTRAINT "SafetySosAlert_rideBookingId_fkey" FOREIGN KEY ("rideBookingId") REFERENCES "RideBooking"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "RideFeedback" ADD CONSTRAINT "RideFeedback_rideBookingId_fkey" FOREIGN KEY ("rideBookingId") REFERENCES "RideBooking"("id") ON DELETE CASCADE ON UPDATE CASCADE;
