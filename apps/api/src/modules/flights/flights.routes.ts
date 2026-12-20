import { FlightLookupQuerySchema } from "@aeropool/shared";
import { Router } from "express";
import { createAuthMiddleware } from "../../shared/middleware/auth.middleware.js";
import { parseBody } from "../../shared/utils/validate.js";
import type { AuthRepository } from "../auth/auth.repository.js";
import type { AuthIdentityResolver } from "../auth/clerk-verifier.js";
import type { FlightDataProvider } from "./flightaware.adapter.js";

export function createFlightsRouter(
  authRepository: AuthRepository,
  resolver: AuthIdentityResolver,
  flightProvider: FlightDataProvider,
): Router {
  const router = Router();
  const { requireAuth } = createAuthMiddleware(authRepository, resolver);

  router.use(requireAuth);

  router.get("/lookup", async (req, res, next) => {
    try {
      const query = parseBody(FlightLookupQuerySchema, req.query);
      const flight = await flightProvider.lookupFlight(query);
      res.status(200).json({ success: true, flight });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
