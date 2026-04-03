import { randomUUID } from "crypto";

export interface IntentPayload {
  id: string;
  timestamp: string;
  agent_id: string;
  action: string;
  target_service: "github" | "gmail" | "slack";
  parameters: Record<string, unknown>;
  requested_operation: string;
  resource_id: string;
  target_ref?: string;
  human_summary: string;
  expected_side_effect: string;
  policy_context_snapshot: {
    boundary: string;
    expected_endpoint: string;
    repo_allowlisted: boolean;
    target_protected?: boolean;
  };
  agent_reason: string;
  agent_risk_assessment: "green" | "amber" | "red";
}

export function baseIntent(
  partial: Omit<IntentPayload, "id" | "timestamp" | "agent_id">
): IntentPayload {
  return {
    id: randomUUID(),
    timestamp: new Date().toISOString(),
    agent_id: process.env.AGENT_ID ?? "openclaw-local-agent",
    ...partial,
  };
}
