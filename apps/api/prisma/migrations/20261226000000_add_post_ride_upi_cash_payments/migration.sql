-- Non-destructive additive migration for post-ride UPI & Cash payments,
-- dual-confirmed cash receipts, no-show tracking, unpaid review,
-- and driver cash/commission settlement ledger.

-- 1. Create new enums idempotently
DO $$
BEGIN
  CREATE TYPE "PreferredPaymentMethod" AS ENUM ('UPI', 'CASH');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  CREATE TYPE "MemberPaymentStatus" AS ENUM (
    'NOT_YET_DUE',
    'AWAITING_PAYMENT',
    'UPI_PENDING',
    'AWAITING_CASH_CONFIRMATION',
    'PAID_UPI',
    'PAID_CASH',
    'FAILED',
    'DISPUTED',
    'REFUNDED',
    'WAIVED'
  );
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

-- 2. Extend NotificationEventType safely
ALTER TYPE "NotificationEventType" ADD VALUE IF NOT EXISTS 'PAYMENT_DUE';
ALTER TYPE "NotificationEventType" ADD VALUE IF NOT EXISTS 'CASH_PAYMENT_CLAIMED';
ALTER TYPE "NotificationEventType" ADD VALUE IF NOT EXISTS 'CASH_PAYMENT_CONFIRMED';
ALTER TYPE "NotificationEventType" ADD VALUE IF NOT EXISTS 'PAYMENT_DISPUTED';

-- 3. Add post-ride payment & cash confirmation columns to RideBookingMember
ALTER TABLE "RideBookingMember"
  ADD COLUMN IF NOT EXISTS "preferredPaymentMethod" "PreferredPaymentMethod" NOT NULL DEFAULT 'UPI',
  ADD COLUMN IF NOT EXISTS "paymentStatus" "MemberPaymentStatus" NOT NULL DEFAULT 'NOT_YET_DUE',
  ADD COLUMN IF NOT EXISTS "paymentDueAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "paidAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "cashMarkedPaidByPassengerAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "cashMarkedPaidByUserId" TEXT,
  ADD COLUMN IF NOT EXISTS "cashConfirmedByDriverAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "cashConfirmedByUserId" TEXT,
  ADD COLUMN IF NOT EXISTS "cashReceiptNumber" TEXT,
  ADD COLUMN IF NOT EXISTS "cashReceiptSnapshotJson" JSONB,
  ADD COLUMN IF NOT EXISTS "noShowAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "noShowMarkedByUserId" TEXT,
  ADD COLUMN IF NOT EXISTS "unpaidReviewStatus" TEXT,
  ADD COLUMN IF NOT EXISTS "unpaidReviewNotes" TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS "RideBookingMember_cashReceiptNumber_key"
  ON "RideBookingMember"("cashReceiptNumber");

CREATE INDEX IF NOT EXISTS "RideBookingMember_paymentStatus_paymentDueAt_idx"
  ON "RideBookingMember"("paymentStatus", "paymentDueAt");

-- 4. Add cash/UPI/commission settlement ledger columns to DriverSettlement
ALTER TABLE "DriverSettlement"
  ADD COLUMN IF NOT EXISTS "upiCollectedByPlatformPaise" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "cashCollectedByDriverPaise" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "commissionOwedByDriverPaise" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "netDriverPayablePaise" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "commissionSettledAt" TIMESTAMP(3);

-- 5. Make PaymentDispute.paymentId nullable for cash disputes and add member/channel metadata
ALTER TABLE "PaymentDispute"
  ALTER COLUMN "paymentId" DROP NOT NULL;

ALTER TABLE "PaymentDispute"
  ADD COLUMN IF NOT EXISTS "bookingMemberId" TEXT,
  ADD COLUMN IF NOT EXISTS "paymentChannel" TEXT NOT NULL DEFAULT 'UPI',
  ADD COLUMN IF NOT EXISTS "openedByRole" TEXT NOT NULL DEFAULT 'PASSENGER';

CREATE INDEX IF NOT EXISTS "PaymentDispute_bookingMemberId_idx"
  ON "PaymentDispute"("bookingMemberId");

-- 6. Safe backfill of existing captured payments into RideBookingMember.paymentStatus
UPDATE "RideBookingMember" m
SET
  "paymentStatus" = 'PAID_UPI'::"MemberPaymentStatus",
  "paidAt" = COALESCE(m."paidAt", p."capturedAt", p."updatedAt")
FROM "PassengerPayment" p
WHERE p."bookingMemberId" = m."id"
  AND p."status" IN ('CAPTURED', 'PARTIALLY_REFUNDED')
  AND m."paymentStatus" = 'NOT_YET_DUE'::"MemberPaymentStatus";

UPDATE "RideBookingMember" m
SET
  "paymentStatus" = 'REFUNDED'::"MemberPaymentStatus"
FROM "PassengerPayment" p
WHERE p."bookingMemberId" = m."id"
  AND p."status" = 'REFUNDED'
  AND m."paymentStatus" = 'NOT_YET_DUE'::"MemberPaymentStatus";

-- Backfill existing DriverSettlement UPI/net fields conservatively
UPDATE "DriverSettlement"
SET
  "upiCollectedByPlatformPaise" = "grossBookingFarePaise",
  "netDriverPayablePaise" = "driverPayoutPaise"
WHERE "upiCollectedByPlatformPaise" = 0
  AND "cashCollectedByDriverPaise" = 0
  AND "netDriverPayablePaise" = 0;
