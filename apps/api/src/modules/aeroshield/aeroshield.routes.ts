import {
  AcceptCodeOfConductSchema,
  ActivateGuardianShareSchema,
  ConfirmManifestSchema,
  CreateRestrictionAppealSchema,
  CreateSafetyBlockSchema,
  CreateTripCompanionSchema,
  CreateTrustedContactSchema,
  EmergencyLocationConsentSchema,
  EmergencyLocationUpdateSchema,
  PostRideArrivalCheckInSchema,
  RequestGenderEligibilitySchema,
  SafetyCenterActionSchema,
  SafetyCheckInRespondSchema,
  TriggerAeroShieldSosSchema,
  UpdateTrustedContactSchema,
} from "@aeropool/shared";
import { Router } from "express";
import { AppError } from "../../shared/errors/app-error.js";
import { createAuthMiddleware } from "../../shared/middleware/auth.middleware.js";
import { createRateLimiter } from "../../shared/middleware/rate-limiter.js";
import { parseBody } from "../../shared/utils/validate.js";
import type { AuthRepository } from "../auth/auth.repository.js";
import type { AuthIdentityResolver } from "../auth/supabase-verifier.js";
import type { AeroShieldService } from "./aeroshield.service.js";

export function createAeroShieldRouter(
  authRepository: AuthRepository,
  resolver: AuthIdentityResolver,
  aeroShieldService: AeroShieldService,
): Router {
  const router = Router();
  const { requireAuth, requireAuthAllowSuspended, requireRole } = createAuthMiddleware(
    authRepository,
    resolver,
  );

  // Restriction appeals must remain reachable by suspended accounts so human review works fairly.
  router.get("/appeals", requireAuthAllowSuspended, async (req, res, next) => {
    try {
      const appeals = await aeroShieldService.listOwnAppeals(req.aeroAuth!.user);
      res.status(200).json({ success: true, appeals });
    } catch (error) {
      next(error);
    }
  });

  router.post("/appeals", requireAuthAllowSuspended, async (req, res, next) => {
    try {
      const data = parseBody(CreateRestrictionAppealSchema, req.body);
      const appeal = await aeroShieldService.createAppeal(req.aeroAuth!.user, data.reason);
      res.status(201).json({ success: true, appeal });
    } catch (error) {
      next(error);
    }
  });

  // All other AeroShield routes require an active authenticated account.
  router.use(requireAuth);

  // Generous emergency rate limit (prevents runaway loops while never blocking genuine SOS retries)
  const sosLimiter = createRateLimiter({
    windowMs: 60_000,
    maxAttempts: 30,
    keyPrefix: "aeroshield-sos",
  });

  // AeroShield 2.0: Advanced Emergency SOS & Silent SOS (never delayed for GPS or unpaid fares)
  router.post("/sos", sosLimiter, async (req, res, next) => {
    try {
      const data = parseBody(TriggerAeroShieldSosSchema, req.body ?? {});
      const incident = await aeroShieldService.triggerAdvancedSos(req.aeroAuth!.user, data);
      res.status(201).json({ success: true, incident });
    } catch (error) {
      next(error);
    }
  });

  router.get("/incidents/my", async (req, res, next) => {
    try {
      const incidents = await aeroShieldService.listOwnEmergencyIncidents(req.aeroAuth!.user);
      res.status(200).json({ success: true, incidents });
    } catch (error) {
      next(error);
    }
  });

  router.post("/incidents/:incidentId/location", async (req, res, next) => {
    try {
      const incidentId = req.params.incidentId;
      if (typeof incidentId !== "string" || !incidentId) {
        throw new AppError("Incident ID is required.", 400, "VALIDATION_ERROR");
      }
      const data = parseBody(EmergencyLocationUpdateSchema, req.body);
      const point = await aeroShieldService.recordPassengerEmergencyLocation(
        req.aeroAuth!.user,
        incidentId,
        data,
      );
      res.status(201).json({ success: true, point });
    } catch (error) {
      next(error);
    }
  });

  router.post("/incidents/:incidentId/location-consent", async (req, res, next) => {
    try {
      const incidentId = req.params.incidentId;
      if (typeof incidentId !== "string" || !incidentId) {
        throw new AppError("Incident ID is required.", 400, "VALIDATION_ERROR");
      }
      const data = parseBody(EmergencyLocationConsentSchema, req.body);
      const incident = await aeroShieldService.updateEmergencyLocationConsent(
        req.aeroAuth!.user,
        incidentId,
        data,
      );
      res.status(200).json({ success: true, incident });
    } catch (error) {
      next(error);
    }
  });

  router.get("/profile", async (req, res, next) => {
    try {
      const profile = await aeroShieldService.getProfile(req.aeroAuth!.user);
      res.status(200).json({ success: true, profile });
    } catch (error) {
      next(error);
    }
  });

  router.post("/code-of-conduct/accept", async (req, res, next) => {
    try {
      const data = parseBody(AcceptCodeOfConductSchema, req.body);
      const profile = await aeroShieldService.acceptCodeOfConduct(
        req.aeroAuth!.user,
        data.version,
      );
      res.status(200).json({ success: true, profile });
    } catch (error) {
      next(error);
    }
  });

  router.post("/gender-eligibility/request", async (req, res, next) => {
    try {
      const data = parseBody(RequestGenderEligibilitySchema, req.body);
      const profile = await aeroShieldService.requestGenderEligibility(
        req.aeroAuth!.user,
        data.notes,
      );
      res.status(200).json({ success: true, profile });
    } catch (error) {
      next(error);
    }
  });

  // Trip companions (adult accompanying travellers verification)
  router.get("/trips/:tripId/companions", requireRole("PASSENGER", "ADMIN"), async (req, res, next) => {
    try {
      const tripId = req.params.tripId;
      if (typeof tripId !== "string" || !tripId) {
        throw new AppError("Trip ID is required.", 400, "VALIDATION_ERROR");
      }
      const companions = await aeroShieldService.listTripCompanions(req.aeroAuth!.user, tripId);
      res.status(200).json({ success: true, companions });
    } catch (error) {
      next(error);
    }
  });

  router.post("/trips/:tripId/companions", requireRole("PASSENGER"), async (req, res, next) => {
    try {
      const tripId = req.params.tripId;
      if (typeof tripId !== "string" || !tripId) {
        throw new AppError("Trip ID is required.", 400, "VALIDATION_ERROR");
      }
      const data = parseBody(CreateTripCompanionSchema, req.body);
      const companion = await aeroShieldService.addTripCompanion(req.aeroAuth!.user, tripId, {
        fullName: data.fullName,
        isAdult: data.isAdult,
        linkedUserEmail: data.linkedUserEmail || undefined,
        documentType: data.documentType,
        documentReferenceMasked: data.documentReferenceMasked || undefined,
      });
      res.status(201).json({ success: true, companion });
    } catch (error) {
      next(error);
    }
  });

  router.delete("/companions/:companionId", requireRole("PASSENGER"), async (req, res, next) => {
    try {
      const companionId = req.params.companionId;
      if (typeof companionId !== "string" || !companionId) {
        throw new AppError("Companion ID is required.", 400, "VALIDATION_ERROR");
      }
      await aeroShieldService.deleteTripCompanion(req.aeroAuth!.user, companionId);
      res.status(200).json({ success: true });
    } catch (error) {
      next(error);
    }
  });

  // Trusted contacts (Guardian Mode)
  router.get("/trusted-contacts", async (req, res, next) => {
    try {
      const contacts = await aeroShieldService.listTrustedContacts(req.aeroAuth!.user);
      res.status(200).json({ success: true, contacts });
    } catch (error) {
      next(error);
    }
  });

  router.post("/trusted-contacts", async (req, res, next) => {
    try {
      const data = parseBody(CreateTrustedContactSchema, req.body);
      const contact = await aeroShieldService.createTrustedContact(req.aeroAuth!.user, {
        name: data.name,
        relationship: data.relationship,
        phone: data.phone,
        email: data.email || undefined,
        notifyOnBoarding: data.notifyOnBoarding,
        notifyOnStart: data.notifyOnStart,
        notifyOnDelay: data.notifyOnDelay,
        notifyOnSafetyAlert: data.notifyOnSafetyAlert,
        notifyOnDropoff: data.notifyOnDropoff,
      });
      res.status(201).json({ success: true, contact });
    } catch (error) {
      next(error);
    }
  });

  router.patch("/trusted-contacts/:contactId", async (req, res, next) => {
    try {
      const contactId = req.params.contactId;
      if (typeof contactId !== "string" || !contactId) {
        throw new AppError("Contact ID is required.", 400, "VALIDATION_ERROR");
      }
      const data = parseBody(UpdateTrustedContactSchema, req.body);
      const contact = await aeroShieldService.updateTrustedContact(
        req.aeroAuth!.user,
        contactId,
        data,
      );
      res.status(200).json({ success: true, contact });
    } catch (error) {
      next(error);
    }
  });

  router.delete("/trusted-contacts/:contactId", async (req, res, next) => {
    try {
      const contactId = req.params.contactId;
      if (typeof contactId !== "string" || !contactId) {
        throw new AppError("Contact ID is required.", 400, "VALIDATION_ERROR");
      }
      await aeroShieldService.deleteTrustedContact(req.aeroAuth!.user, contactId);
      res.status(200).json({ success: true });
    } catch (error) {
      next(error);
    }
  });

  // Guardian Mode activation on an active booking
  router.post("/rides/:bookingId/guardian/activate", requireRole("PASSENGER"), async (req, res, next) => {
    try {
      const bookingId = req.params.bookingId;
      if (typeof bookingId !== "string" || !bookingId) {
        throw new AppError("Booking ID is required.", 400, "VALIDATION_ERROR");
      }
      const data = parseBody(ActivateGuardianShareSchema, req.body ?? {});
      const result = await aeroShieldService.activateGuardianMode(
        req.aeroAuth!.user,
        bookingId,
        data,
      );
      res.status(201).json({ success: true, ...result });
    } catch (error) {
      next(error);
    }
  });

  // Mutual boarding manifest & post-ride safe arrival confirmation
  router.get("/rides/:bookingId/manifest", async (req, res, next) => {
    try {
      const bookingId = req.params.bookingId;
      if (typeof bookingId !== "string" || !bookingId) {
        throw new AppError("Booking ID is required.", 400, "VALIDATION_ERROR");
      }
      const manifest = await aeroShieldService.getBookingManifest(req.aeroAuth!.user, bookingId);
      res.status(200).json({ success: true, manifest });
    } catch (error) {
      next(error);
    }
  });

  router.post("/rides/:bookingId/manifest/confirm", requireRole("PASSENGER"), async (req, res, next) => {
    try {
      const bookingId = req.params.bookingId;
      if (typeof bookingId !== "string" || !bookingId) {
        throw new AppError("Booking ID is required.", 400, "VALIDATION_ERROR");
      }
      const data = parseBody(ConfirmManifestSchema, req.body);
      const manifest = await aeroShieldService.confirmBookingManifest(
        req.aeroAuth!.user,
        bookingId,
        data.manifestVersion,
      );
      res.status(200).json({ success: true, manifest });
    } catch (error) {
      next(error);
    }
  });

  router.post("/rides/:bookingId/safe-arrival", requireRole("PASSENGER"), async (req, res, next) => {
    try {
      const bookingId = req.params.bookingId;
      if (typeof bookingId !== "string" || !bookingId) {
        throw new AppError("Booking ID is required.", 400, "VALIDATION_ERROR");
      }
      const data = req.body && Object.keys(req.body).length > 0
        ? parseBody(PostRideArrivalCheckInSchema, req.body)
        : undefined;
      const result = await aeroShieldService.confirmSafeArrival(
        req.aeroAuth!.user,
        bookingId,
        data,
      );
      res.status(200).json({ success: true, ...result });
    } catch (error) {
      next(error);
    }
  });

  // Proactive monitoring & private check-ins
  router.get("/rides/:bookingId/monitoring", async (req, res, next) => {
    try {
      const bookingId = req.params.bookingId;
      if (typeof bookingId !== "string" || !bookingId) {
        throw new AppError("Booking ID is required.", 400, "VALIDATION_ERROR");
      }
      const monitoring = await aeroShieldService.getRideMonitoring(req.aeroAuth!.user, bookingId);
      res.status(200).json({ success: true, monitoring });
    } catch (error) {
      next(error);
    }
  });

  router.post("/rides/:bookingId/check-ins", async (req, res, next) => {
    try {
      const bookingId = req.params.bookingId;
      if (typeof bookingId !== "string" || !bookingId) {
        throw new AppError("Booking ID is required.", 400, "VALIDATION_ERROR");
      }
      const data = parseBody(SafetyCheckInRespondSchema, req.body);
      const checkIn = await aeroShieldService.createUserCheckIn(
        req.aeroAuth!.user,
        bookingId,
        data.response,
        data.notes,
      );
      res.status(201).json({ success: true, checkIn });
    } catch (error) {
      next(error);
    }
  });

  router.post("/check-ins/:checkInId/respond", async (req, res, next) => {
    try {
      const checkInId = req.params.checkInId;
      if (typeof checkInId !== "string" || !checkInId) {
        throw new AppError("Check-in ID is required.", 400, "VALIDATION_ERROR");
      }
      const data = parseBody(SafetyCheckInRespondSchema, req.body);
      const checkIn = await aeroShieldService.respondToCheckIn(
        req.aeroAuth!.user,
        checkInId,
        data.response,
        data.notes,
      );
      res.status(200).json({ success: true, checkIn });
    } catch (error) {
      next(error);
    }
  });

  // Discreet Safety Center & Safe Exit
  router.post("/safety-center/actions", async (req, res, next) => {
    try {
      const data = parseBody(SafetyCenterActionSchema, req.body);
      const result = await aeroShieldService.handleSafetyCenterAction(req.aeroAuth!.user, data);
      res.status(201).json({ success: true, ...result });
    } catch (error) {
      next(error);
    }
  });

  // Reporter can only view their own confidential reports (never co-passengers' or reported subjects'!)
  router.get("/reports/my", async (req, res, next) => {
    try {
      const reports = await aeroShieldService.listOwnSafetyReports(req.aeroAuth!.user);
      res.status(200).json({ success: true, reports });
    } catch (error) {
      next(error);
    }
  });

  // Never Match Again private blocks
  router.get("/blocks", async (req, res, next) => {
    try {
      const blocks = await aeroShieldService.listOwnBlocks(req.aeroAuth!.user);
      res.status(200).json({ success: true, blocks });
    } catch (error) {
      next(error);
    }
  });

  router.post("/blocks", async (req, res, next) => {
    try {
      const data = parseBody(CreateSafetyBlockSchema, req.body);
      const block = await aeroShieldService.blockUser(req.aeroAuth!.user, data);
      res.status(201).json({ success: true, block });
    } catch (error) {
      next(error);
    }
  });

  router.delete("/blocks/:blockId", async (req, res, next) => {
    try {
      const blockId = req.params.blockId;
      if (typeof blockId !== "string" || !blockId) {
        throw new AppError("Block ID is required.", 400, "VALIDATION_ERROR");
      }
      await aeroShieldService.revokeBlock(req.aeroAuth!.user, blockId);
      res.status(200).json({ success: true });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
