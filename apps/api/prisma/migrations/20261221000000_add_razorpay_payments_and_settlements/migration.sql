-- CreateEnum
CREATE TYPE "PaymentStatus" AS ENUM ('CREATED', 'AUTHORIZED', 'CAPTURED', 'FAILED', 'EXPIRED', 'PARTIALLY_REFUNDED', 'REFUNDED');

-- CreateEnum
CREATE TYPE "RefundStatus" AS ENUM ('INITIATED', 'PROCESSED', 'FAILED');

-- CreateEnum
CREATE TYPE "SettlementStatus" AS ENUM ('PENDING', 'DEFERRED', 'PROCESSING', 'SETTLED', 'FAILED', 'CANCELLED');

-- AlterTable
ALTER TABLE "DriverProfile"
  ADD COLUMN "razorpayAccountId" TEXT,
  ADD COLUMN "razorpayAccountApproved" BOOLEAN NOT NULL DEFAULT false;

CREATE UNIQUE INDEX "DriverProfile_razorpayAccountId_key" ON "DriverProfile"("razorpayAccountId");

-- CreateTable
CREATE TABLE "PassengerPayment" (
    "id" TEXT NOT NULL,
    "rideBookingId" TEXT NOT NULL,
    "bookingMemberId" TEXT NOT NULL,
    "passengerProfileId" TEXT NOT NULL,
    "quoteVersion" INTEGER NOT NULL,
    "providerMode" TEXT NOT NULL,
    "status" "PaymentStatus" NOT NULL DEFAULT 'CREATED',
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "amountPaise" INTEGER NOT NULL,
    "platformCommissionPaise" INTEGER NOT NULL,
    "driverPayoutSharePaise" INTEGER NOT NULL,
    "refundedAmountPaise" INTEGER NOT NULL DEFAULT 0,
    "razorpayOrderId" TEXT NOT NULL,
    "razorpayPaymentId" TEXT,
    "paymentMethod" TEXT,
    "paymentMethodHint" TEXT,
    "receiptNumber" TEXT,
    "receiptSnapshotJson" JSONB,
    "failureCode" TEXT,
    "failureReason" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "capturedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PassengerPayment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PaymentRefund" (
    "id" TEXT NOT NULL,
    "paymentId" TEXT NOT NULL,
    "rideBookingId" TEXT NOT NULL,
    "initiatedByUserId" TEXT,
    "providerMode" TEXT NOT NULL,
    "status" "RefundStatus" NOT NULL DEFAULT 'INITIATED',
    "amountPaise" INTEGER NOT NULL,
    "cancellationFeePaise" INTEGER NOT NULL DEFAULT 0,
    "reason" TEXT NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "razorpayRefundId" TEXT,
    "failureReason" TEXT,
    "processedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PaymentRefund_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DriverSettlement" (
    "id" TEXT NOT NULL,
    "driverAssignmentId" TEXT NOT NULL,
    "rideBookingId" TEXT NOT NULL,
    "driverProfileId" TEXT NOT NULL,
    "providerMode" TEXT NOT NULL,
    "status" "SettlementStatus" NOT NULL DEFAULT 'PENDING',
    "grossBookingFarePaise" INTEGER NOT NULL,
    "platformCommissionPaise" INTEGER NOT NULL,
    "driverPayoutPaise" INTEGER NOT NULL,
    "linkedAccountId" TEXT,
    "razorpayTransferId" TEXT,
    "deferralReason" TEXT,
    "failureReason" TEXT,
    "settledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DriverSettlement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PaymentWebhookEvent" (
    "id" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "eventType" TEXT NOT NULL,
    "payloadHash" TEXT NOT NULL,
    "providerMode" TEXT NOT NULL,
    "processedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PaymentWebhookEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PassengerPayment_razorpayOrderId_key" ON "PassengerPayment"("razorpayOrderId");
CREATE UNIQUE INDEX "PassengerPayment_razorpayPaymentId_key" ON "PassengerPayment"("razorpayPaymentId");
CREATE UNIQUE INDEX "PassengerPayment_receiptNumber_key" ON "PassengerPayment"("receiptNumber");
CREATE INDEX "PassengerPayment_rideBookingId_quoteVersion_status_idx" ON "PassengerPayment"("rideBookingId", "quoteVersion", "status");
CREATE INDEX "PassengerPayment_passengerProfileId_status_idx" ON "PassengerPayment"("passengerProfileId", "status");
CREATE INDEX "PassengerPayment_status_expiresAt_idx" ON "PassengerPayment"("status", "expiresAt");

-- Prevent duplicate captured payments for the same booking member and quote version
CREATE UNIQUE INDEX "PassengerPayment_bookingMemberId_quoteVersion_captured_key"
  ON "PassengerPayment"("bookingMemberId", "quoteVersion")
  WHERE "status" IN ('CAPTURED', 'PARTIALLY_REFUNDED', 'REFUNDED');

CREATE UNIQUE INDEX "PaymentRefund_idempotencyKey_key" ON "PaymentRefund"("idempotencyKey");
CREATE UNIQUE INDEX "PaymentRefund_razorpayRefundId_key" ON "PaymentRefund"("razorpayRefundId");
CREATE INDEX "PaymentRefund_paymentId_status_idx" ON "PaymentRefund"("paymentId", "status");
CREATE INDEX "PaymentRefund_rideBookingId_idx" ON "PaymentRefund"("rideBookingId");

CREATE UNIQUE INDEX "DriverSettlement_driverAssignmentId_key" ON "DriverSettlement"("driverAssignmentId");
CREATE UNIQUE INDEX "DriverSettlement_razorpayTransferId_key" ON "DriverSettlement"("razorpayTransferId");
CREATE INDEX "DriverSettlement_driverProfileId_status_idx" ON "DriverSettlement"("driverProfileId", "status");
CREATE INDEX "DriverSettlement_status_idx" ON "DriverSettlement"("status");

CREATE UNIQUE INDEX "PaymentWebhookEvent_eventId_key" ON "PaymentWebhookEvent"("eventId");
CREATE INDEX "PaymentWebhookEvent_eventType_createdAt_idx" ON "PaymentWebhookEvent"("eventType", "createdAt");

-- AddForeignKey
ALTER TABLE "PassengerPayment" ADD CONSTRAINT "PassengerPayment_rideBookingId_fkey" FOREIGN KEY ("rideBookingId") REFERENCES "RideBooking"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PassengerPayment" ADD CONSTRAINT "PassengerPayment_bookingMemberId_fkey" FOREIGN KEY ("bookingMemberId") REFERENCES "RideBookingMember"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PassengerPayment" ADD CONSTRAINT "PassengerPayment_passengerProfileId_fkey" FOREIGN KEY ("passengerProfileId") REFERENCES "PassengerProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "PaymentRefund" ADD CONSTRAINT "PaymentRefund_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "PassengerPayment"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PaymentRefund" ADD CONSTRAINT "PaymentRefund_rideBookingId_fkey" FOREIGN KEY ("rideBookingId") REFERENCES "RideBooking"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "DriverSettlement" ADD CONSTRAINT "DriverSettlement_driverAssignmentId_fkey" FOREIGN KEY ("driverAssignmentId") REFERENCES "DriverAssignment"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "DriverSettlement" ADD CONSTRAINT "DriverSettlement_rideBookingId_fkey" FOREIGN KEY ("rideBookingId") REFERENCES "RideBooking"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "DriverSettlement" ADD CONSTRAINT "DriverSettlement_driverProfileId_fkey" FOREIGN KEY ("driverProfileId") REFERENCES "DriverProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;
