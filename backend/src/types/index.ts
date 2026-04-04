export type RiskTier = "GREEN" | "AMBER" | "RED" | "BLOCKED";
export type ExecutionMode = "auto" | "notify" | "approval" | "blocked";

export interface RiskClassification {
  tier: RiskTier;
  reason: string;
  matched_rule: string;
  resource_id: string;
  target_ref?: string;
  required_provider_scopes: string[];
  policy_boundary: string;
  human_summary: string;
  requires_approval: boolean;
  execution_mode: ExecutionMode;
}

export interface IntentRequest {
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

export interface AirlockResponse {
  intent_id: string;
  status: "executed" | "pending_approval" | "denied" | "queued" | "blocked";
  risk_tier: RiskTier;
  policy_result: {
    matched_rule: string;
    policy_boundary: string;
    resource_id: string;
    target_ref?: string;
  };
  token_info?: {
    token_id: string;
    provider_scopes: string[];
    acquired_at: string;
    provider_expires_at?: string | null;
    cleared_at?: string;
  };
  execution_result?: {
    success: boolean;
    service_response: unknown;
    executed_at: string;
    ui_summary?: string;
  };
  approval_info?: {
    approval_id: string;
    human_summary: string;
    method: "dashboard-approval" | "trusted-device" | "mfa";
    requested_at: string;
    approved_at?: string;
  };
  denial_reason?: string;
}

export interface RiskOverrideInput {
  action: string;
  override_tier: RiskTier;
  set_by: string;
  set_at: string;
  reason?: string;
}

export type WsEventName =
  | "intent:received"
  | "intent:classified"
  | "token:requested"
  | "token:exchanged"
  | "token:used"
  | "token:cleared"
  | "token:denied"
  | "approval:requested"
  | "approval:completed"
  | "approval:denied"
  | "action:executed"
  | "airlock:sealed"
  | "airlock:unsealed"
  | "WEBHOOK_RECEIVED"
  | "GITHUB_ISSUE_OPENED"
  | "GITHUB_PR_UPDATED";
