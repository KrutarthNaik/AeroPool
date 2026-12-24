import type { AccountRole, AuthUserDto } from "@aeropool/shared";
import { AppError } from "../../shared/errors/app-error.js";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface AuthProviderUserRecord {
  id: string;
  email: string | null;
  emailVerified: boolean;
  phone: string | null;
  fullName: string | null;
}

export interface AdminProvisioningDeps {
  getSupabaseUser(supabaseUserId: string): Promise<AuthProviderUserRecord>;
  findUserBySupabaseUserId(supabaseUserId: string): Promise<{
    id: string;
    supabaseUserId: string | null;
    clerkUserId: string | null;
    email: string | null;
    role: AccountRole;
    isActive: boolean;
  } | null>;
  findUserByEmail(email: string): Promise<{
    id: string;
    supabaseUserId: string | null;
    clerkUserId: string | null;
    email: string | null;
    role: AccountRole;
    isActive: boolean;
  } | null>;
  createAdminUser(input: {
    supabaseUserId: string;
    email?: string;
    phone?: string;
    fullName: string;
  }): Promise<AuthUserDto>;
  updateUserRoleAndStatus(
    userId: string,
    data: { role: AccountRole; isActive: boolean; supabaseUserId?: string },
  ): Promise<{
    id: string;
    supabaseUserId: string | null;
    clerkUserId: string | null;
    email: string | null;
    role: AccountRole;
    isActive: boolean;
  }>;
}

export interface ProvisionAdminResult {
  action: "created" | "already_admin" | "promoted";
  userId: string;
  supabaseUserId: string;
  email: string | null;
  role: "ADMIN";
  isActive: boolean;
}

/**
 * Idempotently provisions an authorized Supabase Auth user UUID as an AeroPool ADMIN.
 * Never accepts passwords or client-supplied roles; preserves existing clerkUserId
 * and protects existing PASSENGER/DRIVER roles unless `promoteExisting` is explicitly true.
 */
export async function provisionAdminBySupabaseUserId(
  deps: AdminProvisioningDeps,
  input: { supabaseUserId: string; promoteExisting?: boolean },
): Promise<ProvisionAdminResult> {
  const supabaseUserId = input.supabaseUserId.trim();
  if (!supabaseUserId || supabaseUserId.startsWith("mock:") || !UUID_REGEX.test(supabaseUserId)) {
    throw new AppError(
      "Invalid Supabase user ID. Expected a valid UUID from Supabase Auth.",
      400,
      "INVALID_SUPABASE_USER_ID",
    );
  }

  const supaUser = await deps.getSupabaseUser(supabaseUserId);
  const email = supaUser.email ? supaUser.email.toLowerCase() : null;
  const fullName = supaUser.fullName?.trim() || email || "AeroPool Administrator";

  const existingBySupabase = await deps.findUserBySupabaseUserId(supabaseUserId);
  if (existingBySupabase) {
    if (existingBySupabase.role === "ADMIN") {
      if (!existingBySupabase.isActive) {
        await deps.updateUserRoleAndStatus(existingBySupabase.id, {
          role: "ADMIN",
          isActive: true,
        });
      }
      return {
        action: "already_admin",
        userId: existingBySupabase.id,
        supabaseUserId,
        email: existingBySupabase.email ?? email,
        role: "ADMIN",
        isActive: true,
      };
    }

    if (!input.promoteExisting) {
      throw new AppError(
        `Supabase user ${supabaseUserId} already exists with role ${existingBySupabase.role}. Re-run with --promote to explicitly promote while preserving existing records.`,
        409,
        "ROLE_CONFLICT",
      );
    }

    const promoted = await deps.updateUserRoleAndStatus(existingBySupabase.id, {
      role: "ADMIN",
      isActive: true,
    });
    return {
      action: "promoted",
      userId: promoted.id,
      supabaseUserId,
      email: promoted.email ?? email,
      role: "ADMIN",
      isActive: promoted.isActive,
    };
  }

  if (email && supaUser.emailVerified) {
    const existingByEmail = await deps.findUserByEmail(email);
    if (existingByEmail) {
      if (
        existingByEmail.supabaseUserId &&
        existingByEmail.supabaseUserId !== supabaseUserId &&
        !existingByEmail.supabaseUserId.startsWith("mock:")
      ) {
        throw new AppError(
          `Email ${email} is already linked to a different live Supabase user (${existingByEmail.supabaseUserId}).`,
          409,
          "EMAIL_CONFLICT",
        );
      }
      if (existingByEmail.role !== "ADMIN" && !input.promoteExisting) {
        throw new AppError(
          `Email ${email} already exists with role ${existingByEmail.role}. Re-run with --promote to link and promote explicitly.`,
          409,
          "ROLE_CONFLICT",
        );
      }
      const updated = await deps.updateUserRoleAndStatus(existingByEmail.id, {
        role: "ADMIN",
        isActive: true,
        supabaseUserId,
      });
      return {
        action: existingByEmail.role === "ADMIN" ? "already_admin" : "promoted",
        userId: updated.id,
        supabaseUserId,
        email: updated.email ?? email,
        role: "ADMIN",
        isActive: updated.isActive,
      };
    }
  }

  const created = await deps.createAdminUser({
    supabaseUserId,
    email: email ?? undefined,
    phone: supaUser.phone ?? undefined,
    fullName,
  });

  return {
    action: "created",
    userId: created.id,
    supabaseUserId,
    email: created.email,
    role: "ADMIN",
    isActive: created.isActive,
  };
}
