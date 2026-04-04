import Link from "next/link";
import { auth0 } from "@/lib/auth0";
import {
  Shield,
  GitMerge,
  Activity,
  Lock,
  Eye,
  Tag,
  XCircle,
  ArrowRight,
  Radar,
  FileJson,
  MessageSquare,
} from "lucide-react";

export const dynamic = "force-dynamic";

export default async function Home() {
  const session =
    process.env.AUTH0_BYPASS === "true"
      ? { user: { name: "Dev" } }
      : await auth0.getSession();

  const features = [
    {
      icon: <Shield className="w-5 h-5 text-emerald-400" />,
      title: "Zero-credential agent",
      desc: "The AI agent never sees, stores, or transmits provider tokens. Auth0 Token Vault is the only credential store.",
    },
    {
      icon: <Activity className="w-5 h-5 text-blue-400" />,
      title: "Token Pulse",
      desc: "Live animated timeline of every token exchange lifecycle: born → active → used → cleared — visible in real time.",
    },
    {
      icon: <Radar className="w-5 h-5 text-amber-400" />,
      title: "Scope Radar",
      desc: "Radial visualization showing which actions are auto-approved (green), notify-only (amber), or gated for approval (red).",
    },
    {
      icon: <Lock className="w-5 h-5 text-red-400" />,
      title: "Human approval for RED actions",
      desc: "Protected-branch merges require explicit approval via an Auth0 re-authentication flow before any token is exchanged.",
    },
    {
      icon: <FileJson className="w-5 h-5 text-[#9ca3af]" />,
      title: "Append-only Trust Ledger",
      desc: "Every authorization decision, token event, and approval is logged in PostgreSQL. Filterable and exportable as JSON.",
    },
    {
      icon: <XCircle className="w-5 h-5 text-[#6b7280]" />,
      title: "Deny-by-default charter",
      desc: "Delete, transfer, and admin actions are permanently blocked — no approval path, no override, no backdoor.",
    },
  ];

  const githubActions = [
    { action: "Read issues / PRs", tier: "GREEN", icon: <Eye className="w-4 h-4" />, desc: "Auto-execute, token cleared after read" },
    { action: "Add labels", tier: "AMBER", icon: <Tag className="w-4 h-4" />, desc: "Execute + notify dashboard" },
    { action: "Comment on PR", tier: "AMBER", icon: <MessageSquare className="w-4 h-4" />, desc: "Execute + notify dashboard" },
    { action: "Merge PR → main", tier: "RED", icon: <GitMerge className="w-4 h-4" />, desc: "Block until Auth0 approval + Token Vault exchange" },
    { action: "Delete repo", tier: "BLOCKED", icon: <XCircle className="w-4 h-4" />, desc: "Permanently blocked, outside Airlock charter" },
  ];

  const tierColors: Record<string, string> = {
    GREEN: "text-emerald-400 bg-emerald-500/15 border-emerald-500/30",
    AMBER: "text-amber-400 bg-amber-500/15 border-amber-500/30",
    RED: "text-red-400 bg-red-500/15 border-red-500/30",
    BLOCKED: "text-[#6b7280] bg-[#374151]/30 border-[#374151]",
  };

  const tierDot: Record<string, string> = {
    GREEN: "bg-emerald-500",
    AMBER: "bg-amber-500",
    RED: "bg-red-500",
    BLOCKED: "bg-[#6b7280]",
  };

  return (
    <div className="min-h-screen bg-[#0a0a0a] text-[#e5e5e5]">
      {/* ── Hero ── */}
      <section className="relative flex flex-col items-center justify-center min-h-[60vh] px-6 py-20 text-center overflow-hidden">
        {/* background grid */}
        <div className="absolute inset-0 opacity-[0.03]" style={{
          backgroundImage: "linear-gradient(#e5e5e5 1px, transparent 1px), linear-gradient(90deg, #e5e5e5 1px, transparent 1px)",
          backgroundSize: "48px 48px",
        }} />

        <div className="relative z-10 max-w-3xl space-y-6">
          <div className="flex flex-col items-center gap-6">
            <div className="inline-flex items-center gap-2 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-4 py-1.5 text-sm text-emerald-400 font-medium">
              <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
              Auth0 for AI Agents Hackathon — April 2026
            </div>

            <div className="inline-flex shrink-0 items-center justify-center w-20 h-20 rounded-2xl bg-[#141414] border border-[#1a1a2e] shadow-2xl">
              <Shield className="w-10 h-10 text-emerald-500" aria-hidden />
            </div>
          </div>

          <h1 className="text-5xl sm:text-6xl font-bold tracking-tight">
            OpenClaw{" "}
            <span className="text-transparent bg-clip-text bg-gradient-to-r from-emerald-400 to-blue-400">
              Airlock
            </span>
          </h1>

          <p className="text-xl text-[#9ca3af] leading-relaxed max-w-2xl mx-auto">
            Your AI thinks locally.{" "}
            <span className="text-[#e5e5e5] font-medium">It acts through the Airlock.</span>
          </p>

          <p className="text-base text-[#9ca3af] leading-relaxed max-w-xl mx-auto">
            A GitHub-first authorization gateway between your local AI agent and the outside world.
            Every protected action passes through risk-tiered policy, delegated Auth0 Token Vault
            exchange, and explicit human approval for high-risk operations.
          </p>

          <div className="flex flex-col sm:flex-row gap-4 justify-center pt-2">
            {session ? (
              <>
                <Link
                  href="/dashboard"
                  className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white px-6 py-3.5 font-semibold transition-colors text-sm"
                >
                  Open Authorization X-Ray
                  <ArrowRight className="w-4 h-4" />
                </Link>
                <Link
                  href="/setup"
                  className="inline-flex items-center gap-2 rounded-xl border border-[#1a1a2e] bg-[#141414] hover:border-[#3b82f6]/40 px-6 py-3.5 font-medium text-[#e5e5e5] transition-colors text-sm"
                >
                  Setup &amp; blueprint
                </Link>
              </>
            ) : (
              <>
                <a
                  href="/auth/login"
                  className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white px-6 py-3.5 font-semibold text-center transition-colors text-sm"
                >
                  Connect &amp; start
                  <ArrowRight className="w-4 h-4" />
                </a>
                <span className="text-sm text-[#9ca3af] self-center">
                  Uses Auth0 Universal Login → GitHub Connected Account → Token Vault
                </span>
              </>
            )}
          </div>
        </div>
      </section>

      {/* ── How it works ── */}
      <section className="px-6 py-16 max-w-5xl mx-auto">
        <h2 className="text-2xl font-semibold text-center mb-3">The Airlock pattern</h2>
        <p className="text-[#9ca3af] text-center mb-12 max-w-2xl mx-auto text-sm leading-relaxed">
          The AI agent reasons locally and emits structured intent requests. The Airlock enforces risk
          policy, exchanges a delegated token from Auth0 Token Vault, executes one allowed action, and
          immediately clears the token from memory.
        </p>

        <div className="flex flex-col sm:flex-row items-center justify-between gap-4 text-sm">
          {[
            { label: "Local AI Agent", sub: "LangChain + OpenAI", color: "border-blue-500/40 text-blue-400" },
            { label: "→ Intent JSON", sub: "No credentials", color: "border-transparent text-[#6b7280]" },
            { label: "Airlock Gateway", sub: "Risk engine + approval queue", color: "border-emerald-500/40 text-emerald-400" },
            { label: "→ Token Vault", sub: "Auth0 delegated exchange", color: "border-transparent text-[#6b7280]" },
            { label: "GitHub API", sub: "One action, token cleared", color: "border-amber-500/40 text-amber-400" },
          ].map((step, i) =>
            step.label.startsWith("→") ? (
              <div key={i} className="text-[#6b7280] text-xs font-mono text-center">{step.label}<br />{step.sub}</div>
            ) : (
              <div key={i} className={`rounded-xl border px-5 py-4 text-center flex-1 ${step.color} bg-[#141414]`}>
                <p className="font-semibold">{step.label}</p>
                <p className="text-xs text-[#9ca3af] mt-1">{step.sub}</p>
              </div>
            )
          )}
        </div>
      </section>

      {/* ── GitHub action matrix ── */}
      <section className="px-6 py-12 max-w-5xl mx-auto">
        <h2 className="text-2xl font-semibold mb-3">Risk-tiered action policy</h2>
        <p className="text-[#9ca3af] mb-8 text-sm leading-relaxed max-w-2xl">
          Every agent action is classified into GREEN (auto-execute), AMBER (execute + notify), RED
          (block for approval), or BLOCKED (hard deny). Provider OAuth scope is the outer boundary;
          Airlock policy is the inner boundary.
        </p>

        <div className="rounded-xl border border-[#1a1a2e] bg-[#141414] overflow-hidden">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-[#1a1a2e]">
                <th className="px-5 py-3 text-left text-[10px] uppercase tracking-wider text-[#6b7280]">Action</th>
                <th className="px-4 py-3 text-left text-[10px] uppercase tracking-wider text-[#6b7280]">Tier</th>
                <th className="px-4 py-3 text-left text-[10px] uppercase tracking-wider text-[#6b7280]">Airlock behavior</th>
              </tr>
            </thead>
            <tbody>
              {githubActions.map((row, i) => (
                <tr key={row.action} className={`border-b border-[#1a1a2e] last:border-0 ${i % 2 === 0 ? "bg-[#0a0a0a]" : ""}`}>
                  <td className="px-5 py-3">
                    <div className="flex items-center gap-2">
                      <span className={`${tierColors[row.tier]?.split(" ")[0]}`}>{row.icon}</span>
                      <span className="font-medium text-[#e5e5e5]">{row.action}</span>
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <span className={`inline-flex items-center gap-1.5 rounded border px-2.5 py-1 text-[10px] font-mono font-semibold uppercase ${tierColors[row.tier]}`}>
                      <span className={`w-1.5 h-1.5 rounded-full ${tierDot[row.tier]}`} />
                      {row.tier}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-xs text-[#9ca3af]">{row.desc}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* ── Features ── */}
      <section className="px-6 py-12 max-w-5xl mx-auto">
        <h2 className="text-2xl font-semibold mb-10">Built for the Authorization X-Ray</h2>
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {features.map((f) => (
            <div key={f.title} className="rounded-xl border border-[#1a1a2e] bg-[#141414] p-5 space-y-3">
              <div className="w-9 h-9 rounded-lg bg-[#0a0a0a] border border-[#1a1a2e] flex items-center justify-center">
                {f.icon}
              </div>
              <h3 className="font-semibold text-[#e5e5e5]">{f.title}</h3>
              <p className="text-sm text-[#9ca3af] leading-relaxed">{f.desc}</p>
            </div>
          ))}
        </div>
      </section>

      {/* ── Token lifecycle ── */}
      <section className="px-6 py-12 max-w-5xl mx-auto">
        <h2 className="text-2xl font-semibold mb-3">Token lifecycle — fully visible</h2>
        <p className="text-[#9ca3af] mb-8 text-sm">
          Tokens are never stored. They are requested on demand, used for a single action, and
          immediately cleared from Airlock memory. Every step is shown in the Token Pulse.
        </p>
        <div className="flex flex-wrap gap-3">
          {[
            { label: "Exchanged", color: "border-emerald-500/50 bg-emerald-950/20 text-emerald-400", dot: "bg-emerald-500" },
            { label: "In use", color: "border-blue-500/60 bg-blue-950/20 text-blue-400", dot: "bg-blue-500 animate-pulse" },
            { label: "Cleared", color: "border-[#374151] bg-[#141414] text-[#6b7280]", dot: "bg-[#6b7280]" },
            { label: "Denied", color: "border-red-500/50 bg-red-950/20 text-red-400", dot: "bg-red-500" },
          ].map((s) => (
            <div key={s.label} className={`inline-flex items-center gap-2 rounded-lg border px-4 py-2 text-sm font-medium ${s.color}`}>
              <span className={`w-2.5 h-2.5 rounded-full ${s.dot}`} />
              {s.label}
            </div>
          ))}
        </div>
      </section>

      {/* ── CTA ── */}
      <section className="px-6 py-16 text-center border-t border-[#1a1a2e]">
        <Shield className="w-10 h-10 text-emerald-500 mx-auto mb-4" />
        <h2 className="text-2xl font-semibold mb-3">
          Ready to authorize with confidence?
        </h2>
        <p className="text-[#9ca3af] mb-8 max-w-xl mx-auto text-sm">
          Connect your GitHub account through Auth0, point the Airlock at one allowlisted repository,
          and watch every intent flow through the dashboard in real time.
        </p>
        {session ? (
          <Link
            href="/dashboard"
            className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white px-8 py-3.5 font-semibold transition-colors"
          >
            Open Authorization X-Ray
            <ArrowRight className="w-4 h-4" />
          </Link>
        ) : (
          <a
            href="/auth/login"
            className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white px-8 py-3.5 font-semibold transition-colors"
          >
            Connect GitHub via Auth0
            <ArrowRight className="w-4 h-4" />
          </a>
        )}
      </section>

      {/* ── Footer ── */}
      <footer className="border-t border-[#1a1a2e] px-6 py-6 text-center text-xs text-[#6b7280]">
        OpenClaw Airlock — Auth0 for AI Agents Hackathon 2026 · MIT License
      </footer>
    </div>
  );
}
