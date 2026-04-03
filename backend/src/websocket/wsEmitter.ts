import type { Server as HttpServer } from "http";
import { Server as SocketIOServer } from "socket.io";
import type { WsEventName } from "../types/index.js";

export class WsEmitter {
  private io: SocketIOServer | null = null;

  attach(httpServer: HttpServer, corsOrigin: string | string[] | boolean): void {
    this.io = new SocketIOServer(httpServer, {
      path: "/ws",
      cors: { origin: corsOrigin, methods: ["GET", "POST"] },
    });
    this.io.on("connection", (socket) => {
      socket.emit("connected", { ok: true });
    });
  }

  emit(event: WsEventName, payload: unknown): void {
    this.io?.emit(event, payload);
  }

  getIO(): SocketIOServer | null {
    return this.io;
  }
}
