import path from "node:path";
import dotenv from "dotenv";
import { provisionAdminBySupabaseUserId } from "../src/modules/auth/admin-provisioning.js";
import { PrismaAuthRepository } from "../src/modules/auth/auth.repository.js";
import { createSupabaseAdminClient } from "../src/modules/auth/supabase-verifier.js";
import { prisma } from "../src/shared/db/prisma.js";

// Load backend-local .env first, then workspace root .env without overriding.
dotenv.config();
dotenv.config({ path: path.resolve(process.cwd(), "../../.env"), override: false });

function parseArgs(argv: string[]): {
  help: boolean;
  supabaseUserId: string | null;
  promote: boolean;
} {
  let help = false;
  let supabaseUserId: string | null = null;
  let promote = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      help = true;
    } else if (arg === "--promote") {
      promote = true;
    } else if (arg === "--supabase-user-id") {
      supabaseUserId = argv[i + 1] ?? null;
      i += 1;
    } else if (arg?.startsWith("--supabase-user-id=")) {
      supabaseUserId = arg.slice("--supabase-user-id=".length);
    }
  }

  return { help, supabaseUserId, promote };
}

function printUsage(): void {
  console.log(
    [
      "Usage: npm run admin:provision -- --supabase-user-id <uuid> [--promote]",
      "",
      "Options:",
      "  --supabase-user-id <uuid>   Authorized Supabase Auth user UUID.",
      "  --promote                   Explicitly promote an existing PASSENGER/DRIVER user to ADMIN",
      "                              while preserving all existing database records.",
      "  --help, -h                  Show this help message.",
    ].join("\n"),
  );
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    printUsage();
    return;
  }

  if (!args.supabaseUserId) {
    printUsage();
    throw new Error("Missing required flag: --supabase-user-id <uuid>");
  }

  const supabaseUrl = process.env.SUPABASE_URL?.trim();
  const secretKey =
    process.env.SUPABASE_SECRET_KEY?.trim() || process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!supabaseUrl || !secretKey || secretKey.includes("REPLACE_WITH") || secretKey.includes("PASTE_YOUR")) {
    throw new Error("SUPABASE_URL and SUPABASE_SECRET_KEY are required.");
  }
  if (!process.env.DATABASE_URL?.trim()) {
    throw new Error("DATABASE_URL is missing.");
  }

  const supabaseAdmin = createSupabaseAdminClient(supabaseUrl, secretKey);
  const authRepo = new PrismaAuthRepository(prisma);

  const result = await provisionAdminBySupabaseUserId(
    {
      getSupabaseUser: async (id) => {
        const { data, error } = await supabaseAdmin.auth.admin.getUserById(id);
        if (error || !data?.user) {
          throw new Error(`Supabase user ${id} not found: ${error?.message ?? "unknown error"}`);
        }
        const meta = (data.user.user_metadata ?? {}) as Record<string, unknown>;
        return {
          id: data.user.id,
          email: data.user.email ?? null,
          emailVerified: Boolean(data.user.email_confirmed_at),
          phone: data.user.phone ?? null,
          fullName:
            (typeof meta.full_name === "string" && meta.full_name.trim()) ||
            (typeof meta.name === "string" && meta.name.trim()) ||
            null,
        };
      },
      findUserBySupabaseUserId: (id) =>
        prisma.user.findUnique({
          where: { supabaseUserId: id },
          select: {
            id: true,
            supabaseUserId: true,
            clerkUserId: true,
            email: true,
            role: true,
            isActive: true,
          },
        }),
      findUserByEmail: (email) =>
        prisma.user.findUnique({
          where: { email: email.toLowerCase() },
          select: {
            id: true,
            supabaseUserId: true,
            clerkUserId: true,
            email: true,
            role: true,
            isActive: true,
          },
        }),
      createAdminUser: (input) => authRepo.createAdminUser(input),
      updateUserRoleAndStatus: (userId, data) =>
        prisma.user.update({
          where: { id: userId },
          data,
          select: {
            id: true,
            supabaseUserId: true,
            clerkUserId: true,
            email: true,
            role: true,
            isActive: true,
          },
        }),
    },
    {
      supabaseUserId: args.supabaseUserId,
      promoteExisting: args.promote,
    },
  );

  console.log(
    JSON.stringify(
      {
        success: true,
        action: result.action,
        userId: result.userId,
        supabaseUserId: result.supabaseUserId,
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
