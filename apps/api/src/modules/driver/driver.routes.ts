import {
  ConfirmCashReceiptSchema,
  DriverCancelAssignmentSchema,
  MarkNoShowSchema,
  MarkPassengerDropoffSchema,
  OpenMemberPaymentDisputeSchema,
  RespondAssignmentSchema,
  UpdateDriverAvailabilitySchema,
  UpdateDriverVehicleSchema,
  UpdateDriverVerificationSchema,
  VerifyBoardingOtpSchema,
  type DriverDashboardDto,
} from "@aeropool/shared";
import { Router } from "express";
import { AppError } from "../../shared/errors/app-error.js";
import { createAuthMiddleware } from "../../shared/middleware/auth.middleware.js";
import { parseBody } from "../../shared/utils/validate.js";
import type { RealtimeHub } from "../../realtime/socket.js";
import type { NotificationsService } from "../notifications/notifications.service.js";
import type { SafetyTrackingService } from "../safety/safety.service.js";
import type { AeroShieldService } from "../aeroshield/aeroshield.service.js";
import type { AuthRepository } from "../auth/auth.repository.js";
import type { AuthIdentityResolver } from "../auth/supabase-verifier.js";
import type { PaymentsService } from "../payments/payments.service.js";
import type { DriverDispatchRepository } from "./dispatch.repository.js";
import type { DriverDispatchService } from "./dispatch.service.js";

export function createDriverRouter(
  repository: AuthRepository,
  resolver: AuthIdentityResolver,
  dispatchRepository?: DriverDispatchRepository,
  dispatchService?: DriverDispatchService,
  realtimeHooks?: {
    realtimeHub?: RealtimeHub;
    safetyService?: SafetyTrackingService;
    notificationsService?: NotificationsService;
    aeroShieldService?: AeroShieldService;
    paymentsService?: PaymentsService;
  },
): Router {
  const router = Router();
  const { requireAuth, requireRole } = createAuthMiddleware(repository, resolver);

  router.use(requireAuth, requireRole("DRIVER"));

  async function requireDriverProfileId(userId: string): Promise<string> {
    if (!dispatchRepository) {
      throw new AppError("Dispatch service unavailable.", 503, "SERVICE_UNAVAILABLE");
    }
    const profileId = await dispatchRepository.getDriverProfileIdByUserId(userId);
    if (!profileId) {
      throw new AppError("Driver profile not found.", 404, "PROFILE_NOT_FOUND");
    }
    return profileId;
  }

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
        insuranceExpiryDate: data.insuranceExpiryDate
          ? new Date(data.insuranceExpiryDate)
          : undefined,
        permitExpiryDate: data.permitExpiryDate ? new Date(data.permitExpiryDate) : undefined,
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

  router.get("/console", async (req, res, next) => {
    try {
      if (!dispatchRepository) {
        throw new AppError("Dispatch service unavailable.", 503, "SERVICE_UNAVAILABLE");
      }
      const consoleDto = await dispatchRepository.getDriverConsole(req.aeroAuth!.user.id);
      if (!consoleDto) {
        throw new AppError("Driver profile not found.", 404, "PROFILE_NOT_FOUND");
      }
      res.status(200).json(consoleDto);
    } catch (error) {
      next(error);
    }
  });

  router.patch("/vehicle", async (req, res, next) => {
    try {
      if (!dispatchRepository) {
        throw new AppError("Dispatch service unavailable.", 503, "SERVICE_UNAVAILABLE");
      }
      const data = parseBody(UpdateDriverVehicleSchema, req.body);
      await dispatchRepository.updateVehicleProfile(req.aeroAuth!.user.id, data);
      const consoleDto = await dispatchRepository.getDriverConsole(req.aeroAuth!.user.id);
      if (consoleDto?.activeAssignment && realtimeHooks?.aeroShieldService) {
        const svc = realtimeHooks.aeroShieldService as {
          handleDriverOrVehicleChange?: (
            bookingId: string,
            reason: string,
            vehicleColorChanged?: boolean,
          ) => Promise<unknown>;
          handleDriverOrCompositionChange: (bookingId: string, reason: string) => Promise<unknown>;
        };
        if (typeof svc.handleDriverOrVehicleChange === "function") {
          void svc
            .handleDriverOrVehicleChange(
              consoleDto.activeAssignment.rideBookingId,
              "Assigned vehicle details were updated.",
              Boolean(data.vehicleColor),
            )
            .catch(() => undefined);
        } else {
          void svc
            .handleDriverOrCompositionChange(
              consoleDto.activeAssignment.rideBookingId,
              "Assigned vehicle details were updated.",
            )
            .catch(() => undefined);
        }
      }
      res.status(200).json(consoleDto);
    } catch (error) {
      next(error);
    }
  });

  router.patch("/availability", async (req, res, next) => {
    try {
      if (!dispatchRepository) {
        throw new AppError("Dispatch service unavailable.", 503, "SERVICE_UNAVAILABLE");
      }
      const data = parseBody(UpdateDriverAvailabilitySchema, req.body);
      await dispatchRepository.updateAvailability(req.aeroAuth!.user.id, data);
      const consoleDto = await dispatchRepository.getDriverConsole(req.aeroAuth!.user.id);
      res.status(200).json(consoleDto);
    } catch (error) {
      next(error);
    }
  });

  router.post("/assignments/:assignmentId/respond", async (req, res, next) => {
    try {
      if (!dispatchService) {
        throw new AppError("Dispatch service unavailable.", 503, "SERVICE_UNAVAILABLE");
      }
      const assignmentId = req.params.assignmentId;
      if (!assignmentId) throw new AppError("Assignment ID is required.", 400, "VALIDATION_ERROR");
      const data = parseBody(RespondAssignmentSchema, req.body);
      const profileId = await requireDriverProfileId(req.aeroAuth!.user.id);
      const result = await dispatchService.respondToAssignment(
        assignmentId,
        profileId,
        data.action,
        data.reason,
      );
      if (data.action === "ACCEPT" && realtimeHooks?.aeroShieldService) {
        await realtimeHooks.aeroShieldService
          .handleDriverOrCompositionChange(
            result.assignment.rideBookingId,
            "An assigned driver and vehicle have been confirmed.",
          )
          .catch(() => undefined);
      }
      res.status(200).json({ success: true, ...result });
    } catch (error) {
      next(error);
    }
  });

  router.post("/assignments/:assignmentId/pickup", async (req, res, next) => {
    try {
      const assignmentId = req.params.assignmentId;
      if (!assignmentId) throw new AppError("Assignment ID is required.", 400, "VALIDATION_ERROR");
      const profileId = await requireDriverProfileId(req.aeroAuth!.user.id);
      const assignment = await dispatchRepository!.startPickup(assignmentId, profileId);
      realtimeHooks?.realtimeHub?.emitRideStatus(assignment.rideBookingId, {
        bookingId: assignment.rideBookingId,
        status: assignment.bookingStatus,
        event: "DRIVER_ARRIVED",
      });
      if (realtimeHooks?.safetyService && realtimeHooks?.notificationsService) {
        const userIds = await realtimeHooks.safetyService.getParticipantUserIds(
          assignment.rideBookingId,
        );
        await realtimeHooks.notificationsService.notifyUsers({
          userIds,
          rideBookingId: assignment.rideBookingId,
          eventType: "DRIVER_ARRIVED",
          title: `Cab arriving at BOM ${assignment.pickupTerminal}`,
          body: `${assignment.vehicleLabel} is heading to the terminal pickup zone. Keep your boarding OTP ready.`,
        });
      }
      res.status(200).json({ success: true, assignment });
    } catch (error) {
      next(error);
    }
  });

  router.post("/assignments/:assignmentId/verify-otp", async (req, res, next) => {
    try {
      const assignmentId = req.params.assignmentId;
      if (!assignmentId) throw new AppError("Assignment ID is required.", 400, "VALIDATION_ERROR");
      const data = parseBody(VerifyBoardingOtpSchema, req.body);
      const profileId = await requireDriverProfileId(req.aeroAuth!.user.id);
      const assignment = await dispatchRepository!.verifyBoardingOtp(
        assignmentId,
        profileId,
        data.bookingMemberId,
        data.otp,
      );
      realtimeHooks?.realtimeHub?.emitRideStatus(assignment.rideBookingId, {
        bookingId: assignment.rideBookingId,
        status: assignment.bookingStatus,
        event: "PASSENGER_BOARDED",
      });
      if (realtimeHooks?.aeroShieldService) {
        void realtimeHooks.aeroShieldService
          .notifyGuardiansForBookingEvent(
            assignment.rideBookingId,
            "GUARDIAN_BOARDED",
            "Verified passenger boarding OTP completed at Mumbai Airport.",
          )
          .catch(() => undefined);
      }
      res.status(200).json({ success: true, assignment });
    } catch (error) {
      next(error);
    }
  });

  router.post("/assignments/:assignmentId/start", async (req, res, next) => {
    try {
      const assignmentId = req.params.assignmentId;
      if (!assignmentId) throw new AppError("Assignment ID is required.", 400, "VALIDATION_ERROR");
      const profileId = await requireDriverProfileId(req.aeroAuth!.user.id);
      const assignment = await dispatchRepository!.startTrip(assignmentId, profileId);
      realtimeHooks?.realtimeHub?.emitRideStatus(assignment.rideBookingId, {
        bookingId: assignment.rideBookingId,
        status: assignment.bookingStatus,
        event: "TRIP_STARTED",
      });
      if (realtimeHooks?.aeroShieldService) {
        realtimeHooks.aeroShieldService.markTripStarted(assignment.rideBookingId);
        void realtimeHooks.aeroShieldService
          .notifyGuardiansForBookingEvent(
            assignment.rideBookingId,
            "GUARDIAN_TRIP_STARTED",
            "The AeroPool airport journey has started.",
          )
          .catch(() => undefined);
      }
      res.status(200).json({ success: true, assignment });
    } catch (error) {
      next(error);
    }
  });

  router.post("/assignments/:assignmentId/dropoff", async (req, res, next) => {
    try {
      const assignmentId = req.params.assignmentId;
      if (!assignmentId) throw new AppError("Assignment ID is required.", 400, "VALIDATION_ERROR");
      const data = parseBody(MarkPassengerDropoffSchema, req.body);
      const profileId = await requireDriverProfileId(req.aeroAuth!.user.id);
      const assignment = await dispatchRepository!.markPassengerDropoff(
        assignmentId,
        profileId,
        data.bookingMemberId,
      );
      const droppedStop = assignment.stops.find((s) => s.bookingMemberId === data.bookingMemberId);
      if (realtimeHooks?.notificationsService && droppedStop) {
        const paxUserId = await dispatchRepository!.getPassengerUserIdForMember(
          data.bookingMemberId,
        );
        if (paxUserId) {
          void realtimeHooks.notificationsService
            .notifyUsers({
              userIds: [paxUserId],
              rideBookingId: assignment.rideBookingId,
              eventType: "PAYMENT_DUE",
              title: "Journey completed — payment due",
              body: `Please pay your locked fare of ₹${(droppedStop.lockedFarePaise / 100).toFixed(2)} via UPI or Cash.`,
              dedupeKey: `payment_due:${data.bookingMemberId}`,
              url: "/passenger",
            })
            .catch(() => undefined);
        }
      }
      if (realtimeHooks?.paymentsService && assignment.bookingStatus === "COMPLETED") {
        await realtimeHooks.paymentsService
          .syncRideSettlementLedger(assignment.rideBookingId)
          .catch(() => undefined);
      }
      realtimeHooks?.realtimeHub?.emitRideStatus(assignment.rideBookingId, {
        bookingId: assignment.rideBookingId,
        status: assignment.bookingStatus,
        event: assignment.bookingStatus === "COMPLETED" ? "RIDE_COMPLETED" : "PASSENGER_DROPPED_OFF",
      });
      if (realtimeHooks?.aeroShieldService) {
        await realtimeHooks.aeroShieldService
          .handleDropoffSequenceCheck(assignment.rideBookingId, data.bookingMemberId)
          .catch(() => undefined);
      }
      if (assignment.bookingStatus === "COMPLETED") {
        realtimeHooks?.aeroShieldService?.clearRideBuffer(assignment.rideBookingId);
        await realtimeHooks?.safetyService?.stopTrackingForRide(
          assignment.rideBookingId,
          "RIDE_COMPLETED",
        );
        if (realtimeHooks?.safetyService && realtimeHooks?.notificationsService) {
          const userIds = await realtimeHooks.safetyService.getParticipantUserIds(
            assignment.rideBookingId,
          );
          await realtimeHooks.notificationsService.notifyUsers({
            userIds,
            rideBookingId: assignment.rideBookingId,
            eventType: "RIDE_COMPLETED",
            title: "Ride completed safely",
            body: "Live GPS sharing has automatically stopped. Rate your ride or report any safety issue.",
          });
        }
      }
      res.status(200).json({ success: true, assignment });
    } catch (error) {
      next(error);
    }
  });

  router.post("/assignments/:assignmentId/no-show", async (req, res, next) => {
    try {
      const assignmentId = req.params.assignmentId;
      if (!assignmentId) throw new AppError("Assignment ID is required.", 400, "VALIDATION_ERROR");
      const data = parseBody(MarkNoShowSchema, req.body);
      const profileId = await requireDriverProfileId(req.aeroAuth!.user.id);
      const assignment = await dispatchRepository!.markPassengerNoShow(
        assignmentId,
        profileId,
        data.bookingMemberId,
        req.aeroAuth!.user.id,
        data.reason,
      );
      res.status(200).json({ success: true, assignment });
    } catch (error) {
      next(error);
    }
  });

  router.post("/assignments/:assignmentId/confirm-cash", async (req, res, next) => {
    try {
      if (!realtimeHooks?.paymentsService) {
        throw new AppError("Payments service unavailable.", 503, "SERVICE_UNAVAILABLE");
      }
      const assignmentId = req.params.assignmentId;
      if (!assignmentId) throw new AppError("Assignment ID is required.", 400, "VALIDATION_ERROR");
      const data = parseBody(ConfirmCashReceiptSchema, req.body);
      const profileId = await requireDriverProfileId(req.aeroAuth!.user.id);
      const result = await realtimeHooks.paymentsService.confirmCashReceiptByDriver({
        driverUserId: req.aeroAuth!.user.id,
        driverProfileId: profileId,
        assignmentId,
        bookingMemberId: data.bookingMemberId,
      });
      res.status(200).json({ success: true, ...result });
    } catch (error) {
      next(error);
    }
  });

  router.post("/assignments/:assignmentId/dispute-payment", async (req, res, next) => {
    try {
      if (!realtimeHooks?.paymentsService) {
        throw new AppError("Payments service unavailable.", 503, "SERVICE_UNAVAILABLE");
      }
      const assignmentId = req.params.assignmentId;
      if (!assignmentId) throw new AppError("Assignment ID is required.", 400, "VALIDATION_ERROR");
      const data = parseBody(OpenMemberPaymentDisputeSchema, req.body);
      if (!data.bookingMemberId) {
        throw new AppError("bookingMemberId is required for driver disputes.", 400, "VALIDATION_ERROR");
      }
      const profileId = await requireDriverProfileId(req.aeroAuth!.user.id);
      const consoleData = await dispatchRepository!.getDriverConsole(req.aeroAuth!.user.id);
      const assignment =
        consoleData?.activeAssignment?.id === assignmentId
          ? consoleData.activeAssignment
          : consoleData?.tripHistory.find((a) => a.id === assignmentId);
      if (!assignment) {
        throw new AppError("Assignment not found.", 404, "ASSIGNMENT_NOT_FOUND");
      }
      const dispute = await realtimeHooks.paymentsService.openPaymentDispute({
        userId: req.aeroAuth!.user.id,
        role: "DRIVER",
        bookingId: assignment.rideBookingId,
        driverProfileId: profileId,
        bookingMemberId: data.bookingMemberId,
        reason: data.reason,
      });
      res.status(201).json({ success: true, dispute });
    } catch (error) {
      next(error);
    }
  });

  router.post("/assignments/:assignmentId/cancel", async (req, res, next) => {
    try {
      if (!dispatchService) {
        throw new AppError("Dispatch service unavailable.", 503, "SERVICE_UNAVAILABLE");
      }
      const assignmentId = req.params.assignmentId;
      if (!assignmentId) throw new AppError("Assignment ID is required.", 400, "VALIDATION_ERROR");
      const data = parseBody(DriverCancelAssignmentSchema, req.body);
      const profileId = await requireDriverProfileId(req.aeroAuth!.user.id);
      const result = await dispatchService.cancelAcceptedAssignment(
        assignmentId,
        profileId,
        data.reason,
      );
      if (realtimeHooks?.aeroShieldService) {
        await realtimeHooks.aeroShieldService
          .handleDriverOrCompositionChange(
            result.assignment.rideBookingId,
            "Assigned driver cancelled — renewed manifest consent is required for the replacement driver.",
          )
          .catch(() => undefined);
      }
      realtimeHooks?.realtimeHub?.emitRideStatus(result.assignment.rideBookingId, {
        bookingId: result.assignment.rideBookingId,
        status: result.assignment.bookingStatus,
        event: "DRIVER_CANCELLED",
      });
      if (realtimeHooks?.safetyService && realtimeHooks?.notificationsService) {
        const userIds = await realtimeHooks.safetyService.getParticipantUserIds(
          result.assignment.rideBookingId,
        );
        await realtimeHooks.notificationsService.notifyUsers({
          userIds,
          rideBookingId: result.assignment.rideBookingId,
          eventType: "RIDE_CANCELLED",
          title: "Driver cancelled — reassigning cab",
          body: "Your ride is being automatically reassigned to another verified partner driver.",
        });
      }
      res.status(200).json({ success: true, ...result });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
