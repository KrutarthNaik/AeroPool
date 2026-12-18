-- Non-destructive migration preserving existing User rows and relationships
-- while adding Clerk authentication support and making Firebase/phone optional.
ALTER TABLE "User" ADD COLUMN "clerkUserId" TEXT;
ALTER TABLE "User" ALTER COLUMN "firebaseUid" DROP NOT NULL;
ALTER TABLE "User" ALTER COLUMN "phone" DROP NOT NULL;

CREATE UNIQUE INDEX "User_clerkUserId_key" ON "User"("clerkUserId");
