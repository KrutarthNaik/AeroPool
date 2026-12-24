import crypto from "node:crypto";
import type { AccountRole, VehicleCategory } from "@aeropool/shared";
import { AppError } from "../../shared/errors/app-error.js";
import {
  provisionAdminBySupabaseUserId,
  type AdminProvisioningDeps,
  type AuthProviderUserRecord,
} from "./admin-provisioning.js";

export interface DevTestAccountSpec {
  key: "PASSENGER" | "DRIVER" | "ADMIN";
  email: string;
  fullName: string;
  role: AccountRole;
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
    email: "admin@example.com",
    fullName: "Test Admin",
    role: "ADMIN",
  },
  {
    key: "PASSENGER",
    email: "passenger@example.com",
    fullName: "Test Passenger",
    role: "PASSENGER",
    preferredTerminal: "T2",
    documentType: "PASSPORT",
    documentReference: "DEV-SUPA-PASS-01",
  },
  {
    key: "DRIVER",
    email: "driver@example.com",
    fullName: "Test Driver",
    role: "DRIVER",
    preferredTerminal: "T2",
    vehicleCategory: "SUV",
    vehicleMakeModel: "Toyota Innova Hycross",
    vehiclePlateNumber: "MH02SB2002",
    seatCapacity: 4,
    luggageCapacity: 4,
    licenseNumber: "MH02-DEV-2026-2002",
    rcNumber: "RC-MH02-DEV-2002",
    commercialPermitRef: "BOM-PERMIT-DEV-2002",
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
  supabaseUserId: string;
  password: string;
  updatedAt: string;
}

export interface StoredDevCredentialsFile {
  warning: string;
  provider: "supabase";
  supabaseUrl: string;
  updatedAt: string;
  accounts: Record<string, StoredDevCredentialEntry>;
}

/**
 * Strictly refuses to run against production environments, placeholder Supabase
 * credentials, or databases whose host/path resembles production.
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

  const supabaseUrl = env.SUPABASE_URL?.trim() ?? "";
  const secretKey =
    env.SUPABASE_SECRET_KEY?.trim() || env.SUPABASE_SERVICE_ROLE_KEY?.trim() || "";
  if (
    !supabaseUrl ||
    !supabaseUrl.startsWith("https://") ||
    supabaseUrl.includes("REPLACE_WITH")
  ) {
    throw new AppError(
      "Refusing to seed dev test accounts: valid HTTPS SUPABASE_URL is required.",
      400,
      "SUPABASE_URL_INVALID",
    );
  }
  if (
    !secretKey ||
    secretKey.includes("REPLACE_WITH") ||
    secretKey.includes("PASTE_YOUR") ||
    secretKey.startsWith("your_secret_key")
  ) {
    throw new AppError(
      "Refusing to seed dev test accounts: valid SUPABASE_SECRET_KEY (or SUPABASE_SERVICE_ROLE_KEY) is required.",
      400,
      "SUPABASE_SECRET_MISSING",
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
 * Generates a cryptographically strong random password meeting Supabase Auth rules
 * without relying on hardcoded defaults.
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
  findSupabaseUserByEmail(email: string): Promise<AuthProviderUserRecord | null>;
  createSupabaseUser(input: {
    email: string;
    fullName: string;
    password: string;
  }): Promise<AuthProviderUserRecord>;
  updateSupabaseUserPassword(supabaseUserId: string, password: string): Promise<void>;
  adminProvisioning: AdminProvisioningDeps;
  upsertVerifiedPassenger(input: {
    supabaseUserId: string;
    email: string;
    fullName: string;
    preferredTerminal: "T1" | "T2";
    documentType: "PASSPORT";
    documentReference: string;
    reviewerAdminUserId: string;
    reviewedAt: Date;
  }): Promise<{ userId: string; verificationStatus: string }>;
  upsertApprovedDriver(input: {
    supabaseUserId: string;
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
  supabaseUserId: string;
  dbUserId: string;
  authAction: "created" | "existing";
  passwordStatus: "generated" | "rotated" | "preserved";
  verificationStatus: string;
  vehiclePlateNumber?: string;
}

export interface SeedDevAccountsResult {
  summaries: SeededAccountSummary[];
  credentialsFile: StoredDevCredentialsFile;
}

/**
 * Idempotently ensures the 3 Supabase dev test accounts exist and are accurately
 * linked to verified/approved AeroPool profiles in the development Neon database.
 * Never modifies unrelated existing or legacy Clerk users.
 */
export async function seedDevelopmentTestAccounts(
  deps: SeedDevAccountsDeps,
  options: {
    supabaseUrl?: string;
    existingCredentials?: StoredDevCredentialsFile | null;
    rotatePasswords?: boolean;
    now?: Date;
  } = {},
): Promise<SeedDevAccountsResult> {
  const now = options.now ?? new Date();
  const nextAccounts: Record<string, StoredDevCredentialEntry> =
    options.existingCredentials?.provider === "supabase"
      ? { ...options.existingCredentials.accounts }
      : {};
  const summaries: SeededAccountSummary[] = [];

  const orderedSpecs = [
    DEV_TEST_ACCOUNTS.find((a) => a.key === "ADMIN")!,
    DEV_TEST_ACCOUNTS.find((a) => a.key === "PASSENGER")!,
    DEV_TEST_ACCOUNTS.find((a) => a.key === "DRIVER")!,
  ];

  let adminDbUserId: string | null = null;

  for (const spec of orderedSpecs) {
    const existingCred = nextAccounts[spec.email];
    let supaUser = await deps.findSupabaseUserByEmail(spec.email);
    let authAction: "created" | "existing" = "existing";
    let passwordStatus: "generated" | "rotated" | "preserved" = "preserved";
    let activePassword = existingCred?.password ?? "";

    if (!supaUser) {
      activePassword = generateSecureRandomPassword();
      supaUser = await deps.createSupabaseUser({
        email: spec.email,
        fullName: spec.fullName,
        password: activePassword,
      });
      authAction = "created";
      passwordStatus = "generated";
    } else if (options.rotatePasswords || !activePassword) {
      activePassword = generateSecureRandomPassword();
      await deps.updateSupabaseUserPassword(supaUser.id, activePassword);
      passwordStatus = existingCred?.password ? "rotated" : "generated";
    }

    let dbUserId = "";
    let verificationStatus = "N/A";
    let vehiclePlateNumber: string | undefined;

    if (spec.role === "ADMIN") {
      const adminRes = await provisionAdminBySupabaseUserId(deps.adminProvisioning, {
        supabaseUserId: supaUser.id,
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
        supabaseUserId: supaUser.id,
        email: spec.email,
        fullName: spec.fullName,
        preferredTerminal: spec.preferredTerminal ?? "T2",
        documentType: spec.documentType ?? "PASSPORT",
        documentReference: spec.documentReference ?? "DEV-SUPA-PASS-01",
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
        supabaseUserId: supaUser.id,
        email: spec.email,
        fullName: spec.fullName,
        preferredTerminal: spec.preferredTerminal ?? "T2",
        vehicleCategory: spec.vehicleCategory ?? "SUV",
        vehicleMakeModel: spec.vehicleMakeModel ?? "Toyota Innova Hycross",
        vehiclePlateNumber: spec.vehiclePlateNumber ?? "MH02SB2002",
        seatCapacity: spec.seatCapacity ?? 4,
        luggageCapacity: spec.luggageCapacity ?? 4,
        licenseNumber: spec.licenseNumber ?? "MH02-DEV-2026-2002",
        rcNumber: spec.rcNumber ?? "RC-MH02-DEV-2002",
        commercialPermitRef: spec.commercialPermitRef ?? "BOM-PERMIT-DEV-2002",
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
      supabaseUserId: supaUser.id,
      password: activePassword,
      updatedAt:
        passwordStatus === "preserved" && existingCred?.updatedAt
          ? existingCred.updatedAt
          : now.toISOString(),
    };

    summaries.push({
      email: spec.email,
      role: spec.role,
      supabaseUserId: supaUser.id,
      dbUserId,
      authAction,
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
      provider: "supabase",
      supabaseUrl: options.supabaseUrl ?? "",
      updatedAt: now.toISOString(),
      accounts: nextAccounts,
    },
  };
}
