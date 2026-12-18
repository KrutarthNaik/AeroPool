import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  ACCOUNT_ROLES,
  AccountRoleSchema,
  E164PhoneSchema,
  MUMBAI_AIRPORT,
  RegisterDriverSchema,
  RegisterPassengerSchema,
  ReviewVerificationSchema,
  SUPPORTED_AIRPORTS,
  UpdatePassengerVerificationSchema,
  VERIFICATION_STATUSES,
} from "./index.js";

describe("@aeropool/shared constants and schemas", () => {
  it("exposes Mumbai Airport (BOM) as the initial operating location", () => {
    assert.equal(MUMBAI_AIRPORT.iataCode, "BOM");
    assert.equal(MUMBAI_AIRPORT.icaoCode, "VABB");
    assert.equal(MUMBAI_AIRPORT.currency, "INR");
    assert.equal(MUMBAI_AIRPORT.terminals.length, 2);
    assert.equal(SUPPORTED_AIRPORTS.BOM.city, "Mumbai");
  });

  it("validates the three required account roles and verification statuses", () => {
    assert.deepEqual(ACCOUNT_ROLES, ["PASSENGER", "DRIVER", "ADMIN"]);
    assert.deepEqual(VERIFICATION_STATUSES, ["PENDING", "VERIFIED", "REJECTED"]);
    assert.equal(AccountRoleSchema.parse("PASSENGER"), "PASSENGER");
    assert.equal(AccountRoleSchema.parse("DRIVER"), "DRIVER");
    assert.equal(AccountRoleSchema.parse("ADMIN"), "ADMIN");
    assert.throws(() => AccountRoleSchema.parse("GUEST"));
  });

  it("normalizes formatted E.164 phone numbers and rejects malformed numbers", () => {
    assert.equal(E164PhoneSchema.parse("+919876543210"), "+919876543210");
    assert.equal(E164PhoneSchema.parse("+91 98765-43210"), "+919876543210");
    assert.throws(() => E164PhoneSchema.parse("9876543210"));
    assert.throws(() => E164PhoneSchema.parse("+01234567"));
  });

  it("rejects raw 12-digit Aadhaar numbers and accepts masked Aadhaar references", () => {
    assert.throws(() =>
      RegisterPassengerSchema.parse({
        fullName: "Asha Mehta",
        documentType: "AADHAAR_REDACTED",
        documentReference: "1234 5678 9012",
      }),
    );

    assert.throws(() =>
      UpdatePassengerVerificationSchema.parse({
        documentType: "AADHAAR_REDACTED",
        documentReference: "123456789012",
      }),
    );

    const valid = RegisterPassengerSchema.parse({
      fullName: "Asha Mehta",
      email: "",
      phone: "",
      emergencyContactName: "",
      emergencyContactPhone: "",
      documentType: "AADHAAR_REDACTED",
      documentReference: "XXXX-XXXX-9012",
    });
    assert.equal(valid.documentReference, "XXXX-XXXX-9012");
    assert.equal(valid.email, undefined);
    assert.equal(valid.phone, undefined);
  });

  it("rejects extra fields such as role or status on public registration schemas", () => {
    assert.throws(() =>
      RegisterPassengerSchema.parse({
        fullName: "Asha Mehta",
        documentType: "PASSPORT",
        documentReference: "Z1234567",
        role: "ADMIN",
      }),
    );

    assert.throws(() =>
      RegisterDriverSchema.parse({
        fullName: "Rohan Patil",
        vehicleMakeModel: "Toyota Innova Hycross",
        vehiclePlateNumber: "MH02AB1234",
        licenseNumber: "MH0220201234567",
        licenseExpiryDate: "2030-01-01",
        rcNumber: "RC99887766",
        status: "VERIFIED",
      }),
    );

    const validDriver = RegisterDriverSchema.parse({
      fullName: "Rohan Patil",
      email: "",
      phone: "",
      vehicleMakeModel: "Toyota Innova Hycross",
      vehiclePlateNumber: "mh02ab1234",
      licenseNumber: "MH0220201234567",
      licenseExpiryDate: "2030-01-01",
      rcNumber: "RC99887766",
      commercialPermitRef: "",
    });
    assert.equal(validDriver.vehiclePlateNumber, "MH02AB1234");
    assert.equal(validDriver.commercialPermitRef, undefined);
  });

  it("requires a rejectionReason when verification status is REJECTED", () => {
    assert.throws(() =>
      ReviewVerificationSchema.parse({
        status: "REJECTED",
      }),
    );

    const validReject = ReviewVerificationSchema.parse({
      status: "REJECTED",
      rejectionReason: "Document image blurry",
    });
    assert.equal(validReject.status, "REJECTED");
  });
});
