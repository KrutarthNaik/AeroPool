import { ReviewVerificationSchema } from "@aeropool/shared";
import { Router } from "express";
import { AppError } from "../../shared/errors/app-error.js";
import { createAuthMiddleware } from "../../shared/middleware/auth.middleware.js";
import { parseBody } from "../../shared/utils/validate.js";
import type { AuthRepository } from "../auth/auth.repository.js";
import type { AuthIdentityResolver } from "../auth/clerk-verifier.js";
import type { DriverDispatchService } from "../driver/dispatch.service.js";

export function createAdminRouter(
  repository: AuthRepository,
  resolver: AuthIdentityResolver,
  dispatchService?: DriverDispatchService,
): Router {
  const router = Router();
  const { requireAuth, requireRole } = createAuthMiddleware(repository, resolver);

  router.use(requireAuth, requireRole("ADMIN"));

  router.get("/dashboard", async (req, res, next) => {
    try {
      const dashboard = await repository.getAdminDashboard(req.aeroAuth!.user);
      res.status(200).json(dashboard);
    } catch (error) {
      next(error);
    }
  });

  router.patch("/verifications/passenger/:passengerProfileId", async (req, res, next) => {
    try {
      const profileId = req.params.passengerProfileId;
      if (!profileId) {
        throw new AppError("Passenger profile ID is required.", 400, "VALIDATION_ERROR");
      }
      const data = parseBody(ReviewVerificationSchema, req.body);
      const status = await repository.reviewPassengerVerification(
        profileId,
        req.aeroAuth!.user.id,
        data,
      );
      res.status(200).json({ success: true, profileId, status });
    } catch (error) {
      next(error);
    }
  });

  router.patch("/verifications/driver/:driverProfileId", async (req, res, next) => {
    try {
      const profileId = req.params.driverProfileId;
      if (!profileId) {
        throw new AppError("Driver profile ID is required.", 400, "VALIDATION_ERROR");
      }
      const data = parseBody(ReviewVerificationSchema, req.body);
      const status = await repository.reviewDriverVerification(
        profileId,
        req.aeroAuth!.user.id,
        data,
      );
      res.status(200).json({ success: true, profileId, status });
    } catch (error) {
      next(error);
    }
  });

  router.post("/dispatch/reassign-timeouts", async (_req, res, next) => {
    try {
      if (!dispatchService) {
        throw new AppError("Dispatch service unavailable.", 503, "SERVICE_UNAVAILABLE");
      }
      const result = await dispatchService.reassignTimedOutOffers();
      res.status(200).json({ success: true, ...result });
    } catch (error) {
      next(error);
    }
  });

  router.post("/dispatch/:bookingId", async (req, res, next) => {
    try {
      if (!dispatchService) {
        throw new AppError("Dispatch service unavailable.", 503, "SERVICE_UNAVAILABLE");
      }
      const bookingId = req.params.bookingId;
      if (!bookingId) {
        throw new AppError("Booking ID is required.", 400, "VALIDATION_ERROR");
      }
      const result = await dispatchService.dispatchBooking(bookingId);
      res.status(200).json({ success: true, ...result });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
