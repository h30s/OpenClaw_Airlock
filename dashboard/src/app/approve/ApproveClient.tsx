"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { motion } from "framer-motion";
import {
  AlertTriangle,
  CheckCircle2,
  XCircle,
  GitMerge,
  Tag,
  MessageSquare,
  Eye,
  Shield,
  Clock,
  Lock,
  Loader2,
  Mail,
  Hash,
} from "lucide-react";
import { AIRLOCK_API } from "@/lib/constants";

interface IntentDetails {
  id: string;
  action: string;
  humanSummary: string;
  agentReason: string;
  riskTier: string;
  status: string;
  createdAt: string;
  resourceId?: string;
  targetRef?: string;
  airlock_response?: {
    policy_result?: {
      matched_rule?: string;
      policy_boundary?: string;
    };
    approval_info?: {
      human_summary?: string;
    };
    token_info?: {
      provider_scopes?: string[];
    };
  };
}

const ACTION_ICONS: Record<string, React.ReactNode> = {
  github_read_issues: <Eye className="w-5 h-5" />,
  github_add_labels: <Tag className="w-5 h-5" />,
  github_comment_pr: <MessageSquare className="w-5 h-5" />,
  github_merge_pr: <GitMerge className="w-5 h-5" />,
  gmail_send_email: <Mail className="w-5 h-5" />,
  gmail_draft_reply: <Mail className="w-5 h-5" />,
  slack_dm_user: <Hash className="w-5 h-5" />,
  slack_post_message: <Hash className="w-5 h-5" />,
};

type Phase =
  | "loading-intent"
  | "showing-intent"
  | "step-up-redirect"
  | "approving"
  | "done"
  | "error";

async function getAirlockToken(): Promise<{ token: string | null; bypass: boolean; error?: string }> {
  const r = await fetch("/api/airlock/access-token", { credentials: "include" });
  const j = (await r.json()) as { accessToken?: string | null; bypass?: boolean; error?: string };
  return { token: j.accessToken ?? null, bypass: j.bypass ?? false, error: j.error };
}

/**
 * Builds the Auth0 login URL that forces re-authentication (step-up).
 * PRD §7.3, §14.3, §16.5 — "clicking Approve redirects through Auth0-backed
 * re-authentication before the Airlock performs Token Vault exchange".
 * After re-auth, Auth0 redirects back to /approve?intentId=...&stepped_up=true.
 */
function buildStepUpUrl(intentId: string): string {
  const returnTo = `/approve?intentId=${encodeURIComponent(intentId)}&stepped_up=true`;
  // prompt=login forces Auth0 Universal Login to ask for credentials again.
  // acr_values can be used to require MFA if enabled on the tenant.
  const params = new URLSearchParams({
    returnTo,
    prompt: "login",
  });
  return `/api/auth/login?${params.toString()}`;
}

export default function ApproveClient({
  intentId,
  steppedUp,
}: {
  intentId?: string;
  steppedUp?: boolean;
}) {
  const router = useRouter();
  const [phase, setPhase] = useState<Phase>(intentId ? "loading-intent" : "error");
  const [statusMsg, setStatusMsg] = useState<string>(
    intentId ? "Loading intent details…" : "Missing intentId parameter."
  );
  const [intent, setIntent] = useState<IntentDetails | null>(null);
  const [bypass, setBypass] = useState(false);
  const approvalRan = useRef(false);

  // Load intent details
  useEffect(() => {
    if (!intentId) return;
    let cancelled = false;

    async function loadIntent() {
      try {
        const { token, bypass: bp } = await getAirlockToken();
        setBypass(bp);
        const headers: Record<string, string> = { "Content-Type": "application/json" };
        if (token) headers.Authorization = `Bearer ${token}`;

        const res = await fetch(`${AIRLOCK_API}/api/intents?limit=200`, { headers });
        if (!res.ok) {
          if (!cancelled) {
            setPhase("error");
            setStatusMsg(`Failed to load intents: HTTP ${res.status}`);
          }
          return;
        }
        const intents = (await res.json()) as IntentDetails[];
        const found = intents.find((i) => i.id === intentId);
        if (cancelled) return;
        if (found) {
          setIntent(found);
          // If we just came back from Auth0 step-up, auto-run approval immediately.
          if (steppedUp) {
            setPhase("approving");
            setStatusMsg("Re-authentication complete. Performing Token Vault exchange…");
          } else {
            setPhase("showing-intent");
          }
        } else {
          setPhase("error");
          setStatusMsg("Intent not found — it may have already been resolved or expired.");
        }
      } catch (e) {
        if (!cancelled) {
          setPhase("error");
          setStatusMsg(e instanceof Error ? e.message : "Failed to load intent");
        }
      }
    }

    void loadIntent();
    return () => {
      cancelled = true;
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [intentId]);

  // When phase transitions to "approving", run the approval
  useEffect(() => {
    if (phase === "approving" && !approvalRan.current && intent) {
      approvalRan.current = true;
      void runApproval();
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, intent]);

  async function runApproval() {
    if (!intentId) return;
    setPhase("approving");
    setStatusMsg("Obtaining Auth0 access token…");

    try {
      const { token, bypass: bp, error: tokErr } = await getAirlockToken();

      if (!token && !bp) {
        setPhase("error");
        setStatusMsg(tokErr ?? "No access token — please log in first.");
        return;
      }

      setStatusMsg("Sending approval to Airlock (Token Vault exchange in progress)…");
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (token) headers.Authorization = `Bearer ${token}`;

      const res = await fetch(`${AIRLOCK_API}/api/intents/${intentId}/approve`, {
        method: "POST",
        headers,
        body: JSON.stringify({ approved: true }),
      });

      const data = (await res.json().catch(() => null)) as {
        denial_reason?: string;
        error?: string;
        status?: string;
      } | null;

      if (!res.ok) {
        setPhase("error");
        setStatusMsg(
          `Approval failed (HTTP ${res.status}): ${
            data?.denial_reason ?? data?.error ?? "unknown error"
          }`
        );
        return;
      }

      setPhase("done");
      setStatusMsg("Approved! Token exchanged and action executed. Redirecting to dashboard…");
      setTimeout(() => router.replace("/dashboard"), 1800);
    } catch (e) {
      setPhase("error");
      setStatusMsg(e instanceof Error ? e.message : "Approval error");
    }
  }

  /**
   * PRD §7.3 / §14.3 — Redirect to Auth0 Universal Login with prompt=login
   * so the user re-authenticates before the Airlock performs Token Vault exchange.
   * On return, steppedUp=true triggers auto-approval with the fresh session token.
   */
  function handleApproveClick() {
    if (!intentId) return;

    if (bypass) {
      // Dev/bypass mode — skip Auth0 re-auth, directly approve
      approvalRan.current = false;
      setPhase("approving");
      setStatusMsg("Bypass mode — skipping re-auth. Performing Token Vault exchange…");
      return;
    }

    // Production: redirect through Auth0 step-up login
    setPhase("step-up-redirect");
    setStatusMsg("Redirecting to Auth0 for re-authentication…");
    setTimeout(() => {
      window.location.href = buildStepUpUrl(intentId);
    }, 400);
  }

  const scopes = intent?.airlock_response?.token_info?.provider_scopes;

  return (
    <div className="min-h-screen flex items-start justify-center px-6 py-16 bg-[#0a0a0a]">
      <div className="w-full max-w-xl space-y-4">
        {/* Header */}
        <div className="flex items-center gap-3 mb-6">
          <div className="w-10 h-10 rounded-xl bg-red-950/40 border border-red-500/40 flex items-center justify-center">
            <Shield className="w-5 h-5 text-red-400" />
          </div>
          <div>
            <h1 className="text-xl font-semibold text-[#e5e5e5]">Auth0 Step-Up Approval</h1>
            <p className="text-xs text-[#9ca3af]">
              {steppedUp
                ? "Re-authentication complete — executing Token Vault exchange"
                : "Re-authenticate to authorize Token Vault exchange"}
            </p>
          </div>
        </div>

        {/* Step-up flow explanation (only shown before re-auth) */}
        {phase === "showing-intent" && !bypass && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            className="rounded-xl border border-blue-500/30 bg-blue-950/10 p-4"
          >
            <div className="flex items-start gap-3">
              <Lock className="w-4 h-4 text-blue-400 mt-0.5 shrink-0" />
              <div className="text-xs text-[#9ca3af] space-y-1">
                <p className="text-blue-300 font-medium">Auth0 step-up flow (PRD §7.3)</p>
                <p>
                  Clicking <strong className="text-[#e5e5e5]">Re-authenticate &amp; Approve</strong>{" "}
                  redirects you to Auth0 Universal Login with{" "}
                  <code className="font-mono text-[10px] text-blue-400">prompt=login</code> to force
                  fresh credentials (+ MFA if enabled on your tenant). After re-auth, the Airlock uses
                  your new session token as{" "}
                  <code className="font-mono text-[10px] text-blue-400">subject_token</code> for the
                  Token Vault delegated exchange — never a stored credential.
                </p>
              </div>
            </div>
          </motion.div>
        )}

        {/* Intent detail card */}
        {intent && (phase === "showing-intent" || phase === "approving" || phase === "step-up-redirect") && (
          <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            className="rounded-xl border-2 border-red-500/40 bg-red-950/10 p-5 space-y-4"
          >
            {/* Action header */}
            <div className="flex items-start gap-3">
              <div className="mt-0.5 text-red-400 shrink-0">
                {ACTION_ICONS[intent.action] ?? <AlertTriangle className="w-5 h-5" />}
              </div>
              <div>
                <p className="font-semibold text-[#e5e5e5] leading-snug">{intent.humanSummary}</p>
                <p className="text-xs text-[#9ca3af] mt-1">{intent.agentReason}</p>
              </div>
            </div>

            {/* Details grid */}
            <div className="grid grid-cols-2 gap-3 text-xs">
              <div className="rounded-lg bg-[#141414] border border-[#1a1a2e] p-3">
                <p className="text-[#6b7280] mb-1">Action</p>
                <p className="font-mono text-[#e5e5e5]">{intent.action}</p>
              </div>
              <div className="rounded-lg bg-[#141414] border border-[#1a1a2e] p-3">
                <p className="text-[#6b7280] mb-1">Risk tier</p>
                <p className="font-mono text-red-400 font-semibold">{intent.riskTier}</p>
              </div>
              {intent.resourceId && (
                <div className="rounded-lg bg-[#141414] border border-[#1a1a2e] p-3 col-span-2">
                  <p className="text-[#6b7280] mb-1">Resource</p>
                  <p className="font-mono text-[#e5e5e5] break-all">{intent.resourceId}</p>
                </div>
              )}
              {intent.targetRef && (
                <div className="rounded-lg bg-[#141414] border border-[#1a1a2e] p-3 col-span-2">
                  <p className="text-[#6b7280] mb-1">Target branch</p>
                  <p className="font-mono text-amber-400">{intent.targetRef}</p>
                </div>
              )}
              {intent.airlock_response?.policy_result?.matched_rule && (
                <div className="rounded-lg bg-amber-500/10 border border-amber-500/30 p-3 col-span-2">
                  <p className="text-[#6b7280] mb-1">Airlock policy rule</p>
                  <p className="font-mono text-amber-400">
                    {intent.airlock_response.policy_result.matched_rule}
                  </p>
                </div>
              )}
              {scopes && scopes.length > 0 && (
                <div className="rounded-lg bg-[#141414] border border-[#1a1a2e] p-3 col-span-2">
                  <p className="text-[#6b7280] mb-1">Provider scopes (Token Vault will exchange)</p>
                  <div className="flex flex-wrap gap-1 mt-1">
                    {scopes.map((s) => (
                      <span
                        key={s}
                        className="rounded border border-[#374151] bg-[#0a0a0a] px-1.5 py-0.5 font-mono text-[10px] text-[#9ca3af]"
                      >
                        {s}
                      </span>
                    ))}
                  </div>
                </div>
              )}
              <div className="rounded-lg bg-[#141414] border border-[#1a1a2e] p-3 col-span-2">
                <p className="text-[#6b7280] mb-1">Waiting since</p>
                <div className="flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-[#9ca3af]" />
                  <p className="font-mono text-[#e5e5e5]">
                    {new Date(intent.createdAt).toLocaleString()}
                  </p>
                </div>
              </div>
            </div>

            {/* What happens on approval */}
            <div className="rounded-lg bg-[#141414] border border-[#374151] p-3 text-xs text-[#9ca3af]">
              <p className="font-semibold text-[#e5e5e5] mb-1.5 flex items-center gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />
                What happens on approval
              </p>
              <ol className="list-decimal list-inside space-y-1">
                <li>
                  {bypass
                    ? "Bypass mode — session token used directly as subject_token."
                    : "Auth0 re-authenticates you via Universal Login (prompt=login) and refreshes your session."}
                </li>
                <li>
                  Your fresh Auth0 access token is passed to the Airlock as{" "}
                  <code className="font-mono text-[10px] text-emerald-400">subject_token</code>.
                </li>
                <li>
                  The Airlock exchanges it with Auth0 Token Vault for a short-lived provider token.
                </li>
                <li>The Airlock executes exactly the one allowlisted API call.</li>
                <li>The provider token is immediately cleared from memory after use.</li>
              </ol>
            </div>

            {/* Action buttons */}
            {phase === "showing-intent" && (
              <div className="flex gap-3 pt-1">
                <button
                  type="button"
                  onClick={handleApproveClick}
                  className="flex-1 flex items-center justify-center gap-2 rounded-lg bg-red-600 hover:bg-red-500 text-white py-2.5 text-sm font-medium transition-colors"
                >
                  <Lock className="w-4 h-4" />
                  {bypass ? "Approve & execute" : "Re-authenticate & Approve"}
                </button>
                <button
                  type="button"
                  onClick={() => router.replace("/dashboard")}
                  className="flex-1 flex items-center justify-center gap-2 rounded-lg border border-[#374151] text-[#e5e5e5] py-2.5 text-sm hover:bg-[#141414] transition-colors"
                >
                  <XCircle className="w-4 h-4" />
                  Deny &amp; go back
                </button>
              </div>
            )}

            {(phase === "approving" || phase === "step-up-redirect") && (
              <div className="flex items-center gap-3 py-2">
                <Loader2 className="w-4 h-4 text-blue-400 animate-spin shrink-0" />
                <p className="text-sm text-[#9ca3af]">{statusMsg}</p>
              </div>
            )}
          </motion.div>
        )}

        {/* Status card */}
        {(phase === "loading-intent" || phase === "done" || phase === "error") && (
          <motion.div
            key={phase}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            className={`rounded-xl border p-5 ${
              phase === "done"
                ? "border-emerald-500/40 bg-emerald-950/10"
                : phase === "error"
                  ? "border-red-500/40 bg-red-950/20"
                  : "border-[#1a1a2e] bg-[#141414]"
            }`}
          >
            <div className="flex items-center gap-3">
              {phase === "done" && <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />}
              {phase === "error" && <XCircle className="w-5 h-5 text-red-400 shrink-0" />}
              {phase === "loading-intent" && (
                <Loader2 className="w-5 h-5 text-blue-400 animate-spin shrink-0" />
              )}
              <p
                className={`text-sm ${
                  phase === "done"
                    ? "text-emerald-400"
                    : phase === "error"
                      ? "text-red-300"
                      : "text-[#9ca3af]"
                }`}
              >
                {statusMsg}
              </p>
            </div>
            {phase === "error" && (
              <div className="mt-3 flex gap-2">
                <button
                  type="button"
                  onClick={() => router.replace("/dashboard")}
                  className="text-xs rounded-lg border border-[#374151] px-3 py-1.5 text-[#e5e5e5] hover:bg-[#141414]"
                >
                  Back to dashboard
                </button>
              </div>
            )}
          </motion.div>
        )}
      </div>
    </div>
  );
}
