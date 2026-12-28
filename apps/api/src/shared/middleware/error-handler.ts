import type { NextFunction, Request, Response } from "express";
import { AppError } from "../errors/app-error.js";

interface PrismaErrorLike {
  name?: string;
  code?: string;
  meta?: { target?: string[] | string };
}

function mapPrismaError(err: unknown): AppError | null {
  if (!err || typeof err !== "object") return null;
  const prismaErr = err as PrismaErrorLike;

  if (prismaErr.code === "P1000") {
    return new AppError(
      "Database authentication failed. Verify DATABASE_URL and DIRECT_URL credentials in apps/api/.env.",
      503,
      "DATABASE_AUTH_FAILED",
    );
  }

  if (
    prismaErr.name === "PrismaClientInitializationError" ||
    prismaErr.code === "P1001" ||
    prismaErr.code === "P1002" ||
    prismaErr.code === "P1003" ||
    prismaErr.code === "P1008" ||
    prismaErr.code === "P1017" ||
    prismaErr.code === "P2024"
  ) {
    return new AppError(
      "Database service is unavailable. Verify PostgreSQL is running and DATABASE_URL is configured.",
      503,
      "DATABASE_UNAVAILABLE",
    );
  }

  if (prismaErr.code === "P2021" || prismaErr.code === "P2022") {
    return new AppError(
      "Database schema is missing required tables or columns. Run database migrations (npm run db:migrate).",
      503,
      "DATABASE_SCHEMA_OUTDATED",
    );
  }

  if (prismaErr.code === "P2002") {
    const rawTarget = prismaErr.meta?.target;
    const fields = Array.isArray(rawTarget)
      ? rawTarget.join(", ")
      : typeof rawTarget === "string"
        ? rawTarget
        : "unique field";
    return new AppError(
      `A record with that ${fields} is already registered.`,
      409,
      "CONFLICT",
    );
  }

  if (prismaErr.code === "P2025") {
    return new AppError("Requested record was not found.", 404, "NOT_FOUND");
  }

  return null;
}

export function notFoundHandler(_req: Request, res: Response): void {
  res.status(404).json({
    success: false,
    error: {
      code: "NOT_FOUND",
      message: "Requested endpoint does not exist.",
    },
  });
}

export function errorHandler(
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction,
): void {
  if (err instanceof AppError) {
    res.status(err.statusCode).json({
      success: false,
      error: {
        code: err.code,
        message: err.message,
      },
    });
    return;
  }

  const mappedPrisma = mapPrismaError(err);
  if (mappedPrisma) {
    res.status(mappedPrisma.statusCode).json({
      success: false,
      error: {
        code: mappedPrisma.code,
        message: mappedPrisma.message,
      },
    });
    return;
  }

  const sanitizedError =
    err instanceof Error
      ? {
          name: err.name,
          message: err.message,
          ...(process.env.NODE_ENV !== "production" ? { stack: err.stack } : {}),
        }
      : { name: "NonError", message: "Unexpected non-Error thrown." };
  console.error("Unhandled API error:", sanitizedError);

  res.status(500).json({
    success: false,
    error: {
      code: "INTERNAL_ERROR",
      message: "An unexpected server error occurred.",
    },
  });
}
