import fs from "node:fs";
import path from "node:path";
import dotenv from "dotenv";
import { PrismaAuthRepository } from "../src/modules/auth/auth.repository.js";
import {
  assertSafeDevSeedingEnvironment,
  seedDevelopmentTestAccounts,
  type StoredDevCredentialsFile,
} from "../src/modules/auth/dev-accounts-seeder.js";
import { createSupabaseAdminClient } from "../src/modules/auth/supabase-verifier.js";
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
        "Safely seeds the 3 development Supabase Auth test accounts and links them to",
        "verified AeroPool profiles in the development Neon database.",
        "Refuses to run against production environments or prod DBs.",
        "Passwords are saved only to gitignored .dev-credentials.local.json.",
      ].join("\n"),
    );
    return;
  }

  assertSafeDevSeedingEnvironment(process.env, { confirmDev: args.confirmDev });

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
    while (page <= 10) {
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

  const result = await seedDevelopmentTestAccounts(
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
          throw new Error(`Failed to create Supabase user ${input.email}: ${error?.message ?? "unknown error"}`);
        }
        cachedUsers.push(data.user);
        return mapUser(data.user);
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
      async upsertVerifiedPassenger(input) {
        const existing =
          (await prisma.user.findUnique({ where: { supabaseUserId: input.supabaseUserId } })) ??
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
                supabaseUserId: input.supabaseUserId,
                email: input.email.toLowerCase(),
                fullName: input.fullName,
                role: "PASSENGER",
                isActive: true,
              },
            })
          : await prisma.user.create({
              data: {
                supabaseUserId: input.supabaseUserId,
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
          (await prisma.user.findUnique({ where: { supabaseUserId: input.supabaseUserId } })) ??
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
                supabaseUserId: input.supabaseUserId,
                email: input.email.toLowerCase(),
                fullName: input.fullName,
                role: "DRIVER",
                isActive: true,
              },
            })
          : await prisma.user.create({
              data: {
                supabaseUserId: input.supabaseUserId,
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
      supabaseUrl,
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
