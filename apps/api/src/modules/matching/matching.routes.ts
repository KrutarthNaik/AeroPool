import { ConfirmMatchRequestSchema, FindMatchesQuerySchema } from "@aeropool/shared";
import { Router } from "express";
import { AppError } from "../../shared/errors/app-error.js";
import { createAuthMiddleware } from "../../shared/middleware/auth.middleware.js";
import { parseBody } from "../../shared/utils/validate.js";
import type { AuthRepository } from "../auth/auth.repository.js";
import type { AuthIdentityResolver } from "../auth/supabase-verifier.js";
import type { NotificationsService } from "../notifications/notifications.service.js";
import type { TripsRepository } from "../trips/trips.repository.js";
import type { MatchingEngine } from "./matching.engine.js";
import type { MatchingRepository } from "./matching.repository.js";

export function createPassengerMatchesRouter(
  authRepository: AuthRepository,
  resolver: AuthIdentityResolver,
  tripsRepository: TripsRepository,
  matchingRepository: MatchingRepository,
  matchingEngine: MatchingEngine,
  notificationsService?: NotificationsService,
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
      await matchingRepository.expireStaleMatchGroups();
      const matchGroups = await matchingRepository.listMatchGroupsForPassenger(profileId);
      res.status(200).json({ success: true, matchGroups });
    } catch (error) {
      next(error);
    }
  });

  router.get("/candidates/:tripId", async (req, res, next) => {
    try {
      const tripId = req.params.tripId;
      if (!tripId) {
        throw new AppError("Trip ID is required.", 400, "VALIDATION_ERROR");
      }
      const query = parseBody(FindMatchesQuerySchema, req.query);
      const profileId = await requireProfileId(req.aeroAuth!.user.id);
      const result = await matchingEngine.findMatchCandidates(
        tripId,
        profileId,
        query.maxGroups,
      );
      res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  });

  router.post("/confirm", async (req, res, next) => {
    try {
      const body = parseBody(ConfirmMatchRequestSchema, req.body);
      const profileId = await requireProfileId(req.aeroAuth!.user.id);

      const allocationInput = await matchingEngine.validateAndBuildAllocation(
        body.tripId,
        profileId,
        body.candidateTripIds,
      );
      const matchGroup = await matchingRepository.allocateMatchGroup(allocationInput);
      if (notificationsService) {
        const userIds = await notificationsService.resolvePassengerUserIds(
          allocationInput.members.map((m) => m.passengerProfileId),
        );
        if (userIds.length > 0) {
          void notificationsService
            .notifyUsers({
              userIds,
              eventType: "MATCH_FOUND",
              title: "Compatible cab match found",
              body: `Shared ${matchGroup.vehicleLabel} match at BOM ${matchGroup.pickupTerminal} for ${allocationInput.members.length} passengers.`,
              dedupeKey: `match:${matchGroup.id}`,
              url: "/passenger",
            })
            .catch(() => undefined);
        }
      }
      res.status(201).json({ success: true, matchGroup });
    } catch (error) {
      next(error);
    }
  });

  router.post("/:matchGroupId/cancel", async (req, res, next) => {
    try {
      const matchGroupId = req.params.matchGroupId;
      if (!matchGroupId) {
        throw new AppError("Match group ID is required.", 400, "VALIDATION_ERROR");
      }
      const profileId = await requireProfileId(req.aeroAuth!.user.id);
      const matchGroup = await matchingRepository.cancelMembership(matchGroupId, profileId);
      res.status(200).json({ success: true, matchGroup });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
