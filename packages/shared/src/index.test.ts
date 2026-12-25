import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  ACCOUNT_ROLES,
  AccountRoleSchema,
  computeLuggageUnits,
  CreatePaymentOrderSchema,
  CreateTripRequestSchema,
  DEFAULT_MATCHING_WEIGHTS,
  DriverLocationPingSchema,
  E164PhoneSchema,
  extractGeneralDestinationArea,
  FlightLookupQuerySchema,
  maskPersonName,
  maskPhoneNumber,
  MatchingWeightsSchema,
  MUMBAI_AIRPORT,
  RegisterDriverSchema,
  RegisterPassengerSchema,
  ReverseGeocodeQuerySchema,
  ReviewVerificationSchema,
  RouteMatrixRequestSchema,
  SUPPORTED_AIRPORTS,
  TriggerSosAlertSchema,
  UpdateDriverRouteAccountSchema,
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

  it("validates intercity trip registration, coordinate ranges, manual arrival time, and boarding pass consent", () => {
    const query = FlightLookupQuerySchema.parse({
      flightNumber: "6e 501",
      arrivalDate: "2026-12-22",
    });
    assert.equal(query.flightNumber, "6E501");

    // Valid intercity destination accepted.
    assert.doesNotThrow(() =>
      CreateTripRequestSchema.parse({
        terminalCode: "T2",
        flightNumber: "AI101",
        arrivalDate: "2026-12-22",
        arrivalTimeSource: "MANUAL",
        manualArrivalTime: "2026-12-22T14:30:00.000Z",
        destinationAddress: "Connaught Place, New Delhi",
        destinationLatitude: 28.6315,
        destinationLongitude: 77.2167,
      }),
    );

    // MANUAL source without manualArrivalTime rejected
    assert.throws(() =>
      CreateTripRequestSchema.parse({
        terminalCode: "T2",
        flightNumber: "AI101",
        arrivalDate: "2026-12-22",
        arrivalTimeSource: "MANUAL",
        destinationAddress: "Bandra West, Mumbai",
        destinationLatitude: 19.0596,
        destinationLongitude: 72.8295,
      }),
    );

    // Boarding pass reference without explicit consent rejected
    assert.throws(() =>
      CreateTripRequestSchema.parse({
        terminalCode: "T2",
        flightNumber: "AI101",
        arrivalDate: "2026-12-22",
        arrivalTimeSource: "AVIATIONSTACK",
        destinationAddress: "Bandra West, Mumbai",
        destinationLatitude: 19.0596,
        destinationLongitude: 72.8295,
        boardingPassConsent: false,
        boardingPassRef: "PNR1234",
      }),
    );

    const validTrip = CreateTripRequestSchema.parse({
      terminalCode: "T2",
      flightNumber: "6e501",
      arrivalDate: "2026-12-22",
      destinationAddress: "Bandra West, Mumbai",
      destinationLatitude: 19.0596,
      destinationLongitude: 72.8295,
      seatCount: 2,
      luggageCount: 2,
      luggageSize: "LARGE",
      matchingPreference: "SAME_FLIGHT_ONLY",
      boardingPassConsent: true,
      boardingPassRef: "BP-2026-9988",
    });
    assert.equal(validTrip.flightNumber, "6E501");
    assert.equal(validTrip.arrivalTimeSource, "AVIATIONSTACK");
    assert.equal(validTrip.matchingPreference, "SAME_FLIGHT_ONLY");

    const rev = ReverseGeocodeQuerySchema.parse({
      latitude: "19.0596",
      longitude: "72.8295",
    });
    assert.equal(rev.latitude, 19.0596);
    assert.equal(rev.longitude, 72.8295);

    const matrix = RouteMatrixRequestSchema.parse({
      sources: [{ latitude: 19.0896, longitude: 72.8656 }],
      targets: [{ latitude: 19.0596, longitude: 72.8295 }],
    });
    assert.equal(matrix.sources.length, 1);

    assert.doesNotThrow(() =>
      RouteMatrixRequestSchema.parse({
        sources: [{ latitude: 19.0896, longitude: 72.8656 }],
        targets: [{ latitude: 28.6139, longitude: 77.209 }],
      }),
    );
    assert.throws(() =>
      RouteMatrixRequestSchema.parse({
        sources: [{ latitude: 19.0896, longitude: 72.8656 }],
        targets: [{ latitude: 91, longitude: 77.209 }],
      }),
    );
  });

  it("validates matching weights, luggage units, and redacts exact home addresses", () => {
    const parsed = MatchingWeightsSchema.parse(DEFAULT_MATCHING_WEIGHTS);
    assert.equal(parsed.routeCompatibility, 0.45);
    assert.throws(() =>
      MatchingWeightsSchema.parse({
        ...DEFAULT_MATCHING_WEIGHTS,
        routeCompatibility: 0.9,
      }),
    );

    assert.equal(computeLuggageUnits(2, "LARGE"), 3);
    assert.equal(computeLuggageUnits(2, "SMALL"), 1.5);
    assert.equal(computeLuggageUnits(0, "LARGE"), 0);

    const area = extractGeneralDestinationArea(
      "Flat 402, Sea View Tower, 16th Road, Bandra West, Mumbai, Maharashtra 400050, India",
    );
    assert.equal(area.includes("402"), false);
    assert.equal(area.includes("Sea View"), false);
    assert.equal(area.includes("16th Road"), false);
    assert.ok(area.includes("Bandra West"));
    assert.ok(area.includes("Mumbai"));
    assert.equal(extractGeneralDestinationArea("Pinned destination (18.52040, 73.85670)"), "Pinned destination");
  });

  it("rejects client-supplied amounts/sensitive payment fields and validates Razorpay Route account IDs", () => {
    const validOrder = CreatePaymentOrderSchema.parse({ bookingId: "bk_123" });
    assert.equal(validOrder.bookingId, "bk_123");

    assert.throws(() =>
      CreatePaymentOrderSchema.parse({ bookingId: "bk_123", amountPaise: 100 }),
    );
    assert.throws(() =>
      CreatePaymentOrderSchema.parse({ bookingId: "bk_123", upiPin: "1234" }),
    );
    assert.throws(() =>
      CreatePaymentOrderSchema.parse({ bookingId: "bk_123", cardNumber: "4111111111111111" }),
    );

    const validAccount = UpdateDriverRouteAccountSchema.parse({
      razorpayAccountId: "acc_AbCdEf123456",
      approved: true,
    });
    assert.equal(validAccount.razorpayAccountId, "acc_AbCdEf123456");

    assert.throws(() =>
      UpdateDriverRouteAccountSchema.parse({
        razorpayAccountId: "123456789012",
        approved: true,
      }),
    );
  });

  it("validates live GPS consent, SOS schema, and masks personal contact info", () => {
    assert.throws(() =>
      DriverLocationPingSchema.parse({
        latitude: 19.097,
        longitude: 72.874,
        consentGranted: false,
      }),
    );
    const ping = DriverLocationPingSchema.parse({
      latitude: 19.097,
      longitude: 72.874,
      consentGranted: true,
      speedKmh: 28,
    });
    assert.equal(ping.consentGranted, true);

    assert.doesNotThrow(() =>
      DriverLocationPingSchema.parse({
        latitude: 28.6139,
        longitude: 77.209,
        consentGranted: true,
      }),
    );

    const sos = TriggerSosAlertSchema.parse({
      notes: "Cab deviated from Western Express Highway",
      trustedContactShared: true,
    });
    assert.equal(sos.trustedContactShared, true);

    assert.equal(maskPersonName("Asha Mehta"), "Asha M.");
    assert.equal(maskPersonName("Rohan"), "Rohan");
    assert.equal(maskPhoneNumber("+919876543210"), "+91******3210");
  });
});
