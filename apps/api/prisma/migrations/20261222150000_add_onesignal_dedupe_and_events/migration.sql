-- Add OneSignal transactional event types and idempotency dedupeKey on NotificationLog
ALTER TYPE "NotificationEventType" ADD VALUE IF NOT EXISTS 'RIDE_REQUEST';
ALTER TYPE "NotificationEventType" ADD VALUE IF NOT EXISTS 'RIDE_REMINDER';
ALTER TYPE "NotificationEventType" ADD VALUE IF NOT EXISTS 'PAYMENT_VERIFIED';

ALTER TABLE "NotificationLog"
  ADD COLUMN IF NOT EXISTS "dedupeKey" TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS "NotificationLog_dedupeKey_key"
  ON "NotificationLog"("dedupeKey");
