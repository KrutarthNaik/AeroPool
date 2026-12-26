import cors from "cors";
import express, { type Express } from "express";
import helmet from "helmet";
import type { AppEnv } from "./config/env.js";
import {
  PrismaAeroShieldRepository,
  type AeroShieldRepository,
} from "./modules/aeroshield/aeroshield.repository.js";
import { createAeroShieldRouter } from "./modules/aeroshield/aeroshield.routes.js";
import { AeroShieldService } from "./modules/aeroshield/aeroshield.service.js";
import {
  PrismaAdminOperationsRepository,
  type AdminOperationsRepository,
} from "./modules/admin/admin.repository.js";
import { createAdminRouter } from "./modules/admin/admin.routes.js";
import { PrismaAuthRepository, type AuthRepository } from "./modules/auth/auth.repository.js";
import { createAuthRouter } from "./modules/auth/auth.routes.js";
import {
  createAuthIdentityResolver,
  type AuthIdentityResolver,
} from "./modules/auth/supabase-verifier.js";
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
import {
  buildOneSignalClientConfig,
  createPushProvider,
  createNotificationsRouter,
  NotificationsService,
  PrismaNotificationsRepository,
  type NotificationsRepository,
  type PushProvider,
} from "./modules/notifications/notifications.service.js";
import { createPassengerRouter } from "./modules/passenger/passenger.routes.js";
import {
  PrismaPaymentsRepository,
  type PaymentsRepository,
} from "./modules/payments/payments.repository.js";
import { createPaymentsRouter } from "./modules/payments/payments.routes.js";
import { PaymentsService } from "./modules/payments/payments.service.js";
import { createPaymentGateway, type PaymentGateway } from "./modules/payments/razorpay.adapter.js";
import {
  PrismaRideBookingsRepository,
  type RideBookingsRepository,
} from "./modules/rides/bookings.repository.js";
import { createPassengerBookingsRouter } from "./modules/rides/bookings.routes.js";
import { RideBookingsService } from "./modules/rides/bookings.service.js";
import { createMapsProvider, type MapsProvider } from "./modules/routing/maps.adapter.js";
import { createMapsRouter } from "./modules/routing/maps.routes.js";
import {
  PrismaSafetyRepository,
  type SafetyRepository,
} from "./modules/safety/safety.repository.js";
import { createSafetyRouter } from "./modules/safety/safety.routes.js";
import { SafetyTrackingService } from "./modules/safety/safety.service.js";
import { RealtimeHub } from "./realtime/socket.js";
import {
  PrismaTripsRepository,
  type TripsRepository,
} from "./modules/trips/trips.repository.js";
import { createPassengerTripsRouter } from "./modules/trips/trips.routes.js";
import { createHealthRouter, type DbHealthChecker } from "./routes/health.routes.js";
import { prisma } from "./shared/db/prisma.js";
import { errorHandler, notFoundHandler } from "./shared/middleware/error-handler.js";

export interface AppDependencies {
  authRepository?: AuthRepository;
  identityResolver?: AuthIdentityResolver;
  tripsRepository?: TripsRepository;
  matchingRepository?: MatchingRepository;
  bookingsRepository?: RideBookingsRepository;
  dispatchRepository?: DriverDispatchRepository;
  paymentsRepository?: PaymentsRepository;
  paymentGateway?: PaymentGateway;
  safetyRepository?: SafetyRepository;
  aeroShieldRepository?: AeroShieldRepository;
  notificationsRepository?: NotificationsRepository;
  adminOperationsRepository?: AdminOperationsRepository;
  pushProvider?: PushProvider;
  realtimeHub?: RealtimeHub;
  allowMockRouteSettlement?: boolean;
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
  const paymentsRepository = deps.paymentsRepository ?? new PrismaPaymentsRepository(prisma);
  const paymentGateway = deps.paymentGateway ?? createPaymentGateway(env);
  const safetyRepository = deps.safetyRepository ?? new PrismaSafetyRepository(prisma);
  const aeroShieldRepository =
    deps.aeroShieldRepository ?? new PrismaAeroShieldRepository(prisma);
  const enableAdminOps =
    Boolean(deps.adminOperationsRepository) || env.NODE_ENV !== "test";
  const adminOpsRepository = enableAdminOps
    ? deps.adminOperationsRepository ?? new PrismaAdminOperationsRepository(prisma)
    : undefined;
  const notificationsRepository =
    deps.notificationsRepository ?? new PrismaNotificationsRepository(prisma);
  const pushProvider = deps.pushProvider ?? createPushProvider(env);
  const realtimeHub = deps.realtimeHub ?? new RealtimeHub();
  const notificationsService = new NotificationsService(
    notificationsRepository,
    pushProvider,
    realtimeHub,
    buildOneSignalClientConfig(env),
  );
  const enableNotificationHooks =
    Boolean(deps.notificationsRepository) || env.NODE_ENV !== "test";
  const safetyService = new SafetyTrackingService(
    safetyRepository,
    realtimeHub,
    notificationsService,
    env.GPS_STALE_THRESHOLD_SECONDS,
  );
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
  const paymentsService = new PaymentsService(
    paymentsRepository,
    paymentGateway,
    {
      keySecret: env.RAZORPAY_KEY_SECRET ?? "",
      webhookSecret: env.RAZORPAY_WEBHOOK_SECRET ?? "",
      orderTtlMinutes: env.PAYMENT_ORDER_TTL_MINUTES,
      webhookReplayToleranceSeconds: env.WEBHOOK_REPLAY_TOLERANCE_SECONDS,
      routeEnabled: env.RAZORPAY_ROUTE_ENABLED,
      allowMockRouteSettlement: deps.allowMockRouteSettlement,
    },
    undefined,
    enableNotificationHooks ? { notificationsService, safetyService } : undefined,
  );
  const aeroShieldService = new AeroShieldService(
    aeroShieldRepository,
    {
      realtimeHub,
      notificationsService,
      bookingsService,
      paymentsService,
      listAdminUserIds: () => safetyRepository.listAdminUserIds(),
    },
    {
      humanResponderAvailable: env.AEROSHIELD_HUMAN_RESPONDER_AVAILABLE,
      responderHoursNote: env.AEROSHIELD_RESPONDER_HOURS_NOTE,
      routeDeviationMeters: env.AEROSHIELD_ROUTE_DEVIATION_METERS,
      prolongedStopSeconds: env.AEROSHIELD_PROLONGED_STOP_SECONDS,
      delayThresholdMinutes: env.AEROSHIELD_DELAY_THRESHOLD_MINUTES,
      anomalyCooldownSeconds: env.AEROSHIELD_ANOMALY_COOLDOWN_SECONDS,
      staleGpsThresholdSeconds: env.GPS_STALE_THRESHOLD_SECONDS,
      sosEscalationReminderSeconds: env.AEROSHIELD_SOS_ESCALATION_REMINDER_SECONDS,
      sosEscalationCriticalSeconds: env.AEROSHIELD_SOS_ESCALATION_CRITICAL_SECONDS,
    },
  );
  const enableAeroShieldHooks =
    Boolean(deps.aeroShieldRepository) || env.NODE_ENV !== "test";
  if (enableAeroShieldHooks) {
    safetyService.setLocationRecordedHook(async (bookingId, ping, dur) => {
      await Promise.allSettled([
        aeroShieldService.evaluateDriverLocationPing(bookingId, ping, dur),
        aeroShieldService.mirrorCabLocationToActiveEmergencies(bookingId, ping),
      ]);
    });
  }
  const identityResolver: AuthIdentityResolver =
    deps.identityResolver ?? createAuthIdentityResolver(env);

  app.set("trust proxy", 1);
  app.use(helmet());
  app.use(
    cors({
      origin: env.corsOrigins,
      credentials: true,
      methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
      allowedHeaders: ["Content-Type", "Authorization"],
    }),
  );
  app.use(
    express.json({
      limit: "1mb",
      verify: (req, _res, buf) => {
        (req as express.Request & { rawBody?: Buffer }).rawBody = buf;
      },
    }),
  );

  app.locals.realtimeHub = realtimeHub;
  app.locals.aeroShieldService = aeroShieldService;
  app.locals.socketDeps = {
    corsOrigins: env.corsOrigins,
    authRepository,
    identityResolver,
    safetyService,
    aeroShieldService,
  };

  app.use("/api/v1", createHealthRouter(env, deps.dbHealthCheck));
  app.use("/api/v1/auth", createAuthRouter(authRepository, identityResolver, env));
  app.use(
    "/api/v1/notifications",
    createNotificationsRouter(authRepository, identityResolver, notificationsService),
  );
  app.use(
    "/api/v1/safety",
    createSafetyRouter(authRepository, identityResolver, safetyService),
  );
  app.use(
    "/api/v1/aeroshield",
    createAeroShieldRouter(authRepository, identityResolver, aeroShieldService),
  );
  app.use(
    "/api/v1/flights",
    createFlightsRouter(authRepository, identityResolver, flightProvider, env),
  );
  app.use("/api/v1/maps", createMapsRouter(authRepository, identityResolver, mapsProvider));
  app.use(
    "/api/v1/payments",
    createPaymentsRouter(
      authRepository,
      identityResolver,
      tripsRepository,
      bookingsService,
      paymentsService,
    ),
  );
  app.use(
    "/api/v1/passenger/bookings",
    createPassengerBookingsRouter(
      authRepository,
      identityResolver,
      tripsRepository,
      bookingsService,
      dispatchService,
      undefined,
      enableNotificationHooks ? { notificationsService, safetyService } : undefined,
      {
        allowDriverManagedTransitions: env.NODE_ENV === "test",
        onSwitchPaymentPreference: (profileId, bookingId, method) =>
          paymentsService.switchPassengerPaymentMethod(profileId, bookingId, method),
      },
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
      enableNotificationHooks ? notificationsService : undefined,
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
      enableNotificationHooks ? notificationsService : undefined,
      aeroShieldRepository,
    ),
  );
  app.use("/api/v1/passenger", createPassengerRouter(authRepository, identityResolver));
  const enableRealtimeHooks =
    Boolean(deps.safetyRepository) || env.NODE_ENV !== "test";
  app.use(
    "/api/v1/driver",
    createDriverRouter(
      authRepository,
      identityResolver,
      dispatchRepository,
      dispatchService,
      {
        ...(enableRealtimeHooks
          ? {
              realtimeHub,
              safetyService,
              notificationsService,
              ...(enableAeroShieldHooks ? { aeroShieldService } : {}),
            }
          : {}),
        paymentsService,
      },
    ),
  );
  app.use(
    "/api/v1/admin",
    createAdminRouter(
      authRepository,
      identityResolver,
      dispatchService,
      paymentsService,
      safetyService,
      enableNotificationHooks ? notificationsService : undefined,
      adminOpsRepository,
      env.bookingPricingConfig,
      bookingsService,
      aeroShieldService,
    ),
  );

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
