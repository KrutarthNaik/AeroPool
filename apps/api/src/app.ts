import { clerkMiddleware } from "@clerk/express";
import cors from "cors";
import express, { type Express } from "express";
import helmet from "helmet";
import type { AppEnv } from "./config/env.js";
import { createAdminRouter } from "./modules/admin/admin.routes.js";
import { PrismaAuthRepository, type AuthRepository } from "./modules/auth/auth.repository.js";
import { createAuthRouter } from "./modules/auth/auth.routes.js";
import {
  createAuthIdentityResolver,
  createLiveClerkSetup,
  type AuthIdentityResolver,
} from "./modules/auth/clerk-verifier.js";
import {
  PrismaDriverDispatchRepository,
  type DriverDispatchRepository,
} from "./modules/driver/dispatch.repository.js";
import { DriverDispatchService } from "./modules/driver/dispatch.service.js";
import { createDriverRouter } from "./modules/driver/driver.routes.js";
import {
  createFlightDataProvider,
  type FlightDataProvider,
} from "./modules/flights/aviationstack.adapter.js";
import { createFlightsRouter } from "./modules/flights/flights.routes.js";
import {
  PrismaApiUsageBudgetStore,
  type ApiUsageBudgetStore,
} from "./modules/flights/usage-budget.js";
import { MatchingEngine } from "./modules/matching/matching.engine.js";
import {
  PrismaMatchingRepository,
  type MatchingRepository,
} from "./modules/matching/matching.repository.js";
import { createPassengerMatchesRouter } from "./modules/matching/matching.routes.js";
import { createPassengerRouter } from "./modules/passenger/passenger.routes.js";
import {
  PrismaRideBookingsRepository,
  type RideBookingsRepository,
} from "./modules/rides/bookings.repository.js";
import { createPassengerBookingsRouter } from "./modules/rides/bookings.routes.js";
import { RideBookingsService } from "./modules/rides/bookings.service.js";
import { createMapsProvider, type MapsProvider } from "./modules/routing/maps.adapter.js";
import { createMapsRouter } from "./modules/routing/maps.routes.js";
import {
  PrismaTripsRepository,
  type TripsRepository,
} from "./modules/trips/trips.repository.js";
import { createPassengerTripsRouter } from "./modules/trips/trips.routes.js";
import { createHealthRouter, type DbHealthChecker } from "./routes/health.routes.js";
import { prisma } from "./shared/db/prisma.js";
import { AppError } from "./shared/errors/app-error.js";
import { errorHandler, notFoundHandler } from "./shared/middleware/error-handler.js";

export interface AppDependencies {
  authRepository?: AuthRepository;
  identityResolver?: AuthIdentityResolver;
  tripsRepository?: TripsRepository;
  matchingRepository?: MatchingRepository;
  bookingsRepository?: RideBookingsRepository;
  dispatchRepository?: DriverDispatchRepository;
  flightProvider?: FlightDataProvider;
  mapsProvider?: MapsProvider;
  apiUsageBudgetStore?: ApiUsageBudgetStore;
  dbHealthCheck?: DbHealthChecker;
}

export function createApp(env: AppEnv, deps: AppDependencies = {}): Express {
  const app = express();
  const authRepository = deps.authRepository ?? new PrismaAuthRepository(prisma);
  const tripsRepository = deps.tripsRepository ?? new PrismaTripsRepository(prisma);
  const matchingRepository = deps.matchingRepository ?? new PrismaMatchingRepository(prisma);
  const bookingsRepository = deps.bookingsRepository ?? new PrismaRideBookingsRepository(prisma);
  const dispatchRepository = deps.dispatchRepository ?? new PrismaDriverDispatchRepository(prisma);
  const budgetStore = deps.apiUsageBudgetStore ?? new PrismaApiUsageBudgetStore(prisma);
  const flightProvider = deps.flightProvider ?? createFlightDataProvider(env, budgetStore);
  const mapsProvider = deps.mapsProvider ?? createMapsProvider(env);
  const matchingEngine = new MatchingEngine(matchingRepository, mapsProvider, env.matchingConfig);
  const bookingsService = new RideBookingsService(
    bookingsRepository,
    matchingRepository,
    mapsProvider,
    env.bookingPricingConfig,
  );
  const dispatchService = new DriverDispatchService(dispatchRepository, {
    radiusMeters: env.DRIVER_DISPATCH_RADIUS_METERS,
    offerTtlSeconds: env.DRIVER_OFFER_TTL_SECONDS,
  });

  let identityResolver: AuthIdentityResolver;
  let liveClerkClient: ReturnType<typeof createLiveClerkSetup>["clerkClient"] | null = null;

  if (deps.identityResolver) {
    identityResolver = deps.identityResolver;
  } else if (env.AUTH_PROVIDER_MODE === "live") {
    const liveSetup = createLiveClerkSetup(env);
    liveClerkClient = liveSetup.clerkClient;
    identityResolver = liveSetup.resolver;
  } else {
    identityResolver = createAuthIdentityResolver(env);
  }

  app.use(helmet());
  app.use(
    cors({
      origin: env.corsOrigins,
      credentials: true,
    }),
  );
  app.use(express.json({ limit: "1mb" }));

  if (liveClerkClient) {
    const middleware = clerkMiddleware({
      clerkClient: liveClerkClient,
      authorizedParties: env.corsOrigins,
    });
    app.use((req, res, next) => {
      middleware(req, res, (err: unknown) => {
        if (err) {
          next(
            new AppError(
              "Invalid or malformed authentication token.",
              401,
              "INVALID_SESSION",
            ),
          );
          return;
        }
        next();
      });
    });
  }

  app.use("/api/v1", createHealthRouter(env, deps.dbHealthCheck));
  app.use("/api/v1/auth", createAuthRouter(authRepository, identityResolver, env));
  app.use(
    "/api/v1/flights",
    createFlightsRouter(authRepository, identityResolver, flightProvider, env),
  );
  app.use("/api/v1/maps", createMapsRouter(authRepository, identityResolver, mapsProvider));
  app.use(
    "/api/v1/passenger/bookings",
    createPassengerBookingsRouter(
      authRepository,
      identityResolver,
      tripsRepository,
      bookingsService,
      dispatchService,
    ),
  );
  app.use(
    "/api/v1/passenger/matches",
    createPassengerMatchesRouter(
      authRepository,
      identityResolver,
      tripsRepository,
      matchingRepository,
      matchingEngine,
    ),
  );
  app.use(
    "/api/v1/passenger/trips",
    createPassengerTripsRouter(
      authRepository,
      identityResolver,
      tripsRepository,
      flightProvider,
      mapsProvider,
      matchingRepository,
      matchingEngine,
    ),
  );
  app.use("/api/v1/passenger", createPassengerRouter(authRepository, identityResolver));
  app.use(
    "/api/v1/driver",
    createDriverRouter(authRepository, identityResolver, dispatchRepository, dispatchService),
  );
  app.use(
    "/api/v1/admin",
    createAdminRouter(authRepository, identityResolver, dispatchService),
  );

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
