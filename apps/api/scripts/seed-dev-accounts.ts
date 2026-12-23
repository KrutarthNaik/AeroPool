import fs from "node:fs";
import path from "node:path";
import { createClerkClient } from "@clerk/express";
import dotenv from "dotenv";
import { PrismaAuthRepository } from "../src/modules/auth/auth.repository.js";
import {
  assertSafeDevSeedingEnvironment,
  seedDevelopmentTestAccounts,
  type StoredDevCredentialsFile,
} from "../src/modules/auth/dev-accounts-seeder.js";
import { prisma } from "../src/shared/db/prisma.js";

// Load backend-local .env first, then workspace root .env without overriding.
dotenv.config();
dotenv.config({ path: path.resolve(process.cwd(), "../../.env"), override: false });

const REPO_ROOT = path.resolve(process.cwd(), "../..");
const CREDENTIALS_PATH = path.join(REPO_ROOT, ".dev-credentials.local.json");

function parseArgs(argv: string[]): {
  help: boolean;
  confirmDev: boolean;
  rotatePasswords: boolean;
} {
  return {
    help: argv.includes("--help") || argv.includes("-h"),
    confirmDev: argv.includes("--confirm-dev"),
    rotatePasswords: argv.includes("--rotate-passwords"),
  };
}

function readExistingCredentials(): StoredDevCredentialsFile | null {
  try {
    if (!fs.existsSync(CREDENTIALS_PATH)) return null;
    const raw = fs.readFileSync(CREDENTIALS_PATH, "utf8");
    const parsed = JSON.parse(raw) as StoredDevCredentialsFile;
    if (!parsed || typeof parsed.accounts !== "object") return null;
    return parsed;
  } catch {
    return null;
  }
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log(
      [
        "Usage: npm run dev:seed-accounts -- --confirm-dev [--rotate-passwords]",
        "",
        "Safely seeds the 3 development Clerk test accounts and links them to verified",
        "AeroPool profiles in the development Neon database.",
        "Refuses to run against production environments, live Clerk keys, or prod DBs.",
        "Passwords are saved only to gitignored .dev-credentials.local.json.",
      ].join("\n"),
    );
    return;
  }

  assertSafeDevSeedingEnvironment(process.env, { confirmDev: args.confirmDev });

  const clerkClient = createClerkClient({
    publishableKey: process.env.CLERK_PUBLISHABLE_KEY!.trim(),
    secretKey: process.env.CLERK_SECRET_KEY!.trim(),
  });
  const authRepo = new PrismaAuthRepository(prisma);
  const existingCredentials = readExistingCredentials();

  const result = await seedDevelopmentTestAccounts(
    {
      async findClerkUserByEmail(email) {
        const list = await clerkClient.users.getUserList({
          emailAddress: [email.toLowerCase()],
          limit: 5,
        });
        return list.data[0] ?? null;
      },
      async createClerkUser(input) {
        return clerkClient.users.createUser({
          emailAddress: [input.email.toLowerCase()],
          firstName: input.firstName,
          lastName: input.lastName,
          password: input.password,
          skipPasswordChecks: false,
        });
      },
      async updateClerkUserPassword(clerkUserId, password) {
        await clerkClient.users.updateUser(clerkUserId, { password });
      },
      adminProvisioning: {
        getClerkUser: (id) => clerkClient.users.getUser(id),
        findUserByClerkUserId: (id) =>
          prisma.user.findUnique({
            where: { clerkUserId: id },
            select: { id: true, clerkUserId: true, email: true, role: true, isActive: true },
          }),
        findUserByEmail: (email) =>
          prisma.user.findUnique({
            where: { email: email.toLowerCase() },
            select: { id: true, clerkUserId: true, email: true, role: true, isActive: true },
          }),
        createAdminUser: (input) => authRepo.createAdminUser(input),
        updateUserRoleAndStatus: (userId, data) =>
          prisma.user.update({
            where: { id: userId },
            data,
            select: { id: true, clerkUserId: true, email: true, role: true, isActive: true },
          }),
      },
      async upsertVerifiedPassenger(input) {
        const existing =
          (await prisma.user.findUnique({ where: { clerkUserId: input.clerkUserId } })) ??
          (await prisma.user.findUnique({ where: { email: input.email.toLowerCase() } }));

        if (existing && existing.role !== "PASSENGER") {
          throw new Error(
            `Refusing to overwrite existing non-PASSENGER user ${input.email} (role=${existing.role}).`,
          );
        }

        const user = existing
          ? await prisma.user.update({
              where: { id: existing.id },
              data: {
                clerkUserId: input.clerkUserId,
                email: input.email.toLowerCase(),
                fullName: input.fullName,
                role: "PASSENGER",
                isActive: true,
              },
            })
          : await prisma.user.create({
              data: {
                clerkUserId: input.clerkUserId,
                email: input.email.toLowerCase(),
                fullName: input.fullName,
                role: "PASSENGER",
                isActive: true,
              },
            });

        const profile = await prisma.passengerProfile.upsert({
          where: { userId: user.id },
          update: {
            preferredTerminal: input.preferredTerminal,
          },
          create: {
            userId: user.id,
            preferredTerminal: input.preferredTerminal,
          },
        });

        await prisma.passengerVerification.upsert({
          where: { passengerProfileId: profile.id },
          update: {
            status: "VERIFIED",
            documentType: input.documentType,
            documentReference: input.documentReference,
            rejectionReason: null,
            reviewedById: input.reviewerAdminUserId,
            reviewedAt: input.reviewedAt,
          },
          create: {
            passengerProfileId: profile.id,
            status: "VERIFIED",
            documentType: input.documentType,
            documentReference: input.documentReference,
            reviewedById: input.reviewerAdminUserId,
            reviewedAt: input.reviewedAt,
          },
        });

        return { userId: user.id, verificationStatus: "VERIFIED" };
      },
      async upsertApprovedDriver(input) {
        const existing =
          (await prisma.user.findUnique({ where: { clerkUserId: input.clerkUserId } })) ??
          (await prisma.user.findUnique({ where: { email: input.email.toLowerCase() } }));

        if (existing && existing.role !== "DRIVER") {
          throw new Error(
            `Refusing to overwrite existing non-DRIVER user ${input.email} (role=${existing.role}).`,
          );
        }

        const user = existing
          ? await prisma.user.update({
              where: { id: existing.id },
              data: {
                clerkUserId: input.clerkUserId,
                email: input.email.toLowerCase(),
                fullName: input.fullName,
                role: "DRIVER",
                isActive: true,
              },
            })
          : await prisma.user.create({
              data: {
                clerkUserId: input.clerkUserId,
                email: input.email.toLowerCase(),
                fullName: input.fullName,
                role: "DRIVER",
                isActive: true,
              },
            });

        const profile = await prisma.driverProfile.upsert({
          where: { userId: user.id },
          update: {
            partnerOperatorName: "AeroPool Dev Partner Fleet",
            vehicleCategory: input.vehicleCategory,
            vehicleMakeModel: input.vehicleMakeModel,
            vehiclePlateNumber: input.vehiclePlateNumber,
            seatCapacity: input.seatCapacity,
            luggageCapacity: input.luggageCapacity,
            preferredTerminal: input.preferredTerminal,
            currentLatitude: input.latitude,
            currentLongitude: input.longitude,
            lastLocationAt: input.reviewedAt,
          },
          create: {
            userId: user.id,
            partnerOperatorName: "AeroPool Dev Partner Fleet",
            vehicleCategory: input.vehicleCategory,
            vehicleMakeModel: input.vehicleMakeModel,
            vehiclePlateNumber: input.vehiclePlateNumber,
            seatCapacity: input.seatCapacity,
            luggageCapacity: input.luggageCapacity,
            preferredTerminal: input.preferredTerminal,
            availabilityStatus: "OFFLINE",
            currentLatitude: input.latitude,
            currentLongitude: input.longitude,
            lastLocationAt: input.reviewedAt,
          },
        });

        await prisma.$executeRaw`
          UPDATE "DriverProfile"
          SET "currentLocation" = ST_SetSRID(ST_MakePoint(${input.longitude}, ${input.latitude}), 4326)::geography
          WHERE "id" = ${profile.id}
        `;

        await prisma.driverDocumentVerification.upsert({
          where: { driverProfileId: profile.id },
          update: {
            status: "VERIFIED",
            licenseNumber: input.licenseNumber,
            licenseExpiryDate: input.licenseExpiryDate,
            rcNumber: input.rcNumber,
            commercialPermitRef: input.commercialPermitRef,
            insuranceExpiryDate: input.insuranceExpiryDate,
            permitExpiryDate: input.permitExpiryDate,
            rejectionReason: null,
            reviewedById: input.reviewerAdminUserId,
            reviewedAt: input.reviewedAt,
          },
          create: {
            driverProfileId: profile.id,
            status: "VERIFIED",
            licenseNumber: input.licenseNumber,
            licenseExpiryDate: input.licenseExpiryDate,
            rcNumber: input.rcNumber,
            commercialPermitRef: input.commercialPermitRef,
            insuranceExpiryDate: input.insuranceExpiryDate,
            permitExpiryDate: input.permitExpiryDate,
            reviewedById: input.reviewerAdminUserId,
            reviewedAt: input.reviewedAt,
          },
        });

        return {
          userId: user.id,
          verificationStatus: "VERIFIED",
          vehiclePlateNumber: profile.vehiclePlateNumber,
        };
      },
    },
    {
      existingCredentials,
      rotatePasswords: args.rotatePasswords,
    },
  );

  fs.writeFileSync(CREDENTIALS_PATH, `${JSON.stringify(result.credentialsFile, null, 2)}\n`, {
    encoding: "utf8",
    mode: 0o600,
  });

  // Never print plaintext passwords to stdout.
  console.log(
    JSON.stringify(
      {
        success: true,
        credentialsFile: ".dev-credentials.local.json (gitignored)",
        accounts: result.summaries,
      },
      null,
      2,
    ),
  );
}

main()
  .catch((err) => {
    console.error("[dev:seed-accounts] Error:", err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
