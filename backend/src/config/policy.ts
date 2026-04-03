const split = (v: string | undefined) =>
  (v ?? "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);

export function getAllowlistedRepos(): string[] {
  return split(process.env.ALLOWLISTED_REPOS);
}

export function getProtectedBranchRefs(): string[] {
  const env = split(process.env.PROTECTED_BRANCH_REFS);
  if (env.length) return env;
  return ["refs/heads/main", "refs/heads/master", "refs/heads/production"];
}

export function isConnectorEnabled(service: string): boolean {
  if (service === "github") return process.env.GITHUB_CONNECTOR_ENABLED !== "false";
  if (service === "gmail") return process.env.GMAIL_CONNECTOR_ENABLED === "true";
  if (service === "slack") return process.env.SLACK_CONNECTOR_ENABLED === "true";
  return false;
}

const ACTION_ENDPOINTS: Record<string, string[]> = {
  // GitHub
  github_read_issues: [
    "GET /repos/{owner}/{repo}/issues",
    "GET /repos/{owner}/{repo}/pulls/{pull_number}",
    "GET /repos/{owner}/{repo}/pulls/{n}",
  ],
  github_add_labels: [
    "POST /repos/{owner}/{repo}/issues/{issue_number}/labels",
    "POST /repos/{owner}/{repo}/issues/{n}/labels",
  ],
  github_comment_pr: [
    "POST /repos/{owner}/{repo}/issues/{issue_number}/comments",
    "POST /repos/{owner}/{repo}/issues/{n}/comments",
  ],
  github_merge_pr: [
    "PUT /repos/{owner}/{repo}/pulls/{pull_number}/merge",
    "PUT /repos/{owner}/{repo}/pulls/{n}/merge",
  ],
  // Gmail
  gmail_read_inbox: ["GET /gmail/v1/users/me/messages"],
  gmail_draft_reply: ["POST /gmail/v1/users/me/drafts"],
  gmail_send_email: ["POST /gmail/v1/users/me/messages/send"],
  // Slack
  slack_read_history: ["conversations.history"],
  slack_post_message: ["chat.postMessage"],
  slack_dm_user: ["chat.postMessage"],
};

export function normalizeEndpoint(ep: string): string {
  return ep.trim().split(/\s+/).slice(0, 2).join(" ").toUpperCase();
}

export function isEndpointAllowedForAction(action: string, expectedEndpoint: string): boolean {
  const allowed = ACTION_ENDPOINTS[action];
  if (!allowed?.length) return false;
  const norm = normalizeEndpoint(expectedEndpoint);
  return allowed.some((a) => normalizeEndpoint(a) === norm);
}

export function repoFromParameters(parameters: Record<string, unknown>): string | null {
  const repo = parameters.repo;
  if (typeof repo !== "string" || !repo.includes("/")) return null;
  return repo.trim().toLowerCase();
}
