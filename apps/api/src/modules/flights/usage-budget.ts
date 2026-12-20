import type { PrismaClient } from "@prisma/client";

export interface ApiUsageBudgetResult {
  allowed: boolean;
  monthKey: string;
  used: number;
  remaining: number;
  limit: number;
}

export interface ApiUsageBudgetStore {
  consumeIfUnderLimit(
    provider: string,
    monthlyLimit: number,
    now?: Date,
  ): Promise<ApiUsageBudgetResult>;
  getStatus(provider: string, monthlyLimit: number, now?: Date): Promise<ApiUsageBudgetResult>;
}

export function getMonthKey(now: Date = new Date()): string {
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
}

/**
 * In-memory monthly quota store used exclusively for unit tests and local mock runs.
 */
export class InMemoryApiUsageBudgetStore implements ApiUsageBudgetStore {
  private readonly counts = new Map<string, number>();

  public async consumeIfUnderLimit(
    provider: string,
    monthlyLimit: number,
    now: Date = new Date(),
  ): Promise<ApiUsageBudgetResult> {
    const monthKey = getMonthKey(now);
    const key = `${provider}:${monthKey}`;
    const current = this.counts.get(key) ?? 0;

    if (current >= monthlyLimit) {
      return {
        allowed: false,
        monthKey,
        used: current,
        remaining: 0,
        limit: monthlyLimit,
      };
    }

    const next = current + 1;
    this.counts.set(key, next);
    return {
      allowed: true,
      monthKey,
      used: next,
      remaining: Math.max(0, monthlyLimit - next),
      limit: monthlyLimit,
    };
  }

  public async getStatus(
    provider: string,
    monthlyLimit: number,
    now: Date = new Date(),
  ): Promise<ApiUsageBudgetResult> {
    const monthKey = getMonthKey(now);
    const key = `${provider}:${monthKey}`;
    const used = this.counts.get(key) ?? 0;
    return {
      allowed: used < monthlyLimit,
      monthKey,
      used,
      remaining: Math.max(0, monthlyLimit - used),
      limit: monthlyLimit,
    };
  }
}

/**
 * PostgreSQL-backed monthly API usage budget store safe across API restarts
 * and concurrent requests.
 */
export class PrismaApiUsageBudgetStore implements ApiUsageBudgetStore {
  constructor(private readonly db: PrismaClient) {}

  public async consumeIfUnderLimit(
    provider: string,
    monthlyLimit: number,
    now: Date = new Date(),
  ): Promise<ApiUsageBudgetResult> {
    const monthKey = getMonthKey(now);

    return this.db.$transaction(async (tx) => {
      await tx.externalApiMonthlyUsage.upsert({
        where: { provider_monthKey: { provider, monthKey } },
        create: { provider, monthKey, requestCount: 0, monthlyLimit },
        update: { monthlyLimit },
      });

      const updated = await tx.externalApiMonthlyUsage.updateMany({
        where: {
          provider,
          monthKey,
          requestCount: { lt: monthlyLimit },
        },
        data: {
          requestCount: { increment: 1 },
        },
      });

      const row = await tx.externalApiMonthlyUsage.findUnique({
        where: { provider_monthKey: { provider, monthKey } },
      });
      const used = row?.requestCount ?? 0;

      return {
        allowed: updated.count === 1,
        monthKey,
        used,
        remaining: Math.max(0, monthlyLimit - used),
        limit: monthlyLimit,
      };
    });
  }

  public async getStatus(
    provider: string,
    monthlyLimit: number,
    now: Date = new Date(),
  ): Promise<ApiUsageBudgetResult> {
    const monthKey = getMonthKey(now);
    const row = await this.db.externalApiMonthlyUsage.findUnique({
      where: { provider_monthKey: { provider, monthKey } },
    });
    const used = row?.requestCount ?? 0;
    return {
      allowed: used < monthlyLimit,
      monthKey,
      used,
      remaining: Math.max(0, monthlyLimit - used),
      limit: monthlyLimit,
    };
  }
}
