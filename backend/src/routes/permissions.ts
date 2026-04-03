import { Router, type Response, type NextFunction } from "express";
import { getUserSub } from "../middleware/auth.js";
import { prisma } from "../db.js";
import { AuditLogger } from "../services/auditLogger.js";
import { getAllowlistedRepos, isConnectorEnabled } from "../config/policy.js";
import { isValidHardeningOverride } from "../config/defaultRiskTiers.js";
import type { RiskTier } from "../types/index.js";

const audit = new AuditLogger(prisma);

export const permissionsRouter = Router();

const GITHUB_CONNECTOR = {
  id: "github",
  name: "GitHub",
  provider_scopes: ["repo", "read:user"],
  actions: [
    { action: "github_read_issues", tier: "GREEN", endpoint: "GET /repos/{owner}/{repo}/issues", note: "Auto-executed" },
    { action: "github_add_labels", tier: "AMBER", endpoint: "POST .../issues/{n}/labels", note: "Notify path" },
    { action: "github_comment_pr", tier: "AMBER", endpoint: "POST .../issues/{n}/comments", note: "Notify path" },
    { action: "github_merge_pr", tier: "RED", endpoint: "PUT .../pulls/{n}/merge", note: "Protected branches require approval" },
    { action: "delete_repo", tier: "BLOCKED", endpoint: "—", note: "Hard deny — outside Airlock charter" },
  ],
};

const GMAIL_CONNECTOR = {
  id: "gmail",
  name: "Gmail",
  provider_scopes: ["gmail.readonly", "gmail.compose", "gmail.send"],
  actions: [
    { action: "gmail_read_inbox", tier: "GREEN", endpoint: "GET /gmail/v1/users/me/messages", note: "Auto-executed" },
    { action: "gmail_draft_reply", tier: "AMBER", endpoint: "POST /gmail/v1/users/me/drafts", note: "Draft only — notify path" },
    { action: "gmail_send_email", tier: "RED", endpoint: "POST /gmail/v1/users/me/messages/send", note: "Explicit approval required" },
  ],
};

const SLACK_CONNECTOR = {
  id: "slack",
  name: "Slack",
  provider_scopes: ["channels:history", "channels:read", "chat:write", "users:read"],
  actions: [
    { action: "slack_read_history", tier: "GREEN", endpoint: "conversations.history", note: "Auto-executed" },
    { action: "slack_post_message", tier: "AMBER", endpoint: "chat.postMessage", note: "Allowlisted channels — notify path" },
    { action: "slack_dm_user", tier: "RED", endpoint: "chat.postMessage (DM)", note: "Explicit approval required" },
  ],
};

permissionsRouter.get("/blueprint", async (req, res: Response, next: NextFunction) => {
  try {
    const userId = getUserSub(req);
    const overrides = await prisma.riskOverride.findMany({ where: { userId } });

    // Build connector list dynamically based on enabled env flags.
    const connectors = [GITHUB_CONNECTOR];
    if (isConnectorEnabled("gmail")) connectors.push(GMAIL_CONNECTOR);
    if (isConnectorEnabled("slack")) connectors.push(SLACK_CONNECTOR);

    res.json({
      connectors,
      allowlisted_repositories: getAllowlistedRepos(),
      overrides,
    });
  } catch (e) {
    next(e);
  }
});

permissionsRouter.put("/overrides", async (req, res: Response, next: NextFunction) => {
  try {
    const userId = getUserSub(req);
    const body = req.body as {
      action?: string;
      override_tier?: RiskTier;
      set_by?: string;
      set_at?: string;
      reason?: string;
    };
    if (!body.action || !body.override_tier) {
      res.status(400).json({ error: "action and override_tier required" });
      return;
    }
    if (!isValidHardeningOverride(body.action, body.override_tier)) {
      // PRD §16.8: log rejected override attempts too.
      await audit.log({
        eventType: "OVERRIDE_REJECTED",
        action: body.action,
        userId,
        details: {
          attempted_tier: body.override_tier,
          reason: "Attempted to weaken security defaults (PRD §8.3)",
        },
      });
      res.status(400).json({
        error: "Invalid override: only stricter tiers than the default for this action are allowed (PRD §8.3).",
      });
      return;
    }
    const row = await prisma.riskOverride.upsert({
      where: { action_userId: { action: body.action, userId } },
      create: {
        action: body.action,
        tier: body.override_tier,
        userId,
        reason: body.reason,
      },
      update: { tier: body.override_tier, reason: body.reason },
    });

    // PRD §16.8: every authorization event must be logged in the audit trail.
    await audit.log({
      eventType: "POLICY_OVERRIDE_SET",
      action: body.action,
      userId,
      policyRule: `hardened to ${body.override_tier}`,
      humanSummary: `Risk tier for ${body.action} hardened to ${body.override_tier}`,
      details: {
        previous_default: "see defaultRiskTiers",
        new_tier: body.override_tier,
        reason: body.reason ?? null,
      },
    });

    res.json(row);
  } catch (e) {
    next(e);
  }
});

permissionsRouter.delete("/overrides/:action", async (req, res: Response, next: NextFunction) => {
  try {
    const userId = getUserSub(req);
    const action = req.params.action;
    await prisma.riskOverride.deleteMany({ where: { action, userId } });
    await audit.log({
      eventType: "POLICY_OVERRIDE_REMOVED",
      action,
      userId,
      humanSummary: `Risk override removed for ${action} — reverted to default tier`,
      details: { action },
    });
    res.json({ removed: true, action });
  } catch (e) {
    next(e);
  }
});
