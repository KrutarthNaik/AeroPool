import path from "node:path";
import { createClerkClient } from "@clerk/express";
import dotenv from "dotenv";
import { PrismaAuthRepository } from "../src/modules/auth/auth.repository.js";
import { provisionAdminByClerkUserId } from "../src/modules/auth/admin-provisioning.js";
import { prisma } from "../src/shared/db/prisma.js";

// Load backend-local .env first, then workspace root .env without overriding.
dotenv.config();
dotenv.config({ path: path.resolve(process.cwd(), "../../.env"), override: false });

function parseArgs(argv: string[]): {
  help: boolean;
  clerkUserId: string | null;
  promote: boolean;
} {
  let help = false;
  let clerkUserId: string | null = null;
  let promote = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      help = true;
    } else if (arg === "--promote") {
      promote = true;
    } else if (arg === "--clerk-user-id") {
      clerkUserId = argv[i + 1] ?? null;
      i += 1;
    } else if (arg?.startsWith("--clerk-user-id=")) {
      clerkUserId = arg.slice("--clerk-user-id=".length);
    }
  }

  return { help, clerkUserId, promote };
}

function printUsage(): void {
  console.log(
    [
      "Usage: npm run admin:provision -- --clerk-user-id <user_...> [--promote]",
      "",
      "Options:",
      "  --clerk-user-id <id>   Authorized Clerk user ID (must start with 'user_').",
      "  --promote              Explicitly promote an existing PASSENGER/DRIVER user to ADMIN",
      "                         while preserving all existing database records.",
      "  --help, -h             Show this help message.",
    ].join("\n"),
  );
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    printUsage();
    return;
  }

  if (!args.clerkUserId) {
    printUsage();
    throw new Error("Missing required flag: --clerk-user-id <user_...>");
  }

  const secretKey = process.env.CLERK_SECRET_KEY?.trim();
  if (!secretKey || secretKey.includes("REPLACE_WITH") || secretKey.includes("PASTE_YOUR")) {
    throw new Error("CLERK_SECRET_KEY is missing or still a placeholder.");
  }
  if (!process.env.DATABASE_URL?.trim()) {
    throw new Error("DATABASE_URL is missing.");
  }

  const clerkClient = createClerkClient({
    publishableKey: process.env.CLERK_PUBLISHABLE_KEY?.trim() || undefined,
    secretKey,
  });
  const authRepo = new PrismaAuthRepository(prisma);

  const result = await provisionAdminByClerkUserId(
    {
      getClerkUser: (id) => clerkClient.users.getUser(id),
      findUserByClerkUserId: (id) =>
        prisma.user.findUnique({
          where: { clerkUserId: id },
          select: { id: true, clerkUserId: true, email: true, role: true, isActive: true },
        }),
      findUserByEmail: (email) =>
        prisma.user.findUnique({
          where: { email: email.toLowerCase() },
          select: { id: true, clerkUserId: true, email: true, role: true, isActive: true },
        }),
      createAdminUser: (input) => authRepo.createAdminUser(input),
      updateUserRoleAndStatus: (userId, data) =>
        prisma.user.update({
          where: { id: userId },
          data,
          select: { id: true, clerkUserId: true, email: true, role: true, isActive: true },
        }),
    },
    {
      clerkUserId: args.clerkUserId,
      promoteExisting: args.promote,
    },
  );

  console.log(
    JSON.stringify(
      {
        success: true,
        action: result.action,
        userId: result.userId,
        clerkUserId: result.clerkUserId,
        email: result.email,
        role: result.role,
        isActive: result.isActive,
      },
      null,
      2,
    ),
  );
}

main()
  .catch((err) => {
    console.error("[admin:provision] Error:", err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
