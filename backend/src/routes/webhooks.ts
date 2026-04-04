/**
 * GitHub Webhook Receiver — PRD §12.2
 * Optional connector — verified by GitHub HMAC-SHA256 signature.
 * Set GITHUB_WEBHOOK_SECRET in backend/.env to enable.
 */

import type { Prisma } from "@prisma/client";
import crypto from "crypto";
import { Router, type Request, type Response } from "express";
import { prisma } from "../db.js";
import type { WsEmitter } from "../websocket/wsEmitter.js";

export function webhooksRouter(ws: WsEmitter) {
  const router = Router();
  router.post("/github", handleGitHubWebhook(ws));
  return router;
}

function verifyGitHubSignature(req: Request, secret: string): boolean {
  const signature = req.headers["x-hub-signature-256"];
  if (typeof signature !== "string") return false;
  const body = req.body instanceof Buffer ? req.body : Buffer.from(JSON.stringify(req.body));
  const expected = `sha256=${crypto.createHmac("sha256", secret).update(body).digest("hex")}`;
  try {
    return crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected));
  } catch {
    return false;
  }
}

function handleGitHubWebhook(ws: WsEmitter) {
  return async (req: Request, res: Response) => {
    const secret = process.env.GITHUB_WEBHOOK_SECRET;
    if (!secret) {
      res.status(404).json({ error: "Webhook receiver not enabled. Set GITHUB_WEBHOOK_SECRET." });
      return;
    }
    if (!verifyGitHubSignature(req, secret)) {
      res.status(401).json({ error: "Invalid GitHub webhook signature" });
      return;
    }

    const event = req.headers["x-github-event"] as string | undefined;
    const delivery = req.headers["x-github-delivery"] as string | undefined;
    const payload = req.body as Record<string, unknown>;

    try {
      await prisma.auditEntry.create({
        data: {
          eventType: "WEBHOOK_RECEIVED",
          service: "github",
          action: event ?? "unknown",
          resourceId: String((payload.repository as Record<string, unknown>)?.full_name ?? ""),
          details: { event, delivery, action: payload.action } as Prisma.InputJsonValue,
          humanSummary: `GitHub webhook: ${event} (${String(payload.action ?? "")})`,
        },
      });
    } catch {
      // Non-fatal
    }

    ws.emit("WEBHOOK_RECEIVED", {
      event,
      delivery,
      action: payload.action,
      repo: (payload.repository as Record<string, unknown>)?.full_name,
      timestamp: new Date().toISOString(),
    });

    switch (event) {
      case "issues": {
        const issue = payload.issue as Record<string, unknown> | undefined;
        if (payload.action === "opened" && issue) {
          ws.emit("GITHUB_ISSUE_OPENED", {
            repo: (payload.repository as Record<string, unknown>)?.full_name,
            issue_number: issue.number,
            title: issue.title,
            url: issue.html_url,
            timestamp: new Date().toISOString(),
          });
        }
        break;
      }
      case "pull_request": {
        const pr = payload.pull_request as Record<string, unknown> | undefined;
        if ((payload.action === "opened" || payload.action === "synchronize") && pr) {
          ws.emit("GITHUB_PR_UPDATED", {
            repo: (payload.repository as Record<string, unknown>)?.full_name,
            pr_number: pr.number,
            title: pr.title,
            action: payload.action,
            url: pr.html_url,
            timestamp: new Date().toISOString(),
          });
        }
        break;
      }
      default:
        break;
    }

    res.status(200).json({ received: true, event, delivery });
  };
}
