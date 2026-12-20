import {
  DriverCancelAssignmentSchema,
  MarkPassengerDropoffSchema,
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
import type { AuthRepository } from "../auth/auth.repository.js";
import type { AuthIdentityResolver } from "../auth/clerk-verifier.js";
import type { DriverDispatchRepository } from "./dispatch.repository.js";
import type { DriverDispatchService } from "./dispatch.service.js";

export function createDriverRouter(
  repository: AuthRepository,
  resolver: AuthIdentityResolver,
  dispatchRepository?: DriverDispatchRepository,
  dispatchService?: DriverDispatchService,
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
      res.status(200).json({ success: true, assignment });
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
      res.status(200).json({ success: true, ...result });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
