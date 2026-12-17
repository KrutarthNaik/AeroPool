import cors from "cors";
import express, { type Express } from "express";
import helmet from "helmet";
import type { AppEnv } from "./config/env.js";
import { createAdminRouter } from "./modules/admin/admin.routes.js";
import { PrismaAuthRepository, type AuthRepository } from "./modules/auth/auth.repository.js";
import { createAuthRouter } from "./modules/auth/auth.routes.js";
import {
  createIdentityTokenVerifier,
  type IdentityTokenVerifier,
} from "./modules/auth/firebase-verifier.js";
import { createDriverRouter } from "./modules/driver/driver.routes.js";
import { createPassengerRouter } from "./modules/passenger/passenger.routes.js";
import { createHealthRouter } from "./routes/health.routes.js";
import { prisma } from "./shared/db/prisma.js";
import { errorHandler, notFoundHandler } from "./shared/middleware/error-handler.js";

export interface AppDependencies {
  authRepository?: AuthRepository;
  tokenVerifier?: IdentityTokenVerifier;
}

export function createApp(env: AppEnv, deps: AppDependencies = {}): Express {
  const app = express();
  const authRepository = deps.authRepository ?? new PrismaAuthRepository(prisma);
  const tokenVerifier = deps.tokenVerifier ?? createIdentityTokenVerifier(env);

  app.use(helmet());
  app.use(
    cors({
      origin: env.CORS_ORIGIN,
      credentials: true,
    }),
  );
  app.use(express.json({ limit: "1mb" }));

  app.use("/api/v1", createHealthRouter(env));
  app.use("/api/v1/auth", createAuthRouter(authRepository, tokenVerifier, env));
  app.use("/api/v1/passenger", createPassengerRouter(authRepository, env));
  app.use("/api/v1/driver", createDriverRouter(authRepository, env));
  app.use("/api/v1/admin", createAdminRouter(authRepository, env));

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
