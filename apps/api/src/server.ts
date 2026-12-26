import path from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "node:http";
import { createApp } from "./app.js";
import { loadEnv, loadMonorepoEnv } from "./config/env.js";
import { createSocketServer, type SocketServerDeps } from "./realtime/socket.js";
import { prisma } from "./shared/db/prisma.js";

// Load backend-local apps/api/.env first, then fill missing/empty values from root .env.
const serverDir = path.dirname(fileURLToPath(import.meta.url));
const apiEnvPath = path.resolve(serverDir, "../.env");
const rootEnvPath = path.resolve(serverDir, "../../../.env");
loadMonorepoEnv(apiEnvPath, rootEnvPath);

const env = loadEnv();
const app = createApp(env);
const httpServer = createServer(app);

const socketDeps = app.locals.socketDeps as SocketServerDeps | undefined;
const ioServer =
  socketDeps && app.locals.realtimeHub
    ? createSocketServer(httpServer, socketDeps, app.locals.realtimeHub)
    : null;

httpServer.listen(env.API_PORT, env.API_HOST, () => {
  console.log(
    `[aeropool-api] Listening on http://${env.API_HOST}:${env.API_PORT} (airport=${env.DEFAULT_AIRPORT_CODE}, env=${env.NODE_ENV})`,
  );
});

const aeroShieldSvc = app.locals.aeroShieldService as
  | { runSosEscalationCheck: () => Promise<number> }
  | undefined;
const escalationTimer =
  env.NODE_ENV !== "test" && aeroShieldSvc
    ? setInterval(() => {
        void aeroShieldSvc.runSosEscalationCheck().catch(() => undefined);
      }, 60_000)
    : null;
escalationTimer?.unref();

let shuttingDown = false;
async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  if (escalationTimer) clearInterval(escalationTimer);
  console.log(`[aeropool-api] Received ${signal}, shutting down gracefully...`);
  const finalize = async () => {
    try {
      await prisma.$disconnect();
    } finally {
      process.exit(0);
    }
  };
  if (ioServer) {
    ioServer.close(() => {
      void finalize();
    });
    return;
  }
  httpServer.close(() => {
    void finalize();
  });
}

process.on("SIGINT", () => {
  void shutdown("SIGINT");
});
process.on("SIGTERM", () => {
  void shutdown("SIGTERM");
});
