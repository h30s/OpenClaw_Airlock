import type { IntentRequest } from "../types/index.js";
import {
  githubAddLabels,
  githubCommentOnPr,
  githubMergePr,
  githubReadIssues,
  parseRepo,
} from "../integrations/github.js";
import {
  gmailReadInbox,
  gmailCreateDraft,
  gmailSendEmail,
} from "../integrations/gmail.js";
import {
  slackReadChannelHistory,
  slackPostMessage,
  slackDmUser,
} from "../integrations/slack.js";

export interface ExecuteResult {
  success: boolean;
  status: number;
  service_response: unknown;
  ui_summary?: string;
  endpoint: string;
}

export class ApiExecutor {
  async executeGithub(
    intent: IntentRequest,
    accessToken: string
  ): Promise<ExecuteResult> {
    const { action, parameters } = intent;
    const repoStr = typeof parameters.repo === "string" ? parameters.repo : "";
    const parsed = parseRepo(repoStr);
    if (!parsed) {
      return {
        success: false,
        status: 400,
        service_response: { error: "invalid repo" },
        ui_summary: "Invalid repository format",
        endpoint: intent.policy_context_snapshot.expected_endpoint,
      };
    }
    const { owner, name: repo } = parsed;

    const mock = process.env.MOCK_GITHUB === "true";
    if (mock) {
      // Fully mocked execution path for local/end-to-end demo runs.
      // This avoids needing a real GitHub token while keeping the Airlock
      // risk policy + approval flow intact.
      if (action === "github_read_issues") {
        const state = typeof parameters.state === "string" ? parameters.state : "open";
        const labels = typeof parameters.labels === "string" ? parameters.labels : undefined;
        return {
          success: true,
          status: 200,
          service_response: {
            mocked: true,
            repo: `${owner}/${repo}`,
            state,
            labels,
            issues: [],
          },
          ui_summary: `Listed issues for ${repoStr} (${state})`,
          endpoint: "GET /repos/{owner}/{repo}/issues",
        };
      }

      if (action === "github_add_labels") {
        const n = Number(parameters.issue_number);
        const labels = Array.isArray(parameters.labels)
          ? (parameters.labels as unknown[]).filter((x): x is string => typeof x === "string")
          : [];
        return {
          success: true,
          status: 200,
          service_response: {
            mocked: true,
            repo: `${owner}/${repo}`,
            issue_number: n,
            labels,
          },
          ui_summary: `Added labels to issue #${n}: ${labels.join(", ")}`,
          endpoint: "POST /repos/{owner}/{repo}/issues/{n}/labels",
        };
      }

      if (action === "github_comment_pr") {
        const pr = Number(parameters.pr_number);
        const body = typeof parameters.body === "string" ? parameters.body : "";
        return {
          success: true,
          status: 200,
          service_response: {
            mocked: true,
            repo: `${owner}/${repo}`,
            pr_number: pr,
            body,
          },
          ui_summary: `Commented on PR #${pr}`,
          endpoint: "POST /repos/{owner}/{repo}/issues/{n}/comments",
        };
      }

      if (action === "github_merge_pr") {
        const pr = Number(parameters.pr_number);
        const method =
          typeof parameters.merge_method === "string" ? parameters.merge_method : "squash";
        return {
          success: true,
          status: 200,
          service_response: {
            mocked: true,
            repo: `${owner}/${repo}`,
            pr_number: pr,
            merged: true,
            merge_method: method || "squash",
          },
          ui_summary: `Merged PR #${pr} (${method})`,
          endpoint: "PUT /repos/{owner}/{repo}/pulls/{n}/merge",
        };
      }
    }

    if (action === "github_read_issues") {
      const state = typeof parameters.state === "string" ? parameters.state : "open";
      const labels = typeof parameters.labels === "string" ? parameters.labels : undefined;
      const r = await githubReadIssues(accessToken, owner, repo, state, labels);
      return {
        success: r.status >= 200 && r.status < 300,
        status: r.status,
        service_response: r.data,
        ui_summary: `Listed issues for ${repoStr} (${state})`,
        endpoint: "GET /repos/{owner}/{repo}/issues",
      };
    }

    if (action === "github_add_labels") {
      const n = Number(parameters.issue_number);
      const labels = Array.isArray(parameters.labels)
        ? (parameters.labels as unknown[]).filter((x): x is string => typeof x === "string")
        : [];
      const r = await githubAddLabels(accessToken, owner, repo, n, labels);
      return {
        success: r.status >= 200 && r.status < 300,
        status: r.status,
        service_response: r.data,
        ui_summary: `Added labels to issue #${n}: ${labels.join(", ")}`,
        endpoint: "POST /repos/{owner}/{repo}/issues/{n}/labels",
      };
    }

    if (action === "github_comment_pr") {
      const pr = Number(parameters.pr_number);
      const body = typeof parameters.body === "string" ? parameters.body : "";
      const r = await githubCommentOnPr(accessToken, owner, repo, pr, body);
      return {
        success: r.status >= 200 && r.status < 300,
        status: r.status,
        service_response: r.data,
        ui_summary: `Commented on PR #${pr}`,
        endpoint: "POST /repos/{owner}/{repo}/issues/{n}/comments",
      };
    }

    if (action === "github_merge_pr") {
      const pr = Number(parameters.pr_number);
      const method =
        typeof parameters.merge_method === "string" ? parameters.merge_method : "squash";
      const r = await githubMergePr(accessToken, owner, repo, pr, method);
      return {
        success: r.status >= 200 && r.status < 300,
        status: r.status,
        service_response: r.data,
        ui_summary: `Merged PR #${pr} (${method})`,
        endpoint: "PUT /repos/{owner}/{repo}/pulls/{n}/merge",
      };
    }

    return {
      success: false,
      status: 400,
      service_response: { error: "unsupported_github_action" },
      ui_summary: `Unsupported action: ${action}`,
      endpoint: intent.policy_context_snapshot.expected_endpoint,
    };
  }

  async executeGmail(intent: IntentRequest, accessToken: string): Promise<ExecuteResult> {
    const { action, parameters } = intent;

    if (action === "gmail_read_inbox") {
      const query = typeof parameters.query === "string" ? parameters.query : "is:unread";
      const maxResults = typeof parameters.max_results === "number" ? parameters.max_results : 10;
      const r = await gmailReadInbox(accessToken, query, maxResults);
      return {
        success: r.status >= 200 && r.status < 300,
        status: r.status,
        service_response: r.data,
        ui_summary: `Read Gmail inbox (query: ${query})`,
        endpoint: "GET /gmail/v1/users/me/messages",
      };
    }

    if (action === "gmail_draft_reply") {
      const to = typeof parameters.to === "string" ? parameters.to : "";
      const subject = typeof parameters.subject === "string" ? parameters.subject : "(no subject)";
      const body = typeof parameters.body === "string" ? parameters.body : "";
      const threadId = typeof parameters.thread_id === "string" ? parameters.thread_id : undefined;
      const r = await gmailCreateDraft(accessToken, to, subject, body, threadId);
      return {
        success: r.status >= 200 && r.status < 300,
        status: r.status,
        service_response: r.data,
        ui_summary: `Created Gmail draft to ${to}: ${subject}`,
        endpoint: "POST /gmail/v1/users/me/drafts",
      };
    }

    if (action === "gmail_send_email") {
      const to = typeof parameters.to === "string" ? parameters.to : "";
      const subject = typeof parameters.subject === "string" ? parameters.subject : "(no subject)";
      const body = typeof parameters.body === "string" ? parameters.body : "";
      const r = await gmailSendEmail(accessToken, to, subject, body);
      return {
        success: r.status >= 200 && r.status < 300,
        status: r.status,
        service_response: r.data,
        ui_summary: `Sent email to ${to}: ${subject}`,
        endpoint: "POST /gmail/v1/users/me/messages/send",
      };
    }

    return {
      success: false,
      status: 400,
      service_response: { error: "unsupported_gmail_action" },
      ui_summary: `Unsupported Gmail action: ${action}`,
      endpoint: intent.policy_context_snapshot.expected_endpoint,
    };
  }

  async executeSlack(intent: IntentRequest, accessToken: string): Promise<ExecuteResult> {
    const { action, parameters } = intent;

    if (action === "slack_read_history") {
      const channel = typeof parameters.channel === "string" ? parameters.channel : "";
      const limit = typeof parameters.limit === "number" ? parameters.limit : 20;
      const r = await slackReadChannelHistory(accessToken, channel, limit);
      return {
        success: r.status >= 200 && r.status < 300,
        status: r.status,
        service_response: r.data,
        ui_summary: `Read Slack channel history for ${channel}`,
        endpoint: "conversations.history",
      };
    }

    if (action === "slack_post_message") {
      const channel = typeof parameters.channel === "string" ? parameters.channel : "";
      const text = typeof parameters.text === "string" ? parameters.text : "";
      const r = await slackPostMessage(accessToken, channel, text);
      return {
        success: r.status >= 200 && r.status < 300,
        status: r.status,
        service_response: r.data,
        ui_summary: `Posted message to Slack ${channel}`,
        endpoint: "chat.postMessage",
      };
    }

    if (action === "slack_dm_user") {
      const userId = typeof parameters.user_id === "string" ? parameters.user_id : "";
      const text = typeof parameters.text === "string" ? parameters.text : "";
      const r = await slackDmUser(accessToken, userId, text);
      return {
        success: r.status >= 200 && r.status < 300,
        status: r.status,
        service_response: r.data,
        ui_summary: `Sent Slack DM to user ${userId}`,
        endpoint: "chat.postMessage (DM)",
      };
    }

    return {
      success: false,
      status: 400,
      service_response: { error: "unsupported_slack_action" },
      ui_summary: `Unsupported Slack action: ${action}`,
      endpoint: intent.policy_context_snapshot.expected_endpoint,
    };
  }
}
