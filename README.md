# OpenClaw Airlock

**Authorization gateway between a local AI agent and real APIs — built for the Auth0 AI hackathon.**

Risk-tiered policy engine, Auth0 Token Vault delegated exchange, real-time Authorization X-Ray dashboard, governance overrides, CIBA async approval, and full audit trail with export.

---

## Architecture

```
┌─────────────────────────────────────────────────────────────────────────────────┐
│                             OPENCLAW AIRLOCK                                    │
│                                                                                 │
│  ┌────────────┐    Intent JSON     ┌──────────────────────────────────────────┐ │
│  │  AI Agent  │ ─────────────────► │           Backend  (Express)             │ │
│  │ (LangChain)│   POST /intents    │                                          │ │
│  │  tools:    │   + Agent-Key      │  ┌──────────────┐  ┌──────────────────┐  │ │
│  │  github_*  │                    │  │  Risk Engine │  │  Policy / Rules  │  │ │
│  │  gmail_*   │                    │  │  GREEN       │  │  allowlist check │  │ │
│  │  slack_*   │                    │  │  AMBER       │  │  override lookup │  │ │
│  └────────────┘                    │  │  RED         │  │  seal gate       │  │ │
│                                    │  │  BLOCKED     │  └──────────────────┘  │ │
│                                    │  └──────┬───────┘                        │ │
│  ┌─────────────────────────────┐   │         │                                │ │
│  │    Dashboard  (Next.js 14)  │   │  ┌──────▼───────┐  ┌──────────────┐      │ │
│  │                             │   │  │  Intent      │  │  Audit Logger│      │ │
│  │  Auth0 Universal Login ──►  │   │  │  Processor   │  │  (Prisma +   │      │ │
│  │  Bearer token → Airlock     │   │  │              │  │  PostgreSQL) │      │ │
│  │                             │   │  │  GREEN: auto │  └──────────────┘      │ │
│  │  ┌──────────────────────┐   │   │  │  AMBER: auto │                        │ │
│  │  │  Authorization X-Ray │   │   │  │  RED: wait   │  ┌──────────────┐      │ │
│  │  │  ├─ Token Pulse      │   │   │  │  for human   │  │  Token Vault │      │ │
│  │  │  ├─ Decision Trail   │ ◄─┼───┼──│  approval    │◄─│  Client      │      │ │
│  │  │  ├─ Trust Ledger     │   │   │  └──────┬───────┘  │  Auth0 OAuth │      │ │
│  │  │  └─ Blueprint        │   │   │         │           │  /oauth/token│     │ │
│  │  └──────────────────────┘   │   │  ┌──────▼───────┐  └──────┬───────┘      │ │
│  │                             │   │  │  API Executor│         │              │ │
│  │  Approve (RED intent):      │   │  │  github/*    │◄────────┘              │ │
│  │  → /api/auth/login          │   │  │  gmail/*     │  short-lived token     │ │
│  │    ?prompt=login            │   │  │  slack/*     │  from Token Vault      │ │
│  │  → fresh session token      │   │  └──────┬───────┘                        │ │
│  │  → POST /intents/:id/approve│   │         │ Socket.io events (/ws)         │ │
│  └──────────────────┬──────────┘   └─────────┼────────────────────────────────┘ │
│                     │ Subject token (Bearer)  │ WS: INTENT_RECEIVED             │
│                     └─────────────────────────┘     TOKEN_REQUESTED             │
│                                                      TOKEN_EXCHANGED            │
│  ┌──────────────────────────────────────────────────────────────────────────┐   │
│  │                        Auth0 Tenant                                      │   │
│  │  Universal Login · Token Vault · CIBA · MFA                              │   │
│  │  /oauth/token  grant_type: federated-connection-access-token             │   │
│  └──────────────────────────────────────────────────────────────────────────┘   │
└─────────────────────────────────────────────────────────────────────────────────┘
```

### Risk tier decision matrix


| Action               | Default tier | Requires approval | Token Vault scope     |
| -------------------- | ------------ | ----------------- | --------------------- |
| `github_read_issues` | GREEN        | No                | `repo:read`           |
| `github_add_labels`  | AMBER        | No                | `issues:write`        |
| `github_comment_pr`  | AMBER        | No                | `issues:write`        |
| `github_merge_pr`    | RED          | **Yes (human)**   | `pull_requests:write` |
| `delete_repo`        | BLOCKED      | Never             | —                     |
| `gmail_read_inbox`   | GREEN        | No                | `gmail.readonly`      |
| `gmail_draft_reply`  | AMBER        | No                | `gmail.compose`       |
| `gmail_send_email`   | RED          | **Yes (human)**   | `gmail.send`          |
| `slack_read_history` | GREEN        | No                | `channels:history`    |
| `slack_post_message` | AMBER        | No                | `chat:write`          |
| `slack_dm_user`      | RED          | **Yes (human)**   | `im:write`            |


---

## Monorepo layout


| Package      | Role                                                                               |
| ------------ | ---------------------------------------------------------------------------------- |
| `backend/`   | Express + Prisma + Socket.io — intents, risk engine, Token Vault, overrides, audit |
| `dashboard/` | Next.js 14 + Auth0 — Authorization X-Ray, step-up approve, governance controls     |
| `agent/`     | `send-sample` CLI + LangChain runner with full GitHub / Gmail / Slack tools        |


---

## Prerequisites

- Node.js 20+
- PostgreSQL (`docker compose up -d` from repo root)
- Auth0 tenant (free tier works) — see `.env.example` for variable list

---

## Quick start

1. **Copy env files:**

```bash
cp .env.example backend/.env
cp .env.example dashboard/.env.local
```

1. **Database:**

```bash
docker compose up -d
cd backend && npx prisma db push && cd ..
```

1. **Install + run all packages:**

```bash
npm install
npm run dev -w backend   # http://localhost:3001
npm run dev -w dashboard # http://localhost:3000
```

1. **Dev without Auth0 UI:** set `AUTH0_BYPASS=true` in `dashboard/.env.local`, `MOCK_TOKEN_VAULT=true` and `GITHUB_DEV_TOKEN` in `backend/.env`.

---

## Sample intents (from repo root)

```bash
npm run demo:read      # GREEN  — read issues (auto-executed, Token Vault exchange)
npm run demo:label     # AMBER  — add labels (auto-executed)
npm run demo:comment   # AMBER  — comment on PR (auto-executed)
npm run demo:merge     # RED    — merge PR (requires dashboard approval + Auth0 step-up)
npm run demo:blocked   # BLOCKED — delete_repo hard-deny proof
```

Or run the LangChain agent (needs `OPENAI_API_KEY`):

```bash
npm run demo:agent
```

---

## Auth0 integration

### Token Vault (delegated exchange)

Implemented against Auth0's `**/oauth/token**` federated connection grant:

```
grant_type: urn:auth0:params:oauth:grant-type:token-exchange:federated-connection-access-token
subject_token: <user's Auth0 access token>
subject_token_type: urn:ietf:params:oauth:token-type:access_token
connection: github   (or google-oauth2 / slack)
```

Configure a **Custom API Client** in Auth0 with the Token Vault grant enabled and the connection name matching `AUTH0_GITHUB_CONNECTION`, `AUTH0_GOOGLE_CONNECTION`, or `AUTH0_SLACK_CONNECTION`.

### Step-up approval flow (PRD §7.3 / §14.3)

When an operator approves a RED intent from the dashboard:

1. Dashboard redirects to Auth0 Universal Login with `prompt=login` (forces re-auth, optionally + MFA).
2. Auth0 issues a fresh short-lived access token and returns to `/approve?intentId=...&stepped_up=true`.
3. The approve page detects `stepped_up=true` and automatically calls `POST /api/intents/:id/approve` with the fresh token as `Authorization: Bearer`.
4. The backend passes the fresh token to `TokenVault.exchangeTokenForAction` as `subject_token`.
5. Auth0 Token Vault exchanges it for a scoped provider token (e.g. GitHub `pull_requests:write`).
6. The Airlock executes exactly the one allowlisted call; the provider token is discarded immediately.

### CIBA async approval

For mobile/trusted-device approvals, `POST /api/intents/:id/approve/async` initiates an Auth0 CIBA request. The dashboard polls `GET /api/intents/:id/approve/async/status` until Auth0 returns the authorisation code, then the Airlock executes the intent.

---

## API surface (PRD §10)


| Method | Path                                    | Auth       | Description                            |
| ------ | --------------------------------------- | ---------- | -------------------------------------- |
| `POST` | `/api/intents`                          | Agent-Key  | Submit intent; returns 423 when sealed |
| `GET`  | `/api/intents`                          | Bearer JWT | List intents with `airlock_response`   |
| `POST` | `/api/intents/:id/approve`              | Bearer JWT | Human approve (step-up flow)           |
| `POST` | `/api/intents/:id/deny`                 | Bearer JWT | Human deny                             |
| `POST` | `/api/intents/:id/approve/async`        | Bearer JWT | Initiate CIBA                          |
| `GET`  | `/api/intents/:id/approve/async/status` | Bearer JWT | Poll CIBA status                       |
| `GET`  | `/api/audit/export.json`                | Bearer JWT | Download Trust Ledger JSON             |
| `PUT`  | `/api/permissions/overrides`            | Bearer JWT | Hardening-only risk override           |
| `GET`  | `/api/permissions/blueprint`            | —          | Current policy blueprint               |
| `GET`  | `/api/airlock/status`                   | —          | Sealed state                           |
| `POST` | `/api/airlock/seal`                     | Bearer JWT | Emergency seal                         |
| `POST` | `/api/airlock/unseal`                   | Bearer JWT | Unseal                                 |
| `GET`  | `/api/airlock/connectors`               | —          | Connected services status              |
| `PUT`  | `/api/airlock/connectors/:service`      | Bearer JWT | Mark service connected                 |


---

## Deployment (Render — backend + Supabase)

Render cannot reliably reach Supabase’s **direct** Postgres hostname (`db.<project>.supabase.co:5432`). If `DATABASE_URL` uses that host, Prisma fails at startup with **“Can’t reach database server”**.

1. In Supabase: **Project Settings → Database → Connection string**.
2. Choose the **pooler** connection (host like `aws-0-<region>.pooler.supabase.com`), not `db.<project>.supabase.co`.
3. For **Transaction pooling** (port **6543**), append query params Prisma expects:  
   `?pgbouncer=true&connection_limit=1`  
   (add `&sslmode=require` if needed).
4. Paste the full URI into Render as **`DATABASE_URL`**. It must be set for **both** the build and the runtime (Render exposes the same env to the build command by default).
5. The backend **`npm run build`** runs **`prisma migrate deploy`** first, which creates tables (`AirlockState`, `Intent`, etc.) on a fresh database. Push the repo with `backend/prisma/migrations/` included, then redeploy.

If you ever need to apply schema manually: `cd backend && npx prisma migrate deploy` (with `DATABASE_URL` set), or `npx prisma db push` for a throwaway dev DB only.

Details: [Supabase — Connecting with Prisma](https://supabase.com/docs/guides/database/connecting-to-postgres#connecting-with-prisma).

---

## Deployment (Vercel)

See `dashboard/vercel.json`. Set these in the Vercel project (Environment Variables); do **not** put dynamic hosts in `rewrites` — the dashboard calls the backend using **`NEXT_PUBLIC_AIRLOCK_URL`** (see `dashboard/src/lib/constants.ts`).

```
AUTH0_SECRET
AUTH0_BASE_URL
AUTH0_ISSUER_BASE_URL
AUTH0_CLIENT_ID
AUTH0_CLIENT_SECRET
AUTH0_AUDIENCE
NEXT_PUBLIC_AIRLOCK_URL   # e.g. https://openclaw-airlock.onrender.com (no trailing slash)
```

---

## Hackathon demo path

> GitHub read (GREEN) → label/comment (AMBER) → merge to protected branch  
> **(RED + dashboard step-up approve → Auth0 Token Vault exchange → execute → clear token)**

Socket.io real-time events at `/ws`: `INTENT_RECEIVED`, `TOKEN_REQUESTED`, `TOKEN_EXCHANGED`, `ACTION_EXECUTED`, `INTENT_DENIED`, `AIRLOCK_SEALED`.

---

## License

MIT