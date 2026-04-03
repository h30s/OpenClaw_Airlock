import {
  Router,
  type RequestHandler,
  type Request,
  type Response,
  type NextFunction,
} from "express";
import axios from "axios";
import {
  captureAirlockSubjectToken,
  getAirlockSubjectToken,
  getUserSub,
} from "../middleware/auth.js";
import { approvalContextMiddleware, requireSubjectToken } from "../middleware/approval.js";
import { intentRequestSchema } from "../validation/intentSchema.js";
import type { IntentProcessor } from "../services/intentProcessor.js";
import { prisma } from "../db.js";
import { attachAirlockResponse } from "../utils/intentResponse.js";

/**
 * Auth0 CIBA (Client-Initiated Backchannel Authentication) helpers.
 * PRD §7.6 — Optional Async Authorization.
 * Requires CIBA_ENABLED=true and standard Auth0 credentials in env.
 * The tenant must have CIBA enabled (Auth0 Enterprise or Early Access).
 */
async function initiateCiba(
  intentId: string,
  bindingMessage: string,
  loginHint?: string
): Promise<{ auth_req_id: string; expires_in: number } | { error: string }> {
  const domain = (process.env.AUTH0_DOMAIN ?? "").replace(/^https?:\/\//, "").replace(/\/$/, "");
  const clientId = process.env.AUTH0_CLIENT_ID;
  const clientSecret = process.env.AUTH0_CLIENT_SECRET;
  const audience = process.env.AUTH0_AUDIENCE;

  if (!domain || !clientId || !clientSecret) {
    return { error: "CIBA not configured: missing AUTH0_DOMAIN / AUTH0_CLIENT_ID / AUTH0_CLIENT_SECRET" };
  }

  const body: Record<string, string> = {
    client_id: clientId,
    client_secret: clientSecret,
    scope: "openid profile",
    binding_message: bindingMessage,
    ...(audience ? { audience } : {}),
    ...(loginHint ? { login_hint: JSON.stringify({ format: "iss_sub", iss: `https://${domain}/`, sub: loginHint }) } : {}),
  };

  try {
    const res = await axios.post<{ auth_req_id?: string; expires_in?: number; error?: string; error_description?: string }>(
      `https://${domain}/bc-authorize`,
      new URLSearchParams(body).toString(),
      { headers: { "Content-Type": "application/x-www-form-urlencoded" }, validateStatus: () => true }
    );
    if (res.data.error || !res.data.auth_req_id) {
      return { error: res.data.error_description ?? res.data.error ?? "CIBA initiation failed" };
    }
    return { auth_req_id: res.data.auth_req_id, expires_in: res.data.expires_in ?? 300 };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

async function pollCibaToken(
  auth_req_id: string
): Promise<{ access_token: string } | { error: string; pending?: boolean }> {
  const domain = (process.env.AUTH0_DOMAIN ?? "").replace(/^https?:\/\//, "").replace(/\/$/, "");
  const clientId = process.env.AUTH0_CLIENT_ID;
  const clientSecret = process.env.AUTH0_CLIENT_SECRET;

  if (!domain || !clientId || !clientSecret) return { error: "CIBA not configured" };

  try {
    const res = await axios.post<{ access_token?: string; error?: string; error_description?: string }>(
      `https://${domain}/oauth/token`,
      new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        grant_type: "urn:openid:params:grant-type:ciba",
        auth_req_id,
      }).toString(),
      { headers: { "Content-Type": "application/x-www-form-urlencoded" }, validateStatus: () => true }
    );
    if (res.data.access_token) return { access_token: res.data.access_token };
    if (res.data.error === "authorization_pending") return { error: "authorization_pending", pending: true };
    return { error: res.data.error_description ?? res.data.error ?? "CIBA token poll failed" };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

function headerToken(req: Request, name: string): string | undefined {
  const v = req.headers[name.toLowerCase()];
  if (typeof v === "string") return v;
  if (Array.isArray(v)) return v[0];
  return undefined;
}

export function intentsRouter(
  processor: IntentProcessor,
  agentAuth: RequestHandler,
  userAuth: RequestHandler
): Router {
  const r = Router();

  r.post("/", agentAuth, async (req, res, next) => {
    try {
      const parsed = intentRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: "Invalid intent", details: parsed.error.flatten() });
        return;
      }
      const xAuth = headerToken(req, "x-auth0-access-token");
      const out = await processor.processIntent(parsed.data, {
        subjectAccessToken: xAuth ?? null,
      });
      if (out.denial_reason === "Airlock is sealed") {
        res.status(423).json(out);
        return;
      }
      const code =
        out.status === "blocked"
          ? 403
          : out.status === "denied"
            ? 422
            : out.status === "pending_approval"
              ? 202
              : 200;
      res.status(code).json(out);
    } catch (e) {
      next(e);
    }
  });

  r.get(
    "/",
    captureAirlockSubjectToken,
    userAuth,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const status = typeof req.query.status === "string" ? req.query.status : undefined;
        const limit = Math.min(Number(req.query.limit) || 50, 200);
        const rows = await prisma.intent.findMany({
          where: status ? { status } : undefined,
          orderBy: { createdAt: "desc" },
          take: limit,
        });
        const intentIds = rows.map((r) => r.id);
        const audits = await prisma.auditEntry.findMany({
          where: {
            intentId: { in: intentIds },
            OR: [
              { policyRule: { not: null } },
              { eventType: "TOKEN_EXCHANGED" },
            ],
          },
          orderBy: { timestamp: "desc" },
          take: 500,
        });

        const matchedRuleByIntentId: Record<string, string> = {};
        const scopesByIntentId: Record<string, string[]> = {};

        for (const a of audits) {
          if (!a.intentId) continue;
          if (!matchedRuleByIntentId[a.intentId] && a.policyRule) {
            matchedRuleByIntentId[a.intentId] = a.policyRule;
          }
          if (!scopesByIntentId[a.intentId] && a.providerScopes?.length) {
            scopesByIntentId[a.intentId] = a.providerScopes;
          }
        }

        res.json(
          rows.map((row) =>
            attachAirlockResponse(
              row,
              matchedRuleByIntentId[row.id] ?? null,
              scopesByIntentId[row.id]
            )
          )
        );
      } catch (e) {
        next(e);
      }
    }
  );

  r.post(
    "/:id/approve",
    captureAirlockSubjectToken,
    approvalContextMiddleware,
    requireSubjectToken,
    userAuth,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const userId = getUserSub(req);
        const body = req.body as { approved?: boolean };
        if (!body.approved) {
          res.status(400).json({ error: "approved: true required" });
          return;
        }
        const id = String(req.params.id);
        const subject = getAirlockSubjectToken(req);
        const result = await processor.approveIntent(id, userId, subject);
        if (!result) {
          res.status(404).json({ error: "Intent not pending approval" });
          return;
        }
        if (result.denial_reason === "Airlock is sealed") {
          res.status(423).json(result);
          return;
        }
        res.json(result);
      } catch (e) {
        next(e);
      }
    }
  );

  /**
   * POST /api/intents/:id/approve/async — initiate CIBA trusted-device approval.
   * PRD §7.6. The frontend polls /approve/async/status until the user approves
   * on their trusted device (Auth0 Guardian push notification).
   */
  r.post(
    "/:id/approve/async",
    captureAirlockSubjectToken,
    userAuth,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        if (process.env.CIBA_ENABLED !== "true") {
          res.status(501).json({ error: "CIBA async authorization is not enabled on this deployment. Set CIBA_ENABLED=true." });
          return;
        }
        const id = String(req.params.id);
        const row = await prisma.intent.findUnique({ where: { id } });
        if (!row || row.status !== "pending_approval") {
          res.status(404).json({ error: "Intent not pending approval" });
          return;
        }
        const userId = getUserSub(req);
        const bindingMessage = `Approve: ${row.humanSummary.slice(0, 70)}`;
        const cibaResult = await initiateCiba(id, bindingMessage, userId ?? undefined);
        if ("error" in cibaResult) {
          res.status(502).json({ error: cibaResult.error });
          return;
        }
        // Store auth_req_id in the intent's executionResult field temporarily.
        await prisma.intent.update({
          where: { id },
          data: { executionResult: { ciba_auth_req_id: cibaResult.auth_req_id, ciba_initiated_at: new Date().toISOString() } as object },
        });
        res.json({
          auth_req_id: cibaResult.auth_req_id,
          expires_in: cibaResult.expires_in,
          message: "CIBA authorization initiated. User will receive a push notification on their trusted device.",
        });
      } catch (e) {
        next(e);
      }
    }
  );

  /**
   * GET /api/intents/:id/approve/async/status — poll CIBA approval result.
   * Returns { status: "pending" | "approved" | "error", ... }.
   */
  r.get(
    "/:id/approve/async/status",
    captureAirlockSubjectToken,
    userAuth,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        if (process.env.CIBA_ENABLED !== "true") {
          res.status(501).json({ error: "CIBA not enabled" });
          return;
        }
        const id = String(req.params.id);
        const row = await prisma.intent.findUnique({ where: { id } });
        if (!row) {
          res.status(404).json({ error: "Intent not found" });
          return;
        }
        const execResult = row.executionResult as Record<string, unknown> | null;
        const authReqId = execResult?.ciba_auth_req_id;
        if (!authReqId || typeof authReqId !== "string") {
          res.status(400).json({ error: "No CIBA request initiated for this intent" });
          return;
        }
        if (row.status !== "pending_approval") {
          // Already resolved (approved or denied outside CIBA).
          res.json({ status: row.status });
          return;
        }
        const pollResult = await pollCibaToken(authReqId);
        if ("access_token" in pollResult) {
          // CIBA approved — execute the intent with the CIBA access token.
          const userId = getUserSub(req);
          const result = await processor.approveIntent(id, userId, pollResult.access_token);
          if (!result) {
            res.status(404).json({ error: "Intent not pending approval" });
            return;
          }
          await prisma.intent.update({
            where: { id },
            data: { resolvedAt: new Date(), resolvedBy: userId },
          });
          res.json({ status: "approved", result });
          return;
        }
        if (pollResult.pending) {
          res.json({ status: "pending", message: "Waiting for user approval on trusted device" });
          return;
        }
        res.status(502).json({ status: "error", error: pollResult.error });
      } catch (e) {
        next(e);
      }
    }
  );

  r.post("/:id/deny", userAuth, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = getUserSub(req);
      const reason =
        typeof (req.body as { reason?: string })?.reason === "string"
          ? (req.body as { reason: string }).reason
          : "Denied";
      const id = String(req.params.id);
      const ok = await processor.denyIntent(id, reason, userId);
      if (!ok) {
        res.status(404).json({ error: "Intent not pending approval" });
        return;
      }
      res.json({ status: "denied" });
    } catch (e) {
      next(e);
    }
  });

  return r;
}
