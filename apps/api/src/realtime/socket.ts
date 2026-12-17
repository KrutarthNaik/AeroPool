import type { Server as HttpServer } from "node:http";
import { Server as SocketIOServer } from "socket.io";

/**
 * Initializes the Socket.IO server attached to the Express HTTP server.
 * Ride tracking rooms and auth middleware will be wired during the rides/tracking milestone.
 */
export function createSocketServer(httpServer: HttpServer, corsOrigin: string): SocketIOServer {
  const io = new SocketIOServer(httpServer, {
    cors: {
      origin: corsOrigin,
      credentials: true,
    },
  });

  io.on("connection", (socket) => {
    socket.emit("system:connected", {
      service: "aeropool-realtime",
      status: "scaffolded",
    });
  });

  return io;
}
