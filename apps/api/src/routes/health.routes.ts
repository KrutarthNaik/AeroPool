import { Router } from "express";
import type { ApiHealthResponse } from "@aeropool/shared";
import type { AppEnv } from "../config/env.js";
import { DOMAIN_MODULES } from "../modules/registry.js";
import {
  checkDatabaseHealth,
  type DatabaseHealthStatus,
} from "../shared/db/prisma.js";
import { AppError } from "../shared/errors/app-error.js";

export type DbHealthChecker = () => Promise<DatabaseHealthStatus>;

export function createHealthRouter(
  env: AppEnv,
  dbHealthCheck: DbHealthChecker = () => checkDatabaseHealth(),
): Router {
  const router = Router();

  router.get("/health", (_req, res) => {
    const payload: ApiHealthResponse = {
      success: true,
      service: "aeropool-api",
      environment: env.NODE_ENV,
      activeAirport: env.DEFAULT_AIRPORT_CODE,
      timestamp: new Date().toISOString(),
      integrations: env.integrations,
      modules: DOMAIN_MODULES.map((mod) => mod.name),
    };

    res.status(200).json(payload);
  });

  router.get("/health/db", async (_req, res, next) => {
    try {
      const status = await dbHealthCheck();
      if (!status.connected) {
        throw new AppError(
          "Database connection check failed.",
          503,
          "DATABASE_UNAVAILABLE",
        );
      }

      res.status(200).json({
        success: true,
        database: "connected",
        postgisVersion: status.postgisVersion,
        latencyMs: status.latencyMs,
      });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
