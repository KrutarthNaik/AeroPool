import { z } from "zod";
import type { AccountRole } from "../types/roles.js";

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
  .regex(/^\+[1-9]\d{7,14}$/, "Phone number must be in E.164 format (e.g. +919876543210)");

export const TerminalCodeSchema = z.enum(["T1", "T2"]);
export type TerminalCode = z.infer<typeof TerminalCodeSchema>;

export const CreateSessionSchema = z.object({
  idToken: z.string().trim().min(1, "Firebase ID token is required"),
});

export const MockOtpRequestSchema = z.object({
  phone: E164PhoneSchema,
});

export const MockOtpVerifySchema = z.object({
  phone: E164PhoneSchema,
  otp: z.string().trim().regex(/^\d{6}$/, "OTP must be a 6-digit code"),
  challengeId: z.string().trim().min(1, "Challenge ID is required"),
});

export const RegisterPassengerSchema = z
  .object({
    idToken: z.string().trim().min(1),
    fullName: z.string().trim().min(2).max(100),
    email: z.string().trim().email().optional().or(z.literal("")),
    emergencyContactName: z.string().trim().min(2).max(100).optional().or(z.literal("")),
    emergencyContactPhone: E164PhoneSchema.optional().or(z.literal("")),
    preferredTerminal: TerminalCodeSchema.optional(),
    documentType: IdentityDocumentTypeSchema,
    documentReference: z
      .string()
      .trim()
      .min(4, "Document reference must be at least 4 characters")
      .max(64),
  })
  .strict();

export const RegisterDriverSchema = z
  .object({
    idToken: z.string().trim().min(1),
    fullName: z.string().trim().min(2).max(100),
    email: z.string().trim().email().optional().or(z.literal("")),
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
    commercialPermitRef: z.string().trim().max(60).optional().or(z.literal("")),
  })
  .strict();

export const UpdatePassengerVerificationSchema = z
  .object({
    documentType: IdentityDocumentTypeSchema,
    documentReference: z.string().trim().min(4).max(64),
  })
  .strict();

export const UpdateDriverVerificationSchema = z
  .object({
    licenseNumber: z.string().trim().min(5).max(40),
    licenseExpiryDate: z.string().trim().refine(
      (val) => !Number.isNaN(Date.parse(val)),
      "Valid license expiry date is required",
    ),
    rcNumber: z.string().trim().min(5).max(40),
    commercialPermitRef: z.string().trim().max(60).optional().or(z.literal("")),
  })
  .strict();

export const ProvisionAdminSchema = z
  .object({
    idToken: z.string().trim().min(1),
    fullName: z.string().trim().min(2).max(100),
    email: z.string().trim().email().optional().or(z.literal("")),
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
  firebaseUid: string;
  phone: string;
  email: string | null;
  fullName: string | null;
  role: AccountRole;
  isActive: boolean;
  isMockIdentity: boolean;
  verificationStatus: VerificationStatus | null;
}

export interface SessionResponseDto {
  success: true;
  authenticated: boolean;
  needsRegistration: boolean;
  authMode: "mock" | "live";
  phone: string;
  sessionExpiresAt: string | null;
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
    vehicleMakeModel: string;
    vehiclePlateNumber: string;
    seatCapacity: number;
    luggageCapacity: number;
  };
  verification: VerificationSummaryDto & {
    licenseNumber: string;
    licenseExpiryDate: string;
    rcNumber: string;
    commercialPermitRef: string | null;
  };
  activeAirport: "BOM";
  dispatchEnabled: boolean;
}

export interface AdminVerificationQueueItem {
  profileId: string;
  userId: string;
  fullName: string | null;
  phone: string;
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
