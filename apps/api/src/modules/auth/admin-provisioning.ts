import type { AccountRole, AuthUserDto } from "@aeropool/shared";
import { AppError } from "../../shared/errors/app-error.js";

export interface ClerkUserLookupRecord {
  id: string;
  primaryEmailAddressId: string | null;
  emailAddresses: Array<{
    id: string;
    emailAddress: string;
    verification?: { status?: string | null } | null;
  }>;
  primaryPhoneNumberId: string | null;
  phoneNumbers: Array<{ id: string; phoneNumber: string }>;
  firstName: string | null;
  lastName: string | null;
}

export interface AdminProvisioningDeps {
  getClerkUser(clerkUserId: string): Promise<ClerkUserLookupRecord>;
  findUserByClerkUserId(clerkUserId: string): Promise<{
    id: string;
    clerkUserId: string | null;
    email: string | null;
    role: AccountRole;
    isActive: boolean;
  } | null>;
  findUserByEmail(email: string): Promise<{
    id: string;
    clerkUserId: string | null;
    email: string | null;
    role: AccountRole;
    isActive: boolean;
  } | null>;
  createAdminUser(input: {
    clerkUserId: string;
    email?: string;
    phone?: string;
    fullName: string;
  }): Promise<AuthUserDto>;
  updateUserRoleAndStatus(
    userId: string,
    data: { role: AccountRole; isActive: boolean; clerkUserId?: string },
  ): Promise<{
    id: string;
    clerkUserId: string | null;
    email: string | null;
    role: AccountRole;
    isActive: boolean;
  }>;
}

export interface ProvisionAdminResult {
  action: "created" | "already_admin" | "promoted";
  userId: string;
  clerkUserId: string;
  email: string | null;
  role: "ADMIN";
  isActive: boolean;
}

/**
 * Idempotently provisions an authorized Clerk user ID as an AeroPool ADMIN.
 * Never accepts passwords or client-supplied roles; existing PASSENGER/DRIVER
 * accounts are protected unless `promoteExisting` is explicitly set by the operator.
 */
export async function provisionAdminByClerkUserId(
  deps: AdminProvisioningDeps,
  input: { clerkUserId: string; promoteExisting?: boolean },
): Promise<ProvisionAdminResult> {
  const clerkUserId = input.clerkUserId.trim();
  if (!clerkUserId || clerkUserId.startsWith("mock:") || !clerkUserId.startsWith("user_")) {
    throw new AppError(
      "Invalid Clerk user ID. Expected an authoritative Clerk user ID starting with 'user_'.",
      400,
      "INVALID_CLERK_USER_ID",
    );
  }

  const clerkUser = await deps.getClerkUser(clerkUserId);
  const primaryEmailObj =
    clerkUser.emailAddresses.find((e) => e.id === clerkUser.primaryEmailAddressId) ??
    clerkUser.emailAddresses[0] ??
    null;
  const email = primaryEmailObj?.emailAddress ? primaryEmailObj.emailAddress.toLowerCase() : null;
  const primaryPhone =
    clerkUser.phoneNumbers.find((p) => p.id === clerkUser.primaryPhoneNumberId)?.phoneNumber ??
    clerkUser.phoneNumbers[0]?.phoneNumber ??
    null;
  const fullName =
    [clerkUser.firstName, clerkUser.lastName].filter(Boolean).join(" ").trim() ||
    email ||
    "AeroPool Administrator";

  const existingByClerk = await deps.findUserByClerkUserId(clerkUserId);
  if (existingByClerk) {
    if (existingByClerk.role === "ADMIN") {
      if (!existingByClerk.isActive) {
        await deps.updateUserRoleAndStatus(existingByClerk.id, {
          role: "ADMIN",
          isActive: true,
        });
      }
      return {
        action: "already_admin",
        userId: existingByClerk.id,
        clerkUserId,
        email: existingByClerk.email ?? email,
        role: "ADMIN",
        isActive: true,
      };
    }

    if (!input.promoteExisting) {
      throw new AppError(
        `Clerk user ${clerkUserId} already exists with role ${existingByClerk.role}. Re-run with --promote to explicitly promote while preserving existing records.`,
        409,
        "ROLE_CONFLICT",
      );
    }

    const promoted = await deps.updateUserRoleAndStatus(existingByClerk.id, {
      role: "ADMIN",
      isActive: true,
    });
    return {
      action: "promoted",
      userId: promoted.id,
      clerkUserId,
      email: promoted.email ?? email,
      role: "ADMIN",
      isActive: promoted.isActive,
    };
  }

  if (email) {
    const existingByEmail = await deps.findUserByEmail(email);
    if (existingByEmail) {
      if (existingByEmail.clerkUserId && existingByEmail.clerkUserId !== clerkUserId && !existingByEmail.clerkUserId.startsWith("mock:")) {
        throw new AppError(
          `Email ${email} is already linked to a different live Clerk user (${existingByEmail.clerkUserId}).`,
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
        clerkUserId,
      });
      return {
        action: existingByEmail.role === "ADMIN" ? "already_admin" : "promoted",
        userId: updated.id,
        clerkUserId,
        email: updated.email ?? email,
        role: "ADMIN",
        isActive: updated.isActive,
      };
    }
  }

  const created = await deps.createAdminUser({
    clerkUserId,
    email: email ?? undefined,
    phone: primaryPhone ?? undefined,
    fullName,
  });

  return {
    action: "created",
    userId: created.id,
    clerkUserId,
    email: created.email,
    role: "ADMIN",
    isActive: created.isActive,
  };
}
