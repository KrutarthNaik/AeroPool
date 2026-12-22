import {
  AdminInitiateRefundSchema,
  ReviewVerificationSchema,
  UpdateDriverRouteAccountSchema,
  UpdateSosAlertStatusSchema,
} from "@aeropool/shared";
import { Router } from "express";
import { AppError } from "../../shared/errors/app-error.js";
import { createAuthMiddleware } from "../../shared/middleware/auth.middleware.js";
import { parseBody } from "../../shared/utils/validate.js";
import type { AuthRepository } from "../auth/auth.repository.js";
import type { AuthIdentityResolver } from "../auth/clerk-verifier.js";
import type { DriverDispatchService } from "../driver/dispatch.service.js";
import type { NotificationsService } from "../notifications/notifications.service.js";
import type { PaymentsService } from "../payments/payments.service.js";
import type { SafetyTrackingService } from "../safety/safety.service.js";

export function createAdminRouter(
  repository: AuthRepository,
  resolver: AuthIdentityResolver,
  dispatchService?: DriverDispatchService,
  paymentsService?: PaymentsService,
  safetyService?: SafetyTrackingService,
  notificationsService?: NotificationsService,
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
      if (result.assigned && result.offer && notificationsService) {
        const offer = result.offer;
        void notificationsService
          .resolveDriverUserId(offer.driverProfileId)
          .then((driverUserId) => {
            if (!driverUserId) return;
            return notificationsService.notifyUsers({
              userIds: [driverUserId],
              rideBookingId: bookingId,
              eventType: "RIDE_REQUEST",
              title: `New ride offer — BOM ${offer.pickupTerminal}`,
              body: `${offer.passengerCount} passenger(s) · Accept before the offer expires.`,
              dedupeKey: `driver_offer:${offer.id}`,
              url: "/driver",
            });
          })
          .catch(() => undefined);
      }
      res.status(200).json({ success: true, ...result });
    } catch (error) {
      next(error);
    }
  });

  router.get("/payments/reconciliation", async (_req, res, next) => {
    try {
      if (!paymentsService) {
        throw new AppError("Payments service unavailable.", 503, "SERVICE_UNAVAILABLE");
      }
      const reconciliation = await paymentsService.getAdminReconciliation();
      res.status(200).json(reconciliation);
    } catch (error) {
      next(error);
    }
  });

  router.post("/payments/expire-timeouts", async (_req, res, next) => {
    try {
      if (!paymentsService) {
        throw new AppError("Payments service unavailable.", 503, "SERVICE_UNAVAILABLE");
      }
      const result = await paymentsService.expirePaymentTimeouts();
      res.status(200).json({ success: true, ...result });
    } catch (error) {
      next(error);
    }
  });

  router.post("/payments/:paymentId/refund", async (req, res, next) => {
    try {
      if (!paymentsService) {
        throw new AppError("Payments service unavailable.", 503, "SERVICE_UNAVAILABLE");
      }
      const paymentId = req.params.paymentId;
      if (!paymentId) {
        throw new AppError("Payment ID is required.", 400, "VALIDATION_ERROR");
      }
      const data = parseBody(AdminInitiateRefundSchema, req.body);
      const refund = await paymentsService.initiateRefund({
        paymentId,
        initiatedByUserId: req.aeroAuth!.user.id,
        amountPaise: data.amountPaise,
        reason: data.reason,
        idempotencyKey: `admin_${paymentId}_${data.amountPaise ?? "full"}_${data.reason.slice(0, 24)}`,
      });
      res.status(200).json({ success: true, refund });
    } catch (error) {
      next(error);
    }
  });

  router.post("/payments/settlements/:assignmentId/settle", async (req, res, next) => {
    try {
      if (!paymentsService) {
        throw new AppError("Payments service unavailable.", 503, "SERVICE_UNAVAILABLE");
      }
      const assignmentId = req.params.assignmentId;
      if (!assignmentId) {
        throw new AppError("Assignment ID is required.", 400, "VALIDATION_ERROR");
      }
      const settlement = await paymentsService.settleDriverAssignment(assignmentId);
      res.status(200).json({ success: true, settlement });
    } catch (error) {
      next(error);
    }
  });

  router.patch("/drivers/:driverProfileId/route-account", async (req, res, next) => {
    try {
      if (!paymentsService) {
        throw new AppError("Payments service unavailable.", 503, "SERVICE_UNAVAILABLE");
      }
      const driverProfileId = req.params.driverProfileId;
      if (!driverProfileId) {
        throw new AppError("Driver profile ID is required.", 400, "VALIDATION_ERROR");
      }
      const data = parseBody(UpdateDriverRouteAccountSchema, req.body);
      await paymentsService.updateDriverRouteAccount(
        driverProfileId,
        data.razorpayAccountId,
        data.approved,
      );
      res.status(200).json({
        success: true,
        driverProfileId,
        razorpayAccountId: data.razorpayAccountId,
        approved: data.approved,
      });
    } catch (error) {
      next(error);
    }
  });

  router.get("/safety/overview", async (_req, res, next) => {
    try {
      if (!safetyService) {
        throw new AppError("Safety service unavailable.", 503, "SERVICE_UNAVAILABLE");
      }
      const overview = await safetyService.getAdminSafetyOverview();
      res.status(200).json(overview);
    } catch (error) {
      next(error);
    }
  });

  router.post("/notifications/ride-reminders/:bookingId", async (req, res, next) => {
    try {
      if (!safetyService || !notificationsService) {
        throw new AppError("Notifications service unavailable.", 503, "SERVICE_UNAVAILABLE");
      }
      const bookingId = req.params.bookingId;
      if (typeof bookingId !== "string" || !bookingId) {
        throw new AppError("Booking ID is required.", 400, "VALIDATION_ERROR");
      }
      const userIds = await safetyService.getParticipantUserIds(bookingId);
      if (userIds.length === 0) {
        throw new AppError("No active participants found for booking.", 404, "BOOKING_NOT_FOUND");
      }
      const hourBucket = new Date().toISOString().slice(0, 13);
      const sent = await notificationsService.notifyUsers({
        userIds,
        rideBookingId: bookingId,
        eventType: "RIDE_REMINDER",
        title: "Upcoming AeroPool pickup reminder",
        body: "Please check your live ride details and head to the Mumbai Airport pickup zone on time.",
        dedupeKey: `ride_reminder:${bookingId}:${hourBucket}`,
        url: "/passenger",
      });
      res.status(200).json({ success: true, notifiedCount: sent.length, notifications: sent });
    } catch (error) {
      next(error);
    }
  });

  router.patch("/safety/sos/:alertId", async (req, res, next) => {
    try {
      if (!safetyService) {
        throw new AppError("Safety service unavailable.", 503, "SERVICE_UNAVAILABLE");
      }
      const alertId = req.params.alertId;
      if (typeof alertId !== "string" || !alertId) {
        throw new AppError("Alert ID is required.", 400, "VALIDATION_ERROR");
      }
      const data = parseBody(UpdateSosAlertStatusSchema, req.body);
      const alert = await safetyService.updateSosAlertStatus(
        alertId,
        data.status,
        req.aeroAuth!.user.id,
      );
      res.status(200).json({ success: true, alert });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
