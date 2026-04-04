import "dotenv/config";
import express from "express";
import cors from "cors";
import { createServer } from "http";
import { prisma } from "./db.js";
import { AuditLogger } from "./services/auditLogger.js";
import { TokenVaultService } from "./services/tokenVault.js";
import { IntentProcessor } from "./services/intentProcessor.js";
import { WsEmitter } from "./websocket/wsEmitter.js";
import { agentApiKeyMiddleware, userJwtMiddleware } from "./middleware/auth.js";
import { intentsRouter } from "./routes/intents.js";
import { auditRouter } from "./routes/audit.js";
import { tokensRouter } from "./routes/tokens.js";
import { airlockRouter } from "./routes/airlock.js";
import { permissionsRouter } from "./routes/permissions.js";
import { webhooksRouter } from "./routes/webhooks.js";

const PORT = Number(process.env.PORT) || 3001;
const FRONTEND = process.env.FRONTEND_URL ?? "http://localhost:3000";

async function main(): Promise<void> {
  await prisma.airlockState.upsert({
    where: { id: "singleton" },
    create: { id: "singleton", sealed: false },
    update: {},
  });

  const app = express();
  const httpServer = createServer(app);
  const ws = new WsEmitter();
  ws.attach(httpServer, FRONTEND);

  const audit = new AuditLogger(prisma);
  const vault = new TokenVaultService(audit, ws);
  const processor = new IntentProcessor(prisma, audit, vault, ws);

  app.use(
    cors({
      origin: [FRONTEND, "http://localhost:3000"],
      credentials: true,
    })
  );
  app.use(express.json({ limit: "1mb" }));

  app.get("/health", (_req, res) => {
    res.json({ ok: true, service: "openclaw-airlock-backend" });
  });

  app.get("/", (_req, res) => {
    res.json({
      service: "openclaw-airlock-backend",
      health: "/health",
      note: "API routes under /api/* require Auth0 Bearer JWT or agent key where documented.",
    });
  });

  app.use(
    "/api/intents",
    intentsRouter(processor, agentApiKeyMiddleware, userJwtMiddleware)
  );
  // Webhooks do NOT require userJwt — they are verified by GitHub HMAC signature
  app.use("/api/webhooks", webhooksRouter(ws));

  app.use(userJwtMiddleware);
  app.use("/api/audit", auditRouter);
  app.use("/api/tokens", tokensRouter);
  app.use("/api/airlock", airlockRouter(ws, audit));
  app.use("/api/permissions", permissionsRouter);

  app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    // eslint-disable-next-line no-console
    console.error(err);
    res.status(500).json({ error: err.message ?? "Internal error" });
  });

  httpServer.listen(PORT, () => {
    // eslint-disable-next-line no-console
    console.log(`Airlock backend listening on http://localhost:${PORT}`);
    // eslint-disable-next-line no-console
    console.log(`Socket.IO path: /ws (connect from ${FRONTEND})`);
  });
}

main().catch((e) => {
  console.error(e);
  const text = e instanceof Error ? `${e.name} ${e.message}` : String(e);
  if (
    text.includes("Can't reach database server") &&
    text.includes("supabase.co") &&
    text.includes(":5432")
  ) {
    console.error(
      "\n[Airlock] Render (and many hosts) cannot reach Supabase direct DB (db.*.supabase.co:5432) over the network.\n" +
        "In Supabase: Project Settings → Database → Connection string → use the pooler host (e.g. *.pooler.supabase.com).\n" +
        "For Prisma + Transaction pooler (port 6543), append: ?pgbouncer=true&connection_limit=1\n" +
        "Set that full URI as DATABASE_URL on Render. See https://supabase.com/docs/guides/database/connecting-to-postgres#connecting-with-prisma\n"
    );
  }
  process.exit(1);
});
