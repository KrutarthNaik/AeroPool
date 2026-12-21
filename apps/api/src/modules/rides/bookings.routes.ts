import {
  CreateBookingRequestSchema,
  JoinWaitingBookingSchema,
  RespondBookingRequestSchema,
  TransitionRideStateSchema,
  UpdateBookingDepartureModeSchema,
} from "@aeropool/shared";
import { Router } from "express";
import { AppError } from "../../shared/errors/app-error.js";
import { createAuthMiddleware } from "../../shared/middleware/auth.middleware.js";
import { parseBody } from "../../shared/utils/validate.js";
import type { AuthRepository } from "../auth/auth.repository.js";
import type { AuthIdentityResolver } from "../auth/clerk-verifier.js";
import type { DriverDispatchService } from "../driver/dispatch.service.js";
import type { TripsRepository } from "../trips/trips.repository.js";
import type { RideBookingsService } from "./bookings.service.js";

export function createPassengerBookingsRouter(
  authRepository: AuthRepository,
  resolver: AuthIdentityResolver,
  tripsRepository: TripsRepository,
  bookingsService: RideBookingsService,
  dispatchService?: DriverDispatchService,
  assertBookingPaidForConfirm?: (bookingId: string) => Promise<void>,
): Router {
  const router = Router();
  const { requireAuth, requireRole } = createAuthMiddleware(authRepository, resolver);

  router.use(requireAuth, requireRole("PASSENGER"));

  async function requireProfileId(userId: string): Promise<string> {
    const profileId = await tripsRepository.getPassengerProfileIdByUserId(userId);
    if (!profileId) {
      throw new AppError("Passenger profile not found.", 404, "PROFILE_NOT_FOUND");
    }
    return profileId;
  }

  router.get("/", async (req, res, next) => {
    try {
      const profileId = await requireProfileId(req.aeroAuth!.user.id);
      const bookings = await bookingsService.listBookings(profileId);
      res.status(200).json({ success: true, bookings });
    } catch (error) {
      next(error);
    }
  });

  router.get("/open", async (req, res, next) => {
    try {
      const terminal = req.query.terminalCode === "T1" ? "T1" : "T2";
      const allowCrossTerminal = req.query.allowCrossTerminal === "true";
      const bookings = await bookingsService.listOpenWaitingBookings(terminal, allowCrossTerminal);
      res.status(200).json({ success: true, bookings });
    } catch (error) {
      next(error);
    }
  });

  router.post("/", async (req, res, next) => {
    try {
      const body = parseBody(CreateBookingRequestSchema, req.body);
      const profileId = await requireProfileId(req.aeroAuth!.user.id);
      const booking = await bookingsService.createSharedBooking({
        tripId: body.tripId,
        passengerProfileId: profileId,
        candidateTripIds: body.candidateTripIds,
        departureMode: body.departureMode,
        tollPaiseOverride: body.tollPaiseOverride,
      });
      res.status(201).json({ success: true, booking });
    } catch (error) {
      next(error);
    }
  });

  router.post("/:bookingId/respond", async (req, res, next) => {
    try {
      const bookingId = req.params.bookingId;
      if (!bookingId) throw new AppError("Booking ID is required.", 400, "VALIDATION_ERROR");
      const body = parseBody(RespondBookingRequestSchema, req.body);
      const profileId = await requireProfileId(req.aeroAuth!.user.id);
      const booking = await bookingsService.respondToBooking({
        bookingId,
        passengerProfileId: profileId,
        action: body.action,
        expectedQuoteVersion: body.expectedQuoteVersion,
      });
      res.status(200).json({ success: true, booking });
    } catch (error) {
      next(error);
    }
  });

  router.post("/:bookingId/join", async (req, res, next) => {
    try {
      const bookingId = req.params.bookingId;
      if (!bookingId) throw new AppError("Booking ID is required.", 400, "VALIDATION_ERROR");
      const body = parseBody(JoinWaitingBookingSchema, req.body);
      const profileId = await requireProfileId(req.aeroAuth!.user.id);
      const booking = await bookingsService.joinWaitingBooking({
        bookingId,
        tripId: body.tripId,
        passengerProfileId: profileId,
      });
      res.status(200).json({ success: true, booking });
    } catch (error) {
      next(error);
    }
  });

  router.patch("/:bookingId/departure-mode", async (req, res, next) => {
    try {
      const bookingId = req.params.bookingId;
      if (!bookingId) throw new AppError("Booking ID is required.", 400, "VALIDATION_ERROR");
      const body = parseBody(UpdateBookingDepartureModeSchema, req.body);
      const profileId = await requireProfileId(req.aeroAuth!.user.id);
      const booking = await bookingsService.updateDepartureMode({
        bookingId,
        passengerProfileId: profileId,
        departureMode: body.departureMode,
      });
      res.status(200).json({ success: true, booking });
    } catch (error) {
      next(error);
    }
  });

  router.post("/:bookingId/cancel", async (req, res, next) => {
    try {
      const bookingId = req.params.bookingId;
      if (!bookingId) throw new AppError("Booking ID is required.", 400, "VALIDATION_ERROR");
      const profileId = await requireProfileId(req.aeroAuth!.user.id);
      const booking = await bookingsService.cancelBookingMember({
        bookingId,
        passengerProfileId: profileId,
      });
      res.status(200).json({ success: true, booking });
    } catch (error) {
      next(error);
    }
  });

  router.post("/:bookingId/transition", async (req, res, next) => {
    try {
      const bookingId = req.params.bookingId;
      if (!bookingId) throw new AppError("Booking ID is required.", 400, "VALIDATION_ERROR");
      const body = parseBody(TransitionRideStateSchema, req.body);
      const profileId = await requireProfileId(req.aeroAuth!.user.id);
      if (body.targetStatus === "CONFIRMED" && assertBookingPaidForConfirm) {
        await assertBookingPaidForConfirm(bookingId);
      }
      const booking = await bookingsService.transitionState({
        bookingId,
        passengerProfileId: profileId,
        targetStatus: body.targetStatus,
        reason: body.reason,
      });
      res.status(200).json({ success: true, booking });
    } catch (error) {
      next(error);
    }
  });

  router.post("/:bookingId/dispatch", async (req, res, next) => {
    try {
      if (!dispatchService) {
        throw new AppError("Dispatch service unavailable.", 503, "SERVICE_UNAVAILABLE");
      }
      const bookingId = req.params.bookingId;
      if (!bookingId) throw new AppError("Booking ID is required.", 400, "VALIDATION_ERROR");
      const profileId = await requireProfileId(req.aeroAuth!.user.id);
      const mine = await bookingsService.listBookings(profileId);
      if (!mine.some((b) => b.id === bookingId)) {
        throw new AppError("Booking not found.", 404, "BOOKING_NOT_FOUND");
      }
      const result = await dispatchService.dispatchBooking(bookingId);
      res.status(200).json({ success: true, ...result });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
