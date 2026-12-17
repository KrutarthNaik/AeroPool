import "dotenv/config";
import { createServer } from "node:http";
import { createApp } from "./app.js";
import { loadEnv } from "./config/env.js";
import { createSocketServer } from "./realtime/socket.js";

const env = loadEnv();
const app = createApp(env);
const httpServer = createServer(app);

createSocketServer(httpServer, env.CORS_ORIGIN);

httpServer.listen(env.API_PORT, () => {
  console.log(
    `[aeropool-api] Listening on http://localhost:${env.API_PORT} (airport=${env.DEFAULT_AIRPORT_CODE}, env=${env.NODE_ENV})`,
  );
});
