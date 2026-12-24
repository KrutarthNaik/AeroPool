import {
  CreateTripShareLinkSchema,
  DriverLocationPingSchema,
  SubmitRideFeedbackSchema,
  TriggerSosAlertSchema,
} from "@aeropool/shared";
import { Router } from "express";
import { AppError } from "../../shared/errors/app-error.js";
import { createAuthMiddleware } from "../../shared/middleware/auth.middleware.js";
import { createRateLimiter } from "../../shared/middleware/rate-limiter.js";
import { parseBody } from "../../shared/utils/validate.js";
import type { AuthRepository } from "../auth/auth.repository.js";
import type { AuthIdentityResolver } from "../auth/supabase-verifier.js";
import type { SafetyTrackingService } from "./safety.service.js";

export function createSafetyRouter(
  authRepository: AuthRepository,
  resolver: AuthIdentityResolver,
  safetyService: SafetyTrackingService,
): Router {
  const router = Router();
  const { requireAuth, requireRole } = createAuthMiddleware(authRepository, resolver);
  const shareLookupLimiter = createRateLimiter({
    windowMs: 60_000,
    maxAttempts: 60,
    keyPrefix: "share-lookup",
  });

  // Public time-limited share tracking endpoint (PII-stripped; enforces expiry, revocation & rate limit)
  router.get("/share/:token", shareLookupLimiter, async (req, res, next) => {
    try {
      const token = req.params.token;
      if (typeof token !== "string" || !token) {
        throw new AppError("Share token is required.", 400, "VALIDATION_ERROR");
      }
      const trip = await safetyService.getPublicSharedTrip(token);
      res.status(200).json({ success: true, trip });
    } catch (error) {
      next(error);
    }
  });

  router.get("/rides/:bookingId/tracking", requireAuth, async (req, res, next) => {
    try {
      const bookingId = req.params.bookingId;
      if (typeof bookingId !== "string" || !bookingId) {
        throw new AppError("Booking ID is required.", 400, "VALIDATION_ERROR");
      }
      const tracking = await safetyService.getLiveTrackingSnapshot(req.aeroAuth!.user, bookingId);
      res.status(200).json({ success: true, tracking });
    } catch (error) {
      next(error);
    }
  });

  router.post(
    "/rides/:bookingId/location",
    requireAuth,
    requireRole("DRIVER"),
    async (req, res, next) => {
      try {
        const bookingId = req.params.bookingId;
        if (typeof bookingId !== "string" || !bookingId) {
          throw new AppError("Booking ID is required.", 400, "VALIDATION_ERROR");
        }
        const body = parseBody(DriverLocationPingSchema, req.body);
        const tracking = await safetyService.recordDriverLocation(
          req.aeroAuth!.user,
          bookingId,
          body,
        );
        res.status(200).json({ success: true, tracking });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post("/rides/:bookingId/share-links", requireAuth, async (req, res, next) => {
    try {
      const bookingId = req.params.bookingId;
      if (typeof bookingId !== "string" || !bookingId) {
        throw new AppError("Booking ID is required.", 400, "VALIDATION_ERROR");
      }
      const body = parseBody(CreateTripShareLinkSchema, req.body ?? {});
      const shareLink = await safetyService.createTripShareLink(
        req.aeroAuth!.user,
        bookingId,
        body,
      );
      res.status(201).json({ success: true, shareLink });
    } catch (error) {
      next(error);
    }
  });

  router.get("/rides/:bookingId/share-links", requireAuth, async (req, res, next) => {
    try {
      const bookingId = req.params.bookingId;
      if (typeof bookingId !== "string" || !bookingId) {
        throw new AppError("Booking ID is required.", 400, "VALIDATION_ERROR");
      }
      const shareLinks = await safetyService.listShareLinks(req.aeroAuth!.user, bookingId);
      res.status(200).json({ success: true, shareLinks });
    } catch (error) {
      next(error);
    }
  });

  router.delete("/share-links/:linkId", requireAuth, async (req, res, next) => {
    try {
      const linkId = req.params.linkId;
      if (typeof linkId !== "string" || !linkId) {
        throw new AppError("Share link ID is required.", 400, "VALIDATION_ERROR");
      }
      const shareLink = await safetyService.revokeShareLink(req.aeroAuth!.user, linkId);
      res.status(200).json({ success: true, shareLink });
    } catch (error) {
      next(error);
    }
  });

  router.post("/sos", requireAuth, async (req, res, next) => {
    try {
      const body = parseBody(TriggerSosAlertSchema, req.body);
      const alert = await safetyService.triggerSosAlert(req.aeroAuth!.user, body);
      res.status(201).json({ success: true, alert });
    } catch (error) {
      next(error);
    }
  });

  router.post("/rides/:bookingId/feedback", requireAuth, async (req, res, next) => {
    try {
      const bookingId = req.params.bookingId;
      if (typeof bookingId !== "string" || !bookingId) {
        throw new AppError("Booking ID is required.", 400, "VALIDATION_ERROR");
      }
      const body = parseBody(SubmitRideFeedbackSchema, req.body);
      const feedback = await safetyService.submitRideFeedback(
        req.aeroAuth!.user,
        bookingId,
        body,
      );
      res.status(201).json({ success: true, feedback });
    } catch (error) {
      next(error);
    }
  });

  router.get("/rides/:bookingId/feedback", requireAuth, async (req, res, next) => {
    try {
      const bookingId = req.params.bookingId;
      if (typeof bookingId !== "string" || !bookingId) {
        throw new AppError("Booking ID is required.", 400, "VALIDATION_ERROR");
      }
      const feedbacks = await safetyService.listRideFeedback(req.aeroAuth!.user, bookingId);
      res.status(200).json({ success: true, feedbacks });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
