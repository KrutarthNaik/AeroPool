import {
  CancelBookingWithRefundSchema,
  CancelCheckoutOrderSchema,
  CreatePaymentOrderSchema,
  MarkCashPaidSchema,
  OpenMemberPaymentDisputeSchema,
  SyncPaymentStatusSchema,
  VerifyPaymentSignatureSchema,
} from "@aeropool/shared";
import { Router, type Request } from "express";
import { AppError } from "../../shared/errors/app-error.js";
import { createAuthMiddleware } from "../../shared/middleware/auth.middleware.js";
import { createRateLimiter } from "../../shared/middleware/rate-limiter.js";
import { parseBody } from "../../shared/utils/validate.js";
import type { AuthRepository } from "../auth/auth.repository.js";
import type { AuthIdentityResolver } from "../auth/supabase-verifier.js";
import type { RideBookingsService } from "../rides/bookings.service.js";
import type { TripsRepository } from "../trips/trips.repository.js";
import type { PaymentsService } from "./payments.service.js";

type RawBodyRequest = Request & { rawBody?: Buffer };

export function createPaymentsRouter(
  authRepository: AuthRepository,
  resolver: AuthIdentityResolver,
  tripsRepository: TripsRepository,
  bookingsService: RideBookingsService,
  paymentsService: PaymentsService,
): Router {
  const router = Router();
  const { requireAuth, requireRole } = createAuthMiddleware(authRepository, resolver);
  const webhookLimiter = createRateLimiter({
    windowMs: 60_000,
    maxAttempts: 120,
    keyPrefix: "razorpay-webhook",
    maxBuckets: 5000,
  });

  async function requirePassengerProfileId(userId: string): Promise<string> {
    const profileId = await tripsRepository.getPassengerProfileIdByUserId(userId);
    if (!profileId) {
      throw new AppError("Passenger profile not found.", 404, "PROFILE_NOT_FOUND");
    }
    return profileId;
  }

  // Public signed webhook endpoint (verified via rawBody HMAC-SHA256 + replay window + eventId idempotency)
  router.post("/webhooks/razorpay", webhookLimiter, async (req, res, next) => {
    try {
      const rawReq = req as RawBodyRequest;
      const rawBody =
        rawReq.rawBody ?? Buffer.from(JSON.stringify(req.body ?? {}), "utf8");
      const signatureHeader = req.header("x-razorpay-signature");
      const eventIdHeader = req.header("x-razorpay-event-id");
      const result = await paymentsService.handleWebhook({
        rawBody,
        signatureHeader,
        eventIdHeader,
      });
      res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  });

  router.get("/my", requireAuth, requireRole("PASSENGER"), async (req, res, next) => {
    try {
      const profileId = await requirePassengerProfileId(req.aeroAuth!.user.id);
      const payments = await paymentsService.getPassengerPayments(profileId);
      res.status(200).json({ success: true, payments });
    } catch (error) {
      next(error);
    }
  });

  router.post("/orders", requireAuth, requireRole("PASSENGER"), async (req, res, next) => {
    try {
      const body = parseBody(CreatePaymentOrderSchema, req.body);
      const profileId = await requirePassengerProfileId(req.aeroAuth!.user.id);
      const orderResponse = await paymentsService.createOrderForPassenger(
        profileId,
        body.bookingId,
      );
      res.status(orderResponse.reusedExistingOrder ? 200 : 201).json(orderResponse);
    } catch (error) {
      next(error);
    }
  });

  router.post("/verify", requireAuth, requireRole("PASSENGER"), async (req, res, next) => {
    try {
      const body = parseBody(VerifyPaymentSignatureSchema, req.body);
      const profileId = await requirePassengerProfileId(req.aeroAuth!.user.id);
      const result = await paymentsService.verifyPassengerCheckoutPayment(profileId, body);
      res.status(200).json({ success: true, ...result });
    } catch (error) {
      next(error);
    }
  });

  router.post(
    "/orders/:orderId/cancel",
    requireAuth,
    requireRole("PASSENGER"),
    async (req, res, next) => {
      try {
        const orderId = req.params.orderId;
        if (typeof orderId !== "string" || !orderId) {
          throw new AppError("Order ID is required.", 400, "VALIDATION_ERROR");
        }
        const body = parseBody(CancelCheckoutOrderSchema, req.body ?? {});
        const profileId = await requirePassengerProfileId(req.aeroAuth!.user.id);
        const result = await paymentsService.cancelCheckoutOrder(profileId, orderId, body.reason);
        res.status(200).json({ success: true, ...result });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post("/:paymentId/sync", requireAuth, async (req, res, next) => {
    try {
      const paymentId = req.params.paymentId;
      if (typeof paymentId !== "string" || !paymentId) {
        throw new AppError("Payment ID is required.", 400, "VALIDATION_ERROR");
      }
      const body = parseBody(SyncPaymentStatusSchema, req.body ?? {});
      const user = req.aeroAuth!.user;
      const profileId =
        user.role === "PASSENGER"
          ? await tripsRepository.getPassengerProfileIdByUserId(user.id)
          : null;
      const result = await paymentsService.syncPaymentStatus(
        user,
        profileId,
        paymentId,
        body.razorpayPaymentId,
      );
      res.status(200).json({ success: true, ...result });
    } catch (error) {
      next(error);
    }
  });

  router.post(
    "/bookings/:bookingId/cancel-with-refund",
    requireAuth,
    requireRole("PASSENGER"),
    async (req, res, next) => {
      try {
        const bookingId = req.params.bookingId;
        if (typeof bookingId !== "string" || !bookingId) {
          throw new AppError("Booking ID is required.", 400, "VALIDATION_ERROR");
        }
        const body = parseBody(CancelBookingWithRefundSchema, req.body ?? {});
        const profileId = await requirePassengerProfileId(req.aeroAuth!.user.id);
        const result = await paymentsService.cancelBookingAndRefund({
          userId: req.aeroAuth!.user.id,
          passengerProfileId: profileId,
          bookingId,
          bookingsService,
          reason: body.reason,
        });
        res.status(200).json({ success: true, ...result });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/bookings/:bookingId/cash/mark-paid",
    requireAuth,
    requireRole("PASSENGER"),
    async (req, res, next) => {
      try {
        const bookingId = req.params.bookingId;
        if (typeof bookingId !== "string" || !bookingId) {
          throw new AppError("Booking ID is required.", 400, "VALIDATION_ERROR");
        }
        parseBody(MarkCashPaidSchema, req.body ?? {});
        const profileId = await requirePassengerProfileId(req.aeroAuth!.user.id);
        const result = await paymentsService.markCashPaidByPassenger({
          userId: req.aeroAuth!.user.id,
          passengerProfileId: profileId,
          bookingId,
        });
        res.status(200).json({ success: true, ...result });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/bookings/:bookingId/dispute",
    requireAuth,
    requireRole("PASSENGER"),
    async (req, res, next) => {
      try {
        const bookingId = req.params.bookingId;
        if (typeof bookingId !== "string" || !bookingId) {
          throw new AppError("Booking ID is required.", 400, "VALIDATION_ERROR");
        }
        const body = parseBody(OpenMemberPaymentDisputeSchema, req.body ?? {});
        const profileId = await requirePassengerProfileId(req.aeroAuth!.user.id);
        const dispute = await paymentsService.openPaymentDispute({
          userId: req.aeroAuth!.user.id,
          role: "PASSENGER",
          bookingId,
          passengerProfileId: profileId,
          reason: body.reason,
        });
        res.status(201).json({ success: true, dispute });
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    "/bookings/:bookingId/receipt",
    requireAuth,
    requireRole("PASSENGER"),
    async (req, res, next) => {
      try {
        const bookingId = req.params.bookingId;
        if (typeof bookingId !== "string" || !bookingId) {
          throw new AppError("Booking ID is required.", 400, "VALIDATION_ERROR");
        }
        const profileId = await requirePassengerProfileId(req.aeroAuth!.user.id);
        const receipt = await paymentsService.getBookingMemberReceipt(
          req.aeroAuth!.user,
          profileId,
          bookingId,
        );
        res.status(200).json({ success: true, receipt });
      } catch (error) {
        next(error);
      }
    },
  );

  router.get("/:paymentId/receipt", requireAuth, async (req, res, next) => {
    try {
      const paymentId = req.params.paymentId;
      if (typeof paymentId !== "string" || !paymentId) {
        throw new AppError("Payment ID is required.", 400, "VALIDATION_ERROR");
      }
      const user = req.aeroAuth!.user;
      const profileId =
        user.role === "PASSENGER"
          ? await tripsRepository.getPassengerProfileIdByUserId(user.id)
          : null;
      const receipt = await paymentsService.getPaymentReceipt(user, profileId, paymentId);
      res.status(200).json({ success: true, receipt });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
