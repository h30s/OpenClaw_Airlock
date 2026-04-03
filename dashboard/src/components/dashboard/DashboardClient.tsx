"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { io, type Socket } from "socket.io-client";
import { motion, AnimatePresence } from "framer-motion";
import {
  Activity,
  AlertTriangle,
  LayoutDashboard,
  Lock,
  Unlock,
  FileJson,
  Radar,
  Shield,
  CheckCircle2,
  XCircle,
  Clock,
  GitMerge,
  Tag,
  MessageSquare,
  Eye,
  Trash2,
  ChevronDown,
  ChevronUp,
  Download,
  Filter,
  FileText,
  Smartphone,
  Loader2,
} from "lucide-react";
import { AIRLOCK_API, WS_URL } from "@/lib/constants";

type Tab = "xray" | "blueprint" | "audit" | "settings";

interface IntentRow {
  id: string;
  action: string;
  humanSummary: string;
  agentReason: string;
  riskTier: string;
  status: string;
  createdAt: string;
  targetService?: string;
  resourceId?: string;
  targetRef?: string;
  executionResult?: { ui_summary?: string; success?: boolean; executed_at?: string } | null;
  airlock_response?: {
    risk_tier?: string;
    denial_reason?: string;
    policy_result?: {
      matched_rule?: string;
      policy_boundary?: string;
    };
    execution_result?: {
      ui_summary?: string;
      success?: boolean;
      executed_at?: string;
    };
    token_info?: {
      token_id?: string;
      provider_scopes?: string[];
      acquired_at?: string;
      cleared_at?: string;
    };
    approval_info?: {
      human_summary?: string;
      method?: string;
    };
  };
}

interface AuditRow {
  id: string;
  eventType: string;
  timestamp: string;
  humanSummary?: string | null;
  action?: string | null;
  service?: string | null;
  resourceId?: string | null;
  policyRule?: string | null;
  providerScopes?: string[];
  endpoint?: string | null;
  userId?: string | null;
  method?: string | null;
  details?: Record<string, unknown> | null;
}

interface TokenDot {
  id: string;
  state: "exchanged" | "active" | "cleared" | "denied";
  label: string;
  scopes?: string[];
  action?: string;
  at: string;
}

interface BlueprintAction {
  action: string;
  tier: string;
  endpoint?: string;
  note?: string;
}

interface BlueprintConnector {
  id: string;
  name: string;
  provider_scopes: string[];
  actions: BlueprintAction[];
}

interface Blueprint {
  connectors: BlueprintConnector[];
  allowlisted_repositories: string[];
  overrides?: RiskOverrideRow[];
}

interface RiskOverrideRow {
  action: string;
  tier: string;
  userId: string;
  reason?: string | null;
  createdAt: string;
}

const TIER_ORDER: Record<string, number> = {
  GREEN: 0,
  AMBER: 1,
  RED: 2,
  BLOCKED: 3,
};

const BASELINE_TIER_FOR_ACTION: Record<string, string> = {
  // GitHub (V1 required)
  github_read_issues: "GREEN",
  github_add_labels: "AMBER",
  github_comment_pr: "AMBER",
  github_merge_pr: "RED",
  delete_repo: "BLOCKED",
  // Gmail (stretch connector)
  gmail_read_inbox: "GREEN",
  gmail_draft_reply: "AMBER",
  gmail_send_email: "RED",
  // Slack (stretch connector)
  slack_read_history: "GREEN",
  slack_post_message: "AMBER",
  slack_dm_user: "RED",
};

const ACTION_ICONS: Record<string, React.ReactNode> = {
  github_read_issues: <Eye className="w-4 h-4" />,
  github_add_labels: <Tag className="w-4 h-4" />,
  github_comment_pr: <MessageSquare className="w-4 h-4" />,
  github_merge_pr: <GitMerge className="w-4 h-4" />,
  delete_repo: <Trash2 className="w-4 h-4" />,
};

const TIER_COLORS: Record<string, { bg: string; text: string; border: string; dot: string }> = {
  GREEN: { bg: "bg-emerald-500/15", text: "text-emerald-400", border: "border-emerald-500/40", dot: "bg-emerald-500" },
  AMBER: { bg: "bg-amber-500/15", text: "text-amber-400", border: "border-amber-500/40", dot: "bg-amber-500" },
  RED: { bg: "bg-red-500/15", text: "text-red-400", border: "border-red-500/40", dot: "bg-red-500" },
  BLOCKED: { bg: "bg-[#374151]/40", text: "text-[#9ca3af]", border: "border-[#374151]", dot: "bg-[#6b7280]" },
};

const STATUS_ICONS: Record<string, React.ReactNode> = {
  executed: <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />,
  pending_approval: <Clock className="w-3.5 h-3.5 text-amber-400 animate-pulse" />,
  denied: <XCircle className="w-3.5 h-3.5 text-red-400" />,
  blocked: <XCircle className="w-3.5 h-3.5 text-[#6b7280]" />,
};

let airlockTokenCache: { value: string | null; at: number } | null = null;
const AIRLOCK_TOKEN_TTL_MS = 45_000;

async function getAirlockAccessToken(): Promise<string | null> {
  if (airlockTokenCache && Date.now() - airlockTokenCache.at < AIRLOCK_TOKEN_TTL_MS) {
    return airlockTokenCache.value;
  }
  const r = await fetch("/api/airlock/access-token", { credentials: "include" });
  if (!r.ok) {
    airlockTokenCache = { value: null, at: Date.now() };
    return null;
  }
  const j = (await r.json()) as { accessToken?: string | null; bypass?: boolean };
  const value = j.bypass || !j.accessToken ? null : j.accessToken;
  airlockTokenCache = { value, at: Date.now() };
  return value;
}

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const token = await getAirlockAccessToken();
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(init?.headers as Record<string, string> | undefined),
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  const r = await fetch(`${AIRLOCK_API}${path}`, { ...init, headers });
  if (!r.ok) throw new Error(await r.text());
  return r.json() as Promise<T>;
}

async function downloadAuditExport(): Promise<void> {
  const token = await getAirlockAccessToken();
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  const r = await fetch(`${AIRLOCK_API}/api/audit/export.json`, { headers });
  if (!r.ok) throw new Error(await r.text());
  const blob = await r.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "airlock-audit.json";
  a.click();
  URL.revokeObjectURL(url);
}

/**
 * PRD §11.3 — "Export as JSON or PDF".
 * Generates a print-ready HTML report in a new window so the user can
 * Save as PDF via the browser's native print dialog (no extra packages needed).
 */
function printAuditPdf(rows: AuditRow[]): void {
  const eventColor = (t: string) =>
    t.includes("BLOCK") || t.includes("DENY") || t.includes("SEALED")
      ? "#b91c1c"
      : t.includes("EXECUT") || t.includes("COMPLET") || t.includes("EXCHANGE") || t.includes("UNSEAL")
        ? "#065f46"
        : t.includes("REQUEST") || t.includes("OVERRIDE") || t.includes("AMBER")
          ? "#78350f"
          : "#374151";

  const rows_html = rows
    .map(
      (e) => `<tr>
      <td>${new Date(e.timestamp).toLocaleString()}</td>
      <td style="color:${eventColor(e.eventType)};font-weight:600">${e.eventType}</td>
      <td>${e.service ?? ""}</td>
      <td>${e.action ?? ""}</td>
      <td>${e.humanSummary ?? ""}</td>
      <td><code>${e.policyRule ?? ""}</code></td>
      <td style="font-size:9px">${e.endpoint ?? ""}</td>
    </tr>`
    )
    .join("\n");

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>OpenClaw Airlock — Trust Ledger</title>
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body { font-family: "Courier New", Courier, monospace; font-size: 11px; color: #111; background: #fff; padding: 28px 24px; }
    header { border-bottom: 2px solid #111; padding-bottom: 12px; margin-bottom: 16px; }
    h1 { font-size: 20px; font-weight: 700; letter-spacing: -0.5px; }
    .meta { font-size: 10px; color: #555; margin-top: 4px; }
    table { width: 100%; border-collapse: collapse; margin-top: 8px; }
    th { text-align: left; font-size: 9px; text-transform: uppercase; letter-spacing: 0.07em; color: #555; border-bottom: 2px solid #111; padding: 4px 8px 6px; }
    td { padding: 5px 8px; border-bottom: 1px solid #e5e7eb; vertical-align: top; word-break: break-word; }
    tr:nth-child(even) td { background: #f9fafb; }
    code { background: #f3f4f6; padding: 1px 4px; border-radius: 3px; font-size: 9px; }
    @media print { body { padding: 0 16px; } @page { margin: 16mm 12mm; } }
  </style>
</head>
<body>
  <header>
    <h1>OpenClaw Airlock — Trust Ledger Audit</h1>
    <p class="meta">Exported: ${new Date().toISOString()} · ${rows.length} entries · Authorization gateway audit trail</p>
  </header>
  <table>
    <thead><tr>
      <th>Timestamp</th><th>Event</th><th>Service</th><th>Action</th>
      <th>Summary</th><th>Policy Rule</th><th>Endpoint</th>
    </tr></thead>
    <tbody>${rows_html}</tbody>
  </table>
</body>
</html>`;

  const win = window.open("", "_blank", "width=1000,height=720");
  if (!win) {
    alert("Pop-up blocked — allow pop-ups for this site and try again.");
    return;
  }
  win.document.write(html);
  win.document.close();
  win.focus();
  setTimeout(() => win.print(), 600);
}

function timeAgo(iso: string): string {
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return "unknown";
  const diffMs = Date.now() - t;
  const mins = Math.max(0, Math.floor(diffMs / 60_000));
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

function TierBadge({ tier }: { tier: string }) {
  const c = TIER_COLORS[tier] ?? TIER_COLORS.BLOCKED;
  return (
    <span className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[10px] font-mono uppercase font-semibold ${c.bg} ${c.text}`}>
      <span className={`w-1.5 h-1.5 rounded-full ${c.dot}`} />
      {tier}
    </span>
  );
}

// ─── Scope Radar ────────────────────────────────────────────────────────────
function ScopeRadar({ intents, pending }: { intents: IntentRow[]; pending: IntentRow[] }) {
  const recentTiers = useMemo(() => {
    const m: Record<string, string> = {};
    for (const it of intents.slice(0, 20)) {
      if (!m[it.action]) m[it.action] = it.riskTier;
    }
    return m;
  }, [intents]);

  const actions = [
    { key: "github_read_issues", label: "Read", angle: -90, r: 72 },
    { key: "github_add_labels", label: "Label", angle: -18, r: 72 },
    { key: "github_comment_pr", label: "Comment", angle: 54, r: 72 },
    { key: "github_merge_pr", label: "Merge", angle: 126, r: 72 },
    { key: "delete_repo", label: "Delete", angle: 198, r: 72 },
  ];

  function getColor(tier: string) {
    if (tier === "GREEN") return "#10b981";
    if (tier === "AMBER") return "#f59e0b";
    if (tier === "RED" || tier === "BLOCKED") return "#ef4444";
    return "#374151";
  }

  const cx = 110, cy = 110;
  const hasPending = pending.length > 0;

  return (
    <svg width="220" height="220" viewBox="0 0 220 220">
      {[88, 64, 40, 18].map((r) => (
        <circle key={r} cx={cx} cy={cy} r={r} fill="none" stroke="#1a1a2e" strokeWidth="1.5" />
      ))}
      {/* Axis lines */}
      {actions.map(({ angle }) => {
        const rad = (angle * Math.PI) / 180;
        return (
          <line
            key={angle}
            x1={cx}
            y1={cy}
            x2={cx + 90 * Math.cos(rad)}
            y2={cy + 90 * Math.sin(rad)}
            stroke="#1a1a2e"
            strokeWidth="1"
          />
        );
      })}
      {/* Action dots */}
      {actions.map(({ key, label, angle, r }) => {
        const tier = recentTiers[key] ?? "BLOCKED";
        const color = getColor(tier);
        const rad = (angle * Math.PI) / 180;
        const x = cx + r * Math.cos(rad);
        const y = cy + r * Math.sin(rad);
        const lx = cx + 98 * Math.cos(rad);
        const ly = cy + 98 * Math.sin(rad);
        const isPending = key === "github_merge_pr" && hasPending;
        return (
          <g key={key}>
            {isPending && (
              <circle cx={x} cy={y} r="10" fill={color} opacity="0.2">
                <animate attributeName="r" from="6" to="14" dur="1.5s" repeatCount="indefinite" />
                <animate attributeName="opacity" from="0.3" to="0" dur="1.5s" repeatCount="indefinite" />
              </circle>
            )}
            <circle cx={x} cy={y} r="6" fill={color} opacity="0.9" />
            <text
              x={lx}
              y={ly + 1}
              textAnchor="middle"
              dominantBaseline="middle"
              fill="#9ca3af"
              fontSize="8"
              fontFamily="monospace"
            >
              {label}
            </text>
          </g>
        );
      })}
      {/* Center */}
      <circle cx={cx} cy={cy} r="5" fill={hasPending ? "#ef4444" : "#3b82f6"} />
      {hasPending && (
        <circle cx={cx} cy={cy} r="5" fill="#ef4444">
          <animate attributeName="r" from="5" to="12" dur="1s" repeatCount="indefinite" />
          <animate attributeName="opacity" from="0.8" to="0" dur="1s" repeatCount="indefinite" />
        </circle>
      )}
      <text x={cx} y={cy + 108} textAnchor="middle" fill="#6b7280" fontSize="9" fontFamily="monospace">
        GitHub · repo scope + Airlock policy
      </text>
    </svg>
  );
}

// ─── Blueprint View ──────────────────────────────────────────────────────────
function BlueprintView({ blueprint }: { blueprint: Blueprint | null }) {
  if (!blueprint) {
    return (
      <div className="flex items-center justify-center h-48 text-[#6b7280] text-sm">
        Loading permission blueprint…
      </div>
    );
  }

  const overrideMap: Record<string, string> = {};
  for (const o of blueprint.overrides ?? []) {
    overrideMap[o.action] = o.tier;
  }

  return (
    <div className="space-y-8 max-w-4xl">
      {/* Header */}
      <div>
        <h2 className="text-xl font-semibold text-[#e5e5e5] mb-1">Permission Blueprint</h2>
        <p className="text-sm text-[#9ca3af]">
          Provider OAuth scopes granted + Airlock execution policy per action. Risk tiers shown are the effective tiers after any hardening overrides.
        </p>
      </div>

      {/* Allowlisted repos */}
      {blueprint.allowlisted_repositories.length > 0 && (
        <div className="rounded-xl border border-[#1a1a2e] bg-[#141414] p-4">
          <h3 className="text-xs uppercase tracking-wider text-[#9ca3af] mb-3 flex items-center gap-2">
            <Shield className="w-3.5 h-3.5 text-emerald-400" />
            Allowlisted repositories
          </h3>
          <div className="flex flex-wrap gap-2">
            {blueprint.allowlisted_repositories.map((repo) => (
              <span
                key={repo}
                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-1.5 text-sm font-mono text-emerald-400"
              >
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                {repo}
              </span>
            ))}
          </div>
        </div>
      )}

      {/* Connectors */}
      {blueprint.connectors.map((connector) => (
        <div key={connector.id} className="rounded-xl border border-[#1a1a2e] bg-[#141414] overflow-hidden">
          {/* Connector header */}
          <div className="flex items-center justify-between px-5 py-4 border-b border-[#1a1a2e]">
            <div className="flex items-center gap-3">
              <div className="w-8 h-8 rounded-lg bg-[#1a1a2e] flex items-center justify-center">
                <Shield className="w-4 h-4 text-emerald-400" />
              </div>
              <div>
                <p className="text-sm font-semibold text-[#e5e5e5]">{connector.name}</p>
                <p className="text-xs text-[#9ca3af]">Connected account via Auth0 Token Vault</p>
              </div>
            </div>
            <div className="flex gap-2 flex-wrap justify-end">
              {connector.provider_scopes.map((scope) => (
                <span
                  key={scope}
                  className="rounded border border-[#374151] bg-[#0a0a0a] px-2 py-0.5 text-[11px] font-mono text-[#9ca3af]"
                >
                  {scope}
                </span>
              ))}
            </div>
          </div>

          {/* Actions table */}
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-[#1a1a2e]">
                <th className="px-5 py-3 text-left text-[10px] uppercase tracking-wider text-[#6b7280] font-medium w-48">Action</th>
                <th className="px-4 py-3 text-left text-[10px] uppercase tracking-wider text-[#6b7280] font-medium w-28">Risk tier</th>
                <th className="px-4 py-3 text-left text-[10px] uppercase tracking-wider text-[#6b7280] font-medium">API endpoint</th>
                <th className="px-4 py-3 text-left text-[10px] uppercase tracking-wider text-[#6b7280] font-medium">Airlock boundary</th>
              </tr>
            </thead>
            <tbody>
              {connector.actions.map((act, i) => {
                const effectiveTier = overrideMap[act.action] ?? act.tier;
                const isOverridden = effectiveTier !== act.tier;
                const c = TIER_COLORS[effectiveTier] ?? TIER_COLORS.BLOCKED;
                const boundaryDesc: Record<string, string> = {
                  github_read_issues: "Allowlisted repos only · read-only endpoints · auto-execute",
                  github_add_labels: "Label endpoint only · allowlisted repos · execute + notify",
                  github_comment_pr: "Comment endpoint only · allowlisted repos · execute + notify",
                  github_merge_pr: "Merge endpoint only · protected branches · human approval required",
                  delete_repo: "Permanently blocked — outside Airlock charter",
                };
                return (
                  <tr
                    key={act.action}
                    className={`${i % 2 === 0 ? "bg-[#0a0a0a]" : "bg-[#141414]"} border-b border-[#1a1a2e] last:border-0`}
                  >
                    <td className="px-5 py-3">
                      <div className="flex items-center gap-2">
                        <span className={`${c.text}`}>{ACTION_ICONS[act.action]}</span>
                        <span className="font-mono text-xs text-[#e5e5e5]">{act.action}</span>
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-col items-start gap-1">
                        <TierBadge tier={effectiveTier} />
                        {isOverridden && (
                          <span className="text-[10px] text-amber-400 font-mono">↑ hardened from {act.tier}</span>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <span className="font-mono text-xs text-[#9ca3af]">
                        {act.endpoint ?? act.note ?? "—"}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <span className="text-xs text-[#6b7280]">
                        {boundaryDesc[act.action] ?? "Policy-controlled"}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ))}

      {/* Always-blocked section */}
      <div className="rounded-xl border border-[#374151]/50 bg-[#0a0a0a] p-4">
        <h3 className="text-xs uppercase tracking-wider text-[#6b7280] mb-3 flex items-center gap-2">
          <XCircle className="w-3.5 h-3.5 text-[#6b7280]" />
          Permanently blocked (no approval path)
        </h3>
        <div className="flex flex-wrap gap-2">
          {["delete_repo", "transfer_repo", "admin_org", "delete_emails"].map((a) => (
            <span
              key={a}
              className="inline-flex items-center gap-1.5 rounded border border-[#374151] bg-[#141414] px-3 py-1.5 text-xs font-mono text-[#6b7280]"
            >
              <XCircle className="w-3 h-3" />
              {a}
            </span>
          ))}
        </div>
      </div>

      {/* Current overrides */}
      {(blueprint.overrides?.length ?? 0) > 0 && (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-4">
          <h3 className="text-xs uppercase tracking-wider text-amber-400 mb-3 flex items-center gap-2">
            <AlertTriangle className="w-3.5 h-3.5" />
            Active hardening overrides
          </h3>
          <div className="space-y-2">
            {(blueprint.overrides ?? []).map((o) => (
              <div key={`${o.action}:${o.userId}`} className="flex items-center gap-3 text-sm">
                <span className="font-mono text-[#e5e5e5]">{o.action}</span>
                <span className="text-[#6b7280]">→</span>
                <TierBadge tier={o.tier} />
                {o.reason && <span className="text-xs text-[#9ca3af]">({o.reason})</span>}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

// ─── Audit View ──────────────────────────────────────────────────────────────
function AuditView({
  audit,
  onExport,
  onExportPdf,
  onError: _onError,
}: {
  audit: AuditRow[];
  onExport: () => void;
  onExportPdf: (rows: AuditRow[]) => void;
  onError: (e: string) => void;
}) {
  const [serviceFilter, setServiceFilter] = useState<string>("all");
  const [typeFilter, setTypeFilter] = useState<string>("all");
  const [fromDate, setFromDate] = useState<string>("");
  const [toDate, setToDate] = useState<string>("");

  const services = useMemo(
    () => ["all", ...Array.from(new Set(audit.map((e) => e.service).filter(Boolean) as string[]))],
    [audit]
  );
  const types = useMemo(
    () => ["all", ...Array.from(new Set(audit.map((e) => e.eventType)))],
    [audit]
  );

  const filtered = useMemo(() => {
    const from = fromDate ? new Date(fromDate).getTime() : 0;
    const to = toDate ? new Date(toDate + "T23:59:59").getTime() : Infinity;
    return audit.filter((e) => {
      const ts = new Date(e.timestamp).getTime();
      return (
        (serviceFilter === "all" || e.service === serviceFilter) &&
        (typeFilter === "all" || e.eventType === typeFilter) &&
        ts >= from &&
        ts <= to
      );
    });
  }, [audit, serviceFilter, typeFilter, fromDate, toDate]);

  const eventTypeColor: Record<string, string> = {
    TOKEN_REQUESTED: "text-blue-300",
    TOKEN_EXCHANGED: "text-emerald-400",
    TOKEN_USED: "text-blue-400",
    TOKEN_CLEARED: "text-[#9ca3af]",
    TOKEN_DENIED: "text-red-400",
    ACTION_EXECUTED: "text-emerald-400",
    ACTION_BLOCKED: "text-red-400",
    APPROVAL_REQUESTED: "text-amber-400",
    APPROVAL_COMPLETED: "text-emerald-400",
    APPROVAL_DENIED: "text-red-400",
    POLICY_OVERRIDE_SET: "text-amber-400",
    OVERRIDE_REJECTED: "text-red-400",
    AIRLOCK_SEALED: "text-red-400",
    AIRLOCK_UNSEALED: "text-emerald-400",
  };

  return (
    <div className="space-y-4">
      {/* Filters row */}
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div className="flex items-center gap-2 flex-wrap">
          <Filter className="w-4 h-4 text-[#9ca3af] shrink-0" />
          <select
            value={serviceFilter}
            onChange={(e) => setServiceFilter(e.target.value)}
            className="rounded-lg border border-[#1a1a2e] bg-[#141414] px-3 py-1.5 text-xs text-[#e5e5e5] outline-none"
          >
            {services.map((s) => <option key={s} value={s}>{s === "all" ? "All services" : s}</option>)}
          </select>
          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            className="rounded-lg border border-[#1a1a2e] bg-[#141414] px-3 py-1.5 text-xs text-[#e5e5e5] outline-none"
          >
            {types.map((t) => <option key={t} value={t}>{t === "all" ? "All event types" : t}</option>)}
          </select>
          {/* PRD §11.3: time range filter */}
          <input
            type="date"
            value={fromDate}
            onChange={(e) => setFromDate(e.target.value)}
            className="rounded-lg border border-[#1a1a2e] bg-[#141414] px-3 py-1.5 text-xs text-[#e5e5e5] outline-none"
            title="From date"
          />
          <span className="text-[#6b7280] text-xs">→</span>
          <input
            type="date"
            value={toDate}
            onChange={(e) => setToDate(e.target.value)}
            className="rounded-lg border border-[#1a1a2e] bg-[#141414] px-3 py-1.5 text-xs text-[#e5e5e5] outline-none"
            title="To date"
          />
          {(fromDate || toDate) && (
            <button
              type="button"
              onClick={() => { setFromDate(""); setToDate(""); }}
              className="text-xs text-[#6b7280] hover:text-[#9ca3af]"
            >
              Clear dates
            </button>
          )}
          <span className="text-xs text-[#6b7280]">{filtered.length} entries</span>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={onExport}
            className="flex items-center gap-2 rounded-lg border border-[#374151] bg-[#141414] px-3 py-2 text-xs text-[#e5e5e5] hover:border-emerald-500/40 transition-colors"
          >
            <Download className="w-3.5 h-3.5" />
            Export JSON
          </button>
          <button
            type="button"
            onClick={() => onExportPdf(filtered)}
            className="flex items-center gap-2 rounded-lg border border-[#374151] bg-[#141414] px-3 py-2 text-xs text-[#e5e5e5] hover:border-blue-500/40 transition-colors"
            title="Open print-ready PDF in a new window"
          >
            <FileText className="w-3.5 h-3.5" />
            Export PDF
          </button>
        </div>
      </div>

      {/* Entries */}
      <div className="rounded-xl border border-[#1a1a2e] bg-[#141414] overflow-hidden">
        <div className="max-h-[calc(100vh-320px)] overflow-y-auto">
          {filtered.length === 0 && (
            <div className="text-center text-[#6b7280] text-sm py-12">No entries match the current filter.</div>
          )}
          {filtered.map((e, i) => (
            <div
              key={e.id}
              className={`px-5 py-3 border-b border-[#1a1a2e] last:border-0 ${i % 2 === 0 ? "" : "bg-[#0a0a0a]"}`}
            >
              {/* PRD Trust Ledger format: time | EVENT | service | action | resource | rule | endpoint */}
              <div className="flex items-start gap-3 flex-wrap">
                <span className="font-mono text-[11px] text-[#6b7280] whitespace-nowrap pt-0.5 w-16 shrink-0">
                  {new Date(e.timestamp).toLocaleTimeString()}
                </span>
                <span className={`font-mono text-xs font-semibold whitespace-nowrap ${eventTypeColor[e.eventType] ?? "text-[#9ca3af]"}`}>
                  {e.eventType}
                </span>
                {e.service && (
                  <span className="font-mono text-xs text-[#6b7280]">{e.service}</span>
                )}
                {e.action && (
                  <span className="font-mono text-xs text-[#9ca3af]">{e.action}</span>
                )}
                {e.resourceId && (
                  <span className="font-mono text-xs text-[#6b7280] truncate max-w-[200px]">{e.resourceId}</span>
                )}
                {e.policyRule && (
                  <span className="font-mono text-[10px] text-amber-400/80 bg-amber-500/10 rounded px-1.5 py-0.5">{e.policyRule}</span>
                )}
                {e.endpoint && (
                  <span className="font-mono text-[10px] text-blue-400/80">{e.endpoint}</span>
                )}
              </div>

              {/* PRD format: human summary + authorized_by + method */}
              {e.humanSummary && (
                <p className="mt-1 ml-[4.75rem] text-xs text-[#e5e5e5]">{e.humanSummary}</p>
              )}
              <div className="mt-1 ml-[4.75rem] flex items-center gap-3 flex-wrap">
                {/* PRD §11.3: "authorized_by: user@" */}
                {e.userId && (
                  <span className="text-[10px] font-mono text-[#6b7280]">
                    authorized_by: <span className="text-[#9ca3af]">{e.userId.replace("auth0|", "").slice(0, 20)}</span>
                  </span>
                )}
                {/* PRD §11.3: "method: dashboard approval / MFA" */}
                {e.method && (
                  <span className="text-[10px] font-mono text-[#9ca3af]">
                    method: <span className="text-amber-400/80">{e.method}</span>
                  </span>
                )}
                {/* provider_scope badges */}
                {e.providerScopes && e.providerScopes.length > 0 && (
                  <span className="text-[10px] font-mono text-[#6b7280]">
                    provider_scope:{" "}
                    {e.providerScopes.map((s) => (
                      <span key={s} className="rounded border border-[#374151] bg-[#0a0a0a] px-1.5 py-0.5 mr-1">{s}</span>
                    ))}
                  </span>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

// ─── CIBA Polling Hook ───────────────────────────────────────────────────────
type CibaState = "idle" | "initiating" | "polling" | "approved" | "error";

function useCibaApproval(intentId: string, onApproved: () => void) {
  const [cibaState, setCibaState] = useState<CibaState>("idle");
  const [cibaMessage, setCibaMessage] = useState<string>("");
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const stopPolling = useCallback(() => {
    if (pollRef.current) {
      clearInterval(pollRef.current);
      pollRef.current = null;
    }
  }, []);

  useEffect(() => () => stopPolling(), [stopPolling]);

  const initiateCiba = useCallback(async () => {
    setCibaState("initiating");
    setCibaMessage("Sending push notification to trusted device…");
    try {
      const token = await getAirlockAccessToken();
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (token) headers.Authorization = `Bearer ${token}`;
      const res = await fetch(`${AIRLOCK_API}/api/intents/${intentId}/approve/async`, {
        method: "POST",
        headers,
      });
      const json = (await res.json()) as { auth_req_id?: string; message?: string; error?: string };
      if (!res.ok || json.error) {
        setCibaState("error");
        setCibaMessage(json.error ?? "CIBA initiation failed");
        return;
      }
      setCibaState("polling");
      setCibaMessage(json.message ?? "Waiting for trusted device approval…");

      pollRef.current = setInterval(async () => {
        try {
          const pollRes = await fetch(`${AIRLOCK_API}/api/intents/${intentId}/approve/async/status`, { headers });
          const pollJson = (await pollRes.json()) as { status: string; error?: string };
          if (pollJson.status === "approved") {
            stopPolling();
            setCibaState("approved");
            setCibaMessage("Approved on trusted device!");
            onApproved();
          } else if (pollJson.status === "error") {
            stopPolling();
            setCibaState("error");
            setCibaMessage(pollJson.error ?? "CIBA approval failed");
          }
        } catch {
          stopPolling();
          setCibaState("error");
          setCibaMessage("Polling error — check backend connection");
        }
      }, 3000);
    } catch (e) {
      setCibaState("error");
      setCibaMessage(e instanceof Error ? e.message : "Network error");
    }
  }, [intentId, onApproved, stopPolling]);

  return { cibaState, cibaMessage, initiateCiba };
}

// ─── Decision Trail Card ─────────────────────────────────────────────────────
function DecisionCard({ it, expanded, onToggle, onApprove, onDeny }: {
  it: IntentRow;
  expanded: boolean;
  onToggle: () => void;
  onApprove: () => void;
  onDeny: () => void;
}) {
  const c = TIER_COLORS[it.riskTier] ?? TIER_COLORS.BLOCKED;
  const isPending = it.status === "pending_approval";
  const { cibaState, cibaMessage, initiateCiba } = useCibaApproval(it.id, onApprove);
  const isExecuted = it.status === "executed";
  const isBlocked = it.status === "blocked" || it.status === "denied";

  const uiSummary =
    it.airlock_response?.execution_result?.ui_summary ??
    it.executionResult?.ui_summary;

  const scopes = it.airlock_response?.token_info?.provider_scopes;
  const matchedRule = it.airlock_response?.policy_result?.matched_rule;
  const denialReason = it.airlock_response?.denial_reason;

  return (
    <li>
      <div
        className={`rounded-xl border transition-colors ${
          isPending
            ? "border-red-500/50 bg-red-950/10"
            : isBlocked
              ? "border-[#374151]/60 bg-[#0a0a0a]"
              : "border-[#1a1a2e] bg-[#0a0a0a] hover:border-[#3b82f6]/30"
        }`}
      >
        <button
          type="button"
          onClick={onToggle}
          className="w-full text-left p-3"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-start gap-2 min-w-0">
              <span className={`mt-0.5 shrink-0 ${c.text}`}>
                {ACTION_ICONS[it.action] ?? <Activity className="w-4 h-4" />}
              </span>
              <div className="min-w-0">
                <p className="text-sm text-[#e5e5e5] line-clamp-2 leading-snug">{it.humanSummary}</p>
                <p className="text-xs text-[#9ca3af] mt-1 line-clamp-2 leading-relaxed">{it.agentReason}</p>
              </div>
            </div>
            <div className="flex flex-col items-end gap-1.5 shrink-0">
              <TierBadge tier={it.riskTier} />
              <div className="flex items-center gap-1">
                {STATUS_ICONS[it.status] ?? <Activity className="w-3.5 h-3.5 text-[#6b7280]" />}
                <span className="text-[10px] font-mono text-[#6b7280]">{it.status}</span>
              </div>
            </div>
          </div>

          {uiSummary && (
            <p className="mt-2 ml-6 text-xs text-blue-400/90 flex items-center gap-1">
              <CheckCircle2 className="w-3 h-3 shrink-0" />
              {uiSummary}
            </p>
          )}

          {denialReason && (
            <p className="mt-2 ml-6 text-xs text-red-400/90 flex items-center gap-1">
              <XCircle className="w-3 h-3 shrink-0" />
              {denialReason}
            </p>
          )}

          <div className="flex items-center gap-3 mt-2 ml-6 flex-wrap">
            {matchedRule && (
              <span className="text-[10px] font-mono text-amber-400/80 bg-amber-500/10 rounded px-1.5 py-0.5">
                {matchedRule}
              </span>
            )}
            {scopes && scopes.map((s) => (
              <span key={s} className="text-[10px] font-mono text-[#6b7280] border border-[#374151] rounded px-1.5 py-0.5">
                {s}
              </span>
            ))}
            <span className="text-[10px] text-[#6b7280]">{timeAgo(it.createdAt)}</span>
          </div>
        </button>

        {/* Pending approval actions */}
        {isPending && (
          <div className="flex flex-col gap-2 px-3 pb-3">
            <div className="flex gap-2">
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); onApprove(); }}
                className="flex-1 rounded-lg bg-red-600 hover:bg-red-500 text-white text-xs py-2 font-medium transition-colors"
              >
                Approve
              </button>
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); onDeny(); }}
                className="flex-1 rounded-lg border border-[#374151] text-[#e5e5e5] text-xs py-2 hover:bg-[#1a1a2e] transition-colors"
              >
                Deny
              </button>
            </div>
            {/* CIBA trusted-device approval — PRD §7.6 */}
            {cibaState === "idle" && (
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); void initiateCiba(); }}
                className="w-full flex items-center justify-center gap-2 rounded-lg border border-blue-500/40 bg-blue-950/20 text-blue-400 text-xs py-2 hover:bg-blue-950/40 transition-colors"
                title="Send Auth0 CIBA push notification to your trusted device (requires CIBA_ENABLED=true)"
              >
                <Smartphone className="w-3.5 h-3.5" />
                Request trusted-device approval (CIBA)
              </button>
            )}
            {(cibaState === "initiating" || cibaState === "polling") && (
              <div className="flex items-center gap-2 rounded-lg border border-blue-500/30 bg-blue-950/10 text-blue-300 text-xs py-2 px-3">
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                {cibaMessage}
              </div>
            )}
            {cibaState === "approved" && (
              <div className="flex items-center gap-2 rounded-lg border border-emerald-500/40 bg-emerald-950/20 text-emerald-400 text-xs py-2 px-3">
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                {cibaMessage}
              </div>
            )}
            {cibaState === "error" && (
              <div className="flex items-center gap-2 rounded-lg border border-red-500/40 bg-red-950/20 text-red-400 text-xs py-2 px-3">
                <XCircle className="w-3.5 h-3.5 shrink-0" />
                {cibaMessage}
              </div>
            )}
          </div>
        )}

        {/* Expanded raw JSON */}
        <AnimatePresence>
          {expanded && (
            <motion.div
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: "auto", opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={{ duration: 0.2 }}
              className="overflow-hidden"
            >
              <pre className="px-4 pb-4 text-[10px] font-mono text-[#6b7280] overflow-x-auto border-t border-[#1a1a2e] mt-1 pt-3">
                {JSON.stringify(it, null, 2)}
              </pre>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Expand toggle */}
        <button
          type="button"
          onClick={onToggle}
          className="w-full flex items-center justify-center py-1.5 text-[#6b7280] hover:text-[#9ca3af] transition-colors"
        >
          {expanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
        </button>
      </div>
    </li>
  );
}

// ─── Main Dashboard ──────────────────────────────────────────────────────────
export function DashboardClient() {
  const [tab, setTab] = useState<Tab>("xray");
  const [intents, setIntents] = useState<IntentRow[]>([]);
  const [audit, setAudit] = useState<AuditRow[]>([]);
  const [blueprint, setBlueprint] = useState<Blueprint | null>(null);
  const [sealed, setSealed] = useState(false);
  const [tokenDots, setTokenDots] = useState<TokenDot[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [overrideAction, setOverrideAction] = useState<string>("github_merge_pr");
  const [overrideTier, setOverrideTier] = useState<string>("BLOCKED");
  const [overrideReason, setOverrideReason] = useState<string>("");
  const socketRef = useRef<Socket | null>(null);

  const allowedOverrideTiers = useMemo(() => {
    const base = BASELINE_TIER_FOR_ACTION[overrideAction];
    if (!base) return [];
    const baseIdx = TIER_ORDER[base] ?? 0;
    return (Object.keys(TIER_ORDER) as string[]).filter((t) => (TIER_ORDER[t] ?? 0) > baseIdx);
  }, [overrideAction]);

  const refresh = useCallback(async () => {
    try {
      setError(null);
      const [i, a, s, b] = await Promise.all([
        api<IntentRow[]>("/api/intents?limit=80"),
        api<AuditRow[]>("/api/audit"),
        api<{ sealed: boolean }>("/api/airlock/status"),
        api<Blueprint>("/api/permissions/blueprint"),
      ]);
      setIntents(i);
      setAudit(a);
      setSealed(s.sealed);
      setBlueprint(b);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load Airlock API");
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    const socket: Socket = io(WS_URL, { path: "/ws", transports: ["websocket", "polling"] });
    socketRef.current = socket;

    const pushDot = (d: TokenDot) => {
      setTokenDots((prev) => [{ ...d, id: d.id + d.at }, ...prev].slice(0, 32));
    };

    // PRD §7.5: TOKEN_REQUESTED is the first lifecycle event
    socket.on("token:requested", (p: { scopes?: string[]; service?: string; requestedAt?: string }) => {
      pushDot({
        id: crypto.randomUUID(),
        state: "exchanged",
        label: "Requested",
        scopes: p.scopes,
        action: p.service,
        at: p.requestedAt ?? new Date().toISOString(),
      });
    });

    socket.on("token:exchanged", (p: { id?: string; acquiredAt?: string; scopes?: string[]; service?: string; intentId?: string }) => {
      pushDot({
        id: p.id ?? crypto.randomUUID(),
        state: "exchanged",
        label: "Exchanged",
        scopes: p.scopes,
        action: p.service,
        at: p.acquiredAt ?? new Date().toISOString(),
      });
    });

    socket.on("token:used", (p: { tokenId?: string; endpoint?: string }) => {
      pushDot({
        id: crypto.randomUUID(),
        state: "active",
        label: "In use",
        action: p.endpoint,
        at: new Date().toISOString(),
      });
    });

    socket.on("token:cleared", (p: { tokenId?: string }) => {
      pushDot({
        id: p.tokenId ?? crypto.randomUUID(),
        state: "cleared",
        label: "Cleared",
        at: new Date().toISOString(),
      });
    });

    socket.on("token:denied", (p: { scopes?: string[]; service?: string }) => {
      pushDot({
        id: crypto.randomUUID(),
        state: "denied",
        label: "Denied",
        scopes: p.scopes,
        action: p.service,
        at: new Date().toISOString(),
      });
    });

    socket.on("action:executed", () => void refresh());
    socket.on("approval:requested", () => void refresh());
    socket.on("approval:completed", () => void refresh());
    socket.on("approval:denied", () => void refresh());
    socket.on("airlock:sealed", () => { setSealed(true); void refresh(); });
    socket.on("airlock:unsealed", () => { setSealed(false); void refresh(); });

    return () => {
      socket.disconnect();
      socketRef.current = null;
    };
  }, [refresh]);

  const pending = useMemo(
    () => intents.filter((x) => x.status === "pending_approval"),
    [intents]
  );

  const airlockLabel = sealed ? "SEALED" : pending.length ? "GATED" : "OPEN";
  const airlockColor = sealed
    ? "text-red-500"
    : pending.length
      ? "text-amber-400"
      : "text-emerald-500";

  async function seal() {
    await api("/api/airlock/seal", { method: "POST", body: "{}" });
    setSealed(true);
    void refresh();
  }

  async function unseal() {
    await api("/api/airlock/unseal", { method: "POST", body: "{}" });
    setSealed(false);
    void refresh();
  }

  async function approve(id: string) {
    const tokRes = await fetch("/api/airlock/access-token", { credentials: "include" });
    const tokJson = (await tokRes.json()) as { accessToken?: string | null; bypass?: boolean };

    if (tokJson.bypass) {
      await api(`/api/intents/${id}/approve`, {
        method: "POST",
        body: JSON.stringify({ approved: true }),
      });
      void refresh();
      return;
    }

    // PRD §7.3 — redirect through Auth0 Universal Login with prompt=login (step-up re-auth)
    // so the returned session token is fresh when the approve page calls Token Vault.
    const returnTo = `/approve?intentId=${encodeURIComponent(id)}&stepped_up=true`;
    const params = new URLSearchParams({ returnTo, prompt: "login" });
    window.location.href = `/api/auth/login?${params.toString()}`;
  }

  async function deny(id: string) {
    await api(`/api/intents/${id}/deny`, {
      method: "POST",
      body: JSON.stringify({ reason: "Denied from dashboard" }),
    });
    void refresh();
  }

  async function applyOverride() {
    await api("/api/permissions/overrides", {
      method: "PUT",
      body: JSON.stringify({
        action: overrideAction,
        override_tier: overrideTier,
        reason: overrideReason || undefined,
      }),
    });
    setOverrideReason("");
    void refresh();
  }

  async function deleteOverride(action: string) {
    await api(`/api/permissions/overrides/${encodeURIComponent(action)}`, {
      method: "DELETE",
    });
    void refresh();
  }

  const nav = (
    <nav className="w-52 shrink-0 border-r border-[#1a1a2e] bg-[#0a0a0a] p-4 flex flex-col gap-1">
      <div className="flex items-center gap-2 px-2 py-3 mb-4">
        <Shield className="w-6 h-6 text-emerald-500" />
        <div>
          <span className="font-semibold text-[#e5e5e5] text-sm">Airlock</span>
          <p className="text-[10px] text-[#6b7280]">Authorization X-Ray</p>
        </div>
      </div>
      {(
        [
          ["xray", "X-Ray", LayoutDashboard],
          ["blueprint", "Blueprint", Radar],
          ["audit", "Trust Ledger", FileJson],
          ["settings", "Governance", Lock],
        ] as const
      ).map(([id, label, Icon]) => (
        <button
          key={id}
          type="button"
          onClick={() => setTab(id)}
          className={`flex items-center gap-2 rounded-lg px-3 py-2 text-sm text-left transition-colors ${
            tab === id
              ? "bg-[#1a1a2e] text-white"
              : "text-[#9ca3af] hover:bg-[#141414] hover:text-[#e5e5e5]"
          }`}
        >
          <Icon className="w-4 h-4" />
          {label}
        </button>
      ))}

      {/* Stats */}
      <div className="mt-4 pt-4 border-t border-[#1a1a2e] space-y-2 px-2">
        <div className="flex justify-between text-[11px]">
          <span className="text-[#6b7280]">Total intents</span>
          <span className="text-[#e5e5e5] font-mono">{intents.length}</span>
        </div>
        <div className="flex justify-between text-[11px]">
          <span className="text-[#6b7280]">Executed</span>
          <span className="text-emerald-400 font-mono">{intents.filter((x) => x.status === "executed").length}</span>
        </div>
        <div className="flex justify-between text-[11px]">
          <span className="text-[#6b7280]">Pending</span>
          <span className="text-amber-400 font-mono">{pending.length}</span>
        </div>
        <div className="flex justify-between text-[11px]">
          <span className="text-[#6b7280]">Blocked</span>
          <span className="text-red-400 font-mono">{intents.filter((x) => x.status === "blocked" || x.status === "denied").length}</span>
        </div>
      </div>

      <Link
        href="/"
        className="mt-auto text-xs text-[#6b7280] hover:text-[#9ca3af] px-3 pt-8"
      >
        ← Landing
      </Link>
    </nav>
  );

  return (
    <div className="min-h-screen flex bg-[#0a0a0a]">
      {nav}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Header */}
        <header className="h-14 border-b border-[#1a1a2e] flex items-center justify-between px-6 shrink-0">
          <h1 className="text-sm font-medium text-[#9ca3af]">
            {tab === "xray" && "Authorization X-Ray"}
            {tab === "blueprint" && "Permission Blueprint"}
            {tab === "audit" && "Trust Ledger"}
            {tab === "settings" && "Governance Controls"}
          </h1>
          <motion.div
            key={airlockLabel}
            initial={{ opacity: 0, scale: 0.9 }}
            animate={{ opacity: 1, scale: 1 }}
            className={`flex items-center gap-2 text-sm font-mono ${airlockColor}`}
          >
            <span className={`w-2 h-2 rounded-full ${sealed ? "bg-red-500 animate-pulse" : pending.length ? "bg-amber-400 animate-pulse" : "bg-emerald-500"}`} />
            {airlockLabel}
          </motion.div>
        </header>

        {error && (
          <div className="mx-6 mt-4 rounded-lg border border-red-500/40 bg-red-950/30 px-4 py-3 text-sm text-red-200">
            {error}{" "}
            <span className="text-[#9ca3af]">
              Is the backend running on {AIRLOCK_API}?
            </span>
          </div>
        )}

        {/* ─── X-Ray Tab ─── */}
        {tab === "xray" && (
          <div className="flex-1 flex flex-col lg:flex-row min-h-0 p-4 gap-4 overflow-auto">
            <main className="flex-[7] flex flex-col gap-4 min-w-0">
              {/* Token Pulse */}
              <section className="rounded-xl border border-[#1a1a2e] bg-[#141414] p-4">
                <h2 className="text-xs uppercase tracking-wider text-[#9ca3af] mb-3 flex items-center gap-2">
                  <Activity className="w-3.5 h-3.5" />
                  Token Pulse — Live lifecycle
                </h2>
                <div className="flex flex-wrap gap-2 min-h-[48px] items-center">
                  <AnimatePresence mode="popLayout">
                    {tokenDots.map((d) => (
                      <motion.div
                        key={d.id}
                        initial={{ scale: 0, opacity: 0, x: -10 }}
                        animate={{ scale: 1, opacity: d.state === "cleared" ? 0.4 : 1, x: 0 }}
                        exit={{ scale: 0, opacity: 0 }}
                        transition={{ type: "spring", stiffness: 400, damping: 22 }}
                        className={`inline-flex flex-col rounded-lg px-3 py-1.5 text-xs border ${
                          d.state === "denied"
                            ? "border-red-500/50 bg-red-950/20"
                            : d.state === "active"
                              ? "border-blue-500/60 bg-blue-950/20"
                              : d.state === "cleared"
                                ? "border-[#374151] bg-[#0a0a0a]"
                                : "border-emerald-500/50 bg-emerald-950/20"
                        }`}
                      >
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`w-2 h-2 rounded-full shrink-0 ${
                              d.state === "denied"
                                ? "bg-red-500"
                                : d.state === "active"
                                  ? "bg-blue-500 animate-pulse"
                                  : d.state === "cleared"
                                    ? "bg-[#6b7280]"
                                    : "bg-emerald-500"
                            }`}
                          />
                          <span className={`font-mono font-semibold ${
                            d.state === "denied" ? "text-red-400" : d.state === "active" ? "text-blue-400" : d.state === "cleared" ? "text-[#6b7280]" : "text-emerald-400"
                          }`}>
                            {d.label}
                          </span>
                        </div>
                        {d.scopes && d.scopes.length > 0 && (
                          <span className="text-[10px] text-[#6b7280] font-mono mt-0.5 pl-3.5">
                            {d.scopes.join(", ")}
                          </span>
                        )}
                        {d.action && !d.scopes && (
                          <span className="text-[10px] text-[#6b7280] font-mono mt-0.5 pl-3.5 truncate max-w-[160px]">
                            {d.action}
                          </span>
                        )}
                      </motion.div>
                    ))}
                  </AnimatePresence>
                  {tokenDots.length === 0 && (
                    <span className="text-sm text-[#6b7280]">
                      Waiting for token lifecycle events…
                    </span>
                  )}
                </div>
              </section>

              {/* Scope Radar + Trust Ledger summary row */}
              <div className="flex gap-4 flex-col sm:flex-row">
                <section className="rounded-xl border border-[#1a1a2e] bg-[#141414] p-4 flex-1 flex flex-col items-center">
                  <h2 className="text-xs uppercase tracking-wider text-[#9ca3af] mb-3 flex items-center gap-2 self-start">
                    <Radar className="w-3.5 h-3.5" />
                    Scope Radar — GitHub
                  </h2>
                  <ScopeRadar intents={intents} pending={pending} />
                </section>

                <section className="rounded-xl border border-[#1a1a2e] bg-[#141414] p-4 flex-1">
                  <h2 className="text-xs uppercase tracking-wider text-[#9ca3af] mb-3 flex items-center gap-2">
                    <FileJson className="w-3.5 h-3.5" />
                    Trust ledger (recent)
                  </h2>
                  <div className="max-h-48 overflow-y-auto space-y-1 text-[#9ca3af]">
                    {audit.slice(0, 15).map((e) => {
                      const tc: Record<string, string> = {
                        TOKEN_EXCHANGED: "text-emerald-400",
                        TOKEN_DENIED: "text-red-400",
                        ACTION_EXECUTED: "text-blue-400",
                        APPROVAL_REQUESTED: "text-amber-400",
                        APPROVAL_COMPLETED: "text-emerald-400",
                        ACTION_BLOCKED: "text-red-400",
                        AIRLOCK_SEALED: "text-red-400",
                      };
                      return (
                        <div key={e.id} className="border-l-2 border-[#374151] pl-2 text-[11px] font-mono">
                          <span className="text-[#6b7280]">{new Date(e.timestamp).toLocaleTimeString()}</span>
                          {" | "}
                          <span className={tc[e.eventType] ?? "text-[#9ca3af]"}>{e.eventType}</span>
                          {e.humanSummary ? ` — ${e.humanSummary}` : ""}
                        </div>
                      );
                    })}
                    {audit.length === 0 && (
                      <p className="text-[#6b7280] text-xs">No audit events yet. Run a demo intent.</p>
                    )}
                  </div>
                </section>
              </div>
            </main>

            {/* Decision Trail aside */}
            <aside className="flex-[3] min-w-[300px] flex flex-col gap-4">
              {/* Pending approvals banner */}
              {pending.length > 0 && (
                <section className="rounded-xl border-2 border-red-500/50 bg-red-950/10 p-4">
                  <h2 className="text-sm font-semibold text-red-400 flex items-center gap-2 mb-2">
                    <AlertTriangle className="w-4 h-4" />
                    {pending.length} pending approval{pending.length > 1 ? "s" : ""}
                  </h2>
                  <p className="text-xs text-[#9ca3af] mb-2">
                    RED intents below. Clicking Approve sends your Auth0 token to the Airlock for
                    Token Vault exchange. Click &ldquo;Re-authenticate&rdquo; first for step-up / MFA.
                  </p>
                  <a
                    className="text-xs text-amber-400 hover:underline block"
                    href={`/api/auth/login?prompt=login&returnTo=${encodeURIComponent("/dashboard")}`}
                  >
                    Re-authenticate with Auth0 (step-up / MFA) →
                  </a>
                </section>
              )}

              <section className="rounded-xl border border-[#1a1a2e] bg-[#141414] p-4 flex-1 overflow-hidden flex flex-col">
                <h2 className="text-xs uppercase tracking-wider text-[#9ca3af] mb-3">
                  Decision trail
                </h2>
                <ul className="space-y-2 overflow-y-auto flex-1 pr-0.5">
                  {intents.map((it) => (
                    <DecisionCard
                      key={it.id}
                      it={it}
                      expanded={expanded === it.id}
                      onToggle={() => setExpanded(expanded === it.id ? null : it.id)}
                      onApprove={() => approve(it.id)}
                      onDeny={() => deny(it.id)}
                    />
                  ))}
                  {intents.length === 0 && (
                    <li className="text-center text-[#6b7280] text-sm py-8">
                      No intents yet. Start the agent or run a demo script.
                    </li>
                  )}
                </ul>
              </section>
            </aside>
          </div>
        )}

        {/* ─── Blueprint Tab ─── */}
        {tab === "blueprint" && (
          <div className="p-6 overflow-auto">
            <BlueprintView blueprint={blueprint} />
          </div>
        )}

        {/* ─── Audit Tab ─── */}
        {tab === "audit" && (
          <div className="p-6 overflow-auto">
            <AuditView
              audit={audit}
              onExport={() => { downloadAuditExport().catch((e) => setError(String(e))); }}
              onExportPdf={printAuditPdf}
              onError={setError}
            />
          </div>
        )}

        {/* ─── Governance Tab ─── */}
        {tab === "settings" && (
          <div className="p-6 max-w-2xl space-y-6 overflow-auto">
            {/* Airlock seal */}
            <div className="rounded-xl border border-[#1a1a2e] bg-[#141414] p-5">
              <h2 className="text-sm font-semibold text-[#e5e5e5] mb-1 flex items-center gap-2">
                <Lock className="w-4 h-4" />
                Airlock emergency controls
              </h2>
              <p className="text-xs text-[#9ca3af] mb-4">
                Sealing immediately blocks all agent intent processing. Existing pending approvals are frozen. Backend returns HTTP{" "}
                <span className="text-amber-400 font-mono">423</span> Locked to agent requests.
              </p>
              <div className="flex gap-3">
                <button
                  type="button"
                  onClick={() => void seal()}
                  disabled={sealed}
                  className={`flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition-colors ${
                    sealed
                      ? "bg-[#374151] text-[#6b7280] cursor-not-allowed"
                      : "bg-red-600 hover:bg-red-500 text-white"
                  }`}
                >
                  <Lock className="w-4 h-4" />
                  Seal Airlock
                </button>
                <button
                  type="button"
                  onClick={() => void unseal()}
                  disabled={!sealed}
                  className={`flex items-center gap-2 rounded-lg border px-4 py-2 text-sm transition-colors ${
                    !sealed
                      ? "border-[#374151] text-[#6b7280] cursor-not-allowed"
                      : "border-emerald-500/50 text-emerald-400 hover:bg-emerald-500/10"
                  }`}
                >
                  <Unlock className="w-4 h-4" />
                  Unseal
                </button>
              </div>
              {sealed && (
                <motion.p
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  className="mt-3 text-xs text-red-400 flex items-center gap-1.5"
                >
                  <span className="w-2 h-2 rounded-full bg-red-500 animate-pulse" />
                  Airlock is SEALED — agent requests are blocked
                </motion.p>
              )}
            </div>

            {/* Risk overrides */}
            <div className="rounded-xl border border-[#1a1a2e] bg-[#141414] p-5">
              <h2 className="text-sm font-semibold text-[#e5e5e5] mb-1">
                Risk hardening overrides
              </h2>
              <p className="text-xs text-[#9ca3af] mb-4">
                Overrides can only move actions to a <strong className="text-amber-400">stricter</strong> tier.
                Weakening security defaults is rejected by the backend (PRD §8.3).
              </p>

              <div className="space-y-3">
                <div className="grid grid-cols-[120px_1fr] gap-3 items-center">
                  <label className="text-xs text-[#9ca3af]">Action</label>
                  <select
                    value={overrideAction}
                    onChange={(e) => {
                      const nextAction = e.target.value;
                      setOverrideAction(nextAction);
                      const base = BASELINE_TIER_FOR_ACTION[nextAction];
                      const baseIdx = TIER_ORDER[base] ?? 0;
                      const allowed = (Object.keys(TIER_ORDER) as string[]).filter(
                        (t) => (TIER_ORDER[t] ?? 0) > baseIdx
                      );
                      if (allowed.length) setOverrideTier(allowed[0]);
                    }}
                    className="rounded-lg border border-[#1a1a2e] bg-[#0a0a0a] px-3 py-2 text-sm text-[#e5e5e5] outline-none"
                  >
                    {Object.keys(BASELINE_TIER_FOR_ACTION).map((a) => (
                      <option key={a} value={a}>{a}</option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-[120px_1fr] gap-3 items-center">
                  <label className="text-xs text-[#9ca3af]">New tier</label>
                  <select
                    value={overrideTier}
                    onChange={(e) => setOverrideTier(e.target.value)}
                    className="rounded-lg border border-[#1a1a2e] bg-[#0a0a0a] px-3 py-2 text-sm text-[#e5e5e5] outline-none"
                    disabled={allowedOverrideTiers.length === 0}
                  >
                    {(allowedOverrideTiers.length ? allowedOverrideTiers : ["BLOCKED"]).map((t) => (
                      <option key={t} value={t}>{t}</option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-[120px_1fr] gap-3 items-center">
                  <label className="text-xs text-[#9ca3af]">Reason</label>
                  <input
                    value={overrideReason}
                    onChange={(e) => setOverrideReason(e.target.value)}
                    placeholder="Optional note (e.g. public repo)"
                    className="rounded-lg border border-[#1a1a2e] bg-[#0a0a0a] px-3 py-2 text-sm text-[#e5e5e5] outline-none placeholder:text-[#4b5563]"
                  />
                </div>

                <button
                  type="button"
                  onClick={() => void applyOverride()}
                  disabled={allowedOverrideTiers.length === 0}
                  className={`w-full rounded-lg px-4 py-2.5 text-sm font-medium transition-colors ${
                    allowedOverrideTiers.length === 0
                      ? "bg-[#374151] text-[#9ca3af] cursor-not-allowed"
                      : "bg-[#3b82f6] hover:bg-[#2563eb] text-white"
                  }`}
                >
                  Save hardening override
                </button>
              </div>

              {/* Current overrides */}
              {(blueprint?.overrides?.length ?? 0) > 0 && (
                <div className="mt-5 pt-4 border-t border-[#1a1a2e]">
                  <h3 className="text-xs uppercase tracking-wider text-[#9ca3af] mb-3">Active overrides</h3>
                  <div className="space-y-2">
                    {(blueprint?.overrides ?? []).map((o) => (
                      <div
                        key={`${o.action}:${o.userId}:${o.createdAt}`}
                        className="rounded-lg border border-amber-500/20 bg-amber-500/5 p-3 flex items-center gap-3"
                      >
                        <span className="font-mono text-xs text-[#e5e5e5] flex-1">{o.action}</span>
                        <span className="text-[#6b7280]">→</span>
                        <TierBadge tier={o.tier} />
                        {o.reason && <span className="text-xs text-[#9ca3af]">({o.reason})</span>}
                        <button
                          type="button"
                          onClick={() => void deleteOverride(o.action)}
                          title="Remove override — revert to default tier"
                          className="ml-auto rounded px-2 py-1 text-xs text-red-400 border border-red-500/30 hover:bg-red-500/10 transition-colors"
                        >
                          Remove
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
