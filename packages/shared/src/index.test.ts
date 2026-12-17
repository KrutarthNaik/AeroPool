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

  it("validates E.164 phone numbers and rejects malformed numbers", () => {
    assert.equal(E164PhoneSchema.parse("+919876543210"), "+919876543210");
    assert.throws(() => E164PhoneSchema.parse("9876543210"));
    assert.throws(() => E164PhoneSchema.parse("+01234567"));
  });

  it("rejects extra fields such as role or status on public registration schemas", () => {
    assert.throws(() =>
      RegisterPassengerSchema.parse({
        idToken: "tok",
        fullName: "Asha Mehta",
        documentType: "PASSPORT",
        documentReference: "Z1234567",
        role: "ADMIN",
      }),
    );

    assert.throws(() =>
      RegisterDriverSchema.parse({
        idToken: "tok",
        fullName: "Rohan Patil",
        vehicleMakeModel: "Toyota Innova Hycross",
        vehiclePlateNumber: "MH02AB1234",
        licenseNumber: "MH0220201234567",
        licenseExpiryDate: "2030-01-01",
        rcNumber: "RC99887766",
        status: "VERIFIED",
      }),
    );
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
