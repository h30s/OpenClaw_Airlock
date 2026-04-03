import type { Intent as IntentRow } from "@prisma/client";
import type { AirlockResponse, RiskTier } from "../types/index.js";

function mapStatus(row: IntentRow): AirlockResponse["status"] {
  switch (row.status) {
    case "pending_approval":
      return "pending_approval";
    case "executed":
      return "executed";
    case "blocked":
      return "blocked";
    case "denied":
      return "denied";
    default:
      return "queued";
  }
}

/** PRD §10.2-style summary attached to stored intents for GET /api/intents */
export function attachAirlockResponse(
  row: IntentRow,
  matchedRule?: string | null,
  providerScopes?: string[]
): IntentRow & {
  airlock_response: AirlockResponse;
} {
  const risk = row.riskTier as RiskTier;
  const er = row.executionResult as
    | { ui_summary?: string; success?: boolean; error?: string; denial_reason?: string }
    | null
    | undefined;

  const token_info: AirlockResponse["token_info"] = row.tokenId
    ? {
        token_id: row.tokenId,
        provider_scopes: providerScopes ?? ["repo"],
        acquired_at: row.updatedAt.toISOString(),
        provider_expires_at: null,
        cleared_at: row.status === "executed" ? row.resolvedAt?.toISOString() ?? row.updatedAt.toISOString() : undefined,
      }
    : undefined;

  const airlock_response: AirlockResponse = {
    intent_id: row.id,
    status: mapStatus(row),
    risk_tier: risk,
    policy_result: {
      matched_rule: matchedRule ?? "DEFAULT",
      policy_boundary:
        (row.policyContext as { boundary?: string })?.boundary ?? row.humanSummary,
      resource_id: row.resourceId,
      target_ref: row.targetRef ?? undefined,
    },
    token_info,
    execution_result: er
      ? {
          success: er.success ?? false,
          service_response: er,
          executed_at: row.resolvedAt?.toISOString() ?? row.updatedAt.toISOString(),
          ui_summary: er.ui_summary,
        }
      : undefined,
    denial_reason: er?.error ?? er?.denial_reason,
  };
  return { ...row, airlock_response };
}
