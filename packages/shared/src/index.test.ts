import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  ACCOUNT_ROLES,
  AccountRoleSchema,
  MUMBAI_AIRPORT,
  SUPPORTED_AIRPORTS,
} from "./index.js";

describe("@aeropool/shared constants and schemas", () => {
  it("exposes Mumbai Airport (BOM) as the initial operating location", () => {
    assert.equal(MUMBAI_AIRPORT.iataCode, "BOM");
    assert.equal(MUMBAI_AIRPORT.icaoCode, "VABB");
    assert.equal(MUMBAI_AIRPORT.currency, "INR");
    assert.equal(MUMBAI_AIRPORT.terminals.length, 2);
    assert.equal(SUPPORTED_AIRPORTS.BOM.city, "Mumbai");
  });

  it("validates the three required account roles", () => {
    assert.deepEqual(ACCOUNT_ROLES, ["PASSENGER", "DRIVER", "ADMIN"]);
    assert.equal(AccountRoleSchema.parse("PASSENGER"), "PASSENGER");
    assert.equal(AccountRoleSchema.parse("DRIVER"), "DRIVER");
    assert.equal(AccountRoleSchema.parse("ADMIN"), "ADMIN");
    assert.throws(() => AccountRoleSchema.parse("GUEST"));
  });
});
