import {
  CreateBookingRequestSchema,
  JoinWaitingBookingSchema,
  RespondBookingRequestSchema,
  TransitionRideStateSchema,
  UpdateBookingDepartureModeSchema,
  UpdatePaymentPreferenceSchema,
} from "@aeropool/shared";
import { Router } from "express";
import { AppError } from "../../shared/errors/app-error.js";
import { createAuthMiddleware } from "../../shared/middleware/auth.middleware.js";
import { parseBody } from "../../shared/utils/validate.js";
import type { AuthRepository } from "../auth/auth.repository.js";
import type { AuthIdentityResolver } from "../auth/supabase-verifier.js";
import type { DriverDispatchService } from "../driver/dispatch.service.js";
import type { NotificationsService } from "../notifications/notifications.service.js";
import type { SafetyTrackingService } from "../safety/safety.service.js";
import type { TripsRepository } from "../trips/trips.repository.js";
import type { RideBookingsService } from "./bookings.service.js";

const DRIVER_MANAGED_RIDE_STATUSES = new Set([
  "DRIVER_ASSIGNED",
  "PICKUP",
  "IN_PROGRESS",
  "COMPLETED",
  "EXPIRED",
]);

export function createPassengerBookingsRouter(
  authRepository: AuthRepository,
  resolver: AuthIdentityResolver,
  tripsRepository: TripsRepository,
  bookingsService: RideBookingsService,
  dispatchService?: DriverDispatchService,
  assertBookingPaidForConfirm?: (bookingId: string) => Promise<void>,
  notificationHooks?: {
    notificationsService?: NotificationsService;
    safetyService?: SafetyTrackingService;
  },
  options?: {
    allowDriverManagedTransitions?: boolean;
    onSwitchPaymentPreference?: (
      passengerProfileId: string,
      bookingId: string,
      preferredPaymentMethod: "UPI" | "CASH",
    ) => Promise<void>;
  },
): Router {
  const router = Router();
  const { requireAuth, requireRole } = createAuthMiddleware(authRepository, resolver);
  const allowDriverManagedTransitions = Boolean(options?.allowDriverManagedTransitions);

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
        preferredPaymentMethod: body.preferredPaymentMethod,
        tollPaiseOverride: body.tollPaiseOverride,
      });
      if (notificationHooks?.notificationsService && notificationHooks.safetyService) {
        void notificationHooks.safetyService
          .getParticipantUserIds(booking.id)
          .then((userIds) =>
            notificationHooks.notificationsService!.notifyUsers({
              userIds,
              rideBookingId: booking.id,
              eventType: "RIDE_REQUEST",
              title: "New shared ride request",
              body: `Review and accept your ${booking.vehicleLabel} quote from BOM ${booking.pickupTerminal}.`,
              dedupeKey: `booking_req:${booking.id}`,
              url: "/passenger",
            }),
          )
          .catch(() => undefined);
      }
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
        preferredPaymentMethod: body.preferredPaymentMethod,
      });
      res.status(200).json({ success: true, booking });
    } catch (error) {
      next(error);
    }
  });

  router.patch("/:bookingId/payment-preference", async (req, res, next) => {
    try {
      const bookingId = req.params.bookingId;
      if (!bookingId) throw new AppError("Booking ID is required.", 400, "VALIDATION_ERROR");
      const body = parseBody(UpdatePaymentPreferenceSchema, req.body);
      const profileId = await requireProfileId(req.aeroAuth!.user.id);
      if (options?.onSwitchPaymentPreference) {
        await options.onSwitchPaymentPreference(
          profileId,
          bookingId,
          body.preferredPaymentMethod,
        );
      }
      const booking = await bookingsService.updatePaymentPreference({
        bookingId,
        passengerProfileId: profileId,
        preferredPaymentMethod: body.preferredPaymentMethod,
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
      if (notificationHooks?.notificationsService && notificationHooks.safetyService) {
        const cancellerUserId = req.aeroAuth!.user.id;
        void notificationHooks.safetyService
          .getParticipantUserIds(bookingId)
          .then((userIds) =>
            notificationHooks.notificationsService!.notifyUsers({
              userIds,
              rideBookingId: bookingId,
              eventType: "RIDE_CANCELLED",
              title:
                booking.status === "CANCELLED"
                  ? "Shared ride cancelled"
                  : "Passenger left shared booking",
              body:
                booking.status === "CANCELLED"
                  ? "Your shared ride booking has been cancelled."
                  : "A co-passenger cancelled. Remaining confirmed fares stay protected.",
              dedupeKey: `booking_cancel:${bookingId}:${cancellerUserId}`,
              url: "/passenger",
            }),
          )
          .catch(() => undefined);
      }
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
      if (!allowDriverManagedTransitions && DRIVER_MANAGED_RIDE_STATUSES.has(body.targetStatus)) {
        throw new AppError(
          "Passengers cannot directly trigger driver-managed ride transitions.",
          403,
          "FORBIDDEN_STATE_TRANSITION",
        );
      }
      if (body.targetStatus === "CONFIRMED" && assertBookingPaidForConfirm) {
        await assertBookingPaidForConfirm(bookingId);
      }
      const booking = await bookingsService.transitionState({
        bookingId,
        passengerProfileId: profileId,
        targetStatus: body.targetStatus,
        reason: body.reason,
      });
      if (
        body.targetStatus === "CONFIRMED" &&
        booking.status === "CONFIRMED" &&
        notificationHooks?.notificationsService &&
        notificationHooks.safetyService
      ) {
        void notificationHooks.safetyService
          .getParticipantUserIds(bookingId)
          .then((userIds) =>
            notificationHooks.notificationsService!.notifyUsers({
              userIds,
              rideBookingId: bookingId,
              eventType: "BOOKING_CONFIRMED",
              title: "Shared ride confirmed",
              body: `Your shared ${booking.vehicleLabel} at BOM ${booking.pickupTerminal} is confirmed and ready for driver dispatch.`,
              dedupeKey: `booking_confirmed:${bookingId}`,
              url: "/passenger",
            }),
          )
          .catch(() => undefined);
      }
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
      if (result.assigned && result.offer && notificationHooks?.notificationsService) {
        const offer = result.offer;
        void notificationHooks.notificationsService
          .resolveDriverUserId(offer.driverProfileId)
          .then((driverUserId) => {
            if (!driverUserId) return;
            return notificationHooks.notificationsService!.notifyUsers({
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

  return router;
}
