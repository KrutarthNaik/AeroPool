import { Router } from "express";
import type { ApiHealthResponse } from "@aeropool/shared";
import type { AppEnv } from "../config/env.js";
import { DOMAIN_MODULES } from "../modules/registry.js";

export function createHealthRouter(env: AppEnv): Router {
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

  return router;
}
