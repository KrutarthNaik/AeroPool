import path from "node:path";
import dotenv from "dotenv";
import { createServer } from "node:http";
import { createApp } from "./app.js";
import { loadEnv } from "./config/env.js";
import { createSocketServer, type SocketServerDeps } from "./realtime/socket.js";
import { prisma } from "./shared/db/prisma.js";

// Load backend-local .env first, then fall back to workspace root .env without overriding.
dotenv.config();
dotenv.config({ path: path.resolve(process.cwd(), "../../.env"), override: false });

const env = loadEnv();
const app = createApp(env);
const httpServer = createServer(app);

const socketDeps = app.locals.socketDeps as SocketServerDeps | undefined;
if (socketDeps && app.locals.realtimeHub) {
  createSocketServer(httpServer, socketDeps, app.locals.realtimeHub);
}

httpServer.listen(env.API_PORT, () => {
  console.log(
    `[aeropool-api] Listening on http://localhost:${env.API_PORT} (airport=${env.DEFAULT_AIRPORT_CODE}, env=${env.NODE_ENV})`,
  );
});

let shuttingDown = false;
async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[aeropool-api] Received ${signal}, shutting down gracefully...`);
  httpServer.close(async () => {
    try {
      await prisma.$disconnect();
    } finally {
      process.exit(0);
    }
  });
}

process.on("SIGINT", () => {
  void shutdown("SIGINT");
});
process.on("SIGTERM", () => {
  void shutdown("SIGTERM");
});
