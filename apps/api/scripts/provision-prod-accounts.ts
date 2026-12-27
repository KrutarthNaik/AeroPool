import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadMonorepoEnv } from "../src/config/env.js";
import { PrismaAuthRepository } from "../src/modules/auth/auth.repository.js";
import {
  assertValidProductionProvisioningRequest,
  provisionProductionTestAccounts,
  type StoredProdCredentialsFile,
} from "../src/modules/auth/prod-accounts-provisioning.js";
import { createSupabaseAdminClient } from "../src/modules/auth/supabase-verifier.js";
import { prisma } from "../src/shared/db/prisma.js";
import { AppError } from "../src/shared/errors/app-error.js";

// Load backend-local .env first, then workspace root .env without overriding host env vars.
const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const apiEnvPath = path.resolve(scriptDir, "../.env");
const rootEnvPath = path.resolve(scriptDir, "../../../.env");
loadMonorepoEnv(apiEnvPath, rootEnvPath);

const REPO_ROOT = path.resolve(scriptDir, "../../..");
const CREDENTIALS_PATH = path.join(REPO_ROOT, ".prod-credentials.local.json");

function getFlagValue(argv: string[], flag: string): string | null {
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === flag) return argv[i + 1] ?? null;
    if (arg?.startsWith(`${flag}=`)) return arg.slice(flag.length + 1);
  }
  return null;
}

function parseArgs(argv: string[]) {
  return {
    help: argv.includes("--help") || argv.includes("-h"),
    confirmProduction: argv.includes("--confirm-production"),
    promoteAdmin: argv.includes("--promote-admin"),
    approveTestProfiles: argv.includes("--approve-test-profiles"),
    rotatePasswords: argv.includes("--rotate-passwords"),
    passengerEmail:
      getFlagValue(argv, "--passenger-email") ?? process.env.PROD_TEST_PASSENGER_EMAIL ?? "",
    driverEmail:
      getFlagValue(argv, "--driver-email") ?? process.env.PROD_TEST_DRIVER_EMAIL ?? "",
    adminEmail:
      getFlagValue(argv, "--admin-email") ?? process.env.PROD_TEST_ADMIN_EMAIL ?? "",
    driverPlateNumber: getFlagValue(argv, "--driver-plate") ?? undefined,
  };
}

function printUsage(): void {
  console.log(
    [
      "Usage:",
      "  npm run prod:provision-accounts -- --confirm-production \\",
      "    --passenger-email <real-email> \\",
      "    --driver-email <real-email> \\",
      "    --admin-email <real-email> \\",
      "    [--approve-test-profiles] [--promote-admin] [--rotate-passwords] [--driver-plate MH02PR3003]",
      "",
      "Or pass PROD_TEST_PASSENGER_EMAIL, PROD_TEST_DRIVER_EMAIL, and PROD_TEST_ADMIN_EMAIL env vars.",
      "",
      "Security notes:",
      "  - Rejects @example.com, @aeropool.local, and reserved domains.",
      "  - Reuses provisionAdminBySupabaseUserId() for the Administrator account.",
      "  - Preserves all existing Neon records and never prints plaintext passwords.",
      "  - Stores generated passwords only in gitignored .prod-credentials.local.json (chmod 600).",
    ].join("\n"),
  );
}

function readExistingCredentials(): StoredProdCredentialsFile | null {
  try {
    if (!fs.existsSync(CREDENTIALS_PATH)) return null;
    const raw = fs.readFileSync(CREDENTIALS_PATH, "utf8");
    const parsed = JSON.parse(raw) as StoredProdCredentialsFile;
    if (!parsed || typeof parsed.accounts !== "object") return null;
    return parsed;
  } catch {
    return null;
  }
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    printUsage();
    return;
  }

  const emails = assertValidProductionProvisioningRequest(process.env, {
    confirmProduction: args.confirmProduction,
    passengerEmail: args.passengerEmail,
    driverEmail: args.driverEmail,
    adminEmail: args.adminEmail,
  });

  const supabaseUrl = process.env.SUPABASE_URL!.trim();
  const secretKey = (
    process.env.SUPABASE_SECRET_KEY?.trim() || process.env.SUPABASE_SERVICE_ROLE_KEY?.trim()
  )!;
  const supabaseAdmin = createSupabaseAdminClient(supabaseUrl, secretKey);
  const authRepo = new PrismaAuthRepository(prisma);
  const existingCredentials = readExistingCredentials();

  async function listAllSupabaseUsers() {
    const out = [];
    let page = 1;
    while (page <= 20) {
      const { data, error } = await supabaseAdmin.auth.admin.listUsers({ page, perPage: 200 });
      if (error) throw new Error(`Failed to list Supabase users: ${error.message}`);
      out.push(...data.users);
      if (data.users.length < 200) break;
      page += 1;
    }
    return out;
  }

  const cachedUsers = await listAllSupabaseUsers();

  const mapUser = (u: (typeof cachedUsers)[number]) => {
    const meta = (u.user_metadata ?? {}) as Record<string, unknown>;
    return {
      id: u.id,
      email: u.email ?? null,
      emailVerified: Boolean(u.email_confirmed_at),
      phone: u.phone ?? null,
      fullName:
        (typeof meta.full_name === "string" && meta.full_name.trim()) ||
        (typeof meta.name === "string" && meta.name.trim()) ||
        null,
    };
  };

  const result = await provisionProductionTestAccounts(
    {
      async findSupabaseUserByEmail(email) {
        const found = cachedUsers.find((u) => u.email?.toLowerCase() === email.toLowerCase());
        return found ? mapUser(found) : null;
      },
      async createSupabaseUser(input) {
        const { data, error } = await supabaseAdmin.auth.admin.createUser({
          email: input.email.toLowerCase(),
          password: input.password,
          email_confirm: true,
          user_metadata: { full_name: input.fullName },
        });
        if (error || !data?.user) {
          throw new Error(
            `Failed to create Supabase user ${input.email}: ${error?.message ?? "unknown error"}`,
          );
        }
        cachedUsers.push(data.user);
        return mapUser(data.user);
      },
      async ensureSupabaseEmailConfirmed(supabaseUserId) {
        const { error } = await supabaseAdmin.auth.admin.updateUserById(supabaseUserId, {
          email_confirm: true,
        });
        if (error) {
          throw new Error(`Failed to verify Supabase email for ${supabaseUserId}: ${error.message}`);
        }
      },
      async updateSupabaseUserPassword(supabaseUserId, password) {
        const { error } = await supabaseAdmin.auth.admin.updateUserById(supabaseUserId, {
          password,
          email_confirm: true,
        });
        if (error) {
          throw new Error(`Failed to update password for ${supabaseUserId}: ${error.message}`);
        }
      },
      adminProvisioning: {
        getSupabaseUser: async (id) => {
          const { data, error } = await supabaseAdmin.auth.admin.getUserById(id);
          if (error || !data?.user) {
            throw new Error(`Supabase user ${id} not found: ${error?.message ?? "unknown"}`);
          }
          return mapUser(data.user);
        },
        findUserBySupabaseUserId: (id) =>
          prisma.user.findUnique({
            where: { supabaseUserId: id },
            select: {
              id: true,
              supabaseUserId: true,
              clerkUserId: true,
              email: true,
              role: true,
              isActive: true,
            },
          }),
        findUserByEmail: (email) =>
          prisma.user.findUnique({
            where: { email: email.toLowerCase() },
            select: {
              id: true,
              supabaseUserId: true,
              clerkUserId: true,
              email: true,
              role: true,
              isActive: true,
            },
          }),
        createAdminUser: (input) => authRepo.createAdminUser(input),
        updateUserRoleAndStatus: (userId, data) =>
          prisma.user.update({
            where: { id: userId },
            data,
            select: {
              id: true,
              supabaseUserId: true,
              clerkUserId: true,
              email: true,
              role: true,
              isActive: true,
            },
          }),
      },
      async upsertPassengerAccount(input) {
        const existing =
          (await prisma.user.findUnique({ where: { supabaseUserId: input.supabaseUserId } })) ??
          (await prisma.user.findUnique({ where: { email: input.email.toLowerCase() } }));

        if (existing && existing.role !== "PASSENGER") {
          throw new AppError(
            `Refusing to overwrite existing non-PASSENGER user ${input.email} (role=${existing.role}).`,
            409,
            "ROLE_CONFLICT",
          );
        }

        const user = existing
          ? await prisma.user.update({
              where: { id: existing.id },
              data: {
                supabaseUserId: input.supabaseUserId,
                email: input.email.toLowerCase(),
                fullName: existing.fullName || input.fullName,
                isActive: true,
                ...(input.codeOfConductVersion
                  ? {
                      codeOfConductVersion: input.codeOfConductVersion,
                      codeOfConductAcceptedAt: input.reviewedAt,
                    }
                  : {}),
              },
            })
          : await prisma.user.create({
              data: {
                supabaseUserId: input.supabaseUserId,
                email: input.email.toLowerCase(),
                fullName: input.fullName,
                role: "PASSENGER",
                isActive: true,
                ...(input.codeOfConductVersion
                  ? {
                      codeOfConductVersion: input.codeOfConductVersion,
                      codeOfConductAcceptedAt: input.reviewedAt,
                    }
                  : {}),
              },
            });

        const profile = await prisma.passengerProfile.upsert({
          where: { userId: user.id },
          update: { preferredTerminal: input.preferredTerminal },
          create: { userId: user.id, preferredTerminal: input.preferredTerminal },
        });

        const targetStatus = input.approveProfile ? "VERIFIED" : "PENDING";
        await prisma.passengerVerification.upsert({
          where: { passengerProfileId: profile.id },
          update: input.approveProfile
            ? {
                status: "VERIFIED",
                documentType: input.documentType,
                documentReference: input.documentReference,
                rejectionReason: null,
                reviewedById: input.reviewerAdminUserId,
                reviewedAt: input.reviewedAt,
              }
            : {},
          create: {
            passengerProfileId: profile.id,
            status: targetStatus,
            documentType: input.documentType,
            documentReference: input.documentReference,
            ...(input.approveProfile
              ? { reviewedById: input.reviewerAdminUserId, reviewedAt: input.reviewedAt }
              : {}),
          },
        });

        if (input.approveProfile) {
          await prisma.adminAuditLog.create({
            data: {
              adminUserId: input.reviewerAdminUserId,
              action: "PROD_TEST_PASSENGER_APPROVED",
              entityType: "PassengerProfile",
              entityId: profile.id,
              reason: "Explicit --approve-test-profiles operator provisioning",
            },
          });
        }

        const currentVer = await prisma.passengerVerification.findUnique({
          where: { passengerProfileId: profile.id },
          select: { status: true },
        });
        return {
          userId: user.id,
          verificationStatus: currentVer?.status === "VERIFIED" ? "VERIFIED" : "PENDING",
        };
      },
      async upsertDriverAccount(input) {
        const existing =
          (await prisma.user.findUnique({ where: { supabaseUserId: input.supabaseUserId } })) ??
          (await prisma.user.findUnique({ where: { email: input.email.toLowerCase() } }));

        if (existing && existing.role !== "DRIVER") {
          throw new AppError(
            `Refusing to overwrite existing non-DRIVER user ${input.email} (role=${existing.role}).`,
            409,
            "ROLE_CONFLICT",
          );
        }

        const user = existing
          ? await prisma.user.update({
              where: { id: existing.id },
              data: {
                supabaseUserId: input.supabaseUserId,
                email: input.email.toLowerCase(),
                fullName: existing.fullName || input.fullName,
                isActive: true,
                ...(input.codeOfConductVersion
                  ? {
                      codeOfConductVersion: input.codeOfConductVersion,
                      codeOfConductAcceptedAt: input.reviewedAt,
                    }
                  : {}),
              },
            })
          : await prisma.user.create({
              data: {
                supabaseUserId: input.supabaseUserId,
                email: input.email.toLowerCase(),
                fullName: input.fullName,
                role: "DRIVER",
                isActive: true,
                ...(input.codeOfConductVersion
                  ? {
                      codeOfConductVersion: input.codeOfConductVersion,
                      codeOfConductAcceptedAt: input.reviewedAt,
                    }
                  : {}),
              },
            });

        const profile = await prisma.driverProfile.upsert({
          where: { userId: user.id },
          update: {
            vehicleCategory: input.vehicleCategory,
            vehicleMakeModel: input.vehicleMakeModel,
            vehicleColor: input.vehicleColor,
            preferredTerminal: input.preferredTerminal,
          },
          create: {
            userId: user.id,
            partnerOperatorName: "AeroPool Authorized Partner Fleet",
            vehicleCategory: input.vehicleCategory,
            vehicleMakeModel: input.vehicleMakeModel,
            vehicleColor: input.vehicleColor,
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
          WHERE "id" = ${profile.id} AND "currentLocation" IS NULL
        `;

        const targetStatus = input.approveProfile ? "VERIFIED" : "PENDING";
        await prisma.driverDocumentVerification.upsert({
          where: { driverProfileId: profile.id },
          update: input.approveProfile
            ? {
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
              }
            : {},
          create: {
            driverProfileId: profile.id,
            status: targetStatus,
            licenseNumber: input.licenseNumber,
            licenseExpiryDate: input.licenseExpiryDate,
            rcNumber: input.rcNumber,
            commercialPermitRef: input.commercialPermitRef,
            insuranceExpiryDate: input.insuranceExpiryDate,
            permitExpiryDate: input.permitExpiryDate,
            ...(input.approveProfile
              ? { reviewedById: input.reviewerAdminUserId, reviewedAt: input.reviewedAt }
              : {}),
          },
        });

        if (input.approveProfile) {
          await prisma.adminAuditLog.create({
            data: {
              adminUserId: input.reviewerAdminUserId,
              action: "PROD_TEST_DRIVER_APPROVED",
              entityType: "DriverProfile",
              entityId: profile.id,
              reason: "Explicit --approve-test-profiles operator provisioning",
            },
          });
        }

        const currentVer = await prisma.driverDocumentVerification.findUnique({
          where: { driverProfileId: profile.id },
          select: { status: true },
        });
        return {
          userId: user.id,
          verificationStatus: currentVer?.status === "VERIFIED" ? "VERIFIED" : "PENDING",
          vehiclePlateNumber: profile.vehiclePlateNumber,
        };
      },
    },
    {
      emails,
      supabaseUrl,
      existingCredentials,
      promoteAdmin: args.promoteAdmin,
      approveTestProfiles: args.approveTestProfiles,
      rotatePasswords: args.rotatePasswords,
      driverPlateNumber: args.driverPlateNumber,
    },
  );

  fs.writeFileSync(CREDENTIALS_PATH, `${JSON.stringify(result.credentialsFile, null, 2)}\n`, {
    encoding: "utf8",
    mode: 0o600,
  });

  console.log(
    JSON.stringify(
      {
        success: true,
        credentialsFile: ".prod-credentials.local.json (gitignored, chmod 600)",
        accounts: result.summaries,
      },
      null,
      2,
    ),
  );
}

main()
  .catch((err) => {
    console.error("[prod:provision-accounts] Error:", err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
