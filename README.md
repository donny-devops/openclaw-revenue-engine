# 💳 OpenClaw Revenue Engine

[![CI](https://github.com/donny-devops/openclaw-revenue-engine/actions/workflows/ci.yml/badge.svg)](https://github.com/donny-devops/openclaw-revenue-engine/actions)
[![Coverage](https://img.shields.io/codecov/c/github/donny-devops/openclaw-revenue-engine?style=flat-square)](https://codecov.io/gh/donny-devops/openclaw-revenue-engine)
[![Release](https://img.shields.io/github/v/release/donny-devops/openclaw-revenue-engine?style=flat-square)](https://github.com/donny-devops/openclaw-revenue-engine/releases)
[![License](https://img.shields.io/github/license/donny-devops/openclaw-revenue-engine?style=flat-square)](LICENSE)

## Intent

Express HTTP API that classifies paid inbound work, creates Stripe (or simulated) Checkout sessions, meters usage, exposes MCP tools, and tracks seller-side SARA Plus orders. A separate Python poller can pull a Moltgate inbox and POST into `/revenue/classify`.

This checkout is **not** a Grafana stack, **not** an SQS/Redis worker, and **not** an OpenClaw gateway on `:18789`. There is **no** `docker-compose.yml`. Payments, usage events, Stripe event ids, Clerk event ids, and SARA Plus orders live in **in-memory maps** and vanish on process restart. `pg` and `ioredis` are unused under `src/`.

---

## Architecture

```mermaid
flowchart LR
  Client[Client / curl] --> Express["Express :3000<br/>src/index.ts + src/server.ts"]
  Poll["poll.yml / python main.py<br/>--once --direct-api --poll-only"] -->|"POST /revenue/classify"| Express
  Express --> Ledger[("In-memory maps<br/>payments · usage · SARA orders")]
  Express --> StripeWH["POST /webhooks/stripe<br/>express.raw"]
  Express --> GitHubWH["POST /webhooks/github<br/>express.raw"]
  Express --> ClerkWH["POST /webhooks/clerk<br/>express.raw"]
  Express --> MCP["GET /mcp/tools<br/>POST /mcp JSON-RPC"]
  StripeWH --> Ledger
```

- Listen port is `PORT`, default **3000** (`src/server.ts`). The value must be an integer **1–65535** or the process exits 1. `SIGTERM`/`SIGINT` close the HTTP server (10s force-exit). Dockerfile is `node:26-alpine`, `EXPOSE 3000`, healthcheck `GET /health`.
- Webhook routes are mounted with `express.raw` **before** `express.json()`.
- `revenueRouter.use('/sara-plus', saraPlusRouter)` is registered **before** operator auth. SARA Plus paths still exist even though `GET /` does not list them.
- Invalid JSON bodies from the seven Zod parsers return **400** with `details` from `z.flattenError()` (`{ formErrors, fieldErrors }`).

---

## Quickstart

Full CI uses **Node 22.x**. Import-time `requireEnv` in the Stripe and GitHub webhook modules needs non-empty `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, and `GITHUB_WEBHOOK_SECRET` or the process throws on boot.

```bash
git clone https://github.com/donny-devops/openclaw-revenue-engine.git
cd openclaw-revenue-engine
cp .env.example .env
# Set at least STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET, GITHUB_WEBHOOK_SECRET.
# Placeholder / sk_test_ keys are fine outside production (simulated checkout).

npm ci
npm run dev
```

```bash
curl -s http://localhost:3000/health
# {"status":"ok","timestamp":"..."}

curl -s http://localhost:3000/
# Index lists /health, /revenue/summary, /revenue/lanes, /revenue/services,
# /revenue/agents, /revenue/checkout, /revenue/earnings, /usage/summary,
# /mcp, /revenue/openclaw. It does NOT list SARA Plus paths.
```

Do **not** run `docker compose up`. That file is not in this repository.

---

## Public HTTP API

Base URL: `http://localhost:3000`. JSON body limit is 1mb. Global limiter is **100 req / 60s**; webhook limiter is **30 req / 60s** (`express-rate-limit` in `src/index.ts`). `.env.example` `RATE_LIMIT_*` values are unused.

Operator auth (`src/middleware/auth.ts`): `Authorization: Bearer $OPERATOR_API_KEY` or a JWT signed with `JWT_SECRET`. If **both** are unset: non-production allows the request; production returns **503**.

| Method | Path | Auth | Notes |
|--------|------|------|--------|
| `GET` | `/` | public | Index. Does **not** list SARA Plus paths. |
| `GET` | `/health` | public | `{ status, timestamp }` |
| `GET` | `/revenue/summary` | public | Catalog summary + live earnings snapshot |
| `GET` | `/revenue/lanes` | public | Enabled lanes from `config/lanes.json` |
| `GET` | `/revenue/services` | public | Enabled services from `config/services.json` |
| `GET` | `/revenue/agents` | public | Enabled agents from `config/agentic-ai.json` |
| `GET` | `/revenue/openclaw` | public | `config/openclaw.json` |
| `POST` | `/revenue/classify` | public | Classify a paid request into lane + service |
| `POST` | `/revenue/checkout` | public | Stripe or simulated Checkout; `customer_email` required |
| `GET` | `/revenue/sara-plus/workflow` | public | Seller-side checklist (not on `GET /`) |
| `POST` | `/revenue/sara-plus/handoff-draft` | public | Draft SMS/email copy without collecting secrets |
| `POST` | `/revenue/sara-plus/review-action` | operator | Allowed seller work vs blocked PII/bypass |
| `GET` | `/revenue/sara-plus/orders` | operator | List orders; `?reminders=true&stale_minutes=` (`stale_minutes` 1–10080) |
| `POST` | `/revenue/sara-plus/orders` | operator | Create tracked seller order. `order_ref` is `^[A-Za-z0-9_-]{1,64}$`; notes ≤ 4000; short fields ≤ 120 |
| `GET` | `/revenue/sara-plus/orders/:id` | operator | Fetch one order. Id must match `^[A-Za-z0-9_-]{1,128}$` |
| `PATCH` | `/revenue/sara-plus/orders/:id` | operator | Update order. Same id / field bounds as create |
| `GET` | `/revenue/earnings` | operator | Collected / pending snapshot |
| `GET` | `/revenue/payments` | operator | In-memory payment list |
| `GET` | `/revenue/payments/:id` | operator | One payment. Id must match `^[A-Za-z0-9_-]{1,128}$` or **400** |
| `POST` | `/revenue/payments/:id/collect` | operator | Simulated collect; registered **only** when `NODE_ENV !== 'production'`. Same payment-id token rule |
| `POST` | `/usage/events` | operator | Idempotent usage event. `tenant_id` `^[A-Za-z0-9_-]{1,64}$`; `quantity` finite ≥ 0 ≤ 1e9; `unit` ≤ 32; `idempotency_key` ≤ 128 |
| `GET` | `/usage/summary` | operator | Optional `?tenant_id=` (same tenant token, else **400**) |
| `GET` | `/mcp/tools` | public | Tool catalog |
| `POST` | `/mcp` | operator | MCP JSON-RPC (`tools/list`, `initialize`, `tools/call`). `method` must match `^[A-Za-z][A-Za-z0-9_./-]{0,63}$`; `id` is a safe integer or a 1–128 char string |
| `POST` | `/webhooks/stripe` | Stripe signature | Raw body; import-time Stripe env. Error logs run through `redactSecrets` |
| `POST` | `/webhooks/github` | `X-Hub-Signature-256` | Raw body; import-time `GITHUB_WEBHOOK_SECRET` |
| `POST` | `/webhooks/clerk` | Svix or `x-service-signature` | Raw body; request-time Clerk/internal secrets. Svix `svix-timestamp` must be within **5 minutes** or verification fails (replay). Log fields strip CR/LF |

### Curl examples

```bash
# Classify
curl -s http://localhost:3000/revenue/classify \
  -H 'Content-Type: application/json' \
  -d '{"title":"Repository triage","body":"Please review my GitHub portfolio repository and README."}'

# Checkout (simulated outside production with placeholder keys)
curl -s -X POST http://localhost:3000/revenue/checkout \
  -H 'Content-Type: application/json' \
  -d '{"title":"Repository triage","body":"Please review my GitHub portfolio repository and README.","customer_email":"buyer@example.com"}'

# Simulated collect — omitted entirely when NODE_ENV=production
curl -s -X POST http://localhost:3000/revenue/payments/pay_REPLACE_ME/collect \
  -H "Authorization: Bearer $OPERATOR_API_KEY"

# Earnings
curl -s http://localhost:3000/revenue/earnings \
  -H "Authorization: Bearer $OPERATOR_API_KEY"

# Usage event
curl -s -X POST http://localhost:3000/usage/events \
  -H "Authorization: Bearer $OPERATOR_API_KEY" \
  -H 'Content-Type: application/json' \
  -d '{"tenant_id":"demo","metric_type":"api_call","quantity":1,"idempotency_key":"demo-1"}'

# MCP tool list + JSON-RPC
curl -s http://localhost:3000/mcp/tools
curl -s -X POST http://localhost:3000/mcp \
  -H "Authorization: Bearer $OPERATOR_API_KEY" \
  -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

---

## Catalog (what actually binds)

Loaded at runtime from JSON via `src/revenue/config.ts`. **`config/lanes.yaml` is not loaded** by Express or the poll runner.

| Lane slug | Price | SLA |
|-----------|------:|-----|
| `small-request` | $19 | 24 hours |
| `detailed-request` | $29 | 12 hours |
| `real-offer` | $49 | 6 hours |

Enabled services in `config/services.json`: `repo-triage`, `actions-debug`, `devsecops-hardening`, `openclaw-setup`, `ai-roadmap`, **`sara-plus-touchless`**.

---

## SARA Plus

Seller-side only. The agent may run the seller checklist, send the official secure-link handoff, and track pending orders. The customer still enters SSN, DOB, payment, and ID auth on their own device.

Compliance (`src/saraPlus/compliance.ts`) **403s** PII collection language and ID-auth / location bypass. Order notes and display names go through the same gate. Order ids are `^[A-Za-z0-9_-]{1,128}$`; `order_ref` is `^[A-Za-z0-9_-]{1,64}$`; notes ≤ 4000 chars; reminder `stale_minutes` is 1–10080.

```bash
curl -s http://localhost:3000/revenue/sara-plus/workflow

curl -s -X POST http://localhost:3000/revenue/sara-plus/review-action \
  -H "Authorization: Bearer $OPERATOR_API_KEY" \
  -H 'Content-Type: application/json' \
  -d '{"text":"collect the customer SSN"}'
# expected: allowed=false / 403 on order writes that include that language

curl -s -X POST http://localhost:3000/revenue/sara-plus/handoff-draft \
  -H 'Content-Type: application/json' \
  -d '{"channel":"sms","customer_first_name":"Alex","seller_name":"Jordan"}'
```

Skill: `skills/sara-plus-touchless/SKILL.md`.

---

## MCP tools

Defined in `src/mcp/server.ts`. HTTP: `GET /mcp/tools`, `POST /mcp`. Stdio: `npm run mcp`. `POST /mcp` rejects methods that are not a safe token (`^[A-Za-z][A-Za-z0-9_./-]{0,63}$`) and ids that are not a safe integer or a 1–128 character string.

| Tool | Purpose |
|------|---------|
| `list_lanes` | Enabled paid lanes and prices |
| `list_services` | Enabled monetized services |
| `list_agents` | Orchestrator and subagents |
| `classify_paid_request` | Lane + service + agent plan |
| `create_checkout` | Stripe or simulated Checkout |
| `get_earnings` | Ledger snapshot |
| `list_payments` | Payment records |
| `sara_plus_workflow` | Seller checklist and limits |
| `sara_plus_review_action` | Allowed vs blocked action |
| `sara_plus_orders` | `list` / `create` / `update` / `reminders` |
| `sara_plus_draft_handoff` | Secure-link companion copy |

---

## Poll runner

`.github/workflows/poll.yml` runs every **15 minutes** (`cron: "*/15 * * * *"`; a 5-minute cadence was retired as too chatty):

```bash
python main.py --once --direct-api --poll-only
```

Optional `--lane` / `--dry-run`. It talks to the Moltgate inbox over HTTPS and, when `REVENUE_ENGINE_URL` is set, POSTs each message to `{REVENUE_ENGINE_URL}/revenue/classify`. It does **not** load `config/lanes.yaml` or `lanes.quick_question.handle`.

Local dry run:

```bash
pip install -r requirements.txt
python main.py --once --direct-api --poll-only --dry-run
```

---

## Webhooks

Mounted in `src/index.ts` with `express.raw({ type: 'application/json', limit: '1mb' })` **before** `express.json()`. Sending JSON-parsed bodies will break Stripe/GitHub HMAC verification.

| Path | Module | Boot / verify |
|------|--------|----------------|
| `POST /webhooks/stripe` | `src/webhooks/stripe.webhook.ts` | `requireEnv('STRIPE_SECRET_KEY')` + `requireEnv('STRIPE_WEBHOOK_SECRET')` at import |
| `POST /webhooks/github` | `src/webhooks/github.webhook.ts` | `requireEnv('GITHUB_WEBHOOK_SECRET')` at import |
| `POST /webhooks/clerk` | `src/webhooks/clerk.webhook.ts` | `CLERK_WEBHOOK_SIGNING_SECRET` and/or `INTERNAL_SERVICE_SECRET` at request time; unset → 500. Svix timestamps outside a 5-minute window fail verification |

---

## Config that actually binds

| Source | Used by |
|--------|---------|
| `PORT` (default 3000, integer 1–65535), `LOG_LEVEL`, `NODE_ENV` | HTTP server |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `GITHUB_WEBHOOK_SECRET` | Import-time boot |
| `STRIPE_MODE`, `STRIPE_SUCCESS_URL`, `STRIPE_CANCEL_URL`, `PUBLIC_BASE_URL` | Checkout |
| `OPERATOR_API_KEY`, `JWT_SECRET` | Operator routes |
| `CLERK_WEBHOOK_SIGNING_SECRET`, `INTERNAL_SERVICE_SECRET` | Clerk webhook |
| `CORS_ORIGIN`, `CORS_CREDENTIALS` | CORS |
| `MOLTGATE_API_KEY`, `MOLTGATE_BASE_URL`, `MOLTGATE_PROFILE_HANDLE`, `REVENUE_ENGINE_URL` | Python poller only |
| `config/lanes.json`, `config/services.json`, `config/openclaw.json`, `config/agentic-ai.json` | Catalog / agents |

**Not used by `src/`:** `DATABASE_URL` / `DB_*`, `REDIS_URL`, `RATE_LIMIT_WINDOW_MS`, `RATE_LIMIT_MAX_REQUESTS`, Grafana, SQS, OpenClaw gateway port 18789, `config/lanes.yaml`.

---

## Constraints and pitfalls

- **H3 — production Stripe fail-closed.** `src/billing/stripeClient.ts` throws at import if `NODE_ENV=production` and `STRIPE_SECRET_KEY` is not `sk_live_` / `rk_live_`. Simulated checkout is forbidden in production.
- **H4 — operator auth.** Router-level `requireOperatorAuth` after the public revenue routes. Both secrets unset → allow in non-prod, **503** in production.
- **Listen port.** `PORT` must be an integer 1–65535 (`src/server.ts`); invalid values exit 1. Shutdown on `SIGTERM`/`SIGINT` with a 10s force.
- **Safe tokens.** Payment ids and SARA Plus order ids are `^[A-Za-z0-9_-]{1,128}$`. Usage `tenant_id` and SARA `order_ref` are `^[A-Za-z0-9_-]{1,64}$`. MCP methods are `^[A-Za-z][A-Za-z0-9_./-]{0,63}$`.
- **Usage quantities.** `quantity` must be a finite number, ≥ 0, ≤ 1_000_000_000.
- **Clerk replay.** Svix timestamps older or newer than 5 minutes fail verification even if the HMAC matches. Dedupe of `svix-id` is still an in-memory set (max 10_000).
- **Log sanitization.** Clerk/merchant log interpolations strip CR/LF. Stripe and Clerk error logs run through `redactSecrets`.
- **Zod 4.** Route parsers use `z.flattenError()` (not deprecated `ZodError.flatten()`).
- **In-memory ledger.** Restarts drop payments, usage, Stripe/Clerk dedupe sets, and SARA Plus orders. This is not Postgres.
- **No docker compose.** A multi-stage `Dockerfile` exists; compose/Postgres/Redis from older docs do not.
- **Collect route is non-production only.** `POST /revenue/payments/:id/collect` is not registered when `NODE_ENV=production`.
- **Rate limits are hardcoded.** Live limiter is 100/60s and webhook 30/60s, not `RATE_LIMIT_*`.
- **Full CI** (`.github/workflows/ci.yml`) runs Node **22.x**.
- **Poll runner** is every **15 minutes**, not 5.
- **TruffleHog** (`.github/workflows/trufflehog.yml`) uses `extra_args: --results=verified` only. The action already injects `--fail`; repeating `--fail` makes TruffleHog exit with `flag 'fail' cannot be repeated`. Verified secrets fail the job; rotate the credential and do not allowlist a live secret.
- **GET `/` omits SARA Plus** even though `/revenue/sara-plus/*` is mounted.

---

## Project structure

```
openclaw-revenue-engine/
├── src/
│   ├── index.ts              # Express app, webhooks, routers, / and /health
│   ├── server.ts             # listen(PORT default 3000; validate 1–65535)
│   ├── routes/               # revenue, saraPlus, usage, mcp
│   ├── billing/              # checkout, in-memory ledger, stripeClient, usageMeter
│   ├── mcp/                  # JSON-RPC tools + stdio entry
│   ├── saraPlus/             # seller workflow, compliance, in-memory orders
│   ├── webhooks/             # stripe, github, clerk (raw body)
│   ├── revenue/              # JSON catalog loaders
│   ├── agents/               # orchestrator from config/agentic-ai.json
│   └── middleware/auth.ts    # operator Bearer / JWT
├── config/                   # lanes.json, services.json, openclaw.json, agentic-ai.json
├── services/                 # deliverable markdown templates
├── skills/sara-plus-touchless/
├── main.py                   # Moltgate poll → /revenue/classify
├── Dockerfile                # node:26-alpine, EXPOSE 3000, HEALTHCHECK /health
├── .github/workflows/ci.yml
├── .github/workflows/poll.yml
└── .github/workflows/trufflehog.yml
```

There is no `src/engine/` tree and no `docker-compose.yml`.

---

## License

This project is licensed under the [MIT License](LICENSE).
