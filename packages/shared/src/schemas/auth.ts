import { z } from "zod";
import type { AccountRole } from "../types/roles.js";
import type { DriverAvailabilityStatus } from "./driver.js";
import type { VehicleCategory } from "./matching.js";

export const VERIFICATION_STATUSES = ["PENDING", "VERIFIED", "REJECTED"] as const;
export type VerificationStatus = (typeof VERIFICATION_STATUSES)[number];
export const VerificationStatusSchema = z.enum(VERIFICATION_STATUSES);

export const IDENTITY_DOCUMENT_TYPES = [
  "PASSPORT",
  "AADHAAR_REDACTED",
  "PAN",
  "DRIVING_LICENSE",
  "NATIONAL_ID",
] as const;
export type IdentityDocumentType = (typeof IDENTITY_DOCUMENT_TYPES)[number];
export const IdentityDocumentTypeSchema = z.enum(IDENTITY_DOCUMENT_TYPES);

export const E164PhoneSchema = z
  .string()
  .trim()
  .transform((val) => val.replace(/[\s-]+/g, ""))
  .refine(
    (val) => /^\+[1-9]\d{7,14}$/.test(val),
    "Phone number must be in E.164 format (e.g. +919876543210)",
  );

const OptionalBlank = z.literal("").transform(() => undefined);
const OptionalTrimmedString = (min: number, max: number) =>
  z.union([OptionalBlank, z.string().trim().min(min).max(max)]).optional();
const OptionalEmailSchema = z.union([OptionalBlank, z.string().trim().email()]).optional();
const OptionalPhoneSchema = z.union([OptionalBlank, E164PhoneSchema]).optional();

function isRawTwelveDigitAadhaar(reference: string): boolean {
  const compact = reference.replace(/[\s-]+/g, "");
  return /^\d{12}$/.test(compact);
}

function validateDocumentReference(
  data: { documentType: IdentityDocumentType; documentReference: string },
  ctx: z.RefinementCtx,
): void {
  if (
    data.documentType === "AADHAAR_REDACTED" &&
    isRawTwelveDigitAadhaar(data.documentReference)
  ) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["documentReference"],
      message:
        "Do not enter a full 12-digit Aadhaar number. Provide a masked reference (e.g. XXXX-XXXX-1234).",
    });
  }
}

export const TerminalCodeSchema = z.enum(["T1", "T2"]);
export type TerminalCode = z.infer<typeof TerminalCodeSchema>;

export const RegisterPassengerSchema = z
  .object({
    fullName: z.string().trim().min(2).max(100),
    email: OptionalEmailSchema,
    phone: OptionalPhoneSchema,
    emergencyContactName: OptionalTrimmedString(2, 100),
    emergencyContactPhone: OptionalPhoneSchema,
    preferredTerminal: TerminalCodeSchema.optional(),
    documentType: IdentityDocumentTypeSchema,
    documentReference: z
      .string()
      .trim()
      .min(4, "Document reference must be at least 4 characters")
      .max(64),
  })
  .strict()
  .superRefine(validateDocumentReference);

export const RegisterDriverSchema = z
  .object({
    fullName: z.string().trim().min(2).max(100),
    email: OptionalEmailSchema,
    phone: OptionalPhoneSchema,
    vehicleMakeModel: z.string().trim().min(2).max(80),
    vehiclePlateNumber: z
      .string()
      .trim()
      .toUpperCase()
      .min(4)
      .max(20),
    seatCapacity: z.coerce.number().int().min(1).max(6).default(3),
    luggageCapacity: z.coerce.number().int().min(1).max(8).default(3),
    licenseNumber: z.string().trim().min(5).max(40),
    licenseExpiryDate: z.string().trim().refine(
      (val) => !Number.isNaN(Date.parse(val)),
      "Valid license expiry date is required",
    ),
    rcNumber: z.string().trim().min(5).max(40),
    commercialPermitRef: OptionalTrimmedString(1, 60),
  })
  .strict();

export const UpdatePassengerVerificationSchema = z
  .object({
    documentType: IdentityDocumentTypeSchema,
    documentReference: z.string().trim().min(4).max(64),
  })
  .strict()
  .superRefine(validateDocumentReference);

export const UpdateDriverVerificationSchema = z
  .object({
    licenseNumber: z.string().trim().min(5).max(40),
    licenseExpiryDate: z.string().trim().refine(
      (val) => !Number.isNaN(Date.parse(val)),
      "Valid license expiry date is required",
    ),
    rcNumber: z.string().trim().min(5).max(40),
    commercialPermitRef: OptionalTrimmedString(1, 60),
    insuranceExpiryDate: z
      .string()
      .trim()
      .refine((val) => !Number.isNaN(Date.parse(val)), "Valid insurance expiry date is required")
      .optional()
      .or(OptionalBlank),
    permitExpiryDate: z
      .string()
      .trim()
      .refine((val) => !Number.isNaN(Date.parse(val)), "Valid permit expiry date is required")
      .optional()
      .or(OptionalBlank),
  })
  .strict();

export const RelinkAccountSchema = z
  .object({
    confirmEmail: z.string().trim().email("Please confirm your verified email address"),
  })
  .strict();

export const ProvisionAdminSchema = z
  .object({
    fullName: z.string().trim().min(2).max(100),
    email: OptionalEmailSchema,
  })
  .strict();

export const ReviewVerificationSchema = z
  .object({
    status: z.enum(["VERIFIED", "REJECTED"]),
    rejectionReason: z.string().trim().min(3).max(500).optional(),
  })
  .strict()
  .refine(
    (data) => data.status !== "REJECTED" || Boolean(data.rejectionReason?.trim()),
    {
      message: "rejectionReason is required when rejecting verification",
      path: ["rejectionReason"],
    },
  );

export interface VerificationSummaryDto {
  status: VerificationStatus;
  submittedAt: string;
  reviewedAt: string | null;
  rejectionReason: string | null;
}

export interface AuthUserDto {
  id: string;
  supabaseUserId: string | null;
  clerkUserId: string | null;
  firebaseUid: string | null;
  phone: string | null;
  email: string | null;
  fullName: string | null;
  role: AccountRole;
  isActive: boolean;
  isMockIdentity: boolean;
  verificationStatus: VerificationStatus | null;
}

export interface RelinkCandidateDto {
  email: string;
  role: AccountRole;
  hasLegacyAccount: boolean;
}

export interface SessionResponseDto {
  success: true;
  authenticated: boolean;
  needsRegistration: boolean;
  needsAccountRelink?: boolean;
  relinkCandidate?: RelinkCandidateDto | null;
  authMode: "mock" | "live";
  authUserId: string;
  supabaseUserId: string;
  email: string | null;
  fullName: string | null;
  user: AuthUserDto | null;
}

export interface PassengerDashboardDto {
  success: true;
  user: AuthUserDto;
  profile: {
    id: string;
    preferredTerminal: string | null;
    emergencyContactName: string | null;
    emergencyContactPhone: string | null;
  };
  verification: VerificationSummaryDto & {
    documentType: IdentityDocumentType | null;
    documentReference: string | null;
  };
  activeAirport: "BOM";
  bookingEnabled: boolean;
}

export interface DriverDashboardDto {
  success: true;
  user: AuthUserDto;
  profile: {
    id: string;
    partnerOperatorName?: string | null;
    vehicleCategory?: VehicleCategory;
    vehicleMakeModel: string;
    vehiclePlateNumber: string;
    seatCapacity: number;
    luggageCapacity: number;
    availabilityStatus?: DriverAvailabilityStatus;
    preferredTerminal?: "T1" | "T2";
  };
  verification: VerificationSummaryDto & {
    licenseNumber: string;
    licenseExpiryDate: string;
    rcNumber: string;
    commercialPermitRef: string | null;
    insuranceExpiryDate?: string | null;
    permitExpiryDate?: string | null;
  };
  activeAirport: "BOM";
  dispatchEnabled: boolean;
}

export interface AdminVerificationQueueItem {
  profileId: string;
  userId: string;
  fullName: string | null;
  phone: string | null;
  email: string | null;
  isMockIdentity: boolean;
  status: VerificationStatus;
  submittedAt: string;
  reviewedAt: string | null;
  rejectionReason: string | null;
  summary: string;
}

export interface AdminDashboardDto {
  success: true;
  user: AuthUserDto;
  activeAirport: "BOM";
  counts: {
    passengers: Record<VerificationStatus, number>;
    drivers: Record<VerificationStatus, number>;
  };
  passengers: AdminVerificationQueueItem[];
  drivers: AdminVerificationQueueItem[];
}
