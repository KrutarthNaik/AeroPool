import crypto from "node:crypto";
import path from "node:path";
import dotenv from "dotenv";
import {
  AEROSHIELD_CODE_OF_CONDUCT_VERSION,
  MUMBAI_AIRPORT,
  OPERATOR_RATE_CARDS_PAISE,
  maskFirstName,
  maskPhoneNumber,
  type PassengerFareBreakdownDto,
  type PaymentReceiptDto,
  type SafetyPoolingPreference,
  type VehicleCategory,
} from "@aeropool/shared";
import prismaPkg, { type Prisma } from "@prisma/client";
import { encryptSensitiveText, maskEmailAddress } from "../src/shared/security/crypto.js";

// Load backend-local .env first, then fall back to workspace root .env without overriding.
dotenv.config();
dotenv.config({ path: path.resolve(process.cwd(), "../../.env"), override: false });

const { PrismaClient } = prismaPkg;

if (!process.argv.includes("--confirm-dev")) {
  throw new Error(
    "Refusing to run demo seeder without --confirm-dev. Usage: npm run dev:seed-demo -- --confirm-dev",
  );
}

if (process.env.NODE_ENV === "production") {
  throw new Error("Refusing to seed demo data when NODE_ENV=production.");
}

const dbUrl = (process.env.DATABASE_URL ?? "").toLowerCase();
if (!dbUrl) {
  throw new Error("DATABASE_URL is required.");
}
for (const marker of ["prod.", "production", "aeropool.com", "aeropool.in"]) {
  if (dbUrl.includes(marker)) {
    throw new Error(`Refusing to seed demo data against production-like DATABASE_URL (${marker}).`);
  }
}

const prisma = new PrismaClient();

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const MIN_MS = 60 * 1000;

function formatDateYmd(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function buildFareBreakdown(params: {
  baseAndPickupSharePaise: number;
  sharedSegmentsPaise: number;
  exclusiveDetourPaise: number;
  tollSharePaise: number;
  totalFarePaise: number;
  soloFarePaise: number;
  sharedLabel: string;
  sharedDistanceMeters: number;
  sharedDurationSeconds: number;
  exclusiveLabel: string;
  exclusiveDistanceMeters: number;
  exclusiveDurationSeconds: number;
}): PassengerFareBreakdownDto {
  const sum =
    params.baseAndPickupSharePaise +
    params.sharedSegmentsPaise +
    params.exclusiveDetourPaise +
    params.tollSharePaise;
  if (sum !== params.totalFarePaise) {
    throw new Error(`Fare breakdown invariant violated: ${sum} !== ${params.totalFarePaise}`);
  }
  const savingsPaise = Math.max(0, params.soloFarePaise - params.totalFarePaise);
  const savingsPercent =
    params.soloFarePaise > 0
      ? Math.round((savingsPaise / params.soloFarePaise) * 1000) / 10
      : 0;

  return {
    baseAndPickupSharePaise: params.baseAndPickupSharePaise,
    sharedSegmentsPaise: params.sharedSegmentsPaise,
    exclusiveDetourPaise: params.exclusiveDetourPaise,
    tollSharePaise: params.tollSharePaise,
    totalFarePaise: params.totalFarePaise,
    soloFarePaise: params.soloFarePaise,
    savingsPaise,
    savingsPercent,
    segments: [
      {
        segmentIndex: 0,
        label: params.sharedLabel,
        distanceMeters: params.sharedDistanceMeters,
        durationSeconds: params.sharedDurationSeconds,
        ridersSharingCount: 2,
        segmentTotalPaise: params.sharedSegmentsPaise * 2,
        allocatedPaise: params.sharedSegmentsPaise,
        isExclusiveDetour: false,
      },
      {
        segmentIndex: 1,
        label: params.exclusiveLabel,
        distanceMeters: params.exclusiveDistanceMeters,
        durationSeconds: params.exclusiveDurationSeconds,
        ridersSharingCount: 1,
        segmentTotalPaise: params.exclusiveDetourPaise,
        allocatedPaise: params.exclusiveDetourPaise,
        isExclusiveDetour: true,
      },
    ],
  };
}

function buildReceiptSnapshot(params: {
  receiptNumber: string;
  issuedAt: Date;
  paymentId: string;
  rideBookingId: string;
  razorpayOrderId: string;
  razorpayPaymentId: string;
  paymentMethod: string;
  pickupTerminal: "T1" | "T2";
  vehicleLabel: string;
  fare: PassengerFareBreakdownDto;
  platformCommissionPaise: number;
  driverPayoutSharePaise: number;
}): PaymentReceiptDto {
  return {
    receiptNumber: params.receiptNumber,
    issuedAt: params.issuedAt.toISOString(),
    paymentId: params.paymentId,
    rideBookingId: params.rideBookingId,
    providerMode: "mock",
    paymentStatus: "CAPTURED",
    currency: "INR",
    razorpayOrderId: params.razorpayOrderId,
    razorpayPaymentId: params.razorpayPaymentId,
    paymentMethod: params.paymentMethod,
    airportCode: "BOM",
    pickupTerminal: params.pickupTerminal,
    vehicleLabel: params.vehicleLabel,
    quoteVersion: 1,
    fareBreakdown: {
      baseAndPickupSharePaise: params.fare.baseAndPickupSharePaise,
      sharedSegmentsPaise: params.fare.sharedSegmentsPaise,
      exclusiveDetourPaise: params.fare.exclusiveDetourPaise,
      tollSharePaise: params.fare.tollSharePaise,
      totalPaidPaise: params.fare.totalFarePaise,
      refundedPaise: 0,
      netPaidPaise: params.fare.totalFarePaise,
      soloFarePaise: params.fare.soloFarePaise,
      savingsPaise: params.fare.savingsPaise,
    },
    marketplaceSplit: {
      platformGrossCommissionPaise: params.platformCommissionPaise,
      driverEarningsSharePaise: params.driverPayoutSharePaise,
    },
  };
}

async function setTripDestinationGeography(
  tripId: string,
  latitude: number,
  longitude: number,
): Promise<void> {
  await prisma.$executeRaw`
    UPDATE "PassengerTripRequest"
    SET "destinationLocation" = ST_SetSRID(ST_MakePoint(${longitude}, ${latitude}), 4326)::geography
    WHERE "id" = ${tripId}
  `;
}

async function setDriverLocationGeography(
  driverProfileId: string,
  latitude: number,
  longitude: number,
): Promise<void> {
  await prisma.$executeRaw`
    UPDATE "DriverProfile"
    SET "currentLocation" = ST_SetSRID(ST_MakePoint(${longitude}, ${latitude}), 4326)::geography
    WHERE "id" = ${driverProfileId}
  `;
}

async function upsertDemoTrip(params: {
  id: string;
  passengerProfileId: string;
  status: "UNMATCHED" | "MATCHED" | "COMPLETED";
  terminalCode: "T1" | "T2";
  flightNumber: string;
  arrivalDate: string;
  flightStatus: "SCHEDULED" | "LANDED" | "DELAYED";
  scheduledArrivalAt: Date;
  estimatedArrivalAt: Date;
  delayMinutes?: number;
  destinationPlaceId: string;
  destinationAddress: string;
  destinationLatitude: number;
  destinationLongitude: number;
  routeDistanceMeters: number;
  routeDurationSeconds: number;
  routeSummary: string;
  seatCount?: number;
  luggageCount?: number;
  luggageSize?: "SMALL" | "MEDIUM" | "LARGE";
  safetyPreference?: SafetyPoolingPreference;
  womenOnlyPreference?: boolean;
  noSoloLegPreference?: boolean;
  pickupWindowStart: Date;
  pickupWindowEnd: Date;
}): Promise<void> {
  const data = {
    passengerProfileId: params.passengerProfileId,
    status: params.status,
    airportCode: "BOM",
    terminalCode: params.terminalCode,
    flightNumber: params.flightNumber,
    arrivalDate: params.arrivalDate,
    flightStatus: params.flightStatus,
    flightProviderMode: "mock",
    arrivalTimeSource: "MANUAL" as const,
    scheduledArrivalAt: params.scheduledArrivalAt,
    estimatedArrivalAt: params.estimatedArrivalAt,
    delayMinutes: params.delayMinutes ?? 0,
    destinationPlaceId: params.destinationPlaceId,
    destinationAddress: params.destinationAddress,
    destinationLatitude: params.destinationLatitude,
    destinationLongitude: params.destinationLongitude,
    routeDistanceMeters: params.routeDistanceMeters,
    routeDurationSeconds: params.routeDurationSeconds,
    routeSummary: params.routeSummary,
    seatCount: params.seatCount ?? 1,
    luggageCount: params.luggageCount ?? 1,
    luggageSize: params.luggageSize ?? "MEDIUM",
    pickupReadinessMinutes: 25,
    maxWaitingMinutes: 50,
    maxAdditionalTravelMinutes: 35,
    pickupWindowStart: params.pickupWindowStart,
    pickupWindowEnd: params.pickupWindowEnd,
    matchingPreference: "SAME_OR_DIFFERENT_FLIGHT" as const,
    optInPooling: true,
    womenOnlyPreference: params.womenOnlyPreference ?? false,
    safetyPreference: params.safetyPreference ?? "STANDARD_VERIFIED",
    noSoloLegPreference: params.noSoloLegPreference ?? false,
    allowCrossTerminal: false,
    maxCoPassengers: 3,
    cancelledAt: null,
  };

  await prisma.passengerTripRequest.upsert({
    where: { id: params.id },
    create: { id: params.id, ...data },
    update: data,
  });

  await setTripDestinationGeography(
    params.id,
    params.destinationLatitude,
    params.destinationLongitude,
  );
}

async function main(): Promise<void> {
  const now = new Date();
  console.log("[demo-seed] Seeding idempotent Mumbai Airport (BOM) demo data...");

  // 1. Verify prerequisite dev Supabase accounts exist.
  const [passengerUser, driverUser, adminUser] = await Promise.all([
    prisma.user.findUnique({
      where: { email: "passenger@example.com" },
      include: { passengerProfile: { include: { verification: true } } },
    }),
    prisma.user.findUnique({
      where: { email: "driver@example.com" },
      include: { driverProfile: { include: { verification: true } } },
    }),
    prisma.user.findUnique({
      where: { email: "admin@example.com" },
    }),
  ]);

  if (!passengerUser?.passengerProfile || !driverUser?.driverProfile || !adminUser) {
    throw new Error(
      "Missing dev Supabase accounts. Run `npm run dev:seed-accounts -- --confirm-dev` first.",
    );
  }

  const mainPassenger = passengerUser.passengerProfile;
  const mainDriver = driverUser.driverProfile;

  // 2. Ensure BOM T1 & T2 AirportZones + PostGIS points.
  const zoneMeta: Record<string, { terminalType: string; pickupZoneLabel: string }> = {
    T1: { terminalType: "DOMESTIC", pickupZoneLabel: "T1 Arrivals Rideshare Bay" },
    T2: { terminalType: "INTERNATIONAL", pickupZoneLabel: "T2 Level P4 AeroPool Pickup Bay" },
  };
  for (const terminal of MUMBAI_AIRPORT.terminals) {
    const meta = zoneMeta[terminal.code] ?? {
      terminalType: "INTERNATIONAL",
      pickupZoneLabel: "Arrivals Rideshare Zone",
    };
    const zone = await prisma.airportZone.upsert({
      where: {
        airportCode_terminalCode: {
          airportCode: MUMBAI_AIRPORT.iataCode,
          terminalCode: terminal.code,
        },
      },
      update: {
        name: terminal.name,
        terminalType: meta.terminalType,
        pickupZoneLabel: meta.pickupZoneLabel,
        latitude: terminal.latitude,
        longitude: terminal.longitude,
        isActive: true,
      },
      create: {
        airportCode: MUMBAI_AIRPORT.iataCode,
        terminalCode: terminal.code,
        name: terminal.name,
        terminalType: meta.terminalType,
        pickupZoneLabel: meta.pickupZoneLabel,
        latitude: terminal.latitude,
        longitude: terminal.longitude,
        isActive: true,
      },
    });
    await prisma.$executeRaw`
      UPDATE "AirportZone"
      SET "location" = ST_SetSRID(ST_MakePoint(${terminal.longitude}, ${terminal.latitude}), 4326)::geography
      WHERE "id" = ${zone.id}
    `;
  }

  // 3. Upsert PricingRuleConfig for SEDAN, SUV, XL_VAN.
  for (const category of ["SEDAN", "SUV", "XL_VAN"] as VehicleCategory[]) {
    const card = OPERATOR_RATE_CARDS_PAISE[category];
    await prisma.pricingRuleConfig.upsert({
      where: { vehicleCategory: category },
      create: {
        vehicleCategory: category,
        baseFarePaise: card.baseFarePaise,
        perKmPaise: card.perKmPaise,
        perMinutePaise: card.perMinPaise,
        airportPickupChargePaise: card.airportPickupChargePaise,
        tollEstimatePaise: card.tollEstimatePaise,
        platformCommissionBps: 1800,
        minSavingsBps: 1500,
        reservationTtlMinutes: 15,
        updatedById: adminUser.id,
      },
      update: {
        baseFarePaise: card.baseFarePaise,
        perKmPaise: card.perKmPaise,
        perMinutePaise: card.perMinPaise,
        airportPickupChargePaise: card.airportPickupChargePaise,
        tollEstimatePaise: card.tollEstimatePaise,
        platformCommissionBps: 1800,
        minSavingsBps: 1500,
        reservationTtlMinutes: 15,
        updatedById: adminUser.id,
      },
    });
  }

  // 4. Ensure AeroShield Code of Conduct is accepted on dev accounts and driver is ready at BOM T2.
  await prisma.user.updateMany({
    where: {
      email: {
        in: ["passenger@example.com", "driver@example.com"],
      },
    },
    data: {
      codeOfConductVersion: AEROSHIELD_CODE_OF_CONDUCT_VERSION,
      codeOfConductAcceptedAt: now,
    },
  });

  await prisma.driverProfile.update({
    where: { id: mainDriver.id },
    data: {
      availabilityStatus: "ON_TRIP",
      preferredTerminal: "T2",
      currentLatitude: 19.0974,
      currentLongitude: 72.8745,
      lastLocationAt: now,
    },
  });
  await setDriverLocationGeography(mainDriver.id, 19.0974, 72.8745);

  if (mainDriver.verification) {
    await prisma.driverDocumentVerification.update({
      where: { id: mainDriver.verification.id },
      data: {
        status: "VERIFIED",
        licenseExpiryDate: new Date("2030-12-31T00:00:00.000Z"),
        insuranceExpiryDate: new Date("2029-12-31T00:00:00.000Z"),
        permitExpiryDate: new Date("2029-12-31T00:00:00.000Z"),
        reviewedById: adminUser.id,
        reviewedAt: now,
      },
    });
  }

  // Ensure pending dev driver has valid future insurance/permit dates so Admin approval works cleanly.
  const pendingDriverUser = await prisma.user.findUnique({
    where: { email: "driver.dev@aeropool.local" },
    include: { driverProfile: { include: { verification: true } } },
  });
  if (pendingDriverUser?.driverProfile?.verification?.status === "PENDING") {
    await prisma.driverDocumentVerification.update({
      where: { id: pendingDriverUser.driverProfile.verification.id },
      data: {
        insuranceExpiryDate: new Date("2029-12-31T00:00:00.000Z"),
        permitExpiryDate: new Date("2029-12-31T00:00:00.000Z"),
      },
    });
  }

  // 5. Upsert supporting synthetic demo co-passengers & second driver (@aeropool.local).
  const copax1User = await prisma.user.upsert({
    where: { email: "demo.copax1@aeropool.local" },
    update: {
      fullName: "Priya Deshmukh",
      isActive: true,
      codeOfConductVersion: AEROSHIELD_CODE_OF_CONDUCT_VERSION,
      codeOfConductAcceptedAt: now,
    },
    create: {
      supabaseUserId: "mock:demo_copax_1",
      phone: "+919000010101",
      email: "demo.copax1@aeropool.local",
      fullName: "Priya Deshmukh",
      role: "PASSENGER",
      codeOfConductVersion: AEROSHIELD_CODE_OF_CONDUCT_VERSION,
      codeOfConductAcceptedAt: now,
      passengerProfile: {
        create: {
          preferredTerminal: "T2",
          emergencyContactName: "Sanjay Deshmukh",
          emergencyContactPhone: "+919000010111",
          verification: {
            create: {
              status: "VERIFIED",
              documentType: "PASSPORT",
              documentReference: "MOCK-DEMO-P1",
              reviewedById: adminUser.id,
              reviewedAt: now,
            },
          },
        },
      },
    },
    include: { passengerProfile: true },
  });
  const copax1 = copax1User.passengerProfile!;

  const copax2User = await prisma.user.upsert({
    where: { email: "demo.copax2@aeropool.local" },
    update: {
      fullName: "Rohan Kulkarni",
      isActive: true,
      codeOfConductVersion: AEROSHIELD_CODE_OF_CONDUCT_VERSION,
      codeOfConductAcceptedAt: now,
    },
    create: {
      supabaseUserId: "mock:demo_copax_2",
      phone: "+919000010102",
      email: "demo.copax2@aeropool.local",
      fullName: "Rohan Kulkarni",
      role: "PASSENGER",
      codeOfConductVersion: AEROSHIELD_CODE_OF_CONDUCT_VERSION,
      codeOfConductAcceptedAt: now,
      passengerProfile: {
        create: {
          preferredTerminal: "T2",
          emergencyContactName: "Meera Kulkarni",
          emergencyContactPhone: "+919000010112",
          verification: {
            create: {
              status: "VERIFIED",
              documentType: "AADHAAR_REDACTED",
              documentReference: "XXXX-XXXX-4412",
              reviewedById: adminUser.id,
              reviewedAt: now,
            },
          },
        },
      },
    },
    include: { passengerProfile: true },
  });
  const copax2 = copax2User.passengerProfile!;

  const demoDriver2User = await prisma.user.upsert({
    where: { email: "demo.driver2@aeropool.local" },
    update: {
      fullName: "Suresh Nair",
      isActive: true,
      codeOfConductVersion: AEROSHIELD_CODE_OF_CONDUCT_VERSION,
      codeOfConductAcceptedAt: now,
    },
    create: {
      supabaseUserId: "mock:demo_driver_2",
      phone: "+919000010201",
      email: "demo.driver2@aeropool.local",
      fullName: "Suresh Nair",
      role: "DRIVER",
      codeOfConductVersion: AEROSHIELD_CODE_OF_CONDUCT_VERSION,
      codeOfConductAcceptedAt: now,
      driverProfile: {
        create: {
          partnerOperatorName: "AeroPool Partner Fleet (Demo)",
          vehicleCategory: "SEDAN",
          vehicleMakeModel: "Honda City VX",
          vehiclePlateNumber: "MH02DM2001",
          seatCapacity: 3,
          luggageCapacity: 4,
          availabilityStatus: "ON_TRIP",
          preferredTerminal: "T2",
          currentLatitude: 19.0942,
          currentLongitude: 72.8712,
          lastLocationAt: now,
          verification: {
            create: {
              status: "VERIFIED",
              licenseNumber: "MH02-DEMO-2026-2001",
              licenseExpiryDate: new Date("2030-12-31T00:00:00.000Z"),
              rcNumber: "RC-MH02-DM-2001",
              commercialPermitRef: "BOM-PERMIT-DM-2001",
              insuranceExpiryDate: new Date("2029-12-31T00:00:00.000Z"),
              permitExpiryDate: new Date("2029-12-31T00:00:00.000Z"),
              reviewedById: adminUser.id,
              reviewedAt: now,
            },
          },
        },
      },
    },
    include: { driverProfile: true },
  });
  const demoDriver2 = demoDriver2User.driverProfile!;
  await prisma.driverProfile.update({
    where: { id: demoDriver2.id },
    data: {
      availabilityStatus: "ONLINE",
      currentLatitude: 19.0942,
      currentLongitude: 72.8712,
      lastLocationAt: now,
    },
  });
  await setDriverLocationGeography(demoDriver2.id, 19.0942, 72.8712);

  // Clear existing active demo/stale offers on both drivers so partial unique indexes never collide.
  await prisma.driverAssignment.updateMany({
    where: {
      driverProfileId: { in: [mainDriver.id, demoDriver2.id] },
      status: { in: ["OFFERED", "ACCEPTED"] },
    },
    data: {
      status: "CANCELLED",
      cancellationReason: "Reset by dev demo seeder",
    },
  });

  // 6. Scenario A — Matchable upcoming trips (UNMATCHED, BOM T2, Bandra/Khar/Santacruz corridor).
  const matchArrival = new Date(now.getTime() + 2 * HOUR_MS);
  const matchDate = formatDateYmd(matchArrival);
  const matchWinStart = new Date(now.getTime() + 2 * HOUR_MS + 25 * MIN_MS);
  const matchWinEnd = new Date(now.getTime() + 3 * HOUR_MS + 15 * MIN_MS);

  await upsertDemoTrip({
    id: "demo_trip_pax_matchable",
    passengerProfileId: mainPassenger.id,
    status: "UNMATCHED",
    terminalCode: "T2",
    flightNumber: "AI 665",
    arrivalDate: matchDate,
    flightStatus: "SCHEDULED",
    scheduledArrivalAt: matchArrival,
    estimatedArrivalAt: matchArrival,
    destinationPlaceId: "demo:bandra-pali-hill",
    destinationAddress: "Pali Hill, Bandra West, Mumbai",
    destinationLatitude: 19.0607,
    destinationLongitude: 72.8295,
    routeDistanceMeters: 10200,
    routeDurationSeconds: 1860,
    routeSummary: "Western Express Hwy → Bandra West",
    seatCount: 1,
    luggageCount: 1,
    luggageSize: "MEDIUM",
    pickupWindowStart: matchWinStart,
    pickupWindowEnd: matchWinEnd,
  });

  await upsertDemoTrip({
    id: "demo_trip_copax1_matchable",
    passengerProfileId: copax1.id,
    status: "UNMATCHED",
    terminalCode: "T2",
    flightNumber: "6E 5023",
    arrivalDate: matchDate,
    flightStatus: "SCHEDULED",
    scheduledArrivalAt: new Date(matchArrival.getTime() + 10 * MIN_MS),
    estimatedArrivalAt: new Date(matchArrival.getTime() + 10 * MIN_MS),
    destinationPlaceId: "demo:khar-14th-road",
    destinationAddress: "14th Road, Khar West, Mumbai",
    destinationLatitude: 19.0708,
    destinationLongitude: 72.8336,
    routeDistanceMeters: 8600,
    routeDurationSeconds: 1620,
    routeSummary: "Western Express Hwy → Khar West",
    seatCount: 1,
    luggageCount: 1,
    luggageSize: "MEDIUM",
    pickupWindowStart: matchWinStart,
    pickupWindowEnd: matchWinEnd,
  });

  await upsertDemoTrip({
    id: "demo_trip_copax2_matchable",
    passengerProfileId: copax2.id,
    status: "UNMATCHED",
    terminalCode: "T2",
    flightNumber: "AI 665",
    arrivalDate: matchDate,
    flightStatus: "SCHEDULED",
    scheduledArrivalAt: matchArrival,
    estimatedArrivalAt: matchArrival,
    destinationPlaceId: "demo:santacruz-west",
    destinationAddress: "Santacruz West, Mumbai",
    destinationLatitude: 19.0825,
    destinationLongitude: 72.838,
    routeDistanceMeters: 6900,
    routeDurationSeconds: 1320,
    routeSummary: "Western Express Hwy → Santacruz West",
    seatCount: 1,
    luggageCount: 1,
    luggageSize: "SMALL",
    pickupWindowStart: matchWinStart,
    pickupWindowEnd: matchWinEnd,
  });

  // 7. Scenario B — Active shared ride in PICKUP (passenger@example.com + demo.copax1, demo.driver2).
  const pickupArr = new Date(now.getTime() - 25 * MIN_MS);
  const pickupDate = formatDateYmd(pickupArr);
  const pickupTime = new Date(now.getTime() + 10 * MIN_MS);

  await upsertDemoTrip({
    id: "demo_trip_pax_active_pickup",
    passengerProfileId: mainPassenger.id,
    status: "MATCHED",
    terminalCode: "T2",
    flightNumber: "UK 994",
    arrivalDate: pickupDate,
    flightStatus: "LANDED",
    scheduledArrivalAt: pickupArr,
    estimatedArrivalAt: pickupArr,
    destinationPlaceId: "demo:powai-hiranandani",
    destinationAddress: "Hiranandani Gardens, Powai, Mumbai",
    destinationLatitude: 19.1197,
    destinationLongitude: 72.9051,
    routeDistanceMeters: 8400,
    routeDurationSeconds: 1500,
    routeSummary: "JVLR → Powai",
    pickupWindowStart: new Date(now.getTime() - 5 * MIN_MS),
    pickupWindowEnd: new Date(now.getTime() + 35 * MIN_MS),
  });

  await upsertDemoTrip({
    id: "demo_trip_copax1_active_pickup",
    passengerProfileId: copax1.id,
    status: "MATCHED",
    terminalCode: "T2",
    flightNumber: "UK 994",
    arrivalDate: pickupDate,
    flightStatus: "LANDED",
    scheduledArrivalAt: pickupArr,
    estimatedArrivalAt: pickupArr,
    destinationPlaceId: "demo:vikhroli-west",
    destinationAddress: "Vikhroli West, Mumbai",
    destinationLatitude: 19.1112,
    destinationLongitude: 72.9277,
    routeDistanceMeters: 11200,
    routeDurationSeconds: 1980,
    routeSummary: "JVLR → Vikhroli West",
    pickupWindowStart: new Date(now.getTime() - 5 * MIN_MS),
    pickupWindowEnd: new Date(now.getTime() + 35 * MIN_MS),
  });

  const pickupFare1 = buildFareBreakdown({
    baseAndPickupSharePaise: 18000,
    sharedSegmentsPaise: 24750,
    exclusiveDetourPaise: 7000,
    tollSharePaise: 2250,
    totalFarePaise: 52000,
    soloFarePaise: 89000,
    sharedLabel: "BOM T2 → JVLR Shared Corridor",
    sharedDistanceMeters: 6200,
    sharedDurationSeconds: 1080,
    exclusiveLabel: "Powai Hiranandani Drop-off",
    exclusiveDistanceMeters: 2200,
    exclusiveDurationSeconds: 420,
  });
  const pickupFare2 = buildFareBreakdown({
    baseAndPickupSharePaise: 18000,
    sharedSegmentsPaise: 24750,
    exclusiveDetourPaise: 15000,
    tollSharePaise: 2250,
    totalFarePaise: 60000,
    soloFarePaise: 98000,
    sharedLabel: "BOM T2 → JVLR Shared Corridor",
    sharedDistanceMeters: 6200,
    sharedDurationSeconds: 1080,
    exclusiveLabel: "Vikhroli West Extension",
    exclusiveDistanceMeters: 5000,
    exclusiveDurationSeconds: 900,
  });

  await prisma.rideBooking.upsert({
    where: { id: "demo_booking_active_pickup" },
    create: {
      id: "demo_booking_active_pickup",
      status: "PICKUP",
      departureMode: "DEPART_IMMEDIATELY",
      airportCode: "BOM",
      pickupTerminal: "T2",
      crossTerminal: false,
      vehicleCategory: "SUV",
      quoteVersion: 1,
      manifestVersion: 2,
      safetyPreferencesJson: {
        womenOnlyPassengers: false,
        womanDriverRequired: false,
        noSoloLegRequired: true,
      } as Prisma.InputJsonValue,
      plannedDropoffSequenceJson: [
        "Powai, Mumbai",
        "Vikhroli West, Mumbai",
      ] as Prisma.InputJsonValue,
      plannedPickupAt: pickupTime,
      waitDeadlineAt: new Date(now.getTime() + 20 * MIN_MS),
      reservationExpiresAt: new Date(now.getTime() + 4 * HOUR_MS),
      totalSeatsUsed: 2,
      maxSeats: 4,
      totalLuggageUnits: 2,
      maxLuggageUnits: 6,
      totalDistanceMeters: 13400,
      totalDurationSeconds: 2400,
      quotedGroupFarePaise: 112000,
      baseFarePaise: 24000,
      pickupChargePaise: 12000,
      tollPaise: 4500,
      distanceChargePaise: 54000,
      timeChargePaise: 17500,
      platformCommissionBps: 1800,
      platformCommissionPaise: 20160,
      driverPayoutPaise: 91840,
      assignedDriverProfileId: mainDriver.id,
    },
    update: {
      status: "PICKUP",
      vehicleCategory: "SUV",
      maxSeats: 4,
      maxLuggageUnits: 6,
      manifestVersion: 2,
      safetyPreferencesJson: {
        womenOnlyPassengers: false,
        womanDriverRequired: false,
        noSoloLegRequired: true,
      } as Prisma.InputJsonValue,
      plannedDropoffSequenceJson: [
        "Powai, Mumbai",
        "Vikhroli West, Mumbai",
      ] as Prisma.InputJsonValue,
      plannedPickupAt: pickupTime,
      waitDeadlineAt: new Date(now.getTime() + 20 * MIN_MS),
      reservationExpiresAt: new Date(now.getTime() + 4 * HOUR_MS),
      quotedGroupFarePaise: 112000,
      platformCommissionPaise: 20160,
      driverPayoutPaise: 91840,
      assignedDriverProfileId: mainDriver.id,
      cancellationReason: null,
    },
  });

  await prisma.rideBookingMember.upsert({
    where: { id: "demo_member_pickup_1" },
    create: {
      id: "demo_member_pickup_1",
      rideBookingId: "demo_booking_active_pickup",
      tripRequestId: "demo_trip_pax_active_pickup",
      passengerProfileId: mainPassenger.id,
      status: "ACCEPTED",
      dropOffOrder: 1,
      generalArea: "Powai, Mumbai",
      estimatedWaitingMinutes: 8,
      additionalTravelMinutes: 6,
      baseAndPickupSharePaise: pickupFare1.baseAndPickupSharePaise,
      sharedSegmentsPaise: pickupFare1.sharedSegmentsPaise,
      exclusiveDetourPaise: pickupFare1.exclusiveDetourPaise,
      tollSharePaise: pickupFare1.tollSharePaise,
      totalFarePaise: pickupFare1.totalFarePaise,
      soloFarePaise: pickupFare1.soloFarePaise,
      savingsPaise: pickupFare1.savingsPaise,
      savingsPercent: pickupFare1.savingsPercent,
      fareBreakdownJson: pickupFare1 as unknown as Prisma.InputJsonValue,
      acceptedQuoteVersion: 1,
      quoteLockedAt: new Date(now.getTime() - 12 * MIN_MS),
      boardingOtpCode: "4821",
      manifestAcceptedVersion: 1,
      manifestAcceptedAt: new Date(now.getTime() - 10 * MIN_MS),
    },
    update: {
      status: "ACCEPTED",
      boardingOtpCode: "4821",
      boardedAt: null,
      droppedOffAt: null,
      manifestAcceptedVersion: 1,
      manifestAcceptedAt: new Date(now.getTime() - 10 * MIN_MS),
      fareBreakdownJson: pickupFare1 as unknown as Prisma.InputJsonValue,
    },
  });

  await prisma.rideBookingMember.upsert({
    where: { id: "demo_member_pickup_2" },
    create: {
      id: "demo_member_pickup_2",
      rideBookingId: "demo_booking_active_pickup",
      tripRequestId: "demo_trip_copax1_active_pickup",
      passengerProfileId: copax1.id,
      status: "ACCEPTED",
      dropOffOrder: 2,
      generalArea: "Vikhroli West, Mumbai",
      estimatedWaitingMinutes: 8,
      additionalTravelMinutes: 10,
      baseAndPickupSharePaise: pickupFare2.baseAndPickupSharePaise,
      sharedSegmentsPaise: pickupFare2.sharedSegmentsPaise,
      exclusiveDetourPaise: pickupFare2.exclusiveDetourPaise,
      tollSharePaise: pickupFare2.tollSharePaise,
      totalFarePaise: pickupFare2.totalFarePaise,
      soloFarePaise: pickupFare2.soloFarePaise,
      savingsPaise: pickupFare2.savingsPaise,
      savingsPercent: pickupFare2.savingsPercent,
      fareBreakdownJson: pickupFare2 as unknown as Prisma.InputJsonValue,
      acceptedQuoteVersion: 1,
      quoteLockedAt: new Date(now.getTime() - 11 * MIN_MS),
      boardingOtpCode: "7394",
    },
    update: {
      status: "ACCEPTED",
      boardingOtpCode: "7394",
      boardedAt: null,
      droppedOffAt: null,
      fareBreakdownJson: pickupFare2 as unknown as Prisma.InputJsonValue,
    },
  });

  await prisma.driverAssignment.upsert({
    where: { id: "demo_assign_active_pickup" },
    create: {
      id: "demo_assign_active_pickup",
      rideBookingId: "demo_booking_active_pickup",
      driverProfileId: mainDriver.id,
      status: "ACCEPTED",
      estimatedPickupEtaMinutes: 4,
      dispatchScore: 95.4,
      guaranteedPayoutPaise: 91840,
      payoutStatus: "PENDING",
      offerExpiresAt: new Date(now.getTime() + 4 * HOUR_MS),
      acceptedAt: new Date(now.getTime() - 8 * MIN_MS),
    },
    update: {
      driverProfileId: mainDriver.id,
      status: "ACCEPTED",
      estimatedPickupEtaMinutes: 4,
      guaranteedPayoutPaise: 91840,
      payoutStatus: "PENDING",
      offerExpiresAt: new Date(now.getTime() + 4 * HOUR_MS),
      completedAt: null,
      cancellationReason: null,
    },
  });

  const payPickup1At = new Date(now.getTime() - 10 * MIN_MS);
  await prisma.passengerPayment.upsert({
    where: { id: "demo_pay_pickup_1" },
    create: {
      id: "demo_pay_pickup_1",
      rideBookingId: "demo_booking_active_pickup",
      bookingMemberId: "demo_member_pickup_1",
      passengerProfileId: mainPassenger.id,
      quoteVersion: 1,
      providerMode: "mock",
      status: "CAPTURED",
      amountPaise: 52000,
      platformCommissionPaise: 9360,
      driverPayoutSharePaise: 42640,
      razorpayOrderId: "order_demo_pickup_01",
      razorpayPaymentId: "pay_demo_pickup_01",
      paymentMethod: "upi",
      paymentMethodHint: "pa***@okaxis",
      receiptNumber: "AERO-DEMO-PICKUP-01",
      receiptSnapshotJson: buildReceiptSnapshot({
        receiptNumber: "AERO-DEMO-PICKUP-01",
        issuedAt: payPickup1At,
        paymentId: "demo_pay_pickup_1",
        rideBookingId: "demo_booking_active_pickup",
        razorpayOrderId: "order_demo_pickup_01",
        razorpayPaymentId: "pay_demo_pickup_01",
        paymentMethod: "upi",
        pickupTerminal: "T2",
        vehicleLabel: "Premium Sedan",
        fare: pickupFare1,
        platformCommissionPaise: 9360,
        driverPayoutSharePaise: 42640,
      }) as unknown as Prisma.InputJsonValue,
      expiresAt: new Date(now.getTime() + HOUR_MS),
      capturedAt: payPickup1At,
    },
    update: { status: "CAPTURED", capturedAt: payPickup1At },
  });

  await prisma.passengerPayment.upsert({
    where: { id: "demo_pay_pickup_2" },
    create: {
      id: "demo_pay_pickup_2",
      rideBookingId: "demo_booking_active_pickup",
      bookingMemberId: "demo_member_pickup_2",
      passengerProfileId: copax1.id,
      quoteVersion: 1,
      providerMode: "mock",
      status: "CAPTURED",
      amountPaise: 60000,
      platformCommissionPaise: 10800,
      driverPayoutSharePaise: 49200,
      razorpayOrderId: "order_demo_pickup_02",
      razorpayPaymentId: "pay_demo_pickup_02",
      paymentMethod: "upi",
      paymentMethodHint: "pr***@okhdfcbank",
      receiptNumber: "AERO-DEMO-PICKUP-02",
      receiptSnapshotJson: buildReceiptSnapshot({
        receiptNumber: "AERO-DEMO-PICKUP-02",
        issuedAt: payPickup1At,
        paymentId: "demo_pay_pickup_2",
        rideBookingId: "demo_booking_active_pickup",
        razorpayOrderId: "order_demo_pickup_02",
        razorpayPaymentId: "pay_demo_pickup_02",
        paymentMethod: "upi",
        pickupTerminal: "T2",
        vehicleLabel: "Premium Sedan",
        fare: pickupFare2,
        platformCommissionPaise: 10800,
        driverPayoutSharePaise: 49200,
      }) as unknown as Prisma.InputJsonValue,
      expiresAt: new Date(now.getTime() + HOUR_MS),
      capturedAt: payPickup1At,
    },
    update: { status: "CAPTURED", capturedAt: payPickup1At },
  });

  await prisma.rideLiveLocation.upsert({
    where: { rideBookingId: "demo_booking_active_pickup" },
    create: {
      id: "demo_live_loc_pickup",
      rideBookingId: "demo_booking_active_pickup",
      driverProfileId: mainDriver.id,
      latitude: 19.0942,
      longitude: 72.8712,
      heading: 82,
      speedKmh: 24,
      accuracyMeters: 12,
      driverConsentGranted: true,
      trackingActive: true,
      estimatedEtaMinutes: 4,
      lastPingAt: now,
    },
    update: {
      driverProfileId: mainDriver.id,
      latitude: 19.0942,
      longitude: 72.8712,
      heading: 82,
      speedKmh: 24,
      accuracyMeters: 12,
      driverConsentGranted: true,
      trackingActive: true,
      estimatedEtaMinutes: 4,
      lastPingAt: now,
      stoppedAt: null,
    },
  });

  // 8. Scenario C — Completed Shared Ride #1 (yesterday, BOM T1, passenger@example.com + driver@example.com).
  const comp1Time = new Date(now.getTime() - DAY_MS);
  const comp1Date = formatDateYmd(comp1Time);

  await upsertDemoTrip({
    id: "demo_trip_pax_completed",
    passengerProfileId: mainPassenger.id,
    status: "COMPLETED",
    terminalCode: "T1",
    flightNumber: "6E 214",
    arrivalDate: comp1Date,
    flightStatus: "LANDED",
    scheduledArrivalAt: new Date(comp1Time.getTime() - HOUR_MS),
    estimatedArrivalAt: new Date(comp1Time.getTime() - HOUR_MS),
    destinationPlaceId: "demo:andheri-lokhandwala",
    destinationAddress: "Lokhandwala Complex, Andheri West, Mumbai",
    destinationLatitude: 19.1364,
    destinationLongitude: 72.8296,
    routeDistanceMeters: 9800,
    routeDurationSeconds: 1800,
    routeSummary: "WEH → Andheri West",
    pickupWindowStart: new Date(comp1Time.getTime() - 30 * MIN_MS),
    pickupWindowEnd: new Date(comp1Time.getTime() + 15 * MIN_MS),
  });

  await upsertDemoTrip({
    id: "demo_trip_copax2_completed",
    passengerProfileId: copax2.id,
    status: "COMPLETED",
    terminalCode: "T1",
    flightNumber: "6E 214",
    arrivalDate: comp1Date,
    flightStatus: "LANDED",
    scheduledArrivalAt: new Date(comp1Time.getTime() - HOUR_MS),
    estimatedArrivalAt: new Date(comp1Time.getTime() - HOUR_MS),
    destinationPlaceId: "demo:goregaon-west",
    destinationAddress: "Goregaon West, Mumbai",
    destinationLatitude: 19.1663,
    destinationLongitude: 72.8526,
    routeDistanceMeters: 13500,
    routeDurationSeconds: 2280,
    routeSummary: "WEH → Goregaon West",
    pickupWindowStart: new Date(comp1Time.getTime() - 30 * MIN_MS),
    pickupWindowEnd: new Date(comp1Time.getTime() + 15 * MIN_MS),
  });

  const comp1Fare1 = buildFareBreakdown({
    baseAndPickupSharePaise: 25500,
    sharedSegmentsPaise: 30250,
    exclusiveDetourPaise: 10000,
    tollSharePaise: 2250,
    totalFarePaise: 68000,
    soloFarePaise: 115000,
    sharedLabel: "BOM T1 → Andheri WEH Shared Leg",
    sharedDistanceMeters: 7400,
    sharedDurationSeconds: 1320,
    exclusiveLabel: "Lokhandwala Drop-off",
    exclusiveDistanceMeters: 2400,
    exclusiveDurationSeconds: 480,
  });
  const comp1Fare2 = buildFareBreakdown({
    baseAndPickupSharePaise: 25500,
    sharedSegmentsPaise: 30250,
    exclusiveDetourPaise: 22000,
    tollSharePaise: 2250,
    totalFarePaise: 80000,
    soloFarePaise: 132000,
    sharedLabel: "BOM T1 → Andheri WEH Shared Leg",
    sharedDistanceMeters: 7400,
    sharedDurationSeconds: 1320,
    exclusiveLabel: "Goregaon West Extension",
    exclusiveDistanceMeters: 6100,
    exclusiveDurationSeconds: 960,
  });

  await prisma.rideBooking.upsert({
    where: { id: "demo_booking_completed_1" },
    create: {
      id: "demo_booking_completed_1",
      status: "COMPLETED",
      departureMode: "DEPART_IMMEDIATELY",
      airportCode: "BOM",
      pickupTerminal: "T1",
      crossTerminal: false,
      vehicleCategory: "SUV",
      quoteVersion: 1,
      plannedPickupAt: comp1Time,
      waitDeadlineAt: new Date(comp1Time.getTime() + 15 * MIN_MS),
      reservationExpiresAt: new Date(comp1Time.getTime() + 30 * MIN_MS),
      totalSeatsUsed: 2,
      maxSeats: 4,
      totalLuggageUnits: 2,
      maxLuggageUnits: 6,
      totalDistanceMeters: 15900,
      totalDurationSeconds: 2760,
      quotedGroupFarePaise: 148000,
      baseFarePaise: 36000,
      pickupChargePaise: 15000,
      tollPaise: 4500,
      distanceChargePaise: 69500,
      timeChargePaise: 23000,
      platformCommissionBps: 1800,
      platformCommissionPaise: 26640,
      driverPayoutPaise: 121360,
      assignedDriverProfileId: mainDriver.id,
    },
    update: {
      status: "COMPLETED",
      assignedDriverProfileId: mainDriver.id,
    },
  });

  await prisma.rideBookingMember.upsert({
    where: { id: "demo_member_comp1_1" },
    create: {
      id: "demo_member_comp1_1",
      rideBookingId: "demo_booking_completed_1",
      tripRequestId: "demo_trip_pax_completed",
      passengerProfileId: mainPassenger.id,
      status: "ACCEPTED",
      dropOffOrder: 1,
      generalArea: "Andheri West, Mumbai",
      estimatedWaitingMinutes: 10,
      additionalTravelMinutes: 7,
      baseAndPickupSharePaise: comp1Fare1.baseAndPickupSharePaise,
      sharedSegmentsPaise: comp1Fare1.sharedSegmentsPaise,
      exclusiveDetourPaise: comp1Fare1.exclusiveDetourPaise,
      tollSharePaise: comp1Fare1.tollSharePaise,
      totalFarePaise: comp1Fare1.totalFarePaise,
      soloFarePaise: comp1Fare1.soloFarePaise,
      savingsPaise: comp1Fare1.savingsPaise,
      savingsPercent: comp1Fare1.savingsPercent,
      fareBreakdownJson: comp1Fare1 as unknown as Prisma.InputJsonValue,
      acceptedQuoteVersion: 1,
      quoteLockedAt: new Date(comp1Time.getTime() - 25 * MIN_MS),
      boardingOtpCode: "3104",
      boardedAt: new Date(comp1Time.getTime() + 4 * MIN_MS),
      droppedOffAt: new Date(comp1Time.getTime() + 34 * MIN_MS),
      preferredPaymentMethod: "UPI",
      paymentStatus: "PAID_UPI",
      paymentDueAt: new Date(comp1Time.getTime() + 34 * MIN_MS),
      paidAt: new Date(comp1Time.getTime() + 36 * MIN_MS),
    },
    update: {
      status: "ACCEPTED",
      preferredPaymentMethod: "UPI",
      paymentStatus: "PAID_UPI",
      paymentDueAt: new Date(comp1Time.getTime() + 34 * MIN_MS),
      paidAt: new Date(comp1Time.getTime() + 36 * MIN_MS),
    },
  });

  await prisma.rideBookingMember.upsert({
    where: { id: "demo_member_comp1_2" },
    create: {
      id: "demo_member_comp1_2",
      rideBookingId: "demo_booking_completed_1",
      tripRequestId: "demo_trip_copax2_completed",
      passengerProfileId: copax2.id,
      status: "ACCEPTED",
      dropOffOrder: 2,
      generalArea: "Goregaon West, Mumbai",
      estimatedWaitingMinutes: 10,
      additionalTravelMinutes: 12,
      baseAndPickupSharePaise: comp1Fare2.baseAndPickupSharePaise,
      sharedSegmentsPaise: comp1Fare2.sharedSegmentsPaise,
      exclusiveDetourPaise: comp1Fare2.exclusiveDetourPaise,
      tollSharePaise: comp1Fare2.tollSharePaise,
      totalFarePaise: comp1Fare2.totalFarePaise,
      soloFarePaise: comp1Fare2.soloFarePaise,
      savingsPaise: comp1Fare2.savingsPaise,
      savingsPercent: comp1Fare2.savingsPercent,
      fareBreakdownJson: comp1Fare2 as unknown as Prisma.InputJsonValue,
      acceptedQuoteVersion: 1,
      quoteLockedAt: new Date(comp1Time.getTime() - 25 * MIN_MS),
      boardingOtpCode: "6298",
      boardedAt: new Date(comp1Time.getTime() + 5 * MIN_MS),
      droppedOffAt: new Date(comp1Time.getTime() + 50 * MIN_MS),
      preferredPaymentMethod: "CASH",
      paymentStatus: "PAID_CASH",
      paymentDueAt: new Date(comp1Time.getTime() + 50 * MIN_MS),
      paidAt: new Date(comp1Time.getTime() + 52 * MIN_MS),
      cashMarkedPaidByPassengerAt: new Date(comp1Time.getTime() + 51 * MIN_MS),
      cashMarkedPaidByUserId: copax2User.id,
      cashConfirmedByDriverAt: new Date(comp1Time.getTime() + 52 * MIN_MS),
      cashConfirmedByUserId: driverUser.id,
      cashReceiptNumber: "AP-CASH-DEMO-001",
    },
    update: {
      status: "ACCEPTED",
      preferredPaymentMethod: "CASH",
      paymentStatus: "PAID_CASH",
      paymentDueAt: new Date(comp1Time.getTime() + 50 * MIN_MS),
      paidAt: new Date(comp1Time.getTime() + 52 * MIN_MS),
      cashMarkedPaidByPassengerAt: new Date(comp1Time.getTime() + 51 * MIN_MS),
      cashMarkedPaidByUserId: copax2User.id,
      cashConfirmedByDriverAt: new Date(comp1Time.getTime() + 52 * MIN_MS),
      cashConfirmedByUserId: driverUser.id,
      cashReceiptNumber: "AP-CASH-DEMO-001",
    },
  });

  await prisma.driverAssignment.upsert({
    where: { id: "demo_assign_drv_completed_1" },
    create: {
      id: "demo_assign_drv_completed_1",
      rideBookingId: "demo_booking_completed_1",
      driverProfileId: mainDriver.id,
      status: "COMPLETED",
      estimatedPickupEtaMinutes: 5,
      dispatchScore: 95.1,
      guaranteedPayoutPaise: 121360,
      payoutStatus: "SETTLED",
      offerExpiresAt: new Date(comp1Time.getTime() - 10 * MIN_MS),
      acceptedAt: new Date(comp1Time.getTime() - 15 * MIN_MS),
      completedAt: new Date(comp1Time.getTime() + 50 * MIN_MS),
    },
    update: { status: "COMPLETED", payoutStatus: "SETTLED" },
  });

  await prisma.passengerPayment.upsert({
    where: { id: "demo_pay_comp1_1" },
    create: {
      id: "demo_pay_comp1_1",
      rideBookingId: "demo_booking_completed_1",
      bookingMemberId: "demo_member_comp1_1",
      passengerProfileId: mainPassenger.id,
      quoteVersion: 1,
      providerMode: "mock",
      status: "CAPTURED",
      amountPaise: 68000,
      platformCommissionPaise: 12240,
      driverPayoutSharePaise: 55760,
      razorpayOrderId: "order_demo_comp1_01",
      razorpayPaymentId: "pay_demo_comp1_01",
      paymentMethod: "upi",
      paymentMethodHint: "pa***@okaxis",
      receiptNumber: "AERO-DEMO-COMP1-01",
      receiptSnapshotJson: buildReceiptSnapshot({
        receiptNumber: "AERO-DEMO-COMP1-01",
        issuedAt: comp1Time,
        paymentId: "demo_pay_comp1_1",
        rideBookingId: "demo_booking_completed_1",
        razorpayOrderId: "order_demo_comp1_01",
        razorpayPaymentId: "pay_demo_comp1_01",
        paymentMethod: "upi",
        pickupTerminal: "T1",
        vehicleLabel: "Premium SUV",
        fare: comp1Fare1,
        platformCommissionPaise: 12240,
        driverPayoutSharePaise: 55760,
      }) as unknown as Prisma.InputJsonValue,
      expiresAt: comp1Time,
      capturedAt: new Date(comp1Time.getTime() - 20 * MIN_MS),
    },
    update: { status: "CAPTURED" },
  });

  // Remove any legacy card payment row for copax2 on demo_booking_completed_1 since it is now PAID_CASH.
  await prisma.passengerPayment.deleteMany({
    where: { id: "demo_pay_comp1_2" },
  });

  await prisma.driverSettlement.upsert({
    where: { id: "demo_settle_comp1" },
    create: {
      id: "demo_settle_comp1",
      driverAssignmentId: "demo_assign_drv_completed_1",
      rideBookingId: "demo_booking_completed_1",
      driverProfileId: mainDriver.id,
      providerMode: "mock",
      status: "SETTLED",
      grossBookingFarePaise: 148000,
      platformCommissionPaise: 26640,
      driverPayoutPaise: 121360,
      upiCollectedByPlatformPaise: 68000,
      cashCollectedByDriverPaise: 80000,
      commissionOwedByDriverPaise: 14400,
      netDriverPayablePaise: 41360,
      razorpayTransferId: "trf_demo_comp1_01",
      settledAt: new Date(comp1Time.getTime() + 4 * HOUR_MS),
    },
    update: {
      status: "SETTLED",
      upiCollectedByPlatformPaise: 68000,
      cashCollectedByDriverPaise: 80000,
      commissionOwedByDriverPaise: 14400,
      netDriverPayablePaise: 41360,
    },
  });

  await prisma.rideFeedback.upsert({
    where: {
      rideBookingId_raterUserId_targetUserId: {
        rideBookingId: "demo_booking_completed_1",
        raterUserId: passengerUser.id,
        targetUserId: driverUser.id,
      },
    },
    create: {
      id: "demo_feedback_comp1",
      rideBookingId: "demo_booking_completed_1",
      raterUserId: passengerUser.id,
      targetUserId: driverUser.id,
      rating: 5,
      safetyCategory: "NONE",
      comment: "Smooth pickup at T1 and punctual drop-off.",
    },
    update: { rating: 5, safetyCategory: "NONE" },
  });

  // 9. Scenario D — Incoming OFFERED ride assignment for driver@example.com (BOM T2, Lower Parel & Worli).
  const offerArr = new Date(now.getTime() + 30 * MIN_MS);
  const offerDate = formatDateYmd(offerArr);

  await upsertDemoTrip({
    id: "demo_trip_copax1_offered",
    passengerProfileId: copax1.id,
    status: "MATCHED",
    terminalCode: "T2",
    flightNumber: "AI 102",
    arrivalDate: offerDate,
    flightStatus: "LANDED",
    scheduledArrivalAt: new Date(now.getTime() - 10 * MIN_MS),
    estimatedArrivalAt: new Date(now.getTime() - 10 * MIN_MS),
    destinationPlaceId: "demo:lower-parel",
    destinationAddress: "Lower Parel, Mumbai",
    destinationLatitude: 18.9977,
    destinationLongitude: 72.83,
    routeDistanceMeters: 16200,
    routeDurationSeconds: 2640,
    routeSummary: "Bandra-Worli Sea Link → Lower Parel",
    pickupWindowStart: new Date(now.getTime() + 10 * MIN_MS),
    pickupWindowEnd: new Date(now.getTime() + 50 * MIN_MS),
  });

  await upsertDemoTrip({
    id: "demo_trip_copax2_offered",
    passengerProfileId: copax2.id,
    status: "MATCHED",
    terminalCode: "T2",
    flightNumber: "AI 102",
    arrivalDate: offerDate,
    flightStatus: "LANDED",
    scheduledArrivalAt: new Date(now.getTime() - 10 * MIN_MS),
    estimatedArrivalAt: new Date(now.getTime() - 10 * MIN_MS),
    destinationPlaceId: "demo:worli-sea-face",
    destinationAddress: "Worli Sea Face, Mumbai",
    destinationLatitude: 19.0096,
    destinationLongitude: 72.8156,
    routeDistanceMeters: 18100,
    routeDurationSeconds: 2940,
    routeSummary: "Bandra-Worli Sea Link → Worli",
    pickupWindowStart: new Date(now.getTime() + 10 * MIN_MS),
    pickupWindowEnd: new Date(now.getTime() + 50 * MIN_MS),
  });

  const offerFare1 = buildFareBreakdown({
    baseAndPickupSharePaise: 25500,
    sharedSegmentsPaise: 37000,
    exclusiveDetourPaise: 11000,
    tollSharePaise: 4500,
    totalFarePaise: 78000,
    soloFarePaise: 135000,
    sharedLabel: "BOM T2 → Bandra-Worli Sea Link",
    sharedDistanceMeters: 12800,
    sharedDurationSeconds: 2100,
    exclusiveLabel: "Lower Parel Drop-off",
    exclusiveDistanceMeters: 3400,
    exclusiveDurationSeconds: 540,
  });
  const offerFare2 = buildFareBreakdown({
    baseAndPickupSharePaise: 25500,
    sharedSegmentsPaise: 37000,
    exclusiveDetourPaise: 19000,
    tollSharePaise: 4500,
    totalFarePaise: 86000,
    soloFarePaise: 148000,
    sharedLabel: "BOM T2 → Bandra-Worli Sea Link",
    sharedDistanceMeters: 12800,
    sharedDurationSeconds: 2100,
    exclusiveLabel: "Worli Sea Face Extension",
    exclusiveDistanceMeters: 5300,
    exclusiveDurationSeconds: 840,
  });

  await prisma.rideBooking.upsert({
    where: { id: "demo_booking_offered_to_driver" },
    create: {
      id: "demo_booking_offered_to_driver",
      status: "CONFIRMED",
      departureMode: "DEPART_IMMEDIATELY",
      airportCode: "BOM",
      pickupTerminal: "T2",
      crossTerminal: false,
      vehicleCategory: "SUV",
      quoteVersion: 1,
      plannedPickupAt: offerArr,
      waitDeadlineAt: new Date(now.getTime() + 45 * MIN_MS),
      reservationExpiresAt: new Date(now.getTime() + 4 * HOUR_MS),
      totalSeatsUsed: 2,
      maxSeats: 4,
      totalLuggageUnits: 2,
      maxLuggageUnits: 6,
      totalDistanceMeters: 19500,
      totalDurationSeconds: 3200,
      quotedGroupFarePaise: 164000,
      baseFarePaise: 36000,
      pickupChargePaise: 15000,
      tollPaise: 9000,
      distanceChargePaise: 78000,
      timeChargePaise: 26000,
      platformCommissionBps: 1800,
      platformCommissionPaise: 29520,
      driverPayoutPaise: 134480,
      assignedDriverProfileId: null,
    },
    update: {
      status: "CONFIRMED",
      plannedPickupAt: offerArr,
      waitDeadlineAt: new Date(now.getTime() + 45 * MIN_MS),
      reservationExpiresAt: new Date(now.getTime() + 4 * HOUR_MS),
      assignedDriverProfileId: null,
      cancellationReason: null,
    },
  });

  await prisma.rideBookingMember.upsert({
    where: { id: "demo_member_offer_1" },
    create: {
      id: "demo_member_offer_1",
      rideBookingId: "demo_booking_offered_to_driver",
      tripRequestId: "demo_trip_copax1_offered",
      passengerProfileId: copax1.id,
      status: "ACCEPTED",
      dropOffOrder: 1,
      generalArea: "Lower Parel, Mumbai",
      estimatedWaitingMinutes: 12,
      additionalTravelMinutes: 8,
      baseAndPickupSharePaise: offerFare1.baseAndPickupSharePaise,
      sharedSegmentsPaise: offerFare1.sharedSegmentsPaise,
      exclusiveDetourPaise: offerFare1.exclusiveDetourPaise,
      tollSharePaise: offerFare1.tollSharePaise,
      totalFarePaise: offerFare1.totalFarePaise,
      soloFarePaise: offerFare1.soloFarePaise,
      savingsPaise: offerFare1.savingsPaise,
      savingsPercent: offerFare1.savingsPercent,
      fareBreakdownJson: offerFare1 as unknown as Prisma.InputJsonValue,
      acceptedQuoteVersion: 1,
      quoteLockedAt: now,
      boardingOtpCode: "5192",
    },
    update: {
      status: "ACCEPTED",
      boardingOtpCode: "5192",
      boardedAt: null,
      droppedOffAt: null,
    },
  });

  await prisma.rideBookingMember.upsert({
    where: { id: "demo_member_offer_2" },
    create: {
      id: "demo_member_offer_2",
      rideBookingId: "demo_booking_offered_to_driver",
      tripRequestId: "demo_trip_copax2_offered",
      passengerProfileId: copax2.id,
      status: "ACCEPTED",
      dropOffOrder: 2,
      generalArea: "Worli, Mumbai",
      estimatedWaitingMinutes: 12,
      additionalTravelMinutes: 11,
      baseAndPickupSharePaise: offerFare2.baseAndPickupSharePaise,
      sharedSegmentsPaise: offerFare2.sharedSegmentsPaise,
      exclusiveDetourPaise: offerFare2.exclusiveDetourPaise,
      tollSharePaise: offerFare2.tollSharePaise,
      totalFarePaise: offerFare2.totalFarePaise,
      soloFarePaise: offerFare2.soloFarePaise,
      savingsPaise: offerFare2.savingsPaise,
      savingsPercent: offerFare2.savingsPercent,
      fareBreakdownJson: offerFare2 as unknown as Prisma.InputJsonValue,
      acceptedQuoteVersion: 1,
      quoteLockedAt: now,
      boardingOtpCode: "8407",
    },
    update: {
      status: "ACCEPTED",
      boardingOtpCode: "8407",
      boardedAt: null,
      droppedOffAt: null,
    },
  });

  await prisma.passengerPayment.upsert({
    where: { id: "demo_pay_offer_1" },
    create: {
      id: "demo_pay_offer_1",
      rideBookingId: "demo_booking_offered_to_driver",
      bookingMemberId: "demo_member_offer_1",
      passengerProfileId: copax1.id,
      quoteVersion: 1,
      providerMode: "mock",
      status: "CAPTURED",
      amountPaise: 78000,
      platformCommissionPaise: 14040,
      driverPayoutSharePaise: 63960,
      razorpayOrderId: "order_demo_offer_01",
      razorpayPaymentId: "pay_demo_offer_01",
      paymentMethod: "upi",
      paymentMethodHint: "pr***@okhdfcbank",
      receiptNumber: "AERO-DEMO-OFFER-01",
      receiptSnapshotJson: buildReceiptSnapshot({
        receiptNumber: "AERO-DEMO-OFFER-01",
        issuedAt: now,
        paymentId: "demo_pay_offer_1",
        rideBookingId: "demo_booking_offered_to_driver",
        razorpayOrderId: "order_demo_offer_01",
        razorpayPaymentId: "pay_demo_offer_01",
        paymentMethod: "upi",
        pickupTerminal: "T2",
        vehicleLabel: "Premium SUV",
        fare: offerFare1,
        platformCommissionPaise: 14040,
        driverPayoutSharePaise: 63960,
      }) as unknown as Prisma.InputJsonValue,
      expiresAt: new Date(now.getTime() + 4 * HOUR_MS),
      capturedAt: now,
    },
    update: { status: "CAPTURED" },
  });

  await prisma.passengerPayment.upsert({
    where: { id: "demo_pay_offer_2" },
    create: {
      id: "demo_pay_offer_2",
      rideBookingId: "demo_booking_offered_to_driver",
      bookingMemberId: "demo_member_offer_2",
      passengerProfileId: copax2.id,
      quoteVersion: 1,
      providerMode: "mock",
      status: "CAPTURED",
      amountPaise: 86000,
      platformCommissionPaise: 15480,
      driverPayoutSharePaise: 70520,
      razorpayOrderId: "order_demo_offer_02",
      razorpayPaymentId: "pay_demo_offer_02",
      paymentMethod: "netbanking",
      paymentMethodHint: "HDFC",
      receiptNumber: "AERO-DEMO-OFFER-02",
      receiptSnapshotJson: buildReceiptSnapshot({
        receiptNumber: "AERO-DEMO-OFFER-02",
        issuedAt: now,
        paymentId: "demo_pay_offer_2",
        rideBookingId: "demo_booking_offered_to_driver",
        razorpayOrderId: "order_demo_offer_02",
        razorpayPaymentId: "pay_demo_offer_02",
        paymentMethod: "netbanking",
        pickupTerminal: "T2",
        vehicleLabel: "Premium SUV",
        fare: offerFare2,
        platformCommissionPaise: 15480,
        driverPayoutSharePaise: 70520,
      }) as unknown as Prisma.InputJsonValue,
      expiresAt: new Date(now.getTime() + 4 * HOUR_MS),
      capturedAt: now,
    },
    update: { status: "CAPTURED" },
  });

  await prisma.driverAssignment.upsert({
    where: { id: "demo_assign_offered" },
    create: {
      id: "demo_assign_offered",
      rideBookingId: "demo_booking_offered_to_driver",
      driverProfileId: demoDriver2.id,
      status: "OFFERED",
      estimatedPickupEtaMinutes: 4,
      dispatchScore: 94.5,
      guaranteedPayoutPaise: 134480,
      payoutStatus: "PENDING",
      offerExpiresAt: new Date(now.getTime() + 4 * HOUR_MS),
    },
    update: {
      driverProfileId: demoDriver2.id,
      status: "OFFERED",
      estimatedPickupEtaMinutes: 4,
      dispatchScore: 94.5,
      guaranteedPayoutPaise: 134480,
      payoutStatus: "PENDING",
      offerExpiresAt: new Date(now.getTime() + 4 * HOUR_MS),
      acceptedAt: null,
      completedAt: null,
      cancellationReason: null,
    },
  });

  // 10. Scenario E — Completed Shared Ride #2 (2 days ago, BOM T2, BKC & Chembur, DEFERRED settlement).
  const comp2Time = new Date(now.getTime() - 2 * DAY_MS);
  const comp2Date = formatDateYmd(comp2Time);

  await upsertDemoTrip({
    id: "demo_trip_copax1_comp2",
    passengerProfileId: copax1.id,
    status: "COMPLETED",
    terminalCode: "T2",
    flightNumber: "EK 504",
    arrivalDate: comp2Date,
    flightStatus: "LANDED",
    scheduledArrivalAt: new Date(comp2Time.getTime() - HOUR_MS),
    estimatedArrivalAt: new Date(comp2Time.getTime() - HOUR_MS),
    destinationPlaceId: "demo:bkc-bandra-east",
    destinationAddress: "Bandra Kurla Complex (BKC), Bandra East, Mumbai",
    destinationLatitude: 19.0653,
    destinationLongitude: 72.8687,
    routeDistanceMeters: 8500,
    routeDurationSeconds: 1500,
    routeSummary: "Santacruz-Chembur Link Rd → BKC",
    pickupWindowStart: new Date(comp2Time.getTime() - 30 * MIN_MS),
    pickupWindowEnd: new Date(comp2Time.getTime() + 15 * MIN_MS),
  });

  await upsertDemoTrip({
    id: "demo_trip_copax2_comp2",
    passengerProfileId: copax2.id,
    status: "COMPLETED",
    terminalCode: "T2",
    flightNumber: "EK 504",
    arrivalDate: comp2Date,
    flightStatus: "LANDED",
    scheduledArrivalAt: new Date(comp2Time.getTime() - HOUR_MS),
    estimatedArrivalAt: new Date(comp2Time.getTime() - HOUR_MS),
    destinationPlaceId: "demo:chembur",
    destinationAddress: "Chembur, Mumbai",
    destinationLatitude: 19.0522,
    destinationLongitude: 72.9005,
    routeDistanceMeters: 12100,
    routeDurationSeconds: 2100,
    routeSummary: "SCLR → Chembur",
    pickupWindowStart: new Date(comp2Time.getTime() - 30 * MIN_MS),
    pickupWindowEnd: new Date(comp2Time.getTime() + 15 * MIN_MS),
  });

  const comp2Fare1 = buildFareBreakdown({
    baseAndPickupSharePaise: 25500,
    sharedSegmentsPaise: 27250,
    exclusiveDetourPaise: 9000,
    tollSharePaise: 2250,
    totalFarePaise: 64000,
    soloFarePaise: 108000,
    sharedLabel: "BOM T2 → SCLR Shared Corridor",
    sharedDistanceMeters: 6400,
    sharedDurationSeconds: 1140,
    exclusiveLabel: "BKC Drop-off",
    exclusiveDistanceMeters: 2100,
    exclusiveDurationSeconds: 360,
  });
  const comp2Fare2 = buildFareBreakdown({
    baseAndPickupSharePaise: 25500,
    sharedSegmentsPaise: 27250,
    exclusiveDetourPaise: 17000,
    tollSharePaise: 2250,
    totalFarePaise: 72000,
    soloFarePaise: 124000,
    sharedLabel: "BOM T2 → SCLR Shared Corridor",
    sharedDistanceMeters: 6400,
    sharedDurationSeconds: 1140,
    exclusiveLabel: "Chembur Extension",
    exclusiveDistanceMeters: 5700,
    exclusiveDurationSeconds: 960,
  });

  await prisma.rideBooking.upsert({
    where: { id: "demo_booking_completed_2" },
    create: {
      id: "demo_booking_completed_2",
      status: "COMPLETED",
      departureMode: "DEPART_IMMEDIATELY",
      airportCode: "BOM",
      pickupTerminal: "T2",
      crossTerminal: false,
      vehicleCategory: "SUV",
      quoteVersion: 1,
      plannedPickupAt: comp2Time,
      waitDeadlineAt: new Date(comp2Time.getTime() + 15 * MIN_MS),
      reservationExpiresAt: new Date(comp2Time.getTime() + 30 * MIN_MS),
      totalSeatsUsed: 2,
      maxSeats: 4,
      totalLuggageUnits: 2,
      maxLuggageUnits: 6,
      totalDistanceMeters: 14200,
      totalDurationSeconds: 2460,
      quotedGroupFarePaise: 136000,
      baseFarePaise: 36000,
      pickupChargePaise: 15000,
      tollPaise: 4500,
      distanceChargePaise: 60500,
      timeChargePaise: 20000,
      platformCommissionBps: 1800,
      platformCommissionPaise: 24480,
      driverPayoutPaise: 111520,
      assignedDriverProfileId: mainDriver.id,
    },
    update: { status: "COMPLETED", assignedDriverProfileId: mainDriver.id },
  });

  await prisma.rideBookingMember.upsert({
    where: { id: "demo_member_comp2_1" },
    create: {
      id: "demo_member_comp2_1",
      rideBookingId: "demo_booking_completed_2",
      tripRequestId: "demo_trip_copax1_comp2",
      passengerProfileId: copax1.id,
      status: "ACCEPTED",
      dropOffOrder: 1,
      generalArea: "BKC, Mumbai",
      estimatedWaitingMinutes: 14,
      additionalTravelMinutes: 6,
      baseAndPickupSharePaise: comp2Fare1.baseAndPickupSharePaise,
      sharedSegmentsPaise: comp2Fare1.sharedSegmentsPaise,
      exclusiveDetourPaise: comp2Fare1.exclusiveDetourPaise,
      tollSharePaise: comp2Fare1.tollSharePaise,
      totalFarePaise: comp2Fare1.totalFarePaise,
      soloFarePaise: comp2Fare1.soloFarePaise,
      savingsPaise: comp2Fare1.savingsPaise,
      savingsPercent: comp2Fare1.savingsPercent,
      fareBreakdownJson: comp2Fare1 as unknown as Prisma.InputJsonValue,
      acceptedQuoteVersion: 1,
      quoteLockedAt: new Date(comp2Time.getTime() - 20 * MIN_MS),
      boardingOtpCode: "2041",
      boardedAt: new Date(comp2Time.getTime() + 4 * MIN_MS),
      droppedOffAt: new Date(comp2Time.getTime() + 31 * MIN_MS),
    },
    update: { status: "ACCEPTED" },
  });

  await prisma.rideBookingMember.upsert({
    where: { id: "demo_member_comp2_2" },
    create: {
      id: "demo_member_comp2_2",
      rideBookingId: "demo_booking_completed_2",
      tripRequestId: "demo_trip_copax2_comp2",
      passengerProfileId: copax2.id,
      status: "ACCEPTED",
      dropOffOrder: 2,
      generalArea: "Chembur, Mumbai",
      estimatedWaitingMinutes: 14,
      additionalTravelMinutes: 9,
      baseAndPickupSharePaise: comp2Fare2.baseAndPickupSharePaise,
      sharedSegmentsPaise: comp2Fare2.sharedSegmentsPaise,
      exclusiveDetourPaise: comp2Fare2.exclusiveDetourPaise,
      tollSharePaise: comp2Fare2.tollSharePaise,
      totalFarePaise: comp2Fare2.totalFarePaise,
      soloFarePaise: comp2Fare2.soloFarePaise,
      savingsPaise: comp2Fare2.savingsPaise,
      savingsPercent: comp2Fare2.savingsPercent,
      fareBreakdownJson: comp2Fare2 as unknown as Prisma.InputJsonValue,
      acceptedQuoteVersion: 1,
      quoteLockedAt: new Date(comp2Time.getTime() - 20 * MIN_MS),
      boardingOtpCode: "9165",
      boardedAt: new Date(comp2Time.getTime() + 5 * MIN_MS),
      droppedOffAt: new Date(comp2Time.getTime() + 46 * MIN_MS),
    },
    update: { status: "ACCEPTED" },
  });

  await prisma.driverAssignment.upsert({
    where: { id: "demo_assign_drv_completed_2" },
    create: {
      id: "demo_assign_drv_completed_2",
      rideBookingId: "demo_booking_completed_2",
      driverProfileId: mainDriver.id,
      status: "COMPLETED",
      estimatedPickupEtaMinutes: 7,
      dispatchScore: 91.4,
      guaranteedPayoutPaise: 111520,
      payoutStatus: "SCHEDULED",
      offerExpiresAt: new Date(comp2Time.getTime() - 10 * MIN_MS),
      acceptedAt: new Date(comp2Time.getTime() - 15 * MIN_MS),
      completedAt: new Date(comp2Time.getTime() + 46 * MIN_MS),
    },
    update: { status: "COMPLETED", payoutStatus: "SCHEDULED" },
  });

  await prisma.passengerPayment.upsert({
    where: { id: "demo_pay_comp2_1" },
    create: {
      id: "demo_pay_comp2_1",
      rideBookingId: "demo_booking_completed_2",
      bookingMemberId: "demo_member_comp2_1",
      passengerProfileId: copax1.id,
      quoteVersion: 1,
      providerMode: "mock",
      status: "CAPTURED",
      amountPaise: 64000,
      platformCommissionPaise: 11520,
      driverPayoutSharePaise: 52480,
      razorpayOrderId: "order_demo_comp2_01",
      razorpayPaymentId: "pay_demo_comp2_01",
      paymentMethod: "upi",
      paymentMethodHint: "pr***@okhdfcbank",
      receiptNumber: "AERO-DEMO-COMP2-01",
      receiptSnapshotJson: buildReceiptSnapshot({
        receiptNumber: "AERO-DEMO-COMP2-01",
        issuedAt: comp2Time,
        paymentId: "demo_pay_comp2_1",
        rideBookingId: "demo_booking_completed_2",
        razorpayOrderId: "order_demo_comp2_01",
        razorpayPaymentId: "pay_demo_comp2_01",
        paymentMethod: "upi",
        pickupTerminal: "T2",
        vehicleLabel: "Premium SUV",
        fare: comp2Fare1,
        platformCommissionPaise: 11520,
        driverPayoutSharePaise: 52480,
      }) as unknown as Prisma.InputJsonValue,
      expiresAt: comp2Time,
      capturedAt: new Date(comp2Time.getTime() - 18 * MIN_MS),
    },
    update: { status: "CAPTURED" },
  });

  await prisma.passengerPayment.upsert({
    where: { id: "demo_pay_comp2_2" },
    create: {
      id: "demo_pay_comp2_2",
      rideBookingId: "demo_booking_completed_2",
      bookingMemberId: "demo_member_comp2_2",
      passengerProfileId: copax2.id,
      quoteVersion: 1,
      providerMode: "mock",
      status: "CAPTURED",
      amountPaise: 72000,
      platformCommissionPaise: 12960,
      driverPayoutSharePaise: 59040,
      razorpayOrderId: "order_demo_comp2_02",
      razorpayPaymentId: "pay_demo_comp2_02",
      paymentMethod: "upi",
      paymentMethodHint: "ro***@okicici",
      receiptNumber: "AERO-DEMO-COMP2-02",
      receiptSnapshotJson: buildReceiptSnapshot({
        receiptNumber: "AERO-DEMO-COMP2-02",
        issuedAt: comp2Time,
        paymentId: "demo_pay_comp2_2",
        rideBookingId: "demo_booking_completed_2",
        razorpayOrderId: "order_demo_comp2_02",
        razorpayPaymentId: "pay_demo_comp2_02",
        paymentMethod: "upi",
        pickupTerminal: "T2",
        vehicleLabel: "Premium SUV",
        fare: comp2Fare2,
        platformCommissionPaise: 12960,
        driverPayoutSharePaise: 59040,
      }) as unknown as Prisma.InputJsonValue,
      expiresAt: comp2Time,
      capturedAt: new Date(comp2Time.getTime() - 18 * MIN_MS),
    },
    update: { status: "CAPTURED" },
  });

  await prisma.driverSettlement.upsert({
    where: { id: "demo_settle_comp2" },
    create: {
      id: "demo_settle_comp2",
      driverAssignmentId: "demo_assign_drv_completed_2",
      rideBookingId: "demo_booking_completed_2",
      driverProfileId: mainDriver.id,
      providerMode: "mock",
      status: "DEFERRED",
      grossBookingFarePaise: 136000,
      platformCommissionPaise: 24480,
      driverPayoutPaise: 111520,
      deferralReason: "Demo settlement awaiting Razorpay Route linked-account approval",
    },
    update: { status: "DEFERRED" },
  });

  // 11. Admin Operations scenarios: dispute, SOS alert, safety complaint, audit logs, notifications.
  await prisma.paymentDispute.upsert({
    where: { id: "demo_dispute_open_1" },
    create: {
      id: "demo_dispute_open_1",
      paymentId: "demo_pay_comp2_2",
      rideBookingId: "demo_booking_completed_2",
      status: "OPEN",
      reason: "Demo dispute: passenger queried toll split calculation on BKC-Chembur corridor.",
      openedByUserId: copax2User.id,
    },
    update: { status: "OPEN" },
  });

  await prisma.safetySosAlert.upsert({
    where: { id: "demo_sos_open_1" },
    create: {
      id: "demo_sos_open_1",
      rideBookingId: "demo_booking_active_pickup",
      reporterUserId: passengerUser.id,
      reporterRole: "PASSENGER",
      latitude: 19.0974,
      longitude: 72.8745,
      notes: "Demo safety alert: passenger requested live operations check-in at BOM T2 pickup bay.",
      trustedContactShared: true,
      emergencyServicesAutoContacted: false,
      status: "OPEN",
    },
    update: { status: "OPEN", emergencyServicesAutoContacted: false },
  });

  await prisma.rideFeedback.upsert({
    where: {
      rideBookingId_raterUserId_targetUserId: {
        rideBookingId: "demo_booking_completed_2",
        raterUserId: copax2User.id,
        targetUserId: driverUser.id,
      },
    },
    create: {
      id: "demo_feedback_safety_1",
      rideBookingId: "demo_booking_completed_2",
      raterUserId: copax2User.id,
      targetUserId: driverUser.id,
      rating: 3,
      safetyCategory: "VEHICLE_CONDITION",
      comment: "Demo complaint: rear AC vent needed adjustment on airport transfer.",
    },
    update: { rating: 3, safetyCategory: "VEHICLE_CONDITION" },
  });

  await prisma.adminAuditLog.upsert({
    where: { id: "demo_audit_1" },
    create: {
      id: "demo_audit_1",
      adminUserId: adminUser.id,
      adminEmail: adminUser.email,
      action: "VERIFY_DRIVER",
      entityType: "DriverProfile",
      entityId: mainDriver.id,
      reason: "Demo seed approval of partner SUV driver.",
      metadataJson: { vehiclePlateNumber: mainDriver.vehiclePlateNumber, demo: true },
    },
    update: {},
  });

  await prisma.adminAuditLog.upsert({
    where: { id: "demo_audit_2" },
    create: {
      id: "demo_audit_2",
      adminUserId: adminUser.id,
      adminEmail: adminUser.email,
      action: "UPDATE_PRICING_RULE",
      entityType: "PricingRuleConfig",
      entityId: "SUV",
      reason: "Seeded default BOM operator pricing rule (18% platform commission).",
      metadataJson: { platformCommissionBps: 1800, demo: true },
    },
    update: {},
  });

  const notifications = [
    {
      dedupeKey: "demo-notif-pax-match",
      userId: passengerUser.id,
      rideBookingId: null,
      eventType: "MATCH_FOUND" as const,
      title: "Compatible co-passengers found",
      body: "2 verified travellers from BOM T2 match your Bandra West route (AI 665).",
    },
    {
      dedupeKey: "demo-notif-pax-pickup",
      userId: passengerUser.id,
      rideBookingId: "demo_booking_active_pickup",
      eventType: "DRIVER_ARRIVED" as const,
      title: "Cab approaching BOM T2 pickup bay",
      body: "SUV (MH02SB2002) is ~4 min away. Share boarding OTP 4821 upon pickup.",
    },
    {
      dedupeKey: "demo-notif-drv-offer",
      userId: driverUser.id,
      rideBookingId: "demo_booking_active_pickup",
      eventType: "RIDE_REQUEST" as const,
      title: "Active shared SUV pickup at BOM T2",
      body: "BOM T2 → Powai & Vikhroli West · 2 passengers · Guaranteed payout ₹918.40.",
    },
    {
      dedupeKey: "demo-notif-drv-pay",
      userId: driverUser.id,
      rideBookingId: "demo_booking_completed_1",
      eventType: "PAYMENT_VERIFIED" as const,
      title: "Payout settled (mock demo)",
      body: "₹1,213.60 settled for completed T1 → Andheri/Goregaon shared ride.",
    },
  ];
  for (const n of notifications) {
    await prisma.notificationLog.upsert({
      where: { dedupeKey: n.dedupeKey },
      create: {
        ...n,
        providerMode: "mock",
        deliveryStatus: "SKIPPED_MOCK",
      },
      update: {
        title: n.title,
        body: n.body,
      },
    });
  }

  // Scenario F — Current Booking in AWAITING_PAYMENT (passenger@example.com ready to pay ₹580.00).
  const payArr = new Date(now.getTime() + 65 * MIN_MS);
  const payDate = formatDateYmd(payArr);
  const payPickup = new Date(now.getTime() + 90 * MIN_MS);

  await upsertDemoTrip({
    id: "demo_trip_pax_pay_test",
    passengerProfileId: mainPassenger.id,
    status: "MATCHED",
    terminalCode: "T2",
    flightNumber: "6E 512",
    arrivalDate: payDate,
    flightStatus: "SCHEDULED",
    scheduledArrivalAt: payArr,
    estimatedArrivalAt: payArr,
    destinationPlaceId: "demo:bandra-west-pay",
    destinationAddress: "Carter Road, Bandra West, Mumbai",
    destinationLatitude: 19.0604,
    destinationLongitude: 72.8256,
    routeDistanceMeters: 10400,
    routeDurationSeconds: 1860,
    routeSummary: "Western Express Hwy → Bandra West",
    pickupWindowStart: payPickup,
    pickupWindowEnd: new Date(payPickup.getTime() + 45 * MIN_MS),
  });

  await upsertDemoTrip({
    id: "demo_trip_copax2_pay_test",
    passengerProfileId: copax2.id,
    status: "MATCHED",
    terminalCode: "T2",
    flightNumber: "6E 512",
    arrivalDate: payDate,
    flightStatus: "SCHEDULED",
    scheduledArrivalAt: payArr,
    estimatedArrivalAt: payArr,
    destinationPlaceId: "demo:worli-pay",
    destinationAddress: "Worli Naka, Mumbai",
    destinationLatitude: 19.0169,
    destinationLongitude: 72.8178,
    routeDistanceMeters: 14200,
    routeDurationSeconds: 2400,
    routeSummary: "Bandra-Worli Sea Link → Worli",
    pickupWindowStart: payPickup,
    pickupWindowEnd: new Date(payPickup.getTime() + 45 * MIN_MS),
  });

  const payFare1 = buildFareBreakdown({
    baseAndPickupSharePaise: 18000,
    sharedSegmentsPaise: 27750,
    exclusiveDetourPaise: 10000,
    tollSharePaise: 2250,
    totalFarePaise: 58000,
    soloFarePaise: 96000,
    sharedLabel: "BOM T2 → Bandra WEH Shared Leg",
    sharedDistanceMeters: 8200,
    sharedDurationSeconds: 1380,
    exclusiveLabel: "Carter Road Drop-off",
    exclusiveDistanceMeters: 2200,
    exclusiveDurationSeconds: 480,
  });
  const payFare2 = buildFareBreakdown({
    baseAndPickupSharePaise: 18000,
    sharedSegmentsPaise: 27750,
    exclusiveDetourPaise: 18000,
    tollSharePaise: 2250,
    totalFarePaise: 66000,
    soloFarePaise: 108000,
    sharedLabel: "BOM T2 → Bandra WEH Shared Leg",
    sharedDistanceMeters: 8200,
    sharedDurationSeconds: 1380,
    exclusiveLabel: "Worli Naka Extension",
    exclusiveDistanceMeters: 6000,
    exclusiveDurationSeconds: 1020,
  });

  await prisma.rideBooking.upsert({
    where: { id: "demo_booking_awaiting_payment" },
    create: {
      id: "demo_booking_awaiting_payment",
      status: "COMPLETED",
      departureMode: "DEPART_IMMEDIATELY",
      airportCode: "BOM",
      pickupTerminal: "T2",
      crossTerminal: false,
      vehicleCategory: "SEDAN",
      quoteVersion: 1,
      manifestVersion: 1,
      plannedPickupAt: new Date(now.getTime() - 35 * MIN_MS),
      waitDeadlineAt: new Date(now.getTime() + 4 * HOUR_MS),
      reservationExpiresAt: new Date(now.getTime() + 6 * HOUR_MS),
      totalSeatsUsed: 2,
      maxSeats: 3,
      totalLuggageUnits: 2,
      maxLuggageUnits: 4,
      totalDistanceMeters: 16400,
      totalDurationSeconds: 2880,
      quotedGroupFarePaise: 124000,
      baseFarePaise: 24000,
      pickupChargePaise: 12000,
      tollPaise: 4500,
      distanceChargePaise: 63500,
      timeChargePaise: 20000,
      platformCommissionBps: 1800,
      platformCommissionPaise: 22320,
      driverPayoutPaise: 101680,
      assignedDriverProfileId: mainDriver.id,
    },
    update: {
      status: "COMPLETED",
      departureMode: "DEPART_IMMEDIATELY",
      quoteVersion: 1,
      manifestVersion: 1,
      plannedPickupAt: new Date(now.getTime() - 35 * MIN_MS),
      waitDeadlineAt: new Date(now.getTime() + 4 * HOUR_MS),
      reservationExpiresAt: new Date(now.getTime() + 6 * HOUR_MS),
      quotedGroupFarePaise: 124000,
      platformCommissionPaise: 22320,
      driverPayoutPaise: 101680,
      assignedDriverProfileId: mainDriver.id,
      cancellationReason: null,
    },
  });

  await prisma.driverAssignment.upsert({
    where: { id: "demo_assign_postride_due" },
    create: {
      id: "demo_assign_postride_due",
      rideBookingId: "demo_booking_awaiting_payment",
      driverProfileId: mainDriver.id,
      status: "COMPLETED",
      estimatedPickupEtaMinutes: 4,
      dispatchScore: 93.2,
      guaranteedPayoutPaise: 101680,
      payoutStatus: "SCHEDULED",
      offerExpiresAt: new Date(now.getTime() + 4 * HOUR_MS),
      acceptedAt: new Date(now.getTime() - 30 * MIN_MS),
      completedAt: new Date(now.getTime() - 4 * MIN_MS),
    },
    update: {
      driverProfileId: mainDriver.id,
      status: "COMPLETED",
      payoutStatus: "SCHEDULED",
      completedAt: new Date(now.getTime() - 4 * MIN_MS),
      cancellationReason: null,
    },
  });

  await prisma.rideBookingMember.upsert({
    where: { id: "demo_member_pay_1" },
    create: {
      id: "demo_member_pay_1",
      rideBookingId: "demo_booking_awaiting_payment",
      tripRequestId: "demo_trip_pax_pay_test",
      passengerProfileId: mainPassenger.id,
      status: "ACCEPTED",
      dropOffOrder: 1,
      generalArea: "Bandra West, Mumbai",
      estimatedWaitingMinutes: 10,
      additionalTravelMinutes: 5,
      baseAndPickupSharePaise: payFare1.baseAndPickupSharePaise,
      sharedSegmentsPaise: payFare1.sharedSegmentsPaise,
      exclusiveDetourPaise: payFare1.exclusiveDetourPaise,
      tollSharePaise: payFare1.tollSharePaise,
      totalFarePaise: payFare1.totalFarePaise,
      soloFarePaise: payFare1.soloFarePaise,
      savingsPaise: payFare1.savingsPaise,
      savingsPercent: payFare1.savingsPercent,
      fareBreakdownJson: payFare1 as unknown as Prisma.InputJsonValue,
      acceptedQuoteVersion: 1,
      quoteLockedAt: now,
      boardedAt: new Date(now.getTime() - 28 * MIN_MS),
      droppedOffAt: new Date(now.getTime() - 5 * MIN_MS),
      preferredPaymentMethod: "UPI",
      paymentStatus: "AWAITING_PAYMENT",
      paymentDueAt: new Date(now.getTime() - 5 * MIN_MS),
    },
    update: {
      status: "ACCEPTED",
      acceptedQuoteVersion: 1,
      quoteLockedAt: now,
      boardedAt: new Date(now.getTime() - 28 * MIN_MS),
      droppedOffAt: new Date(now.getTime() - 5 * MIN_MS),
      preferredPaymentMethod: "UPI",
      paymentStatus: "AWAITING_PAYMENT",
      paymentDueAt: new Date(now.getTime() - 5 * MIN_MS),
      paidAt: null,
      cashMarkedPaidByPassengerAt: null,
      cashConfirmedByDriverAt: null,
      cashReceiptNumber: null,
      boardingOtpCode: null,
      fareBreakdownJson: payFare1 as unknown as Prisma.InputJsonValue,
    },
  });

  await prisma.rideBookingMember.upsert({
    where: { id: "demo_member_pay_2" },
    create: {
      id: "demo_member_pay_2",
      rideBookingId: "demo_booking_awaiting_payment",
      tripRequestId: "demo_trip_copax2_pay_test",
      passengerProfileId: copax2.id,
      status: "ACCEPTED",
      dropOffOrder: 2,
      generalArea: "Worli, Mumbai",
      estimatedWaitingMinutes: 10,
      additionalTravelMinutes: 9,
      baseAndPickupSharePaise: payFare2.baseAndPickupSharePaise,
      sharedSegmentsPaise: payFare2.sharedSegmentsPaise,
      exclusiveDetourPaise: payFare2.exclusiveDetourPaise,
      tollSharePaise: payFare2.tollSharePaise,
      totalFarePaise: payFare2.totalFarePaise,
      soloFarePaise: payFare2.soloFarePaise,
      savingsPaise: payFare2.savingsPaise,
      savingsPercent: payFare2.savingsPercent,
      fareBreakdownJson: payFare2 as unknown as Prisma.InputJsonValue,
      acceptedQuoteVersion: 1,
      quoteLockedAt: now,
      boardedAt: new Date(now.getTime() - 27 * MIN_MS),
      droppedOffAt: new Date(now.getTime() - 4 * MIN_MS),
      preferredPaymentMethod: "CASH",
      paymentStatus: "AWAITING_CASH_CONFIRMATION",
      paymentDueAt: new Date(now.getTime() - 4 * MIN_MS),
      cashMarkedPaidByPassengerAt: new Date(now.getTime() - 3 * MIN_MS),
      cashMarkedPaidByUserId: copax2User.id,
    },
    update: {
      status: "ACCEPTED",
      acceptedQuoteVersion: 1,
      quoteLockedAt: now,
      boardedAt: new Date(now.getTime() - 27 * MIN_MS),
      droppedOffAt: new Date(now.getTime() - 4 * MIN_MS),
      preferredPaymentMethod: "CASH",
      paymentStatus: "AWAITING_CASH_CONFIRMATION",
      paymentDueAt: new Date(now.getTime() - 4 * MIN_MS),
      paidAt: null,
      cashMarkedPaidByPassengerAt: new Date(now.getTime() - 3 * MIN_MS),
      cashMarkedPaidByUserId: copax2User.id,
      cashConfirmedByDriverAt: null,
      cashConfirmedByUserId: null,
      cashReceiptNumber: null,
      boardingOtpCode: null,
      fareBreakdownJson: payFare2 as unknown as Prisma.InputJsonValue,
    },
  });

  // Remove any previous test payment rows on demo_booking_awaiting_payment so both UPI (₹580.00) & Cash confirmation are clean.
  await prisma.passengerPayment.deleteMany({
    where: {
      rideBookingId: "demo_booking_awaiting_payment",
    },
  });

  await prisma.driverSettlement.upsert({
    where: { id: "demo_settle_postride_due" },
    create: {
      id: "demo_settle_postride_due",
      driverAssignmentId: "demo_assign_postride_due",
      rideBookingId: "demo_booking_awaiting_payment",
      driverProfileId: mainDriver.id,
      providerMode: "mock",
      status: "DEFERRED",
      grossBookingFarePaise: 124000,
      platformCommissionPaise: 22320,
      driverPayoutPaise: 101680,
      upiCollectedByPlatformPaise: 0,
      cashCollectedByDriverPaise: 0,
      commissionOwedByDriverPaise: 0,
      netDriverPayablePaise: 0,
      deferralReason: "Awaiting post-ride passenger payment(s) before final settlement.",
    },
    update: {
      status: "DEFERRED",
      upiCollectedByPlatformPaise: 0,
      cashCollectedByDriverPaise: 0,
      commissionOwedByDriverPaise: 0,
      netDriverPayablePaise: 0,
      deferralReason: "Awaiting post-ride passenger payment(s) before final settlement.",
      settledAt: null,
      commissionSettledAt: null,
    },
  });

  // 12. AeroShield Safety Framework Demo Data (idempotent across Passenger, Driver & Admin).
  // 12a. Human-reviewed women-only eligibility for demo testing accounts.
  await prisma.user.updateMany({
    where: {
      email: {
        in: ["passenger@example.com", "driver@example.com", "demo.copax1@aeropool.local"],
      },
    },
    data: {
      genderEligibilityStatus: "VERIFIED_WOMAN",
      genderEligibilityConsentAt: now,
      genderEligibilityReviewedAt: now,
      genderEligibilityNotes: "Demo human-reviewed eligibility",
    },
  });

  // 12b. Three synthetic @aeropool.local support users for Admin AeroShield review queues & blocks.
  const pendingWomanUser = await prisma.user.upsert({
    where: { email: "demo.pending.woman@aeropool.local" },
    update: {
      fullName: "Neha Kapoor",
      isActive: true,
      genderEligibilityStatus: "PENDING_REVIEW",
      genderEligibilityConsentAt: now,
      genderEligibilityReviewedAt: null,
      genderEligibilityNotes: "Demo consent submitted; awaiting human admin review.",
      codeOfConductVersion: AEROSHIELD_CODE_OF_CONDUCT_VERSION,
      codeOfConductAcceptedAt: now,
    },
    create: {
      supabaseUserId: "mock:demo_pending_woman",
      phone: "+919000010301",
      email: "demo.pending.woman@aeropool.local",
      fullName: "Neha Kapoor",
      role: "PASSENGER",
      isActive: true,
      genderEligibilityStatus: "PENDING_REVIEW",
      genderEligibilityConsentAt: now,
      genderEligibilityNotes: "Demo consent submitted; awaiting human admin review.",
      codeOfConductVersion: AEROSHIELD_CODE_OF_CONDUCT_VERSION,
      codeOfConductAcceptedAt: now,
      passengerProfile: {
        create: {
          preferredTerminal: "T2",
          verification: {
            create: {
              status: "VERIFIED",
              documentType: "PASSPORT",
              documentReference: "MOCK-DEMO-PW1",
              reviewedById: adminUser.id,
              reviewedAt: now,
            },
          },
        },
      },
    },
  });

  const blockedRiderUser = await prisma.user.upsert({
    where: { email: "demo.blocked.rider@aeropool.local" },
    update: {
      fullName: "Vikram Joshi",
      isActive: true,
      codeOfConductVersion: AEROSHIELD_CODE_OF_CONDUCT_VERSION,
      codeOfConductAcceptedAt: now,
    },
    create: {
      supabaseUserId: "mock:demo_blocked_rider",
      phone: "+919000010302",
      email: "demo.blocked.rider@aeropool.local",
      fullName: "Vikram Joshi",
      role: "PASSENGER",
      isActive: true,
      codeOfConductVersion: AEROSHIELD_CODE_OF_CONDUCT_VERSION,
      codeOfConductAcceptedAt: now,
      passengerProfile: {
        create: {
          preferredTerminal: "T2",
          verification: {
            create: {
              status: "VERIFIED",
              documentType: "AADHAAR_REDACTED",
              documentReference: "XXXX-XXXX-9012",
              reviewedById: adminUser.id,
              reviewedAt: now,
            },
          },
        },
      },
    },
  });

  const suspendedAppealUser = await prisma.user.upsert({
    where: { email: "demo.suspended.appeal@aeropool.local" },
    update: {
      fullName: "Karan Verma",
      isActive: false,
      codeOfConductVersion: AEROSHIELD_CODE_OF_CONDUCT_VERSION,
      codeOfConductAcceptedAt: now,
    },
    create: {
      supabaseUserId: "mock:demo_suspended_appeal",
      phone: "+919000010303",
      email: "demo.suspended.appeal@aeropool.local",
      fullName: "Karan Verma",
      role: "PASSENGER",
      isActive: false,
      codeOfConductVersion: AEROSHIELD_CODE_OF_CONDUCT_VERSION,
      codeOfConductAcceptedAt: now,
      passengerProfile: {
        create: {
          preferredTerminal: "T1",
          verification: {
            create: {
              status: "VERIFIED",
              documentType: "PASSPORT",
              documentReference: "MOCK-DEMO-SA1",
              reviewedById: adminUser.id,
              reviewedAt: now,
            },
          },
        },
      },
    },
  });

  // 12c. Passenger (passenger@example.com): 2 encrypted TrustedContacts + 1 SafetyBlock.
  await prisma.trustedContact.upsert({
    where: { id: "demo_tc_pax_1" },
    create: {
      id: "demo_tc_pax_1",
      userId: passengerUser.id,
      name: "Ananya Sharma",
      relationship: "Sister",
      phoneEncrypted: encryptSensitiveText("+919820114321"),
      phoneMasked: maskPhoneNumber("+919820114321"),
      emailEncrypted: encryptSensitiveText("ananya.sharma@aeropool.local"),
      emailMasked: maskEmailAddress("ananya.sharma@aeropool.local"),
      linkedUserId: copax1User.id,
      consentGrantedAt: now,
      notifyOnBoarding: true,
      notifyOnStart: true,
      notifyOnDelay: true,
      notifyOnSafetyAlert: true,
      notifyOnDropoff: true,
    },
    update: {
      name: "Ananya Sharma",
      relationship: "Sister",
      phoneEncrypted: encryptSensitiveText("+919820114321"),
      phoneMasked: maskPhoneNumber("+919820114321"),
      emailEncrypted: encryptSensitiveText("ananya.sharma@aeropool.local"),
      emailMasked: maskEmailAddress("ananya.sharma@aeropool.local"),
      linkedUserId: copax1User.id,
    },
  });

  await prisma.trustedContact.upsert({
    where: { id: "demo_tc_pax_2" },
    create: {
      id: "demo_tc_pax_2",
      userId: passengerUser.id,
      name: "Rajesh Mehta",
      relationship: "Father",
      phoneEncrypted: encryptSensitiveText("+919820228765"),
      phoneMasked: maskPhoneNumber("+919820228765"),
      emailEncrypted: null,
      emailMasked: null,
      linkedUserId: null,
      consentGrantedAt: now,
      notifyOnBoarding: true,
      notifyOnStart: true,
      notifyOnDelay: false,
      notifyOnSafetyAlert: true,
      notifyOnDropoff: true,
    },
    update: {
      name: "Rajesh Mehta",
      relationship: "Father",
      phoneEncrypted: encryptSensitiveText("+919820228765"),
      phoneMasked: maskPhoneNumber("+919820228765"),
      linkedUserId: null,
    },
  });

  await prisma.safetyBlock.upsert({
    where: {
      blockerUserId_blockedUserId: {
        blockerUserId: passengerUser.id,
        blockedUserId: blockedRiderUser.id,
      },
    },
    create: {
      id: "demo_block_pax_1",
      blockerUserId: passengerUser.id,
      blockedUserId: blockedRiderUser.id,
      scope: "CO_PASSENGER",
      note: "Demo passenger block: do not pool with this rider.",
    },
    update: {
      scope: "CO_PASSENGER",
      note: "Demo passenger block: do not pool with this rider.",
    },
  });

  // 12d. Passenger women-only + No Solo Leg 2-seat trip with PENDING adult companion + matching trip.
  const asArrival = new Date(now.getTime() + 5 * HOUR_MS);
  const asDate = formatDateYmd(asArrival);
  const asWinStart = new Date(now.getTime() + 5 * HOUR_MS + 25 * MIN_MS);
  const asWinEnd = new Date(now.getTime() + 6 * HOUR_MS + 15 * MIN_MS);

  await upsertDemoTrip({
    id: "demo_trip_pax_aeroshield",
    passengerProfileId: mainPassenger.id,
    status: "UNMATCHED",
    terminalCode: "T2",
    flightNumber: "UK 945",
    arrivalDate: asDate,
    flightStatus: "SCHEDULED",
    scheduledArrivalAt: asArrival,
    estimatedArrivalAt: asArrival,
    destinationPlaceId: "demo:bandra-west-aeroshield",
    destinationAddress: "Turner Road, Bandra West, Mumbai",
    destinationLatitude: 19.0596,
    destinationLongitude: 72.8305,
    routeDistanceMeters: 10500,
    routeDurationSeconds: 1920,
    routeSummary: "Western Express Hwy → Bandra West (AeroShield)",
    seatCount: 2,
    luggageCount: 2,
    luggageSize: "MEDIUM",
    safetyPreference: "WOMEN_ONLY_AND_WOMAN_DRIVER",
    womenOnlyPreference: true,
    noSoloLegPreference: true,
    pickupWindowStart: asWinStart,
    pickupWindowEnd: asWinEnd,
  });

  await upsertDemoTrip({
    id: "demo_trip_copax1_women_only",
    passengerProfileId: copax1.id,
    status: "UNMATCHED",
    terminalCode: "T2",
    flightNumber: "UK 945",
    arrivalDate: asDate,
    flightStatus: "SCHEDULED",
    scheduledArrivalAt: new Date(asArrival.getTime() + 5 * MIN_MS),
    estimatedArrivalAt: new Date(asArrival.getTime() + 5 * MIN_MS),
    destinationPlaceId: "demo:worli-women-only",
    destinationAddress: "Worli Sea Face, Mumbai",
    destinationLatitude: 19.0138,
    destinationLongitude: 72.8154,
    routeDistanceMeters: 14600,
    routeDurationSeconds: 2460,
    routeSummary: "Bandra-Worli Sea Link → Worli (Women-only)",
    seatCount: 1,
    luggageCount: 1,
    luggageSize: "MEDIUM",
    safetyPreference: "WOMEN_ONLY_AND_WOMAN_DRIVER",
    womenOnlyPreference: true,
    noSoloLegPreference: false,
    pickupWindowStart: asWinStart,
    pickupWindowEnd: asWinEnd,
  });

  await prisma.tripCompanion.upsert({
    where: { id: "demo_companion_pending" },
    create: {
      id: "demo_companion_pending",
      tripRequestId: "demo_trip_pax_aeroshield",
      linkedUserId: null,
      fullNameEncrypted: encryptSensitiveText("Kavita Rao"),
      maskedName: maskFirstName("Kavita Rao"),
      isAdult: true,
      documentType: "PASSPORT",
      documentReferenceMasked: "Z****8821",
      verificationStatus: "PENDING",
      consentConfirmedAt: now,
      rejectionReason: null,
      reviewedById: null,
      reviewedAt: null,
    },
    update: {
      fullNameEncrypted: encryptSensitiveText("Kavita Rao"),
      maskedName: maskFirstName("Kavita Rao"),
      isAdult: true,
      documentType: "PASSPORT",
      documentReferenceMasked: "Z****8821",
      verificationStatus: "PENDING",
      rejectionReason: null,
      reviewedById: null,
      reviewedAt: null,
    },
  });

  // 12e. Live Ride (demo_booking_active_pickup): anomaly, 2 check-ins, 2 guardian logs, 1 share link.
  await prisma.safetyAnomalyAlert.upsert({
    where: { id: "demo_anomaly_pickup_1" },
    create: {
      id: "demo_anomaly_pickup_1",
      rideBookingId: "demo_booking_active_pickup",
      incidentType: "ROUTE_DEVIATION",
      severity: "MEDIUM",
      status: "OPEN",
      summary: "Demo anomaly: SUV deviated ~650m off JVLR corridor due to traffic diversion.",
      metadataJson: { deviationMeters: 650, corridor: "JVLR", demo: true },
      dedupeKey: "demo-anomaly-pickup-route-dev",
    },
    update: {
      status: "OPEN",
      severity: "MEDIUM",
      summary: "Demo anomaly: SUV deviated ~650m off JVLR corridor due to traffic diversion.",
      acknowledgedBy: null,
      acknowledgedAt: null,
      resolvedBy: null,
      resolvedAt: null,
    },
  });

  await prisma.safetyCheckIn.upsert({
    where: { id: "demo_checkin_pickup_open" },
    create: {
      id: "demo_checkin_pickup_open",
      rideBookingId: "demo_booking_active_pickup",
      userId: passengerUser.id,
      triggerReason: "Routine active-ride safety check-in (BOM T2 → Powai)",
      response: null,
      notes: null,
      dueAt: new Date(now.getTime() + 15 * MIN_MS),
      respondedAt: null,
    },
    update: {
      response: null,
      notes: null,
      dueAt: new Date(now.getTime() + 15 * MIN_MS),
      respondedAt: null,
    },
  });

  await prisma.safetyCheckIn.upsert({
    where: { id: "demo_checkin_pickup_overdue" },
    create: {
      id: "demo_checkin_pickup_overdue",
      rideBookingId: "demo_booking_active_pickup",
      userId: passengerUser.id,
      triggerReason: "Route deviation follow-up check-in (overdue demo)",
      response: null,
      notes: null,
      dueAt: new Date(now.getTime() - 15 * MIN_MS),
      respondedAt: null,
    },
    update: {
      response: null,
      notes: null,
      dueAt: new Date(now.getTime() - 15 * MIN_MS),
      respondedAt: null,
    },
  });

  await prisma.guardianNotificationLog.upsert({
    where: { id: "demo_guard_log_1" },
    create: {
      id: "demo_guard_log_1",
      rideBookingId: "demo_booking_active_pickup",
      userId: passengerUser.id,
      trustedContactId: "demo_tc_pax_1",
      contactName: "Ananya Sharma",
      eventType: "GUARDIAN_BOARDED",
      deliveryStatus: "NOT_CONFIGURED",
      channelUsed: "ONESIGNAL",
      detailMessage: "Demo log: linked guardian push queued; OneSignal guardian channel not configured.",
      dedupeKey: "demo-guard-log-pickup-boarded",
    },
    update: {
      deliveryStatus: "NOT_CONFIGURED",
      detailMessage: "Demo log: linked guardian push queued; OneSignal guardian channel not configured.",
    },
  });

  await prisma.guardianNotificationLog.upsert({
    where: { id: "demo_guard_log_2" },
    create: {
      id: "demo_guard_log_2",
      rideBookingId: "demo_booking_active_pickup",
      userId: passengerUser.id,
      trustedContactId: "demo_tc_pax_2",
      contactName: "Rajesh Mehta",
      eventType: "GUARDIAN_TRIP_STARTED",
      deliveryStatus: "MANUAL_SHARE_ONLY",
      channelUsed: "SHARE_LINK",
      detailMessage: "Demo log: unlinked contact requires manual share link from passenger.",
      dedupeKey: "demo-guard-log-pickup-started",
    },
    update: {
      deliveryStatus: "MANUAL_SHARE_ONLY",
      detailMessage: "Demo log: unlinked contact requires manual share link from passenger.",
    },
  });

  const demoShareTokenHash = crypto
    .createHash("sha256")
    .update("aeropool-demo-guardian-share-token-pickup-1")
    .digest("hex");

  await prisma.tripShareLink.upsert({
    where: { id: "demo_share_link_guardian" },
    create: {
      id: "demo_share_link_guardian",
      rideBookingId: "demo_booking_active_pickup",
      createdByUserId: passengerUser.id,
      passengerProfileId: mainPassenger.id,
      shareOwnAreaOnly: true,
      tokenHash: demoShareTokenHash,
      recipientLabel: "Ananya Sharma (Demo Guardian)",
      expiresAt: new Date(now.getTime() + 3 * HOUR_MS),
      revokedAt: null,
    },
    update: {
      passengerProfileId: mainPassenger.id,
      shareOwnAreaOnly: true,
      tokenHash: demoShareTokenHash,
      recipientLabel: "Ananya Sharma (Demo Guardian)",
      expiresAt: new Date(now.getTime() + 3 * HOUR_MS),
      revokedAt: null,
    },
  });

  // 12f. Driver (driver@example.com): 1 encrypted TrustedContact + 1 SafetyBlock.
  await prisma.trustedContact.upsert({
    where: { id: "demo_tc_drv_1" },
    create: {
      id: "demo_tc_drv_1",
      userId: driverUser.id,
      name: "Meera Patil",
      relationship: "Spouse",
      phoneEncrypted: encryptSensitiveText("+919820335512"),
      phoneMasked: maskPhoneNumber("+919820335512"),
      emailEncrypted: null,
      emailMasked: null,
      linkedUserId: null,
      consentGrantedAt: now,
      notifyOnBoarding: false,
      notifyOnStart: true,
      notifyOnDelay: true,
      notifyOnSafetyAlert: true,
      notifyOnDropoff: true,
    },
    update: {
      name: "Meera Patil",
      relationship: "Spouse",
      phoneEncrypted: encryptSensitiveText("+919820335512"),
      phoneMasked: maskPhoneNumber("+919820335512"),
    },
  });

  await prisma.safetyBlock.upsert({
    where: {
      blockerUserId_blockedUserId: {
        blockerUserId: driverUser.id,
        blockedUserId: blockedRiderUser.id,
      },
    },
    create: {
      id: "demo_block_drv_1",
      blockerUserId: driverUser.id,
      blockedUserId: blockedRiderUser.id,
      scope: "CO_PASSENGER",
      note: "Demo driver block: avoid assigning this passenger.",
    },
    update: {
      scope: "CO_PASSENGER",
      note: "Demo driver block: avoid assigning this passenger.",
    },
  });

  // 12g. Admin (admin@example.com): 2 AeroShield incidents + 1 SafetyRestrictionAppeal.
  await prisma.safetySosAlert.upsert({
    where: { id: "demo_as_incident_safe_exit" },
    create: {
      id: "demo_as_incident_safe_exit",
      rideBookingId: "demo_booking_active_pickup",
      reporterUserId: passengerUser.id,
      reporterRole: "PASSENGER",
      incidentType: "SAFE_EXIT_REQUEST",
      severity: "CRITICAL",
      subjectType: "RIDE",
      subjectUserId: null,
      ownerAdminId: adminUser.id,
      isConfidential: true,
      safetyRefundStatus: "PENDING_REVIEW",
      safetyRefundNotes: "Demo review: passenger requested fee-waived exit near staffed transit hub.",
      latitude: 19.1157,
      longitude: 72.8569,
      notes: "Demo Safe Exit request near Western Express Highway Metro Station.",
      trustedContactShared: true,
      emergencyServicesAutoContacted: false,
      status: "OPEN",
      escalationHistoryJson: [
        {
          at: new Date(now.getTime() - 6 * MIN_MS).toISOString(),
          actorId: passengerUser.id,
          actorRole: "PASSENGER",
          note: "Safe Exit requested near WEH Metro Station (demo).",
          status: "OPEN",
          severity: "CRITICAL",
        },
      ] as Prisma.InputJsonValue,
    },
    update: {
      status: "OPEN",
      severity: "CRITICAL",
      safetyRefundStatus: "PENDING_REVIEW",
      ownerAdminId: adminUser.id,
      emergencyServicesAutoContacted: false,
    },
  });

  await prisma.safetySosAlert.upsert({
    where: { id: "demo_as_incident_harassment" },
    create: {
      id: "demo_as_incident_harassment",
      rideBookingId: "demo_booking_completed_1",
      reporterUserId: copax1User.id,
      reporterRole: "PASSENGER",
      incidentType: "HARASSMENT_CO_PASSENGER",
      severity: "HIGH",
      subjectType: "CO_PASSENGER",
      subjectUserId: blockedRiderUser.id,
      ownerAdminId: adminUser.id,
      isConfidential: true,
      safetyRefundStatus: null,
      latitude: 19.1197,
      longitude: 72.8464,
      notes: "Demo confidential report: co-passenger ignored personal boundary guidelines.",
      trustedContactShared: false,
      emergencyServicesAutoContacted: false,
      status: "INVESTIGATING",
      acknowledgedAt: new Date(now.getTime() - 2 * HOUR_MS),
      escalationHistoryJson: [
        {
          at: new Date(now.getTime() - 3 * HOUR_MS).toISOString(),
          actorId: copax1User.id,
          actorRole: "PASSENGER",
          note: "Confidential incident logged (HARASSMENT_CO_PASSENGER).",
          status: "OPEN",
          severity: "HIGH",
        },
        {
          at: new Date(now.getTime() - 2 * HOUR_MS).toISOString(),
          actorId: adminUser.id,
          actorRole: "ADMIN",
          note: "Assigned to safety operations for human review.",
          status: "INVESTIGATING",
          severity: "HIGH",
        },
      ] as Prisma.InputJsonValue,
    },
    update: {
      status: "INVESTIGATING",
      severity: "HIGH",
      isConfidential: true,
      subjectType: "CO_PASSENGER",
      subjectUserId: blockedRiderUser.id,
      ownerAdminId: adminUser.id,
      emergencyServicesAutoContacted: false,
    },
  });

  await prisma.safetyRestrictionAppeal.upsert({
    where: { id: "demo_as_appeal_1" },
    create: {
      id: "demo_as_appeal_1",
      userId: suspendedAppealUser.id,
      status: "OPEN",
      reason: "Demo appeal: requesting human review of temporary account restriction after misunderstanding at pickup bay.",
      resolutionNotes: null,
      reviewedById: null,
      reviewedAt: null,
    },
    update: {
      status: "OPEN",
      reason: "Demo appeal: requesting human review of temporary account restriction after misunderstanding at pickup bay.",
      resolutionNotes: null,
      reviewedById: null,
      reviewedAt: null,
    },
  });

  console.log("[demo-seed] Demo data seeded successfully (idempotent).");
  console.log("  Passenger (passenger@example.com): 1 AWAITING_PAYMENT Current Booking (₹580.00 ready to pay), 1 active PICKUP Live Ride paired with driver@example.com (OTP 4821), 1 UNMATCHED matchable trip (AI 665), 1 COMPLETED booking");
  console.log("  Driver (driver@example.com): ON_TRIP on active PICKUP Live Ride with passenger@example.com (OTPs 4821 / 7394; payout ₹918.40), 2 COMPLETED bookings (1 SETTLED, 1 DEFERRED)");
  console.log("  Admin (admin@example.com): 3 PricingRuleConfigs, mock CAPTURED payments, 2 settlements, 1 OPEN dispute, 1 OPEN SOS alert, 1 safety complaint, audit logs");
  console.log(
    `  AeroShield: ${pendingWomanUser.email} (PENDING_REVIEW woman eligibility), 1 PENDING adult companion (demo_companion_pending), 2 passenger & 1 driver trusted contacts, blocks, women-only/No-Solo-Leg trip pair, 1 route anomaly, 2 check-ins (1 overdue), 2 guardian logs, 1 passenger-scoped share link, 2 incidents & 1 appeal`,
  );
}

main()
  .catch((err) => {
    console.error("[demo-seed] Failed:", err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
