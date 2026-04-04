"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  CheckCircle2,
  XCircle,
  Clock,
  GitBranch,
  Shield,
  ArrowRight,
  RefreshCw,
  Database,
  Activity,
  Plug,
  PlugZap,
} from "lucide-react";
import { AIRLOCK_API } from "@/lib/constants";

interface HealthStatus {
  ok: boolean;
  service?: string;
  error?: string;
}

interface AirlockStatus {
  sealed: boolean;
}

interface BlueprintData {
  connectors: Array<{ id: string; name: string; provider_scopes: string[] }>;
  allowlisted_repositories: string[];
  overrides?: unknown[];
}

interface ConnectorInfo {
  service: string;
  enabled: boolean;
  connected: boolean;
  connectedAt: string | null;
  scopes: string[];
}

type StepStatus = "pending" | "ok" | "error" | "loading";

interface SetupStep {
  id: string;
  label: string;
  sub: string;
  status: StepStatus;
  detail?: string;
}

export default function SetupPage() {
  const [steps, setSteps] = useState<SetupStep[]>([
    { id: "backend", label: "Backend reachable", sub: `${AIRLOCK_API}/health`, status: "loading" },
    { id: "db", label: "Database + Airlock state", sub: "GET /api/airlock/status", status: "pending" },
    { id: "policy", label: "Permission blueprint loaded", sub: "GET /api/permissions/blueprint", status: "pending" },
    { id: "allowlist", label: "Repository allowlist configured", sub: "ALLOWLISTED_REPOS env var", status: "pending" },
  ]);
  const [checking, setChecking] = useState(false);
  const [lastChecked, setLastChecked] = useState<Date | null>(null);
  const [connectors, setConnectors] = useState<ConnectorInfo[]>([]);

  function updateStep(id: string, patch: Partial<SetupStep>) {
    setSteps((prev) => prev.map((s) => (s.id === id ? { ...s, ...patch } : s)));
  }

  async function runChecks() {
    setChecking(true);

    // Step 1: health
    updateStep("backend", { status: "loading" });
    try {
      const r = await fetch(`${AIRLOCK_API}/health`, { signal: AbortSignal.timeout(5000) });
      const json = (await r.json()) as HealthStatus;
      if (r.ok && json.ok) {
        updateStep("backend", { status: "ok", detail: `Service: ${json.service ?? "openclaw-airlock-backend"}` });
      } else {
        updateStep("backend", { status: "error", detail: json.error ?? `HTTP ${r.status}` });
        setChecking(false);
        return;
      }
    } catch (e) {
      updateStep("backend", { status: "error", detail: e instanceof Error ? e.message : "Unreachable" });
      setChecking(false);
      return;
    }

    // Step 2: airlock status (needs no auth in dev mode)
    updateStep("db", { status: "loading" });
    try {
      const r = await fetch(`${AIRLOCK_API}/api/airlock/status`, { signal: AbortSignal.timeout(5000) });
      if (r.ok) {
        const json = (await r.json()) as AirlockStatus;
        updateStep("db", {
          status: "ok",
          detail: `Airlock ${json.sealed ? "🔴 SEALED" : "🟢 OPEN"} — database connected`,
        });
      } else {
        updateStep("db", { status: "error", detail: `HTTP ${r.status} — check DATABASE_URL and run prisma db push` });
      }
    } catch (e) {
      updateStep("db", { status: "error", detail: e instanceof Error ? e.message : "Failed" });
    }

    // Step 3: blueprint
    updateStep("policy", { status: "loading" });
    try {
      const r = await fetch(`${AIRLOCK_API}/api/permissions/blueprint`, { signal: AbortSignal.timeout(5000) });
      if (r.ok) {
        const json = (await r.json()) as BlueprintData;
        const connectorNames = json.connectors.map((c) => c.name).join(", ");
        updateStep("policy", {
          status: "ok",
          detail: `Connectors: ${connectorNames || "none"} · ${json.allowlisted_repositories.length} allowlisted repo(s)`,
        });

        // Step 4: allowlist check — also detect placeholder values
        const PLACEHOLDER_PATTERNS = ["owner/repo", "your-org/", "YOUR_", "placeholder", "example.com", "change-me"];
        const repos = json.allowlisted_repositories;
        const placeholders = repos.filter((r) =>
          PLACEHOLDER_PATTERNS.some((p) => r.toLowerCase().includes(p.toLowerCase()))
        );
        if (repos.length === 0) {
          updateStep("allowlist", {
            status: "error",
            detail: "No repositories configured. Set ALLOWLISTED_REPOS=owner/repo in backend/.env",
          });
        } else if (placeholders.length > 0) {
          updateStep("allowlist", {
            status: "error",
            detail: `Placeholder values detected: ${placeholders.join(", ")} — replace with real GitHub repo paths.`,
          });
        } else {
          updateStep("allowlist", {
            status: "ok",
            detail: `${repos.length} repo(s): ${repos.join(", ")}`,
          });
        }
      } else {
        updateStep("policy", { status: "error", detail: `HTTP ${r.status}` });
        updateStep("allowlist", { status: "error", detail: "Blueprint unavailable" });
      }
    } catch (e) {
      updateStep("policy", { status: "error", detail: e instanceof Error ? e.message : "Failed" });
      updateStep("allowlist", { status: "error", detail: "Blueprint unavailable" });
    }

    // Connector status (unauthenticated fallback is fine — shows env flags)
    try {
      const r = await fetch(`${AIRLOCK_API}/api/airlock/connectors`, { signal: AbortSignal.timeout(5000) });
      if (r.ok) {
        const json = (await r.json()) as { connectors: ConnectorInfo[] };
        setConnectors(json.connectors);
      }
    } catch {
      // Non-fatal — connectors panel just won't render
    }

    setChecking(false);
    setLastChecked(new Date());
  }

  useEffect(() => {
    void runChecks();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const allOk = steps.every((s) => s.status === "ok");

  const statusIcon = (s: StepStatus) => {
    if (s === "ok") return <CheckCircle2 className="w-5 h-5 text-emerald-500 shrink-0" />;
    if (s === "error") return <XCircle className="w-5 h-5 text-red-400 shrink-0" />;
    if (s === "loading") return <RefreshCw className="w-5 h-5 text-blue-400 shrink-0 animate-spin" />;
    return <Clock className="w-5 h-5 text-[#6b7280] shrink-0" />;
  };

  const auth0Steps = [
    "Create a Regular Web Application in Auth0 (callback: /auth/callback).",
    "Enable the GitHub social connection and turn on Token Vault storage for it.",
    "Create the Airlock API in Auth0 (identifier: https://api.openclaw-airlock.com).",
    "Create a Machine-to-Machine app with scopes: request:token, log:actions, manage:intents.",
    "Add a Post-Login Action that injects https://openclaw-airlock.com/user_id into the access token.",
    "Set AUTH0_DOMAIN, AUTH0_CLIENT_ID, AUTH0_CLIENT_SECRET, AUTH0_AUDIENCE in both .env files.",
    "Set AUTH0_TOKEN_VAULT_CLIENT_ID, AUTH0_TOKEN_VAULT_CLIENT_SECRET for Token Vault exchange.",
    "Set ALLOWLISTED_REPOS=owner/repo and PROTECTED_BRANCH_REFS=refs/heads/main in backend/.env.",
  ];

  return (
    <div className="min-h-screen bg-[#0a0a0a] px-6 py-12">
      <div className="max-w-3xl mx-auto space-y-8">
        {/* Header */}
        <div className="flex items-center gap-4">
          <div className="w-10 h-10 rounded-xl bg-[#141414] border border-[#1a1a2e] flex items-center justify-center">
            <Shield className="w-5 h-5 text-emerald-500" />
          </div>
          <div>
            <h1 className="text-2xl font-semibold text-[#e5e5e5]">Setup &amp; Blueprint</h1>
            <p className="text-sm text-[#9ca3af]">Check backend health and configure the Airlock</p>
          </div>
        </div>

        {/* Live health checks */}
        <div className="rounded-xl border border-[#1a1a2e] bg-[#141414] overflow-hidden">
          <div className="flex items-center justify-between px-5 py-4 border-b border-[#1a1a2e]">
            <div className="flex items-center gap-2">
              <Activity className="w-4 h-4 text-[#9ca3af]" />
              <h2 className="text-sm font-semibold text-[#e5e5e5]">Backend health checks</h2>
            </div>
            <div className="flex items-center gap-3">
              {lastChecked && (
                <span className="text-[10px] text-[#6b7280] font-mono">
                  last checked {lastChecked.toLocaleTimeString()}
                </span>
              )}
              <button
                type="button"
                onClick={() => void runChecks()}
                disabled={checking}
                className="flex items-center gap-1.5 rounded-lg border border-[#374151] bg-[#0a0a0a] px-3 py-1.5 text-xs text-[#e5e5e5] hover:border-emerald-500/40 disabled:opacity-50 transition-colors"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${checking ? "animate-spin" : ""}`} />
                Re-check
              </button>
            </div>
          </div>

          <div className="divide-y divide-[#1a1a2e]">
            {steps.map((step) => (
              <div key={step.id} className="flex items-start gap-4 px-5 py-4">
                {statusIcon(step.status)}
                <div className="min-w-0">
                  <p className="text-sm font-medium text-[#e5e5e5]">{step.label}</p>
                  <p className="text-xs text-[#6b7280] font-mono mt-0.5">{step.sub}</p>
                  {step.detail && (
                    <p className={`text-xs mt-1 ${step.status === "error" ? "text-red-400" : "text-[#9ca3af]"}`}>
                      {step.detail}
                    </p>
                  )}
                </div>
              </div>
            ))}
          </div>

          {allOk && (
            <div className="px-5 py-4 border-t border-emerald-500/20 bg-emerald-500/5">
              <p className="text-sm text-emerald-400 flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4" />
                All checks passed — Airlock is ready for intents
              </p>
            </div>
          )}
        </div>

        {/* Connected Services */}
        {connectors.length > 0 && (
          <div className="rounded-xl border border-[#1a1a2e] bg-[#141414] overflow-hidden">
            <div className="px-5 py-4 border-b border-[#1a1a2e] flex items-center gap-2">
              <PlugZap className="w-4 h-4 text-blue-400" />
              <h2 className="text-sm font-semibold text-[#e5e5e5]">Connected services (Token Vault)</h2>
            </div>
            <div className="divide-y divide-[#1a1a2e]">
              {connectors.map((c) => (
                <div key={c.service} className="flex items-start gap-4 px-5 py-4">
                  <div className="mt-0.5 shrink-0">
                    {c.connected ? (
                      <CheckCircle2 className="w-5 h-5 text-emerald-500" />
                    ) : c.enabled ? (
                      <Plug className="w-5 h-5 text-amber-400" />
                    ) : (
                      <XCircle className="w-5 h-5 text-[#6b7280]" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <p className="text-sm font-medium text-[#e5e5e5] capitalize">{c.service}</p>
                      <span className={`text-[10px] font-mono rounded px-1.5 py-0.5 ${
                        c.connected
                          ? "bg-emerald-500/15 text-emerald-400"
                          : c.enabled
                            ? "bg-amber-500/15 text-amber-400"
                            : "bg-[#374151]/40 text-[#9ca3af]"
                      }`}>
                        {c.connected ? "connected" : c.enabled ? "enabled — not connected" : "disabled"}
                      </span>
                    </div>
                    {c.connectedAt && (
                      <p className="text-xs text-[#6b7280] mt-0.5">
                        Connected {new Date(c.connectedAt).toLocaleString()}
                      </p>
                    )}
                    {c.scopes.length > 0 && (
                      <div className="flex flex-wrap gap-1 mt-1">
                        {c.scopes.map((s) => (
                          <span key={s} className="text-[10px] font-mono border border-[#374151] rounded px-1.5 py-0.5 text-[#9ca3af]">
                            {s}
                          </span>
                        ))}
                      </div>
                    )}
                    {!c.enabled && (
                      <p className="text-[11px] text-[#6b7280] mt-1">
                        Set <code className="font-mono text-[10px]">{c.service.toUpperCase()}_CONNECTOR_ENABLED=true</code> in backend/.env to activate
                      </p>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Auth0 configuration steps */}
        <div className="rounded-xl border border-[#1a1a2e] bg-[#141414] overflow-hidden">
          <div className="px-5 py-4 border-b border-[#1a1a2e]">
            <h2 className="text-sm font-semibold text-[#e5e5e5] flex items-center gap-2">
              <Shield className="w-4 h-4 text-emerald-400" />
              Auth0 configuration (production)
            </h2>
            <p className="text-xs text-[#9ca3af] mt-1">
              Required to enable real Token Vault exchange and step-up approvals. For local dev,
              set <code className="font-mono text-[10px] text-emerald-400">MOCK_TOKEN_VAULT=true</code> and{" "}
              <code className="font-mono text-[10px] text-emerald-400">GITHUB_DEV_TOKEN=ghp_...</code>.
            </p>
          </div>
          <ol className="divide-y divide-[#1a1a2e]">
            {auth0Steps.map((text, i) => (
              <li key={i} className="flex gap-4 px-5 py-4">
                <span className="w-6 h-6 rounded-full bg-[#1a1a2e] text-[#9ca3af] text-xs flex items-center justify-center shrink-0 font-mono mt-0.5">
                  {i + 1}
                </span>
                <span className="text-sm text-[#e5e5e5] leading-relaxed">{text}</span>
              </li>
            ))}
          </ol>
        </div>

        {/* Backend URL */}
        <div className="rounded-xl border border-[#1a1a2e] bg-[#141414] p-4">
          <div className="flex items-center gap-2 text-[#e5e5e5] mb-2">
            <Database className="w-4 h-4 text-[#9ca3af]" />
            <span className="text-sm font-medium">Backend URL</span>
          </div>
          <div className="flex items-center gap-3">
            <code className="text-sm font-mono text-emerald-400">{AIRLOCK_API}</code>
            <span className="text-xs text-[#6b7280]">
              (set NEXT_PUBLIC_AIRLOCK_URL to change)
            </span>
          </div>
          <div className="mt-3 flex items-center gap-2">
            <GitBranch className="w-4 h-4 text-[#9ca3af]" />
            <code className="text-xs font-mono text-[#9ca3af]">ws://&lt;backend&gt;/ws — Socket.IO real-time events</code>
          </div>
        </div>

        {/* Quick start */}
        <div className="rounded-xl border border-[#1a1a2e] bg-[#141414] p-5">
          <h2 className="text-sm font-semibold text-[#e5e5e5] mb-3 flex items-center gap-2">
            <Activity className="w-4 h-4 text-blue-400" />
            Quick start (local dev)
          </h2>
          <pre className="font-mono text-xs text-[#9ca3af] bg-[#0a0a0a] rounded-lg p-4 overflow-x-auto border border-[#1a1a2e] whitespace-pre-wrap">{`# 1. Start Postgres
docker compose up -d
cd backend && npx prisma db push

# 2. Set in backend/.env:
#   ALLOWLISTED_REPOS=owner/repo
#   MOCK_TOKEN_VAULT=true
#   GITHUB_DEV_TOKEN=ghp_...  (optional — enables real GitHub calls)

# 3. Run backend + dashboard
npm run dev -w backend
npm run dev -w dashboard

# 4. Send demo intents (from repo root)
npm run demo:read
npm run send:label -w agent
npm run send:comment -w agent
npm run send:merge -w agent
npm run send:blocked -w agent`}</pre>
        </div>

        <Link
          href="/dashboard"
          className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white px-6 py-3 font-medium text-sm transition-colors"
        >
          Go to Authorization X-Ray
          <ArrowRight className="w-4 h-4" />
        </Link>
      </div>
    </div>
  );
}
