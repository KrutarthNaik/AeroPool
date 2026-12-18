import {
  UpdateDriverVerificationSchema,
  type DriverDashboardDto,
} from "@aeropool/shared";
import { Router } from "express";
import { AppError } from "../../shared/errors/app-error.js";
import { createAuthMiddleware } from "../../shared/middleware/auth.middleware.js";
import { parseBody } from "../../shared/utils/validate.js";
import type { AuthRepository } from "../auth/auth.repository.js";
import type { AuthIdentityResolver } from "../auth/clerk-verifier.js";

export function createDriverRouter(
  repository: AuthRepository,
  resolver: AuthIdentityResolver,
): Router {
  const router = Router();
  const { requireAuth, requireRole } = createAuthMiddleware(repository, resolver);

  router.use(requireAuth, requireRole("DRIVER"));

  router.get("/dashboard", async (req, res, next) => {
    try {
      const dashboard = await repository.getDriverDashboard(req.aeroAuth!.user.id);
      if (!dashboard) {
        throw new AppError("Driver profile not found.", 404, "PROFILE_NOT_FOUND");
      }

      const payload: DriverDashboardDto = {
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
      const data = parseBody(UpdateDriverVerificationSchema, req.body);
      await repository.updateDriverVerification(req.aeroAuth!.user.id, {
        licenseNumber: data.licenseNumber,
        licenseExpiryDate: new Date(data.licenseExpiryDate),
        rcNumber: data.rcNumber,
        commercialPermitRef: data.commercialPermitRef || undefined,
      });
      const dashboard = await repository.getDriverDashboard(req.aeroAuth!.user.id);
      if (!dashboard) {
        throw new AppError("Driver profile not found.", 404, "PROFILE_NOT_FOUND");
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
