import cors from "cors";
import express, { type Express } from "express";
import helmet from "helmet";
import type { AppEnv } from "./config/env.js";
import { createHealthRouter } from "./routes/health.routes.js";
import { errorHandler, notFoundHandler } from "./shared/middleware/error-handler.js";

export function createApp(env: AppEnv): Express {
  const app = express();

  app.use(helmet());
  app.use(
    cors({
      origin: env.CORS_ORIGIN,
      credentials: true,
    }),
  );
  app.use(express.json({ limit: "1mb" }));

  app.use("/api/v1", createHealthRouter(env));

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
