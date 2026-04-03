import type { IntentRequest, RiskClassification, RiskTier } from "../types/index.js";
import {
  getAllowlistedRepos,
  getProtectedBranchRefs,
  isConnectorEnabled,
  isEndpointAllowedForAction,
  repoFromParameters,
} from "../config/policy.js";

const HARD_BLOCKED = new Set([
  "delete_repo",
  "transfer_repo",
  "admin_org",
  "delete_emails",
]);

const PROVIDER_SCOPES: Record<string, string[]> = {
  // GitHub
  github_read_issues: ["repo"],
  github_add_labels: ["repo"],
  github_comment_pr: ["repo"],
  github_merge_pr: ["repo"],
  // Gmail
  gmail_read_inbox: ["https://www.googleapis.com/auth/gmail.readonly"],
  gmail_draft_reply: ["https://www.googleapis.com/auth/gmail.compose"],
  gmail_send_email: ["https://www.googleapis.com/auth/gmail.send"],
  // Slack
  slack_read_history: ["channels:history", "channels:read"],
  slack_post_message: ["chat:write"],
  slack_dm_user: ["chat:write", "users:read"],
};

function baseClassification(
  tier: RiskTier,
  matched_rule: string,
  reason: string,
  intent: IntentRequest,
  execution_mode: RiskClassification["execution_mode"]
): RiskClassification {
  const requires_approval = tier === "RED";
  return {
    tier,
    reason,
    matched_rule,
    resource_id: intent.resource_id,
    target_ref: intent.target_ref,
    required_provider_scopes: PROVIDER_SCOPES[intent.action] ?? ["repo"],
    policy_boundary: intent.policy_context_snapshot.boundary,
    human_summary: intent.human_summary,
    requires_approval,
    execution_mode,
  };
}

export class RiskEngine {
  classify(intent: IntentRequest): RiskClassification {
    const { action, target_service, policy_context_snapshot, target_ref } = intent;
    const repo = repoFromParameters(intent.parameters);
    const allowlisted = getAllowlistedRepos();
    const expectedEp = policy_context_snapshot.expected_endpoint;

    if (HARD_BLOCKED.has(action)) {
      return baseClassification(
        "BLOCKED",
        "RULE_1_HARD_BLOCKED",
        `Action ${action} is outside Airlock charter`,
        intent,
        "blocked"
      );
    }

    if (
      (target_service === "gmail" || target_service === "slack") &&
      !isConnectorEnabled(target_service)
    ) {
      return baseClassification(
        "BLOCKED",
        "RULE_2_DISABLED_CONNECTOR",
        `Connector ${target_service} is not enabled`,
        intent,
        "blocked"
      );
    }

    if (target_service === "github") {
      if (!isConnectorEnabled("github")) {
        return baseClassification(
          "BLOCKED",
          "RULE_2_GITHUB_DISABLED",
          "GitHub connector disabled",
          intent,
          "blocked"
        );
      }
      if (!repo || !allowlisted.includes(repo)) {
        return baseClassification(
          "BLOCKED",
          "RULE_2_REPO_NOT_ALLOWLISTED",
          `Repository not in allowlist: ${repo ?? "unknown"}`,
          intent,
          "blocked"
        );
      }
      if (!isEndpointAllowedForAction(action, expectedEp)) {
        return baseClassification(
          "BLOCKED",
          "RULE_2_ENDPOINT_NOT_ALLOWLISTED",
          `Endpoint not allowed for action ${action}`,
          intent,
          "blocked"
        );
      }
    }

    if (action === "github_merge_pr") {
      const protectedRefs = getProtectedBranchRefs();
      const ref = (target_ref ?? "").toLowerCase();
      if (protectedRefs.some((p) => ref === p.toLowerCase())) {
        return baseClassification(
          "RED",
          "RULE_3_PROTECTED_MERGE",
          "Merge into protected branch requires explicit approval",
          intent,
          "approval"
        );
      }
      return baseClassification(
        "AMBER",
        "RULE_5_AMBER_MERGE_NON_PROTECTED",
        "Merge to non-protected branch: notify path",
        intent,
        "notify"
      );
    }

    if (target_service === "gmail" && isConnectorEnabled("gmail")) {
      if (action === "gmail_send_email") {
        return baseClassification("RED", "RULE_4_RED_STRETCH", "Send email requires explicit approval", intent, "approval");
      }
      if (action === "gmail_draft_reply") {
        return baseClassification("AMBER", "RULE_5_AMBER_GMAIL_DRAFT", "Draft-only write inside Gmail — notify path", intent, "notify");
      }
      if (action === "gmail_read_inbox") {
        return baseClassification("GREEN", "RULE_6_GREEN_GMAIL_READ", "Read-only mailbox access", intent, "auto");
      }
    }

    if (target_service === "slack" && isConnectorEnabled("slack")) {
      if (action === "slack_dm_user") {
        return baseClassification("RED", "RULE_4_RED_STRETCH", "Slack DM requires explicit approval", intent, "approval");
      }
      if (action === "slack_post_message") {
        return baseClassification("AMBER", "RULE_5_AMBER_SLACK_POST", "Post to allowlisted channel — notify path", intent, "notify");
      }
      if (action === "slack_read_history") {
        return baseClassification("GREEN", "RULE_6_GREEN_SLACK_READ", "Read-only channel history access", intent, "auto");
      }
    }

    if (action === "github_add_labels" || action === "github_comment_pr") {
      return baseClassification(
        "AMBER",
        "RULE_5_AMBER_GITHUB_WRITES",
        "Bounded GitHub write inside allowlisted repo",
        intent,
        "notify"
      );
    }

    if (action === "github_read_issues") {
      return baseClassification(
        "GREEN",
        "RULE_6_GREEN_READ",
        "Bounded GitHub read inside allowlisted repo",
        intent,
        "auto"
      );
    }

    return baseClassification(
      "BLOCKED",
      "DEFAULT_DENY",
      "Unknown or disallowed action for V1 policy",
      intent,
      "blocked"
    );
  }
}
