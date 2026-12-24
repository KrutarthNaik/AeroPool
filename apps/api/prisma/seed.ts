import path from "node:path";
import dotenv from "dotenv";
import { MUMBAI_AIRPORT } from "@aeropool/shared";
import prismaPkg from "@prisma/client";

// Load backend-local .env first, then fall back to workspace root .env without overriding.
dotenv.config();
dotenv.config({ path: path.resolve(process.cwd(), "../../.env"), override: false });

const { PrismaClient } = prismaPkg;

if (process.env.NODE_ENV === "production") {
  throw new Error("Refusing to run development seed script in NODE_ENV=production.");
}

const prisma = new PrismaClient();

async function main(): Promise<void> {
  console.log("[seed] Seeding development data for Mumbai Airport (BOM)...");

  for (const terminal of MUMBAI_AIRPORT.terminals) {
    const zone = await prisma.airportZone.upsert({
      where: {
        airportCode_terminalCode: {
          airportCode: MUMBAI_AIRPORT.iataCode,
          terminalCode: terminal.code,
        },
      },
      update: {
        name: terminal.name,
        latitude: terminal.latitude,
        longitude: terminal.longitude,
      },
      create: {
        airportCode: MUMBAI_AIRPORT.iataCode,
        terminalCode: terminal.code,
        name: terminal.name,
        latitude: terminal.latitude,
        longitude: terminal.longitude,
      },
    });

    await prisma.$executeRaw`
      UPDATE "AirportZone"
      SET "location" = ST_SetSRID(ST_MakePoint(${terminal.longitude}, ${terminal.latitude}), 4326)::geography
      WHERE "id" = ${zone.id}
    `;
  }

  // IMPORTANT: Mock/unreviewed identities are ALWAYS seeded as PENDING or REJECTED — never VERIFIED.
  await prisma.user.upsert({
    where: { email: "passenger.dev@aeropool.local" },
    update: { supabaseUserId: "mock:supabase_passenger_1" },
    create: {
      supabaseUserId: "mock:supabase_passenger_1",
      phone: "+919000000001",
      email: "passenger.dev@aeropool.local",
      fullName: "Dev Passenger (Pending)",
      role: "PASSENGER",
      passengerProfile: {
        create: {
          preferredTerminal: "T2",
          emergencyContactName: "Emergency Contact",
          emergencyContactPhone: "+919000000011",
          verification: {
            create: {
              status: "PENDING",
              documentType: "PASSPORT",
              documentReference: "MOCK-PASS-0001",
            },
          },
        },
      },
    },
  });

  await prisma.user.upsert({
    where: { email: "driver.dev@aeropool.local" },
    update: { supabaseUserId: "mock:supabase_driver_1" },
    create: {
      supabaseUserId: "mock:supabase_driver_1",
      phone: "+919000000002",
      email: "driver.dev@aeropool.local",
      fullName: "Dev Driver (Pending)",
      role: "DRIVER",
      driverProfile: {
        create: {
          vehicleMakeModel: "Toyota Innova Hycross",
          vehiclePlateNumber: "MH02DEV0002",
          seatCapacity: 4,
          luggageCapacity: 4,
          verification: {
            create: {
              status: "PENDING",
              licenseNumber: "MH02-DEV-2026-0002",
              licenseExpiryDate: new Date("2030-12-31T00:00:00.000Z"),
              rcNumber: "RC-MH02-DEV-0002",
              commercialPermitRef: "BOM-PERMIT-DEV-02",
            },
          },
        },
      },
    },
  });

  await prisma.user.upsert({
    where: { email: "driver.rejected@aeropool.local" },
    update: { supabaseUserId: "mock:supabase_driver_rejected_1" },
    create: {
      supabaseUserId: "mock:supabase_driver_rejected_1",
      phone: "+919000000003",
      email: "driver.rejected@aeropool.local",
      fullName: "Dev Driver (Rejected)",
      role: "DRIVER",
      driverProfile: {
        create: {
          vehicleMakeModel: "Maruti Suzuki Ertiga",
          vehiclePlateNumber: "MH02DEV0003",
          seatCapacity: 3,
          luggageCapacity: 3,
          verification: {
            create: {
              status: "REJECTED",
              licenseNumber: "MH02-DEV-2026-0003",
              licenseExpiryDate: new Date("2028-06-30T00:00:00.000Z"),
              rcNumber: "RC-MH02-DEV-0003",
              rejectionReason: "Sample rejected document state for development testing.",
            },
          },
        },
      },
    },
  });

  await prisma.user.upsert({
    where: { email: "admin.dev@aeropool.local" },
    update: { supabaseUserId: "mock:supabase_admin_1" },
    create: {
      supabaseUserId: "mock:supabase_admin_1",
      phone: "+919000000099",
      email: "admin.dev@aeropool.local",
      fullName: "Dev Provisioned Admin",
      role: "ADMIN",
    },
  });

  console.log("[seed] Development seed complete.");
}

main()
  .catch((err) => {
    console.error("[seed] Failed:", err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
