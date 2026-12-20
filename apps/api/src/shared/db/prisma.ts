import prismaPkg, { type PrismaClient as PrismaClientType } from "@prisma/client";

const { PrismaClient } = prismaPkg;

const globalForPrisma = globalThis as unknown as {
  prisma?: PrismaClientType;
};

export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({
    log: process.env.NODE_ENV === "development" ? ["warn", "error"] : ["error"],
  });

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = prisma;
}

export interface DatabaseHealthStatus {
  connected: boolean;
  postgisVersion: string | null;
  latencyMs: number;
}

/**
 * Verifies live PostgreSQL (Neon) connectivity and PostGIS extension availability
 * without exposing connection strings or internal error details.
 */
export async function checkDatabaseHealth(
  client: PrismaClientType = prisma,
): Promise<DatabaseHealthStatus> {
  const startedAt = Date.now();
  try {
    await client.$queryRaw`SELECT 1`;
    const rows = await client.$queryRaw<Array<{ version: string | null }>>`
      SELECT PostGIS_Version() AS version
    `;
    return {
      connected: true,
      postgisVersion: rows[0]?.version ?? null,
      latencyMs: Date.now() - startedAt,
    };
  } catch {
    return {
      connected: false,
      postgisVersion: null,
      latencyMs: Date.now() - startedAt,
    };
  }
}
