import {
  GeocodeQuerySchema,
  PlaceAutocompleteQuerySchema,
  ReverseGeocodeQuerySchema,
  RouteEstimateRequestSchema,
  RouteMatrixRequestSchema,
} from "@aeropool/shared";
import { Router } from "express";
import { createAuthMiddleware } from "../../shared/middleware/auth.middleware.js";
import { parseBody } from "../../shared/utils/validate.js";
import type { AuthRepository } from "../auth/auth.repository.js";
import type { AuthIdentityResolver } from "../auth/supabase-verifier.js";
import type { MapsProvider } from "./maps.adapter.js";

export function createMapsRouter(
  authRepository: AuthRepository,
  resolver: AuthIdentityResolver,
  mapsProvider: MapsProvider,
): Router {
  const router = Router();
  const { requireAuth } = createAuthMiddleware(authRepository, resolver);

  router.use(requireAuth);

  router.get("/autocomplete", async (req, res, next) => {
    try {
      const query = parseBody(PlaceAutocompleteQuerySchema, req.query);
      const result = await mapsProvider.autocompletePlaces(query.query);
      res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  });

  router.get("/geocode", async (req, res, next) => {
    try {
      const query = parseBody(GeocodeQuerySchema, req.query);
      const result = await mapsProvider.geocodePlace({
        placeId: query.placeId,
        address: query.address,
      });
      res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  });

  router.get("/reverse-geocode", async (req, res, next) => {
    try {
      const query = parseBody(ReverseGeocodeQuerySchema, req.query);
      const result = await mapsProvider.reverseGeocode({
        latitude: query.latitude,
        longitude: query.longitude,
      });
      res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  });

  router.post("/route", async (req, res, next) => {
    try {
      const body = parseBody(RouteEstimateRequestSchema, req.body);
      const result = await mapsProvider.estimateRoute({
        terminalCode: body.terminalCode,
        destinationLatitude: body.destinationLatitude,
        destinationLongitude: body.destinationLongitude,
      });
      res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  });

  router.post("/route-matrix", async (req, res, next) => {
    try {
      const body = parseBody(RouteMatrixRequestSchema, req.body);
      const result = await mapsProvider.computeRouteMatrix({
        sources: body.sources,
        targets: body.targets,
      });
      res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  });

  return router;
}
