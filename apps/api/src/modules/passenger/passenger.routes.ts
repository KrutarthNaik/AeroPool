import {
  UpdatePassengerVerificationSchema,
  type PassengerDashboardDto,
} from "@aeropool/shared";
import { Router } from "express";
import { AppError } from "../../shared/errors/app-error.js";
import { createAuthMiddleware } from "../../shared/middleware/auth.middleware.js";
import { parseBody } from "../../shared/utils/validate.js";
import type { AuthRepository } from "../auth/auth.repository.js";
import type { AuthIdentityResolver } from "../auth/supabase-verifier.js";

export function createPassengerRouter(
  repository: AuthRepository,
  resolver: AuthIdentityResolver,
): Router {
  const router = Router();
  const { requireAuth, requireRole } = createAuthMiddleware(repository, resolver);

  router.use(requireAuth, requireRole("PASSENGER"));

  router.get("/dashboard", async (req, res, next) => {
    try {
      const dashboard = await repository.getPassengerDashboard(req.aeroAuth!.user.id);
      if (!dashboard) {
        throw new AppError("Passenger profile not found.", 404, "PROFILE_NOT_FOUND");
      }

      const payload: PassengerDashboardDto = {
        success: true,
        activeAirport: "BOM",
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
      await repository.updatePassengerVerification(req.aeroAuth!.user.id, data);
      const dashboard = await repository.getPassengerDashboard(req.aeroAuth!.user.id);
      if (!dashboard) {
        throw new AppError("Passenger profile not found.", 404, "PROFILE_NOT_FOUND");
      }
      res.status(200).json({
        success: true,
        activeAirport: "BOM",
        ...dashboard,
      });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
