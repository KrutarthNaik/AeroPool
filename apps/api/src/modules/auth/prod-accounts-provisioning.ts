import {
  AEROSHIELD_CODE_OF_CONDUCT_VERSION,
  type AccountRole,
  type VehicleCategory,
} from "@aeropool/shared";
import { AppError } from "../../shared/errors/app-error.js";
import { isDevelopmentTestAccountEmail } from "../../shared/middleware/auth.middleware.js";
import {
  provisionAdminBySupabaseUserId,
  type AdminProvisioningDeps,
  type AuthProviderUserRecord,
} from "./admin-provisioning.js";
import { generateSecureRandomPassword } from "./dev-accounts-seeder.js";

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const RESERVED_DISALLOWED_SUFFIXES = [
  "@example.org",
  "@example.net",
  ".test",
  ".invalid",
  ".localhost",
  "@localhost",
] as const;

export interface ProdTestAccountEmails {
  passengerEmail: string;
  driverEmail: string;
  adminEmail: string;
}

export interface StoredProdCredentialEntry {
  email: string;
  role: AccountRole;
  supabaseUserId: string;
  password: string;
  updatedAt: string;
}

export interface StoredProdCredentialsFile {
  warning: string;
  provider: "supabase";
  supabaseUrl: string;
  updatedAt: string;
  accounts: Record<string, StoredProdCredentialEntry>;
}

export interface ProdProvisionedAccountSummary {
  email: string;
  role: AccountRole;
  supabaseUserId: string;
  dbUserId: string;
  authAction: "created" | "existing";
  adminAction?: "created" | "already_admin" | "promoted";
  passwordStatus: "generated" | "rotated" | "preserved";
  verificationStatus: string;
  vehiclePlateNumber?: string;
}

function isDisallowedProdTestEmail(email: string): boolean {
  const normalized = email.trim().toLowerCase();
  if (isDevelopmentTestAccountEmail(normalized)) return true;
  return RESERVED_DISALLOWED_SUFFIXES.some((suffix) => normalized.endsWith(suffix));
}

/**
 * Validates operator flags, environment credentials, and the three distinct,
 * real, user-controlled email addresses before touching Supabase Auth or Neon.
 */
export function assertValidProductionProvisioningRequest(
  env: Record<string, string | undefined>,
  input: ProdTestAccountEmails & { confirmProduction: boolean },
): ProdTestAccountEmails {
  if (!input.confirmProduction) {
    throw new AppError(
      "Refusing to provision production accounts without explicit --confirm-production flag.",
      400,
      "CONFIRM_PRODUCTION_REQUIRED",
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
      "Valid HTTPS SUPABASE_URL is required for production account provisioning.",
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
      "Valid SUPABASE_SECRET_KEY (or SUPABASE_SERVICE_ROLE_KEY) is required for production account provisioning.",
      400,
      "SUPABASE_SECRET_MISSING",
    );
  }

  const dbUrlRaw = env.DATABASE_URL?.trim() ?? "";
  if (!dbUrlRaw || dbUrlRaw.includes("REPLACE_WITH")) {
    throw new AppError(
      "Valid PostgreSQL DATABASE_URL is required for production account provisioning.",
      400,
      "DATABASE_URL_MISSING",
    );
  }
  try {
    new URL(dbUrlRaw);
  } catch {
    throw new AppError(
      "DATABASE_URL must be a valid PostgreSQL URL.",
      400,
      "DATABASE_URL_INVALID",
    );
  }

  const passengerEmail = input.passengerEmail.trim().toLowerCase();
  const driverEmail = input.driverEmail.trim().toLowerCase();
  const adminEmail = input.adminEmail.trim().toLowerCase();

  const entries: Array<[AccountRole, string]> = [
    ["ADMIN", adminEmail],
    ["PASSENGER", passengerEmail],
    ["DRIVER", driverEmail],
  ];

  for (const [role, email] of entries) {
    if (!email || !EMAIL_REGEX.test(email)) {
      throw new AppError(
        `A valid email address is required for ${role}.`,
        400,
        "INVALID_EMAIL",
      );
    }
    if (isDisallowedProdTestEmail(email)) {
      throw new AppError(
        `Email "${email}" for ${role} uses a development/reserved domain blocked in production. Supply a real email address you control.`,
        400,
        "DEV_TEST_ACCOUNT_FORBIDDEN",
      );
    }
  }

  const unique = new Set([passengerEmail, driverEmail, adminEmail]);
  if (unique.size !== 3) {
    throw new AppError(
      "Passenger, Driver, and Administrator must use three separate email addresses.",
      400,
      "DUPLICATE_EMAIL",
    );
  }

  return { passengerEmail, driverEmail, adminEmail };
}

export interface ProvisionProdAccountsDeps {
  findSupabaseUserByEmail(email: string): Promise<AuthProviderUserRecord | null>;
  createSupabaseUser(input: {
    email: string;
    fullName: string;
    password: string;
  }): Promise<AuthProviderUserRecord>;
  ensureSupabaseEmailConfirmed(supabaseUserId: string): Promise<void>;
  updateSupabaseUserPassword(supabaseUserId: string, password: string): Promise<void>;
  adminProvisioning: AdminProvisioningDeps;
  upsertPassengerAccount(input: {
    supabaseUserId: string;
    email: string;
    fullName: string;
    preferredTerminal: "T1" | "T2";
    documentType: "PASSPORT";
    documentReference: string;
    approveProfile: boolean;
    reviewerAdminUserId: string;
    reviewedAt: Date;
    codeOfConductVersion?: string;
  }): Promise<{ userId: string; verificationStatus: "PENDING" | "VERIFIED" }>;
  upsertDriverAccount(input: {
    supabaseUserId: string;
    email: string;
    fullName: string;
    preferredTerminal: "T1" | "T2";
    vehicleCategory: VehicleCategory;
    vehicleMakeModel: string;
    vehicleColor: string;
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
    approveProfile: boolean;
    reviewerAdminUserId: string;
    reviewedAt: Date;
    codeOfConductVersion?: string;
  }): Promise<{ userId: string; verificationStatus: "PENDING" | "VERIFIED"; vehiclePlateNumber: string }>;
}

export interface ProvisionProdAccountsOptions {
  emails: ProdTestAccountEmails;
  supabaseUrl?: string;
  existingCredentials?: StoredProdCredentialsFile | null;
  promoteAdmin?: boolean;
  approveTestProfiles?: boolean;
  rotatePasswords?: boolean;
  driverPlateNumber?: string;
  now?: Date;
}

export interface ProvisionProdAccountsResult {
  summaries: ProdProvisionedAccountSummary[];
  credentialsFile: StoredProdCredentialsFile;
}

/**
 * Idempotently provisions three verified Supabase Auth identities (ADMIN,
 * PASSENGER, DRIVER) using real user-controlled emails and securely generated
 * passwords, synchronizing them with Neon PostgreSQL records without modifying
 * unrelated accounts or weakening production restrictions.
 */
export async function provisionProductionTestAccounts(
  deps: ProvisionProdAccountsDeps,
  options: ProvisionProdAccountsOptions,
): Promise<ProvisionProdAccountsResult> {
  const now = options.now ?? new Date();
  const nextAccounts: Record<string, StoredProdCredentialEntry> =
    options.existingCredentials?.provider === "supabase"
      ? { ...options.existingCredentials.accounts }
      : {};
  const summaries: ProdProvisionedAccountSummary[] = [];
  const approveProfiles = Boolean(options.approveTestProfiles);

  const specs: Array<{ role: AccountRole; email: string; fullName: string }> = [
    { role: "ADMIN", email: options.emails.adminEmail.trim().toLowerCase(), fullName: "AeroPool Administrator" },
    { role: "PASSENGER", email: options.emails.passengerEmail.trim().toLowerCase(), fullName: "AeroPool Test Passenger" },
    { role: "DRIVER", email: options.emails.driverEmail.trim().toLowerCase(), fullName: "AeroPool Test Driver" },
  ];

  let adminDbUserId: string | null = null;

  for (const spec of specs) {
    const existingCred = nextAccounts[spec.email];
    let supaUser = await deps.findSupabaseUserByEmail(spec.email);
    let authAction: "created" | "existing" = "existing";
    let passwordStatus: "generated" | "rotated" | "preserved" = "preserved";
    let activePassword = existingCred?.password ?? "";

    if (!supaUser) {
      activePassword = generateSecureRandomPassword(22);
      supaUser = await deps.createSupabaseUser({
        email: spec.email,
        fullName: spec.fullName,
        password: activePassword,
      });
      authAction = "created";
      passwordStatus = "generated";
    } else {
      if (!supaUser.emailVerified) {
        await deps.ensureSupabaseEmailConfirmed(supaUser.id);
      }
      if (options.rotatePasswords || !activePassword) {
        activePassword = generateSecureRandomPassword(22);
        await deps.updateSupabaseUserPassword(supaUser.id, activePassword);
        passwordStatus = existingCred?.password ? "rotated" : "generated";
      }
    }

    let dbUserId = "";
    let adminAction: "created" | "already_admin" | "promoted" | undefined;
    let verificationStatus = "N/A";
    let vehiclePlateNumber: string | undefined;

    if (spec.role === "ADMIN") {
      const adminRes = await provisionAdminBySupabaseUserId(deps.adminProvisioning, {
        supabaseUserId: supaUser.id,
        promoteExisting: Boolean(options.promoteAdmin),
      });
      dbUserId = adminRes.userId;
      adminDbUserId = adminRes.userId;
      adminAction = adminRes.action;
      verificationStatus = "ADMIN_PROVISIONED";
    } else if (spec.role === "PASSENGER") {
      if (!adminDbUserId) {
        throw new Error("Admin account must be provisioned before passenger account.");
      }
      const passRes = await deps.upsertPassengerAccount({
        supabaseUserId: supaUser.id,
        email: spec.email,
        fullName: spec.fullName,
        preferredTerminal: "T2",
        documentType: "PASSPORT",
        documentReference: "PROD-TEST-PASS-01",
        approveProfile: approveProfiles,
        reviewerAdminUserId: adminDbUserId,
        reviewedAt: now,
        codeOfConductVersion: approveProfiles ? AEROSHIELD_CODE_OF_CONDUCT_VERSION : undefined,
      });
      dbUserId = passRes.userId;
      verificationStatus = passRes.verificationStatus;
    } else {
      if (!adminDbUserId) {
        throw new Error("Admin account must be provisioned before driver account.");
      }
      const drvRes = await deps.upsertDriverAccount({
        supabaseUserId: supaUser.id,
        email: spec.email,
        fullName: spec.fullName,
        preferredTerminal: "T2",
        vehicleCategory: "SUV",
        vehicleMakeModel: "Toyota Innova Hycross",
        vehicleColor: "Pearl White",
        vehiclePlateNumber: (options.driverPlateNumber?.trim().toUpperCase() || "MH02PR3003"),
        seatCapacity: 4,
        luggageCapacity: 4,
        licenseNumber: "MH02-PROD-TEST-3003",
        rcNumber: "RC-MH02-PROD-3003",
        commercialPermitRef: "BOM-PERMIT-PROD-3003",
        licenseExpiryDate: new Date("2030-12-31T00:00:00.000Z"),
        insuranceExpiryDate: new Date("2030-12-31T00:00:00.000Z"),
        permitExpiryDate: new Date("2030-12-31T00:00:00.000Z"),
        latitude: 19.0968,
        longitude: 72.8744,
        approveProfile: approveProfiles,
        reviewerAdminUserId: adminDbUserId,
        reviewedAt: now,
        codeOfConductVersion: approveProfiles ? AEROSHIELD_CODE_OF_CONDUCT_VERSION : undefined,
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
      ...(adminAction ? { adminAction } : {}),
      passwordStatus,
      verificationStatus,
      ...(vehiclePlateNumber ? { vehiclePlateNumber } : {}),
    });
  }

  return {
    summaries,
    credentialsFile: {
      warning:
        "PRODUCTION TEST CREDENTIALS — GITIGNORED. Never commit, expose publicly, or paste into client code.",
      provider: "supabase",
      supabaseUrl: options.supabaseUrl ?? "",
      updatedAt: now.toISOString(),
      accounts: nextAccounts,
    },
  };
}
