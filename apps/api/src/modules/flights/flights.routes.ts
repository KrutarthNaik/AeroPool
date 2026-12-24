import { FlightLookupQuerySchema } from "@aeropool/shared";
import { Router } from "express";
import type { AppEnv } from "../../config/env.js";
import { createAuthMiddleware } from "../../shared/middleware/auth.middleware.js";
import { createRateLimiter } from "../../shared/middleware/rate-limiter.js";
import { parseBody } from "../../shared/utils/validate.js";
import type { AuthRepository } from "../auth/auth.repository.js";
import type { AuthIdentityResolver } from "../auth/supabase-verifier.js";
import type { FlightDataProvider } from "./aviationstack.adapter.js";

export function createFlightsRouter(
  authRepository: AuthRepository,
  resolver: AuthIdentityResolver,
  flightProvider: FlightDataProvider,
  env: AppEnv,
): Router {
  const router = Router();
  const { requireAuth } = createAuthMiddleware(authRepository, resolver);
  const flightRateLimiter = createRateLimiter({
    windowMs: env.FLIGHT_RATE_LIMIT_WINDOW_MS,
    maxAttempts: env.FLIGHT_RATE_LIMIT_MAX_ATTEMPTS,
    keyPrefix: "flights",
  });

  router.use(requireAuth);

  router.get("/lookup", flightRateLimiter, async (req, res, next) => {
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
