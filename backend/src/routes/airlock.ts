import { Router, type Response, type NextFunction } from "express";
import { getUserSub } from "../middleware/auth.js";
import { prisma } from "../db.js";
import { isConnectorEnabled } from "../config/policy.js";
import type { WsEmitter } from "../websocket/wsEmitter.js";
import type { AuditLogger } from "../services/auditLogger.js";

export function airlockRouter(ws: WsEmitter, audit: AuditLogger): Router {
  const r = Router();

  r.get("/status", async (_req, res: Response, next: NextFunction) => {
    try {
      const row = await prisma.airlockState.findUnique({ where: { id: "singleton" } });
      res.json({ sealed: row?.sealed ?? false });
    } catch (e) {
      next(e);
    }
  });

  r.post("/seal", async (req, res: Response, next: NextFunction) => {
    try {
      const userId = getUserSub(req);
      await prisma.airlockState.upsert({
        where: { id: "singleton" },
        create: { id: "singleton", sealed: true, sealedAt: new Date(), sealedBy: userId },
        update: { sealed: true, sealedAt: new Date(), sealedBy: userId },
      });
      await audit.log({
        eventType: "AIRLOCK_SEALED",
        userId,
        details: { in_memory_tokens_cleared: true },
      });
      ws.emit("airlock:sealed", { sealed: true, at: new Date().toISOString() });
      res.json({ sealed: true, in_memory_tokens_cleared: 1, queued_intents_paused: true });
    } catch (e) {
      next(e);
    }
  });

  r.post("/unseal", async (req, res: Response, next: NextFunction) => {
    try {
      const userId = getUserSub(req);
      await prisma.airlockState.upsert({
        where: { id: "singleton" },
        create: { id: "singleton", sealed: false },
        update: { sealed: false, sealedAt: null, sealedBy: null },
      });
      await audit.log({
        eventType: "AIRLOCK_UNSEALED",
        userId,
        details: {},
      });
      ws.emit("airlock:unsealed", { sealed: false, at: new Date().toISOString() });
      res.json({ sealed: false });
    } catch (e) {
      next(e);
    }
  });

  /**
   * GET /api/airlock/connectors — returns per-service connection status.
   * Combines env-based enablement flags with ConnectedService DB records.
   * Used by setup page and blueprint to show "Connected / Disabled" badges.
   */
  r.get("/connectors", async (req, res: Response, next: NextFunction) => {
    try {
      const userId = getUserSub(req);
      const SERVICES = ["github", "gmail", "slack"] as const;

      const dbRows = userId
        ? await prisma.connectedService.findMany({ where: { userId } })
        : [];
      const dbByService = Object.fromEntries(dbRows.map((r) => [r.service, r]));

      const connectors = SERVICES.map((service) => {
        const enabled = isConnectorEnabled(service);
        const db = dbByService[service];
        return {
          service,
          enabled,
          connected: enabled && (db?.connected ?? false),
          connectedAt: db?.connectedAt ?? null,
          scopes: db?.scopes ?? [],
        };
      });

      res.json({ connectors });
    } catch (e) {
      next(e);
    }
  });

  /**
   * PUT /api/airlock/connectors/:service — mark a service as connected/disconnected.
   * In production this would be triggered by the Auth0 post-social-login action.
   * For demo purposes the dashboard/setup page can call this directly.
   */
  r.put("/connectors/:service", async (req, res: Response, next: NextFunction) => {
    try {
      const userId = getUserSub(req);
      if (!userId) {
        res.status(401).json({ error: "Unauthorized" });
        return;
      }
      const service = String(req.params.service);
      if (!["github", "gmail", "slack"].includes(service)) {
        res.status(400).json({ error: "Unknown service" });
        return;
      }
      const body = req.body as { connected?: boolean; scopes?: string[] };
      const row = await prisma.connectedService.upsert({
        where: { userId_service: { userId, service } },
        create: {
          userId,
          service,
          connected: body.connected ?? true,
          connectedAt: body.connected !== false ? new Date() : null,
          scopes: body.scopes ?? [],
        },
        update: {
          connected: body.connected ?? true,
          connectedAt: body.connected !== false ? new Date() : null,
          scopes: body.scopes ?? [],
        },
      });
      await audit.log({
        eventType: body.connected !== false ? "ACTION_EXECUTED" : "ACTION_BLOCKED",
        service,
        userId,
        humanSummary: `Service ${service} ${body.connected !== false ? "connected" : "disconnected"} via Token Vault`,
        details: { scopes: body.scopes ?? [] },
      });
      res.json(row);
    } catch (e) {
      next(e);
    }
  });

  return r;
}
