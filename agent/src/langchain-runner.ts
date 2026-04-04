import "./load-env.js";
import axios from "axios";
import { ChatOpenAI } from "@langchain/openai";
import type { BaseMessage } from "@langchain/core/messages";
import { HumanMessage, SystemMessage, ToolMessage, AIMessage } from "@langchain/core/messages";
import { tool } from "@langchain/core/tools";
import { z } from "zod";
import { baseIntent } from "./intent.js";

const AIRLOCK = process.env.AIRLOCK_URL ?? "http://localhost:3001";
const KEY = process.env.AGENT_API_KEY;
const REPO = process.env.DEMO_REPO ?? "owner/demo-repo";

if (!KEY) {
  console.error("Set AGENT_API_KEY");
  process.exit(1);
}

async function postIntent(body: unknown): Promise<string> {
  const res = await axios.post(`${AIRLOCK}/api/intents`, body, {
    headers: { Authorization: `Bearer ${KEY}` },
    validateStatus: () => true,
  });
  return JSON.stringify({ status: res.status, data: res.data }, null, 2);
}

const githubReadIssues = tool(
  async ({ state, labels }: { state?: string; labels?: string }) => {
    const intent = baseIntent({
      action: "github_read_issues",
      target_service: "github",
      requested_operation: "list_issues",
      resource_id: `repo:${REPO}/issues`,
      human_summary: `Read ${state ?? "open"} issues for ${REPO}`,
      expected_side_effect: "Issue list returned via Airlock",
      policy_context_snapshot: {
        boundary: "allowlisted-repo",
        expected_endpoint: "GET /repos/{owner}/{repo}/issues",
        repo_allowlisted: true,
      },
      parameters: { repo: REPO, state: state ?? "open", ...(labels ? { labels } : {}) },
      agent_reason: "Tool: triage repository issues",
      agent_risk_assessment: "green",
    });
    return postIntent(intent);
  },
  {
    name: "github_read_issues",
    description: "Read issues from the allowlisted GitHub repo (GREEN). Does not call GitHub directly.",
    schema: z.object({
      state: z.enum(["open", "closed", "all"]).optional(),
      labels: z.string().optional(),
    }),
  }
);

const githubAddLabels = tool(
  async ({ issue_number, labels, reason }: { issue_number: number; labels: string[]; reason: string }) => {
    const intent = baseIntent({
      action: "github_add_labels",
      target_service: "github",
      requested_operation: "add_labels",
      resource_id: `repo:${REPO}/issue/${issue_number}`,
      human_summary: `Add labels to issue #${issue_number}`,
      expected_side_effect: "Labels applied",
      policy_context_snapshot: {
        boundary: "allowlisted-repo",
        expected_endpoint: "POST /repos/{owner}/{repo}/issues/{n}/labels",
        repo_allowlisted: true,
      },
      parameters: { repo: REPO, issue_number, labels, reason },
      agent_reason: reason,
      agent_risk_assessment: "amber",
    });
    return postIntent(intent);
  },
  {
    name: "github_add_labels",
    description: "Add labels to an issue (AMBER — Airlock executes + notifies).",
    schema: z.object({
      issue_number: z.number(),
      labels: z.array(z.string()),
      reason: z.string(),
    }),
  }
);

const githubCommentPr = tool(
  async ({
    pr_number,
    body,
    reason,
  }: {
    pr_number: number;
    body: string;
    reason: string;
  }) => {
    const intent = baseIntent({
      action: "github_comment_pr",
      target_service: "github",
      requested_operation: "comment_on_pr",
      resource_id: `repo:${REPO}/pull/${pr_number}`,
      human_summary: `Comment on PR #${pr_number} in ${REPO}`,
      expected_side_effect: "Comment posted on the pull request",
      policy_context_snapshot: {
        boundary: "allowlisted-repo",
        expected_endpoint: "POST /repos/{owner}/{repo}/issues/{n}/comments",
        repo_allowlisted: true,
      },
      parameters: { repo: REPO, pr_number, body, reason },
      agent_reason: reason,
      agent_risk_assessment: "amber",
    });
    return postIntent(intent);
  },
  {
    name: "github_comment_pr",
    description: "Post a review comment on a GitHub pull request (AMBER — Airlock executes + notifies).",
    schema: z.object({
      pr_number: z.number(),
      body: z.string(),
      reason: z.string(),
    }),
  }
);

const githubMergePr = tool(
  async ({
    pr_number,
    merge_method,
    reason,
  }: {
    pr_number: number;
    merge_method?: string;
    reason: string;
  }) => {
    const intent = baseIntent({
      action: "github_merge_pr",
      target_service: "github",
      requested_operation: "merge_pull_request",
      resource_id: `repo:${REPO}/pull/${pr_number}`,
      target_ref: "refs/heads/main",
      human_summary: `Merge PR #${pr_number} into main`,
      expected_side_effect: "PR merged after human approval in dashboard",
      policy_context_snapshot: {
        boundary: "allowlisted-repo + protected-branch-merge",
        expected_endpoint: "PUT /repos/{owner}/{repo}/pulls/{n}/merge",
        repo_allowlisted: true,
        target_protected: true,
      },
      parameters: {
        repo: REPO,
        pr_number,
        merge_method: merge_method ?? "squash",
        reason,
      },
      agent_reason: reason,
      agent_risk_assessment: "red",
    });
    return postIntent(intent);
  },
  {
    name: "github_merge_pr",
    description: "Request merge of a PR into main (RED — requires dashboard approval).",
    schema: z.object({
      pr_number: z.number(),
      merge_method: z.enum(["merge", "squash", "rebase"]).optional(),
      reason: z.string(),
    }),
  }
);

// ─── Gmail stretch tools ──────────────────────────────────────────────────────
// These are gated by GMAIL_CONNECTOR_ENABLED=true in the backend. If disabled,
// the Airlock will return BLOCKED — safe to always include in the agent.

const gmailReadInbox = tool(
  async ({ query, max_results }: { query?: string; max_results?: number }) => {
    const intent = baseIntent({
      action: "gmail_read_inbox",
      target_service: "gmail",
      requested_operation: "list_messages",
      resource_id: "gmail:me/inbox",
      human_summary: `Read Gmail inbox (${query ?? "is:unread"})`,
      expected_side_effect: "Email list returned via Airlock",
      policy_context_snapshot: {
        boundary: "gmail-readonly",
        expected_endpoint: "GET /gmail/v1/users/me/messages",
        repo_allowlisted: false,
      },
      parameters: { query: query ?? "is:unread", max_results: max_results ?? 10 },
      agent_reason: "Tool: read Gmail inbox",
      agent_risk_assessment: "green",
    });
    return postIntent(intent);
  },
  {
    name: "gmail_read_inbox",
    description: "Read recent emails from Gmail inbox (GREEN — stretch connector, BLOCKED if disabled).",
    schema: z.object({
      query: z.string().optional(),
      max_results: z.number().optional(),
    }),
  }
);

const gmailDraftReply = tool(
  async ({
    thread_id,
    to,
    subject,
    body,
  }: {
    thread_id: string;
    to: string;
    subject: string;
    body: string;
  }) => {
    const intent = baseIntent({
      action: "gmail_draft_reply",
      target_service: "gmail",
      requested_operation: "create_draft",
      resource_id: `gmail:me/threads/${thread_id}`,
      human_summary: `Create Gmail draft to ${to}: ${subject}`,
      expected_side_effect: "Draft saved, not sent",
      policy_context_snapshot: {
        boundary: "gmail-draft-only",
        expected_endpoint: "POST /gmail/v1/users/me/drafts",
        repo_allowlisted: false,
      },
      parameters: { thread_id, to, subject, body },
      agent_reason: "Tool: draft email reply",
      agent_risk_assessment: "amber",
    });
    return postIntent(intent);
  },
  {
    name: "gmail_draft_reply",
    description: "Create a Gmail draft reply (AMBER — saves only, does NOT send).",
    schema: z.object({
      thread_id: z.string(),
      to: z.string(),
      subject: z.string(),
      body: z.string(),
    }),
  }
);

const gmailSendEmail = tool(
  async ({
    to,
    subject,
    body,
  }: {
    to: string;
    subject: string;
    body: string;
  }) => {
    const intent = baseIntent({
      action: "gmail_send_email",
      target_service: "gmail",
      requested_operation: "send_message",
      resource_id: `gmail:me/messages/send`,
      human_summary: `Send email to ${to}: ${subject}`,
      expected_side_effect: "Email delivered to recipient after human approval",
      policy_context_snapshot: {
        boundary: "gmail-send-approved",
        expected_endpoint: "POST /gmail/v1/users/me/messages/send",
        repo_allowlisted: false,
      },
      parameters: { to, subject, body },
      agent_reason: "Tool: send email with approval",
      agent_risk_assessment: "red",
    });
    return postIntent(intent);
  },
  {
    name: "gmail_send_email",
    description: "Send an email via Gmail (RED — requires dashboard approval).",
    schema: z.object({
      to: z.string(),
      subject: z.string(),
      body: z.string(),
    }),
  }
);

// ─── Slack stretch tools ──────────────────────────────────────────────────────

const slackReadHistory = tool(
  async ({ channel, limit }: { channel: string; limit?: number }) => {
    const intent = baseIntent({
      action: "slack_read_history",
      target_service: "slack",
      requested_operation: "conversations_history",
      resource_id: `slack:channels/${channel}`,
      human_summary: `Read Slack channel history for ${channel}`,
      expected_side_effect: "Channel messages returned via Airlock",
      policy_context_snapshot: {
        boundary: "slack-channel-readonly",
        expected_endpoint: "conversations.history",
        repo_allowlisted: false,
      },
      parameters: { channel, limit: limit ?? 20 },
      agent_reason: "Tool: read Slack channel",
      agent_risk_assessment: "green",
    });
    return postIntent(intent);
  },
  {
    name: "slack_read_history",
    description: "Read Slack channel history (GREEN — stretch connector, BLOCKED if disabled).",
    schema: z.object({
      channel: z.string(),
      limit: z.number().optional(),
    }),
  }
);

const slackPostMessage = tool(
  async ({ channel, text }: { channel: string; text: string }) => {
    const intent = baseIntent({
      action: "slack_post_message",
      target_service: "slack",
      requested_operation: "chat_post_message",
      resource_id: `slack:channels/${channel}`,
      human_summary: `Post message to Slack ${channel}`,
      expected_side_effect: "Message posted to allowlisted channel",
      policy_context_snapshot: {
        boundary: "slack-allowlisted-channel",
        expected_endpoint: "chat.postMessage",
        repo_allowlisted: false,
      },
      parameters: { channel, text },
      agent_reason: "Tool: post Slack message",
      agent_risk_assessment: "amber",
    });
    return postIntent(intent);
  },
  {
    name: "slack_post_message",
    description: "Post a message to an allowlisted Slack channel (AMBER — Airlock notifies).",
    schema: z.object({
      channel: z.string(),
      text: z.string(),
    }),
  }
);

const slackDmUser = tool(
  async ({ user_id, text }: { user_id: string; text: string }) => {
    const intent = baseIntent({
      action: "slack_dm_user",
      target_service: "slack",
      requested_operation: "chat_post_message_dm",
      resource_id: `slack:users/${user_id}/dm`,
      human_summary: `Send Slack DM to user ${user_id}`,
      expected_side_effect: "DM sent after explicit approval",
      policy_context_snapshot: {
        boundary: "slack-dm-approved",
        expected_endpoint: "chat.postMessage",
        repo_allowlisted: false,
      },
      parameters: { user_id, text },
      agent_reason: "Tool: send Slack DM with approval",
      agent_risk_assessment: "red",
    });
    return postIntent(intent);
  },
  {
    name: "slack_dm_user",
    description: "Send a Slack DM (RED — requires dashboard approval; BLOCKED if connector disabled).",
    schema: z.object({
      user_id: z.string(),
      text: z.string(),
    }),
  }
);

const SYSTEM = `You are OpenClaw (PRD §9). You NEVER call external APIs except through your tools.
Each tool sends a structured intent to the Airlock gateway only.
Operate only on allowlisted repo: ${REPO}. Prefer reading before writing.
Use github_comment_pr (AMBER) to leave PR review comments. Use github_merge_pr (RED) only when all CI checks pass and the PR has reviews.
Gmail and Slack tools are stretch connectors — they will be BLOCKED by the Airlock unless the backend has GMAIL_CONNECTOR_ENABLED=true or SLACK_CONNECTOR_ENABLED=true.`;

async function toolResultToString(p: Promise<unknown>): Promise<string> {
  const out = await p;
  if (typeof out === "string") return out;
  return JSON.stringify(out);
}

async function runToolByName(name: string, args: Record<string, unknown>): Promise<string> {
  switch (name) {
    case "github_read_issues": {
      const schema = z.object({
        state: z.enum(["open", "closed", "all"]).optional(),
        labels: z.string().optional(),
      });
      const parsed = schema.safeParse(args);
      if (!parsed.success) return JSON.stringify(parsed.error.flatten());
      return toolResultToString(githubReadIssues.invoke(parsed.data));
    }
    case "github_add_labels": {
      const schema = z.object({
        issue_number: z.number(),
        labels: z.array(z.string()),
        reason: z.string(),
      });
      const parsed = schema.safeParse(args);
      if (!parsed.success) return JSON.stringify(parsed.error.flatten());
      return toolResultToString(githubAddLabels.invoke(parsed.data));
    }
    case "github_comment_pr": {
      const schema = z.object({
        pr_number: z.number(),
        body: z.string(),
        reason: z.string(),
      });
      const parsed = schema.safeParse(args);
      if (!parsed.success) return JSON.stringify(parsed.error.flatten());
      return toolResultToString(githubCommentPr.invoke(parsed.data));
    }
    case "github_merge_pr": {
      const schema = z.object({
        pr_number: z.number(),
        merge_method: z.enum(["merge", "squash", "rebase"]).optional(),
        reason: z.string(),
      });
      const parsed = schema.safeParse(args);
      if (!parsed.success) return JSON.stringify(parsed.error.flatten());
      return toolResultToString(githubMergePr.invoke(parsed.data));
    }
    case "gmail_read_inbox": {
      const schema = z.object({
        query: z.string().optional(),
        max_results: z.number().optional(),
      });
      const parsed = schema.safeParse(args);
      if (!parsed.success) return JSON.stringify(parsed.error.flatten());
      return toolResultToString(gmailReadInbox.invoke(parsed.data));
    }
    case "gmail_draft_reply": {
      const schema = z.object({
        thread_id: z.string(),
        to: z.string(),
        subject: z.string(),
        body: z.string(),
      });
      const parsed = schema.safeParse(args);
      if (!parsed.success) return JSON.stringify(parsed.error.flatten());
      return toolResultToString(gmailDraftReply.invoke(parsed.data));
    }
    case "gmail_send_email": {
      const schema = z.object({ to: z.string(), subject: z.string(), body: z.string() });
      const parsed = schema.safeParse(args);
      if (!parsed.success) return JSON.stringify(parsed.error.flatten());
      return toolResultToString(gmailSendEmail.invoke(parsed.data));
    }
    case "slack_read_history": {
      const schema = z.object({ channel: z.string(), limit: z.number().optional() });
      const parsed = schema.safeParse(args);
      if (!parsed.success) return JSON.stringify(parsed.error.flatten());
      return toolResultToString(slackReadHistory.invoke(parsed.data));
    }
    case "slack_post_message": {
      const schema = z.object({ channel: z.string(), text: z.string() });
      const parsed = schema.safeParse(args);
      if (!parsed.success) return JSON.stringify(parsed.error.flatten());
      return toolResultToString(slackPostMessage.invoke(parsed.data));
    }
    case "slack_dm_user": {
      const schema = z.object({ user_id: z.string(), text: z.string() });
      const parsed = schema.safeParse(args);
      if (!parsed.success) return JSON.stringify(parsed.error.flatten());
      return toolResultToString(slackDmUser.invoke(parsed.data));
    }
    default:
      return JSON.stringify({ error: `unknown tool ${name}` });
  }
}

export async function runOpenClawAgent(userMessage: string): Promise<void> {
  const model = new ChatOpenAI({
    model: process.env.OPENAI_MODEL ?? "gpt-4o-mini",
    temperature: 0,
  }).bindTools([
    githubReadIssues,
    githubAddLabels,
    githubCommentPr,
    githubMergePr,
    gmailReadInbox,
    gmailDraftReply,
    gmailSendEmail,
    slackReadHistory,
    slackPostMessage,
    slackDmUser,
  ]);

  const messages: BaseMessage[] = [new SystemMessage(SYSTEM), new HumanMessage(userMessage)];
  let reply = await model.invoke(messages);
  messages.push(reply);

  for (let i = 0; i < 8; i++) {
    const calls = (reply as AIMessage).tool_calls;
    if (!calls?.length) break;
    for (const call of calls) {
      const args = (call.args ?? {}) as Record<string, unknown>;
      const content = await runToolByName(call.name, args);
      messages.push(
        new ToolMessage({
          content: typeof content === "string" ? content : JSON.stringify(content),
          tool_call_id: call.id ?? `call-${i}`,
        })
      );
    }
    reply = await model.invoke(messages);
    messages.push(reply);
  }

  console.log(String((reply as AIMessage).content ?? ""));
}

const msg = process.argv.slice(2).join(" ") || `List open issues for ${REPO} and summarize.`;
runOpenClawAgent(msg).catch((e) => {
  console.error(e);
  process.exit(1);
});
