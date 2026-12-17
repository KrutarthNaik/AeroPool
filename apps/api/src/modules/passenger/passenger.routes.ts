import {
  UpdatePassengerVerificationSchema,
  type PassengerDashboardDto,
} from "@aeropool/shared";
import { Router } from "express";
import type { AppEnv } from "../../config/env.js";
import { AppError } from "../../shared/errors/app-error.js";
import { createAuthMiddleware } from "../../shared/middleware/auth.middleware.js";
import { parseBody } from "../../shared/utils/validate.js";
import type { AuthRepository } from "../auth/auth.repository.js";

export function createPassengerRouter(repository: AuthRepository, env: AppEnv): Router {
  const router = Router();
  const { requireAuth, requireRole } = createAuthMiddleware(repository, env);

  router.use(requireAuth, requireRole("PASSENGER"));

  router.get("/dashboard", async (req, res, next) => {
    try {
      const dashboard = await repository.getPassengerDashboard(req.auth!.user.id);
      if (!dashboard) {
        throw new AppError("Passenger profile not found.", 404, "PROFILE_NOT_FOUND");
      }

      const payload: PassengerDashboardDto = {
        success: true,
        activeAirport: env.DEFAULT_AIRPORT_CODE,
        ...dashboard,
      };
      res.status(200).json(payload);
    } catch (error) {
      next(error);
    }
  });

  router.patch("/verification", async (req, res, next) => {
    try {
      const data = parseBody(UpdatePassengerVerificationSchema, req.body);
      await repository.updatePassengerVerification(req.auth!.user.id, data);
      const dashboard = await repository.getPassengerDashboard(req.auth!.user.id);
      if (!dashboard) {
        throw new AppError("Passenger profile not found.", 404, "PROFILE_NOT_FOUND");
      }
      res.status(200).json({
        success: true,
        activeAirport: env.DEFAULT_AIRPORT_CODE,
        ...dashboard,
      });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
