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
  type AuthIdentityResolver,
} from "./modules/auth/clerk-verifier.js";
import { createDriverRouter } from "./modules/driver/driver.routes.js";
import { createPassengerRouter } from "./modules/passenger/passenger.routes.js";
import { createHealthRouter } from "./routes/health.routes.js";
import { prisma } from "./shared/db/prisma.js";
import { errorHandler, notFoundHandler } from "./shared/middleware/error-handler.js";

export interface AppDependencies {
  authRepository?: AuthRepository;
  identityResolver?: AuthIdentityResolver;
}

export function createApp(env: AppEnv, deps: AppDependencies = {}): Express {
  const app = express();
  const authRepository = deps.authRepository ?? new PrismaAuthRepository(prisma);
  const identityResolver = deps.identityResolver ?? createAuthIdentityResolver(env);

  app.use(helmet());
  app.use(
    cors({
      origin: env.CORS_ORIGIN,
      credentials: true,
    }),
  );
  app.use(express.json({ limit: "1mb" }));

  if (env.AUTH_PROVIDER_MODE === "live" && !deps.identityResolver) {
    app.use(
      clerkMiddleware({
        publishableKey: env.CLERK_PUBLISHABLE_KEY,
        secretKey: env.CLERK_SECRET_KEY,
      }),
    );
  }

  app.use("/api/v1", createHealthRouter(env));
  app.use("/api/v1/auth", createAuthRouter(authRepository, identityResolver, env));
  app.use("/api/v1/passenger", createPassengerRouter(authRepository, identityResolver));
  app.use("/api/v1/driver", createDriverRouter(authRepository, identityResolver));
  app.use("/api/v1/admin", createAdminRouter(authRepository, identityResolver));

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
