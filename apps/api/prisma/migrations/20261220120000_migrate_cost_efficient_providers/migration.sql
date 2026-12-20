-- Additive migration for cost-efficient external service providers.
-- Adds AVIATIONSTACK enum value (keeping FLIGHTAWARE for existing records)
-- without altering the column default in the same transaction (PostgreSQL 55P04).
ALTER TYPE "ArrivalTimeSource" ADD VALUE IF NOT EXISTS 'AVIATIONSTACK';

-- Monthly API usage budget table for free-tier external providers (e.g., Aviationstack).
CREATE TABLE IF NOT EXISTS "ExternalApiMonthlyUsage" (
    "id" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "monthKey" TEXT NOT NULL,
    "requestCount" INTEGER NOT NULL DEFAULT 0,
    "monthlyLimit" INTEGER NOT NULL DEFAULT 100,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExternalApiMonthlyUsage_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "ExternalApiMonthlyUsage_provider_monthKey_key"
    ON "ExternalApiMonthlyUsage"("provider", "monthKey");
