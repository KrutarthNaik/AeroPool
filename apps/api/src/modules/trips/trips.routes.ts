import {
  CreateTripRequestSchema,
  normalizeSafetyPreference,
  requiresWomenOnlyPool,
  UpdateTripRequestSchema,
} from "@aeropool/shared";
import { Router } from "express";
import { AppError } from "../../shared/errors/app-error.js";
import { createAuthMiddleware } from "../../shared/middleware/auth.middleware.js";
import { parseBody } from "../../shared/utils/validate.js";
import type { AeroShieldRepository } from "../aeroshield/aeroshield.repository.js";
import type { AuthRepository } from "../auth/auth.repository.js";
import type { AuthIdentityResolver } from "../auth/supabase-verifier.js";
import type { FlightDataProvider } from "../flights/aviationstack.adapter.js";
import type { MatchingEngine } from "../matching/matching.engine.js";
import type { MatchingRepository } from "../matching/matching.repository.js";
import type { NotificationsService } from "../notifications/notifications.service.js";
import type { MapsProvider } from "../routing/maps.adapter.js";
import {
  computePickupWindow,
  hashTravelProof,
  type TripsRepository,
  type UpdateTripData,
} from "./trips.repository.js";

export function createPassengerTripsRouter(
  authRepository: AuthRepository,
  resolver: AuthIdentityResolver,
  tripsRepository: TripsRepository,
  flightProvider: FlightDataProvider,
  mapsProvider: MapsProvider,
  matchingRepository?: MatchingRepository,
  matchingEngine?: MatchingEngine,
  notificationsService?: NotificationsService,
  aeroShieldRepository?: AeroShieldRepository,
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
      const trips = await tripsRepository.listTripsByPassengerProfile(profileId);
      res.status(200).json({ success: true, trips });
    } catch (error) {
      next(error);
    }
  });

  router.post("/", async (req, res, next) => {
    try {
      const data = parseBody(CreateTripRequestSchema, req.body);
      const profileId = await requireProfileId(req.aeroAuth!.user.id);

      let scheduledArrivalAt: Date | null = null;
      let estimatedArrivalAt: Date;
      let flightStatus: "SCHEDULED" | "EN_ROUTE" | "DELAYED" | "LANDED" | "CANCELLED" | "UNKNOWN" =
        "UNKNOWN";
      let flightProviderMode = flightProvider.mode;
      let delayMinutes = 0;
      let arrivalTimeSource = data.arrivalTimeSource;
      let terminalCode = data.terminalCode;

      if (
        data.arrivalTimeSource === "AVIATIONSTACK" ||
        data.arrivalTimeSource === "FLIGHTAWARE"
      ) {
        const flight = await flightProvider.lookupFlight({
          airportCode: data.airportCode,
          flightNumber: data.flightNumber,
          arrivalDate: data.arrivalDate,
        });

        if (flight.available && flight.estimatedArrivalAt) {
          arrivalTimeSource = "AVIATIONSTACK";
          scheduledArrivalAt = flight.scheduledArrivalAt
            ? new Date(flight.scheduledArrivalAt)
            : null;
          estimatedArrivalAt = new Date(flight.estimatedArrivalAt);
          flightStatus = flight.flightStatus;
          flightProviderMode = flight.providerMode;
          delayMinutes = flight.delayMinutes;
          if (flight.terminalCode) {
            terminalCode = flight.terminalCode;
          }
        } else if (data.manualArrivalTime) {
          estimatedArrivalAt = new Date(data.manualArrivalTime);
          arrivalTimeSource = "MANUAL";
          flightProviderMode = flight.providerMode;
        } else {
          throw new AppError(
            flight.message ||
              "Flight arrival data is unavailable from Aviationstack. Switch to manual arrival time entry.",
            422,
            "FLIGHT_DATA_UNAVAILABLE",
          );
        }
      } else {
        estimatedArrivalAt = new Date(data.manualArrivalTime!);
        scheduledArrivalAt = estimatedArrivalAt;
      }

      const route = await mapsProvider.estimateRoute({
        terminalCode,
        destinationLatitude: data.destinationLatitude,
        destinationLongitude: data.destinationLongitude,
      });

      const { pickupWindowStart, pickupWindowEnd } = computePickupWindow(
        estimatedArrivalAt,
        data.pickupReadinessMinutes,
        data.maxWaitingMinutes,
      );

      const hasTravelProof = Boolean(data.boardingPassConsent && data.boardingPassRef);
      const effectiveSafetyPref = normalizeSafetyPreference(
        data.safetyPreference,
        data.womenOnlyPreference,
      );
      const wantsWomenOnly = requiresWomenOnlyPool(effectiveSafetyPref);

      if (wantsWomenOnly && aeroShieldRepository) {
        const flags = await aeroShieldRepository.getUserSafetyFlags(req.aeroAuth!.user.id);
        if (flags?.genderEligibilityStatus !== "VERIFIED_WOMAN") {
          throw new AppError(
            "Women-only pooling requires consent-based verified eligibility. Enabling a preference does not verify eligibility. Request eligibility in AeroShield settings first.",
            403,
            "WOMEN_ONLY_ELIGIBILITY_REQUIRED",
          );
        }
      }

      const trip = await tripsRepository.createTrip(profileId, {
        airportCode: data.airportCode,
        terminalCode,
        flightNumber: data.flightNumber,
        arrivalDate: data.arrivalDate,
        flightStatus,
        flightProviderMode,
        arrivalTimeSource,
        scheduledArrivalAt,
        estimatedArrivalAt,
        delayMinutes,
        destinationPlaceId: data.destinationPlaceId ?? null,
        destinationAddress: data.destinationAddress,
        destinationLatitude: data.destinationLatitude,
        destinationLongitude: data.destinationLongitude,
        routeDistanceMeters: route.distanceMeters,
        routeDurationSeconds: route.durationSeconds,
        routeSummary: route.summary,
        routePolyline: route.polyline,
        seatCount: data.seatCount,
        luggageCount: data.luggageCount,
        luggageSize: data.luggageSize,
        pickupReadinessMinutes: data.pickupReadinessMinutes,
        maxWaitingMinutes: data.maxWaitingMinutes,
        maxAdditionalTravelMinutes: data.maxAdditionalTravelMinutes,
        pickupWindowStart,
        pickupWindowEnd,
        matchingPreference: data.matchingPreference,
        optInPooling: data.optInPooling,
        womenOnlyPreference: wantsWomenOnly,
        safetyPreference: effectiveSafetyPref,
        noSoloLegPreference: data.noSoloLegPreference ?? false,
        allowCrossTerminal: data.allowCrossTerminal,
        maxCoPassengers: data.maxCoPassengers,
        travelProofStatus: hasTravelProof ? "CONSENT_RECORDED" : "NOT_SUBMITTED",
        travelProofConsentAt: hasTravelProof ? new Date() : null,
        travelProofMethod: hasTravelProof ? "BOARDING_PASS_REF_HASH" : null,
        travelProofFlightHash: hasTravelProof
          ? hashTravelProof(data.flightNumber, data.arrivalDate, data.boardingPassRef!)
          : null,
      });

      res.status(201).json({ success: true, trip });
    } catch (error) {
      next(error);
    }
  });

  router.patch("/:tripId", async (req, res, next) => {
    try {
      const tripId = req.params.tripId;
      if (!tripId) {
        throw new AppError("Trip ID is required.", 400, "VALIDATION_ERROR");
      }
      const data = parseBody(UpdateTripRequestSchema, req.body);
      const profileId = await requireProfileId(req.aeroAuth!.user.id);
      const existing = await tripsRepository.findTripByIdForPassenger(tripId, profileId);

      if (!existing) {
        throw new AppError("Trip request not found.", 404, "TRIP_NOT_FOUND");
      }
      if (existing.status !== "UNMATCHED") {
        throw new AppError(
          `Only UNMATCHED trips can be edited (current status: ${existing.status}).`,
          409,
          "TRIP_NOT_EDITABLE",
        );
      }

      const nextTerminal = data.terminalCode ?? existing.terminalCode;
      const nextReadiness = data.pickupReadinessMinutes ?? existing.pickupReadinessMinutes;
      const nextMaxWait = data.maxWaitingMinutes ?? existing.maxWaitingMinutes;
      const nextLat = data.destinationLatitude ?? existing.destinationLatitude;
      const nextLng = data.destinationLongitude ?? existing.destinationLongitude;
      const nextEstimatedArrival =
        data.manualArrivalTime !== undefined
          ? new Date(data.manualArrivalTime)
          : new Date(existing.estimatedArrivalAt);

      const updatePayload: UpdateTripData = {
        ...(data.terminalCode ? { terminalCode: data.terminalCode } : {}),
        ...(data.arrivalTimeSource ? { arrivalTimeSource: data.arrivalTimeSource } : {}),
        ...(data.manualArrivalTime ? { estimatedArrivalAt: nextEstimatedArrival } : {}),
        ...(data.destinationPlaceId !== undefined
          ? { destinationPlaceId: data.destinationPlaceId || null }
          : {}),
        ...(data.destinationAddress ? { destinationAddress: data.destinationAddress } : {}),
        ...(data.destinationLatitude !== undefined
          ? { destinationLatitude: data.destinationLatitude }
          : {}),
        ...(data.destinationLongitude !== undefined
          ? { destinationLongitude: data.destinationLongitude }
          : {}),
        ...(data.seatCount !== undefined ? { seatCount: data.seatCount } : {}),
        ...(data.luggageCount !== undefined ? { luggageCount: data.luggageCount } : {}),
        ...(data.luggageSize ? { luggageSize: data.luggageSize } : {}),
        ...(data.pickupReadinessMinutes !== undefined
          ? { pickupReadinessMinutes: data.pickupReadinessMinutes }
          : {}),
        ...(data.maxWaitingMinutes !== undefined
          ? { maxWaitingMinutes: data.maxWaitingMinutes }
          : {}),
        ...(data.maxAdditionalTravelMinutes !== undefined
          ? { maxAdditionalTravelMinutes: data.maxAdditionalTravelMinutes }
          : {}),
        ...(data.matchingPreference ? { matchingPreference: data.matchingPreference } : {}),
        ...(data.optInPooling !== undefined ? { optInPooling: data.optInPooling } : {}),
        ...(data.womenOnlyPreference !== undefined || data.safetyPreference !== undefined
          ? (() => {
              const eff = normalizeSafetyPreference(
                data.safetyPreference ?? existing.safetyPreference,
                data.womenOnlyPreference ?? existing.womenOnlyPreference,
              );
              return {
                safetyPreference: eff,
                womenOnlyPreference: requiresWomenOnlyPool(eff),
              };
            })()
          : {}),
        ...(data.noSoloLegPreference !== undefined
          ? { noSoloLegPreference: data.noSoloLegPreference }
          : {}),
        ...(data.allowCrossTerminal !== undefined
          ? { allowCrossTerminal: data.allowCrossTerminal }
          : {}),
        ...(data.maxCoPassengers !== undefined ? { maxCoPassengers: data.maxCoPassengers } : {}),
      };

      if (
        data.terminalCode !== undefined ||
        data.destinationLatitude !== undefined ||
        data.destinationLongitude !== undefined
      ) {
        const route = await mapsProvider.estimateRoute({
          terminalCode: nextTerminal,
          destinationLatitude: nextLat,
          destinationLongitude: nextLng,
        });
        updatePayload.routeDistanceMeters = route.distanceMeters;
        updatePayload.routeDurationSeconds = route.durationSeconds;
        updatePayload.routeSummary = route.summary;
        updatePayload.routePolyline = route.polyline;
      }

      if (
        data.manualArrivalTime !== undefined ||
        data.pickupReadinessMinutes !== undefined ||
        data.maxWaitingMinutes !== undefined
      ) {
        const { pickupWindowStart, pickupWindowEnd } = computePickupWindow(
          nextEstimatedArrival,
          nextReadiness,
          nextMaxWait,
        );
        updatePayload.pickupWindowStart = pickupWindowStart;
        updatePayload.pickupWindowEnd = pickupWindowEnd;
      }

      if (data.boardingPassConsent && data.boardingPassRef) {
        updatePayload.travelProofStatus = "CONSENT_RECORDED";
        updatePayload.travelProofConsentAt = new Date();
        updatePayload.travelProofMethod = "BOARDING_PASS_REF_HASH";
        updatePayload.travelProofFlightHash = hashTravelProof(
          existing.flightNumber,
          existing.arrivalDate,
          data.boardingPassRef,
        );
      }

      if (
        updatePayload.womenOnlyPreference === true &&
        aeroShieldRepository
      ) {
        const flags = await aeroShieldRepository.getUserSafetyFlags(req.aeroAuth!.user.id);
        if (flags?.genderEligibilityStatus !== "VERIFIED_WOMAN") {
          throw new AppError(
            "Women-only pooling requires consent-based verified eligibility. Request eligibility in AeroShield settings first.",
            403,
            "WOMEN_ONLY_ELIGIBILITY_REQUIRED",
          );
        }
      }

      const trip = await tripsRepository.updateTrip(tripId, profileId, updatePayload);
      res.status(200).json({ success: true, trip });
    } catch (error) {
      next(error);
    }
  });

  router.post("/:tripId/cancel", async (req, res, next) => {
    try {
      const tripId = req.params.tripId;
      if (!tripId) {
        throw new AppError("Trip ID is required.", 400, "VALIDATION_ERROR");
      }
      const profileId = await requireProfileId(req.aeroAuth!.user.id);
      const existing = await tripsRepository.findTripByIdForPassenger(tripId, profileId);

      if (!existing) {
        throw new AppError("Trip request not found.", 404, "TRIP_NOT_FOUND");
      }
      if (existing.status !== "UNMATCHED" && existing.status !== "MATCHED") {
        throw new AppError(
          `Only UNMATCHED or MATCHED trips can be cancelled (current status: ${existing.status}).`,
          409,
          "TRIP_NOT_CANCELLABLE",
        );
      }

      if (existing.status === "MATCHED" && matchingRepository) {
        await matchingRepository.handleTripCancelled(tripId, profileId);
      }

      const trip = await tripsRepository.cancelTrip(tripId, profileId);
      res.status(200).json({ success: true, trip });
    } catch (error) {
      next(error);
    }
  });

  router.post("/:tripId/refresh-flight", async (req, res, next) => {
    try {
      const tripId = req.params.tripId;
      if (!tripId) {
        throw new AppError("Trip ID is required.", 400, "VALIDATION_ERROR");
      }
      const profileId = await requireProfileId(req.aeroAuth!.user.id);
      const existing = await tripsRepository.findTripByIdForPassenger(tripId, profileId);

      if (!existing) {
        throw new AppError("Trip request not found.", 404, "TRIP_NOT_FOUND");
      }
      if (existing.status === "CANCELLED" || existing.status === "COMPLETED") {
        throw new AppError(
          `Cannot refresh flight status for a ${existing.status} trip.`,
          409,
          "TRIP_NOT_ACTIVE",
        );
      }

      const flight = await flightProvider.lookupFlight({
        airportCode: existing.airportCode,
        flightNumber: existing.flightNumber,
        arrivalDate: existing.arrivalDate,
        forceRefresh: true,
      });

      if (!flight.available || !flight.estimatedArrivalAt) {
        res.status(200).json({
          success: true,
          updated: false,
          message: flight.message,
          trip: existing,
        });
        return;
      }

      const estimatedArrivalAt = new Date(flight.estimatedArrivalAt);
      const scheduledArrivalAt = flight.scheduledArrivalAt
        ? new Date(flight.scheduledArrivalAt)
        : existing.scheduledArrivalAt
          ? new Date(existing.scheduledArrivalAt)
          : null;

      const { pickupWindowStart, pickupWindowEnd } = computePickupWindow(
        estimatedArrivalAt,
        existing.pickupReadinessMinutes,
        existing.maxWaitingMinutes,
      );

      const delayChanged = flight.delayMinutes !== existing.delayMinutes;
      const statusChanged = flight.flightStatus !== existing.flightStatus;
      const notifyFlightChange = () => {
        if (!notificationsService || (!delayChanged && !statusChanged)) return;
        const delayLabel =
          flight.delayMinutes > 0 ? `delayed by ${flight.delayMinutes} min` : flight.flightStatus;
        void notificationsService
          .notifyUsers({
            userIds: [req.aeroAuth!.user.id],
            eventType: "FLIGHT_DELAY",
            title: `Flight ${existing.flightNumber} update`,
            body: `Status updated (${delayLabel}). Check your recommended BOM pickup window.`,
            dedupeKey: `flight_delay:${tripId}:${flight.flightStatus}:${flight.delayMinutes}`,
            url: "/passenger",
          })
          .catch(() => undefined);
      };

      // Do not automatically modify confirmed (MATCHED) bookings when flight info changes.
      if (existing.status === "MATCHED") {
        let delayExceedsGroupWaitingLimit = false;
        let reMatchRecommended = false;
        let extraGroupWaitMinutes = 0;

        if (matchingRepository && matchingEngine) {
          const activeMatch = await matchingRepository.findActiveMatchForTrip(tripId);
          if (activeMatch) {
            const impact = matchingEngine.evaluateFlightDelayImpact(
              estimatedArrivalAt,
              existing.pickupReadinessMinutes,
              activeMatch,
            );
            delayExceedsGroupWaitingLimit = impact.delayExceedsGroupWaitingLimit;
            reMatchRecommended = impact.reMatchRecommended;
            extraGroupWaitMinutes = impact.extraWaitMinutes;
          }
        }

        notifyFlightChange();
        res.status(200).json({
          success: true,
          updated: false,
          autoChangedConfirmedBooking: false,
          delayChanged: flight.delayMinutes !== existing.delayMinutes,
          delayExceedsGroupWaitingLimit,
          reMatchRecommended,
          extraGroupWaitMinutes,
          recommendedPickupWindowStart: pickupWindowStart.toISOString(),
          recommendedPickupWindowEnd: pickupWindowEnd.toISOString(),
          flight,
          message: delayExceedsGroupWaitingLimit
            ? "Flight delay exceeds your shared group's waiting limit. Re-matching is recommended; your confirmed booking was not automatically modified."
            : "Flight status retrieved as an advisory pickup recommendation; confirmed bookings are not automatically modified.",
          trip: existing,
        });
        return;
      }

      const trip = await tripsRepository.updateTrip(tripId, profileId, {
        flightStatus: flight.flightStatus,
        flightProviderMode: flight.providerMode,
        arrivalTimeSource: "AVIATIONSTACK",
        scheduledArrivalAt,
        estimatedArrivalAt,
        delayMinutes: flight.delayMinutes,
        terminalCode: flight.terminalCode ?? existing.terminalCode,
        pickupWindowStart,
        pickupWindowEnd,
      });

      notifyFlightChange();
      res.status(200).json({
        success: true,
        updated: true,
        autoChangedConfirmedBooking: false,
        delayChanged: flight.delayMinutes !== existing.delayMinutes,
        recommendedPickupWindowStart: pickupWindowStart.toISOString(),
        recommendedPickupWindowEnd: pickupWindowEnd.toISOString(),
        flight,
        message: flight.message,
        trip,
      });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
