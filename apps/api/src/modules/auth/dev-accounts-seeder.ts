import crypto from "node:crypto";
import type { AccountRole, VehicleCategory } from "@aeropool/shared";
import { AppError } from "../../shared/errors/app-error.js";
import {
  provisionAdminByClerkUserId,
  type AdminProvisioningDeps,
  type ClerkUserLookupRecord,
} from "./admin-provisioning.js";

export interface DevTestAccountSpec {
  key: "PASSENGER" | "DRIVER" | "ADMIN";
  email: string;
  firstName: string;
  lastName: string;
  fullName: string;
  role: AccountRole;
  phone?: string;
  preferredTerminal?: "T1" | "T2";
  documentType?: "PASSPORT";
  documentReference?: string;
  vehicleCategory?: VehicleCategory;
  vehicleMakeModel?: string;
  vehiclePlateNumber?: string;
  seatCapacity?: number;
  luggageCapacity?: number;
  licenseNumber?: string;
  rcNumber?: string;
  commercialPermitRef?: string;
  licenseExpiryDate?: Date;
  insuranceExpiryDate?: Date;
  permitExpiryDate?: Date;
  latitude?: number;
  longitude?: number;
}

export const DEV_TEST_ACCOUNTS: readonly DevTestAccountSpec[] = [
  {
    key: "ADMIN",
    email: "admin+clerk_test@example.com",
    firstName: "Test",
    lastName: "Admin",
    fullName: "Test Admin",
    role: "ADMIN",
  },
  {
    key: "PASSENGER",
    email: "passenger+clerk_test@example.com",
    firstName: "Test",
    lastName: "Passenger",
    fullName: "Test Passenger",
    role: "PASSENGER",
    preferredTerminal: "T2",
    documentType: "PASSPORT",
    documentReference: "DEV-TEST-PASS-01",
  },
  {
    key: "DRIVER",
    email: "driver+clerk_test@example.com",
    firstName: "Test",
    lastName: "Driver",
    fullName: "Test Driver",
    role: "DRIVER",
    preferredTerminal: "T2",
    vehicleCategory: "SUV",
    vehicleMakeModel: "Toyota Innova Hycross",
    vehiclePlateNumber: "MH02AP1002",
    seatCapacity: 4,
    luggageCapacity: 4,
    licenseNumber: "MH02-DEV-2026-1002",
    rcNumber: "RC-MH02-DEV-1002",
    commercialPermitRef: "BOM-PERMIT-DEV-1002",
    licenseExpiryDate: new Date("2030-12-31T00:00:00.000Z"),
    insuranceExpiryDate: new Date("2030-12-31T00:00:00.000Z"),
    permitExpiryDate: new Date("2030-12-31T00:00:00.000Z"),
    latitude: 19.0968,
    longitude: 72.8744,
  },
] as const;

export interface StoredDevCredentialEntry {
  email: string;
  role: AccountRole;
  clerkUserId: string;
  password: string;
  otpTestCode: "424242";
  updatedAt: string;
}

export interface StoredDevCredentialsFile {
  warning: string;
  updatedAt: string;
  accounts: Record<string, StoredDevCredentialEntry>;
}

/**
 * Strictly refuses to run against production environments, live Clerk keys,
 * or databases whose host/path resembles production.
 */
export function assertSafeDevSeedingEnvironment(
  env: Record<string, string | undefined>,
  options: { confirmDev: boolean },
): void {
  if (!options.confirmDev) {
    throw new AppError(
      "Refusing to seed dev test accounts without explicit --confirm-dev flag.",
      400,
      "CONFIRM_DEV_REQUIRED",
    );
  }

  if (
    env.NODE_ENV === "production" ||
    env.VERCEL_ENV === "production" ||
    env.RENDER_ENVIRONMENT === "production"
  ) {
    throw new AppError(
      "Refusing to seed development test accounts in a production environment.",
      403,
      "DEV_SEED_FORBIDDEN_IN_PRODUCTION",
    );
  }

  const secretKey = env.CLERK_SECRET_KEY?.trim() ?? "";
  const publishableKey = env.CLERK_PUBLISHABLE_KEY?.trim() ?? "";
  if (!secretKey.startsWith("sk_test_") || !publishableKey.startsWith("pk_test_")) {
    throw new AppError(
      "Refusing to seed dev test accounts: Clerk keys must be test-mode development keys (pk_test_ / sk_test_).",
      403,
      "CLERK_LIVE_KEY_REFUSED",
    );
  }

  const dbUrlRaw = env.DATABASE_URL?.trim() ?? "";
  if (!dbUrlRaw) {
    throw new AppError(
      "DATABASE_URL is required to seed development test accounts.",
      400,
      "DATABASE_URL_MISSING",
    );
  }

  let parsed: URL;
  try {
    parsed = new URL(dbUrlRaw);
  } catch {
    throw new AppError(
      "DATABASE_URL must be a valid PostgreSQL URL.",
      400,
      "DATABASE_URL_INVALID",
    );
  }

  const prodPattern = /(?:^|[-_.\/])(prod|production)(?:$|[-_.\/])/i;
  if (prodPattern.test(parsed.hostname) || prodPattern.test(parsed.pathname)) {
    throw new AppError(
      `Refusing to seed dev test accounts: DATABASE_URL target "${parsed.hostname}${parsed.pathname}" appears to be a production database.`,
      403,
      "PROD_DATABASE_REFUSED",
    );
  }
}

/**
 * Generates a cryptographically strong random password meeting Clerk length
 * (min 15 chars) and complexity rules without relying on hardcoded defaults.
 */
export function generateSecureRandomPassword(length = 22): string {
  const safeLen = Math.max(18, length);
  const upper = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  const lower = "abcdefghijkmnopqrstuvwxyz";
  const digits = "23456789";
  const symbols = "!@#$%^&*-_";
  const all = `${upper}${lower}${digits}${symbols}`;

  const pick = (alphabet: string) => alphabet[crypto.randomInt(0, alphabet.length)]!;
  const chars = [pick(upper), pick(lower), pick(digits), pick(symbols)];
  while (chars.length < safeLen) {
    chars.push(pick(all));
  }
  for (let i = chars.length - 1; i > 0; i -= 1) {
    const j = crypto.randomInt(0, i + 1);
    const tmp = chars[i]!;
    chars[i] = chars[j]!;
    chars[j] = tmp;
  }
  return chars.join("");
}

export interface SeedDevAccountsDeps {
  findClerkUserByEmail(email: string): Promise<ClerkUserLookupRecord | null>;
  createClerkUser(input: {
    email: string;
    firstName: string;
    lastName: string;
    password: string;
  }): Promise<ClerkUserLookupRecord>;
  updateClerkUserPassword(clerkUserId: string, password: string): Promise<void>;
  adminProvisioning: AdminProvisioningDeps;
  upsertVerifiedPassenger(input: {
    clerkUserId: string;
    email: string;
    fullName: string;
    preferredTerminal: "T1" | "T2";
    documentType: "PASSPORT";
    documentReference: string;
    reviewerAdminUserId: string;
    reviewedAt: Date;
  }): Promise<{ userId: string; verificationStatus: string }>;
  upsertApprovedDriver(input: {
    clerkUserId: string;
    email: string;
    fullName: string;
    preferredTerminal: "T1" | "T2";
    vehicleCategory: VehicleCategory;
    vehicleMakeModel: string;
    vehiclePlateNumber: string;
    seatCapacity: number;
    luggageCapacity: number;
    licenseNumber: string;
    rcNumber: string;
    commercialPermitRef: string;
    licenseExpiryDate: Date;
    insuranceExpiryDate: Date;
    permitExpiryDate: Date;
    latitude: number;
    longitude: number;
    reviewerAdminUserId: string;
    reviewedAt: Date;
  }): Promise<{ userId: string; verificationStatus: string; vehiclePlateNumber: string }>;
}

export interface SeededAccountSummary {
  email: string;
  role: AccountRole;
  clerkUserId: string;
  dbUserId: string;
  clerkAction: "created" | "existing";
  passwordStatus: "generated" | "rotated" | "preserved";
  verificationStatus: string;
  vehiclePlateNumber?: string;
}

export interface SeedDevAccountsResult {
  summaries: SeededAccountSummary[];
  credentialsFile: StoredDevCredentialsFile;
}

/**
 * Idempotently ensures the 3 Clerk dev test accounts exist and are accurately
 * linked to verified/approved AeroPool profiles in the development Neon database.
 * Never modifies unrelated existing users.
 */
export async function seedDevelopmentTestAccounts(
  deps: SeedDevAccountsDeps,
  options: {
    existingCredentials?: StoredDevCredentialsFile | null;
    rotatePasswords?: boolean;
    now?: Date;
  } = {},
): Promise<SeedDevAccountsResult> {
  const now = options.now ?? new Date();
  const nextAccounts: Record<string, StoredDevCredentialEntry> = {
    ...(options.existingCredentials?.accounts ?? {}),
  };
  const summaries: SeededAccountSummary[] = [];

  // Process ADMIN first so its DB user ID can be recorded as reviewedById for test PASSENGER/DRIVER.
  const orderedSpecs = [
    DEV_TEST_ACCOUNTS.find((a) => a.key === "ADMIN")!,
    DEV_TEST_ACCOUNTS.find((a) => a.key === "PASSENGER")!,
    DEV_TEST_ACCOUNTS.find((a) => a.key === "DRIVER")!,
  ];

  let adminDbUserId: string | null = null;

  for (const spec of orderedSpecs) {
    const existingCred = nextAccounts[spec.email];
    let clerkUser = await deps.findClerkUserByEmail(spec.email);
    let clerkAction: "created" | "existing" = "existing";
    let passwordStatus: "generated" | "rotated" | "preserved" = "preserved";
    let activePassword = existingCred?.password ?? "";

    if (!clerkUser) {
      activePassword = generateSecureRandomPassword();
      clerkUser = await deps.createClerkUser({
        email: spec.email,
        firstName: spec.firstName,
        lastName: spec.lastName,
        password: activePassword,
      });
      clerkAction = "created";
      passwordStatus = "generated";
    } else if (options.rotatePasswords || !activePassword) {
      activePassword = generateSecureRandomPassword();
      await deps.updateClerkUserPassword(clerkUser.id, activePassword);
      passwordStatus = existingCred?.password ? "rotated" : "generated";
    }

    let dbUserId = "";
    let verificationStatus = "N/A";
    let vehiclePlateNumber: string | undefined;

    if (spec.role === "ADMIN") {
      const adminRes = await provisionAdminByClerkUserId(deps.adminProvisioning, {
        clerkUserId: clerkUser.id,
        promoteExisting: false,
      });
      dbUserId = adminRes.userId;
      adminDbUserId = adminRes.userId;
      verificationStatus = "ADMIN_PROVISIONED";
    } else if (spec.role === "PASSENGER") {
      if (!adminDbUserId) {
        throw new Error("Admin test account must be provisioned before passenger verification.");
      }
      const passRes = await deps.upsertVerifiedPassenger({
        clerkUserId: clerkUser.id,
        email: spec.email,
        fullName: spec.fullName,
        preferredTerminal: spec.preferredTerminal ?? "T2",
        documentType: spec.documentType ?? "PASSPORT",
        documentReference: spec.documentReference ?? "DEV-TEST-PASS-01",
        reviewerAdminUserId: adminDbUserId,
        reviewedAt: now,
      });
      dbUserId = passRes.userId;
      verificationStatus = passRes.verificationStatus;
    } else {
      if (!adminDbUserId) {
        throw new Error("Admin test account must be provisioned before driver approval.");
      }
      const drvRes = await deps.upsertApprovedDriver({
        clerkUserId: clerkUser.id,
        email: spec.email,
        fullName: spec.fullName,
        preferredTerminal: spec.preferredTerminal ?? "T2",
        vehicleCategory: spec.vehicleCategory ?? "SUV",
        vehicleMakeModel: spec.vehicleMakeModel ?? "Toyota Innova Hycross",
        vehiclePlateNumber: spec.vehiclePlateNumber ?? "MH02AP1002",
        seatCapacity: spec.seatCapacity ?? 4,
        luggageCapacity: spec.luggageCapacity ?? 4,
        licenseNumber: spec.licenseNumber ?? "MH02-DEV-2026-1002",
        rcNumber: spec.rcNumber ?? "RC-MH02-DEV-1002",
        commercialPermitRef: spec.commercialPermitRef ?? "BOM-PERMIT-DEV-1002",
        licenseExpiryDate: spec.licenseExpiryDate ?? new Date("2030-12-31T00:00:00.000Z"),
        insuranceExpiryDate: spec.insuranceExpiryDate ?? new Date("2030-12-31T00:00:00.000Z"),
        permitExpiryDate: spec.permitExpiryDate ?? new Date("2030-12-31T00:00:00.000Z"),
        latitude: spec.latitude ?? 19.0968,
        longitude: spec.longitude ?? 72.8744,
        reviewerAdminUserId: adminDbUserId,
        reviewedAt: now,
      });
      dbUserId = drvRes.userId;
      verificationStatus = drvRes.verificationStatus;
      vehiclePlateNumber = drvRes.vehiclePlateNumber;
    }

    nextAccounts[spec.email] = {
      email: spec.email,
      role: spec.role,
      clerkUserId: clerkUser.id,
      password: activePassword,
      otpTestCode: "424242",
      updatedAt:
        passwordStatus === "preserved" && existingCred?.updatedAt
          ? existingCred.updatedAt
          : now.toISOString(),
    };

    summaries.push({
      email: spec.email,
      role: spec.role,
      clerkUserId: clerkUser.id,
      dbUserId,
      clerkAction,
      passwordStatus,
      verificationStatus,
      ...(vehiclePlateNumber ? { vehiclePlateNumber } : {}),
    });
  }

  return {
    summaries,
    credentialsFile: {
      warning:
        "LOCAL DEVELOPMENT ONLY — GITIGNORED. Never commit, share, or use these credentials in production.",
      updatedAt: now.toISOString(),
      accounts: nextAccounts,
    },
  };
}
