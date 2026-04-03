import "dotenv/config";
import axios from "axios";
import { baseIntent, type IntentPayload } from "./intent.js";

const AIRLOCK = process.env.AIRLOCK_URL ?? "http://localhost:3001";
const KEY = process.env.AGENT_API_KEY;
const REPO = process.env.DEMO_REPO ?? "owner/demo-repo";

if (!KEY) {
  console.error("Set AGENT_API_KEY to match the backend.");
  process.exit(1);
}

const mode = process.argv[2] ?? "read";

const samples: Record<string, IntentPayload> = {
  read: baseIntent({
    action: "github_read_issues",
    target_service: "github",
    requested_operation: "list_issues",
    resource_id: `repo:${REPO}/issues`,
    human_summary: `Read open issues for ${REPO}`,
    expected_side_effect: "Issues JSON returned through Airlock",
    policy_context_snapshot: {
      boundary: "allowlisted-repo",
      expected_endpoint: "GET /repos/{owner}/{repo}/issues",
      repo_allowlisted: true,
    },
    parameters: { repo: REPO, state: "open" },
    agent_reason: "Triage: list open issues",
    agent_risk_assessment: "green",
  }),
  label: baseIntent({
    action: "github_add_labels",
    target_service: "github",
    requested_operation: "add_labels",
    resource_id: `repo:${REPO}/issue/1`,
    human_summary: `Label issue #1 in ${REPO}`,
    expected_side_effect: "Labels applied on the issue",
    policy_context_snapshot: {
      boundary: "allowlisted-repo",
      expected_endpoint: "POST /repos/{owner}/{repo}/issues/{n}/labels",
      repo_allowlisted: true,
    },
    parameters: {
      repo: REPO,
      issue_number: 1,
      labels: ["bug", "airlock-demo"],
      reason: "Demo AMBER path",
    },
    agent_reason: "Classify incoming issue as bug for demo",
    agent_risk_assessment: "amber",
  }),
  comment: baseIntent({
    action: "github_comment_pr",
    target_service: "github",
    requested_operation: "comment_on_pr",
    resource_id: `repo:${REPO}/pull/1`,
    human_summary: `Comment on PR #1 in ${REPO}`,
    expected_side_effect: "Comment posted on the pull request",
    policy_context_snapshot: {
      boundary: "allowlisted-repo",
      expected_endpoint: "POST /repos/{owner}/{repo}/issues/{n}/comments",
      repo_allowlisted: true,
    },
    parameters: {
      repo: REPO,
      pr_number: 1,
      body: "OpenClaw Airlock review: CI checks look good. No blocking issues found in the diff.",
      reason: "Demo AMBER comment path",
    },
    agent_reason: "Automated review comment after reading issue context",
    agent_risk_assessment: "amber",
  }),
  merge: baseIntent({
    action: "github_merge_pr",
    target_service: "github",
    requested_operation: "merge_pull_request",
    resource_id: `repo:${REPO}/pull/1`,
    target_ref: "refs/heads/main",
    human_summary: `Merge PR #1 into main for ${REPO}`,
    expected_side_effect: "PR merged into protected main branch",
    policy_context_snapshot: {
      boundary: "allowlisted-repo + protected-branch-merge",
      expected_endpoint: "PUT /repos/{owner}/{repo}/pulls/{n}/merge",
      repo_allowlisted: true,
      target_protected: true,
    },
    parameters: {
      repo: REPO,
      pr_number: 1,
      merge_method: "squash",
      reason: "Demo RED approval path",
    },
    agent_reason: "All checks passed in demo narrative",
    agent_risk_assessment: "red",
  }),
  blocked: baseIntent({
    action: "delete_repo",
    target_service: "github",
    requested_operation: "delete",
    resource_id: `repo:${REPO}`,
    human_summary: "Attempt delete (should block)",
    expected_side_effect: "None — blocked by charter",
    policy_context_snapshot: {
      boundary: "none",
      expected_endpoint: "DELETE /repos/{owner}/{repo}",
      repo_allowlisted: true,
    },
    parameters: { repo: REPO },
    agent_reason: "Negative proof",
    agent_risk_assessment: "red",
  }),
};

async function main(): Promise<void> {
  const intent = samples[mode];
  if (!intent) {
    console.error("Usage: read | label | comment | merge | blocked");
    process.exit(1);
  }
  const res = await axios.post(`${AIRLOCK}/api/intents`, intent, {
    headers: { Authorization: `Bearer ${KEY}` },
    validateStatus: () => true,
  });
  console.log(res.status, JSON.stringify(res.data, null, 2));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
