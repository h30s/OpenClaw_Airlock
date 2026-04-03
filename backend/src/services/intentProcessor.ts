import type { PrismaClient } from "@prisma/client";
import type { AirlockResponse, IntentRequest, RiskClassification, RiskTier } from "../types/index.js";
import { RiskEngine } from "./riskEngine.js";
import { applyHardeningOverride } from "./riskOverrides.js";
import { TokenVaultService } from "./tokenVault.js";
import { ApiExecutor } from "./apiExecutor.js";
import type { AuditLogger } from "./auditLogger.js";
import type { WsEmitter } from "../websocket/wsEmitter.js";

function policySnapshot(intent: IntentRequest) {
  return intent.policy_context_snapshot as object;
}

export interface ProcessIntentOptions {
  /** Auth0 `sub` used for risk override lookup (agent path: DEFAULT_AIRLOCK_USER_ID) */
  overrideUserId?: string;
  /** User Auth0 access token (API audience) for Token Vault access-token exchange */
  subjectAccessToken?: string | null;
}

export class IntentProcessor {
  private risk = new RiskEngine();
  private executor = new ApiExecutor();

  constructor(
    private db: PrismaClient,
    private audit: AuditLogger,
    private vault: TokenVaultService,
    private ws: WsEmitter
  ) {}

  private defaultUserId(): string | undefined {
    return process.env.DEFAULT_AIRLOCK_USER_ID || undefined;
  }

  private agentOverrideUserId(): string {
    return (
      this.defaultUserId() ?? process.env.DEV_USER_SUB ?? "dev|local-user"
    );
  }

  async isAirlockSealed(): Promise<boolean> {
    const row = await this.db.airlockState.findUnique({ where: { id: "singleton" } });
    return row?.sealed ?? false;
  }

  private async classify(intent: IntentRequest, overrideUserId: string): Promise<RiskClassification> {
    const base = this.risk.classify(intent);
    const rows = await this.db.riskOverride.findMany({
      where: { userId: overrideUserId },
    });
    const row = rows.find((r) => r.action === intent.action);
    return applyHardeningOverride(base, row?.tier as RiskTier | undefined);
  }

  async processIntent(
    intent: IntentRequest,
    options?: ProcessIntentOptions
  ): Promise<AirlockResponse> {
    const overrideUserId = options?.overrideUserId ?? this.agentOverrideUserId();
    const subjectToken = options?.subjectAccessToken ?? null;

    if (await this.isAirlockSealed()) {
      await this.persistIntent(intent, "BLOCKED", "blocked", null, null);
      return {
        intent_id: intent.id,
        status: "denied",
        risk_tier: "BLOCKED",
        policy_result: {
          matched_rule: "AIRLOCK_SEALED",
          policy_boundary: intent.policy_context_snapshot.boundary,
          resource_id: intent.resource_id,
          target_ref: intent.target_ref,
        },
        denial_reason: "Airlock is sealed",
      };
    }

    this.ws.emit("intent:received", { intent });
    const classification = await this.classify(intent, overrideUserId);
    this.ws.emit("intent:classified", { intent, classification });

    await this.persistIntent(
      intent,
      classification.tier,
      "classified",
      classification.matched_rule,
      null
    );

    switch (classification.tier) {
      case "BLOCKED":
        return this.handleBlocked(intent, classification);
      case "GREEN":
        return this.executeWithToken(intent, classification, overrideUserId, false, subjectToken);
      case "AMBER":
        return this.executeWithToken(intent, classification, overrideUserId, true, subjectToken);
      case "RED":
        return this.handleRed(intent, classification, overrideUserId);
      default:
        return this.handleBlocked(intent, {
          ...classification,
          tier: "BLOCKED",
          matched_rule: "DEFAULT",
          reason: "Unreachable",
        });
    }
  }

  private async persistIntent(
    intent: IntentRequest,
    riskTier: string,
    status: string,
    matchedRule: string | null,
    executionResult: unknown | null
  ): Promise<void> {
    await this.db.intent.upsert({
      where: { id: intent.id },
      create: {
        id: intent.id,
        agentId: intent.agent_id,
        action: intent.action,
        targetService: intent.target_service,
        parameters: intent.parameters as object,
        requestedOperation: intent.requested_operation,
        resourceId: intent.resource_id,
        targetRef: intent.target_ref,
        humanSummary: intent.human_summary,
        expectedSideEffect: intent.expected_side_effect,
        policyContext: policySnapshot(intent),
        agentReason: intent.agent_reason,
        agentRiskAssessment: intent.agent_risk_assessment,
        riskTier,
        status,
        executionResult:
          executionResult !== null && executionResult !== undefined
            ? (executionResult as object)
            : undefined,
      },
      update: {
        riskTier,
        status,
        ...(executionResult !== undefined
          ? { executionResult: executionResult as object }
          : {}),
        updatedAt: new Date(),
      },
    });
  }

  private async handleBlocked(
    intent: IntentRequest,
    c: RiskClassification
  ): Promise<AirlockResponse> {
    await this.audit.log({
      intentId: intent.id,
      eventType: "ACTION_BLOCKED",
      service: intent.target_service,
      action: intent.action,
      resourceId: intent.resource_id,
      policyRule: c.matched_rule,
      humanSummary: intent.human_summary,
      details: { reason: c.reason },
    });
    await this.persistIntent(intent, "BLOCKED", "blocked", c.matched_rule, null);
    return {
      intent_id: intent.id,
      status: "blocked",
      risk_tier: "BLOCKED",
      policy_result: {
        matched_rule: c.matched_rule,
        policy_boundary: c.policy_boundary,
        resource_id: c.resource_id,
        target_ref: c.target_ref,
      },
      denial_reason: c.reason,
    };
  }

  private async handleRed(
    intent: IntentRequest,
    c: RiskClassification,
    userId: string | undefined
  ): Promise<AirlockResponse> {
    const approvalId = intent.id;
    await this.persistIntent(intent, "RED", "pending_approval", c.matched_rule, null);
    await this.audit.log({
      intentId: intent.id,
      eventType: "APPROVAL_REQUESTED",
      service: intent.target_service,
      action: intent.action,
      resourceId: intent.resource_id,
      approvalId,
      humanSummary: intent.human_summary,
      userId,
      method: "dashboard-approval",
      policyRule: c.matched_rule,
    });
    this.ws.emit("approval:requested", {
      intent,
      approval: {
        id: approvalId,
        method: "dashboard-approval",
        requested_at: new Date().toISOString(),
      },
    });
    return {
      intent_id: intent.id,
      status: "pending_approval",
      risk_tier: "RED",
      policy_result: {
        matched_rule: c.matched_rule,
        policy_boundary: c.policy_boundary,
        resource_id: c.resource_id,
        target_ref: c.target_ref,
      },
      approval_info: {
        approval_id: approvalId,
        human_summary: c.human_summary,
        method: "dashboard-approval",
        requested_at: new Date().toISOString(),
      },
    };
  }

  private async executeWithToken(
    intent: IntentRequest,
    c: RiskClassification,
    userId: string | undefined,
    notify: boolean,
    subjectAccessToken?: string | null
  ): Promise<AirlockResponse> {
    await this.persistIntent(intent, c.tier, "executing", c.matched_rule, null);

    const exchange = await this.vault.exchangeTokenForAction(
      userId,
      intent.target_service,
      c.required_provider_scopes,
      intent.id,
      subjectAccessToken
    );

    if (!exchange.success || !exchange.accessToken) {
      await this.persistIntent(intent, c.tier, "denied", c.matched_rule, {
        error: exchange.denialReason,
      });
      return {
        intent_id: intent.id,
        status: "denied",
        risk_tier: c.tier,
        policy_result: {
          matched_rule: c.matched_rule,
          policy_boundary: c.policy_boundary,
          resource_id: c.resource_id,
          target_ref: c.target_ref,
        },
        denial_reason: exchange.denialReason ?? "Token exchange failed",
      };
    }

    // Store tokenId on the Intent row so GET /api/intents can include token_info (PRD §10.2).
    await this.db.intent.update({
      where: { id: intent.id },
      data: { tokenId: exchange.tokenId },
    });

    const exec =
      intent.target_service === "gmail"
        ? await this.executor.executeGmail(intent, exchange.accessToken)
        : intent.target_service === "slack"
          ? await this.executor.executeSlack(intent, exchange.accessToken)
          : await this.executor.executeGithub(intent, exchange.accessToken);
    await this.vault.emitTokenUsed(
      intent.id,
      exchange.tokenId,
      exec.endpoint,
      exec.status,
      userId
    );

    const executedAt = new Date().toISOString();
    await this.vault.clearTokenAfterUse(intent.id, exchange.tokenId, userId);

    await this.audit.log({
      intentId: intent.id,
      eventType: "ACTION_EXECUTED",
      service: intent.target_service,
      action: intent.action,
      resourceId: intent.resource_id,
      endpoint: exec.endpoint,
      providerScopes: c.required_provider_scopes,
      humanSummary: exec.ui_summary,
      details: { success: exec.success, status: exec.status },
    });

    const execution_result = {
      success: exec.success,
      service_response: exec.service_response,
      executed_at: executedAt,
      ui_summary: exec.ui_summary,
    };

    await this.persistIntent(intent, c.tier, "executed", c.matched_rule, execution_result);

    this.ws.emit("action:executed", {
      intent,
      classification: c,
      execution_result,
      notify,
    });

    return {
      intent_id: intent.id,
      status: "executed",
      risk_tier: c.tier,
      policy_result: {
        matched_rule: c.matched_rule,
        policy_boundary: c.policy_boundary,
        resource_id: c.resource_id,
        target_ref: c.target_ref,
      },
      token_info: {
        token_id: exchange.tokenId,
        provider_scopes: c.required_provider_scopes,
        acquired_at: executedAt,
        provider_expires_at: exchange.providerExpiresAt ?? null,
        cleared_at: executedAt,
      },
      execution_result,
    };
  }

  async approveIntent(
    intentId: string,
    approverUserId: string,
    subjectAccessToken?: string | null
  ): Promise<AirlockResponse | null> {
    const row = await this.db.intent.findUnique({ where: { id: intentId } });
    if (!row || row.status !== "pending_approval") return null;

    const intent: IntentRequest = {
      id: row.id,
      timestamp: row.createdAt.toISOString(),
      agent_id: row.agentId,
      action: row.action,
      target_service: row.targetService as IntentRequest["target_service"],
      parameters: row.parameters as Record<string, unknown>,
      requested_operation: row.requestedOperation,
      resource_id: row.resourceId,
      target_ref: row.targetRef ?? undefined,
      human_summary: row.humanSummary,
      expected_side_effect: row.expectedSideEffect,
      policy_context_snapshot: row.policyContext as IntentRequest["policy_context_snapshot"],
      agent_reason: row.agentReason,
      agent_risk_assessment: row.agentRiskAssessment as IntentRequest["agent_risk_assessment"],
    };

    // If sealed, no approvals should execute (PRD §16.7 airlock seal).
    if (await this.isAirlockSealed()) {
      await this.denyIntent(intentId, "Airlock is sealed", approverUserId);
      return {
        intent_id: intentId,
        status: "denied",
        risk_tier: "BLOCKED",
        policy_result: {
          matched_rule: "AIRLOCK_SEALED",
          policy_boundary: intent.policy_context_snapshot.boundary,
          resource_id: intent.resource_id,
          target_ref: intent.target_ref,
        },
        denial_reason: "Airlock is sealed",
      };
    }

    const classification = await this.classify(intent, approverUserId);
    if (classification.tier === "BLOCKED") {
      await this.denyIntent(intentId, "This action is blocked under your current policy overrides.", approverUserId);
      return {
        intent_id: intentId,
        status: "denied",
        risk_tier: "BLOCKED",
        policy_result: {
          matched_rule: classification.matched_rule,
          policy_boundary: classification.policy_boundary,
          resource_id: classification.resource_id,
          target_ref: classification.target_ref,
        },
        denial_reason: classification.reason,
      };
    }
    if (classification.tier !== "RED") {
      await this.denyIntent(intentId, "Risk tier no longer allows approval for this intent.", approverUserId);
      return null;
    }

    await this.audit.log({
      intentId,
      eventType: "APPROVAL_COMPLETED",
      userId: approverUserId,
      method: "dashboard-approval",
      humanSummary: row.humanSummary,
      details: {
        step_up: "Use Auth0 Universal Login with prompt=login or MFA Action before sensitive approvals in production.",
      },
    });
    this.ws.emit("approval:completed", { intentId, userId: approverUserId });

    const result = await this.executeWithToken(
      intent,
      classification,
      approverUserId,
      true,
      subjectAccessToken
    );
    await this.db.intent.update({
      where: { id: intentId },
      data: { resolvedAt: new Date(), resolvedBy: approverUserId },
    });
    return result;
  }

  async denyIntent(intentId: string, reason: string, userId: string): Promise<boolean> {
    const row = await this.db.intent.findUnique({ where: { id: intentId } });
    if (!row || row.status !== "pending_approval") return false;
    await this.db.intent.update({
      where: { id: intentId },
      data: {
        status: "denied",
        resolvedAt: new Date(),
        resolvedBy: userId,
        executionResult: { denial_reason: reason } as object,
      },
    });
    await this.audit.log({
      intentId,
      eventType: "APPROVAL_DENIED",
      userId,
      details: { reason },
    });
    this.ws.emit("approval:denied", { intentId, reason });
    return true;
  }
}
