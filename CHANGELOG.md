# Changelog

All notable changes to **openclaw-revenue-engine** are documented here.

Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).
Versioning follows [Semantic Versioning](https://semver.org/).

---

## [Unreleased]

### Added
- SARA Plus touchless seller-side skill, service, compliance gate, order tracker, and MCP/HTTP tools. Agent work stays on non-sensitive seller steps; customer SSN/DOB/payment/ID auth stay on the official secure link.
- Stripe Checkout money collection for paid lanes (`POST /revenue/checkout`) with a payment ledger, earnings snapshot, and local simulated collection for test/dev
- Usage metering API (`POST /usage/events`, `GET /usage/summary`) with idempotent event recording
- Operator auth middleware (API key or JWT) for earnings, payments, usage, and MCP mutating calls
- HTTP + stdio MCP server exposing classify, checkout, earnings, lane, service, and agent tools
- Agent/subagent assignment from `config/agentic-ai.json` during paid-request classification
- OpenSSF Scorecard workflow, Trivy secret scanning, CodeQL Python analysis, and Gitleaks allowlists for documented placeholders
- Poll runner classification handoff to the revenue engine via `REVENUE_ENGINE_URL`
- Secrets-gated Railway deploy workflow and `railway.json` Dockerfile healthcheck config

### Changed
- Rewrote README (and aligned CONTRIBUTING) with this checkout: Express API on `PORT` default 3000 (integer 1–65535), SARA Plus seller-side routes, MCP tool list, poll runner (`python main.py --once --direct-api --poll-only` every **15 minutes**), webhook `express.raw` mounting, and Zod 4 `z.flattenError()` 400 bodies. Removed Grafana / SQS / OpenClaw gateway `:18789` / `src/engine` / `docker compose` claims.
- Documented runtime constraints that already exist in code: in-memory payment/usage/SARA maps, no `docker-compose.yml`, unused `pg`/`ioredis` and unused `.env.example` `RATE_LIMIT_*` (live limiter is `express-rate-limit` 100/60s and webhook 30/60s in `src/index.ts`).
- Poll workflow cadence is every 15 minutes (`cron: "*/15 * * * *"` in `.github/workflows/poll.yml`); a 5-minute schedule was retired as too chatty.
- Corrected TruffleHog docs: `extra_args` is `--results=verified` only; the action injects `--fail`. Repeating `--fail` makes TruffleHog exit with `flag 'fail' cannot be repeated`.
- Switched CodeQL from GitHub Default Setup to Advanced Setup (workflow-driven) to eliminate `"analyses from advanced configurations cannot be processed"` errors

### Fixed
- Replaced broken Full CI workflow (invalid nested YAML, Rust jobs on a Node repo, missing `test:api`/`test:contract` scripts, unconditional Railway deploys)
- Made `npm run clean` work on Windows
- Stripe and GitHub webhook handlers now persist collection state instead of only logging
- `fix: add rate-limiter-flexible, ioredis, morgan to package.json` — removed stale `express-rate-limit` dep that was incompatible with the chosen limiter implementation
- `fix: correct env var name RATE_LIMIT_MAX_REQUESTS → RATE_LIMIT_MAX` in `.env.example` to match what the code actually reads
- `fix: scope codeql.yml to javascript-typescript only` — removed invalid `python` matrix entry on a TypeScript-only repo
- `fix: replace duplicate CodeQL in codescan.yml with Trivy filesystem scan` — resolves conflict between advanced config and GitHub default setup
- `fix: replace npm ci with npm install in eslint.yml` — removes lock-file dependency that caused `Cache restore failed` errors

### Security
- Production Stripe fail-closed (**H3**): `src/billing/stripeClient.ts` throws at import unless `STRIPE_SECRET_KEY` is `sk_live_` / `rk_live_` when `NODE_ENV=production`. Simulated checkout is forbidden in production.
- Router-level operator auth (**H4**): Bearer `OPERATOR_API_KEY` or JWT `JWT_SECRET`; both unset allows non-production and returns 503 in production.
- Listen `PORT` must be an integer 1–65535 or the process exits 1; `SIGTERM`/`SIGINT` close the HTTP server (10s force).
- Payment ids and SARA Plus order ids rejected unless `^[A-Za-z0-9_-]{1,128}$`. Usage `tenant_id` and SARA `order_ref` are `^[A-Za-z0-9_-]{1,64}$`. Usage `quantity` is finite, ≥ 0, ≤ 1e9. SARA notes ≤ 4000; reminder `stale_minutes` 1–10080.
- MCP JSON-RPC `method` must match `^[A-Za-z][A-Za-z0-9_./-]{0,63}$`; `id` is a safe integer or a 1–128 character string.
- Clerk Svix timestamps outside a 5-minute window fail verification (replay), even if HMAC would match.
- Log sanitization: Clerk/merchant interpolations strip CR/LF; Stripe/Clerk error logs run through `redactSecrets`.
- Route parsers use zod 4 `z.flattenError()` for `{ formErrors, fieldErrors }` 400 bodies.
- TruffleHog OSS workflow fails the job on verified secrets (`extra_args: --results=verified` in `.github/workflows/trufflehog.yml`; the action injects `--fail`). Repeating `--fail` makes TruffleHog exit with `flag 'fail' cannot be repeated`. Policy: rotate the credential; do not allowlist a real secret.
- Secret redaction for Stripe/GitHub tokens in webhook error logs
- Timing-safe operator API key comparison
- Trust-proxy enabled for accurate rate limiting behind Railway/CDN
- Added Trivy filesystem scan (`CRITICAL`, `HIGH`) uploading SARIF results to GitHub Security tab

---

## [0.1.0] — 2026-04-01

### Added
- Initial project scaffold: `package.json`, `tsconfig.json`, `.eslintrc.json`, `.editorconfig`
- `SECURITY.md` — responsible disclosure policy
- `LICENSE` — MIT
- `.env.example` — documented environment variable reference
- `.gitignore` — Node.js + environment file exclusions
- Multi-stage `Dockerfile` with non-root user, health check, and minimal final image
- `docker-compose.yml` — app + PostgreSQL + Redis services with named volumes
- `.github/workflows/ci.yml` — initial CI (checkout + `ls`)
- `.github/workflows/codeql.yml` — CodeQL static analysis
- `.github/workflows/codescan.yml` — code scanning workflow
- `.github/workflows/eslint.yml` — ESLint linting
- `.github/workflows/dependency-review.yml` — PR-level supply chain review
- `.github/workflows/python.yml` — Python CI (pytest)
- `.github/workflows/node.js.yml` — Node.js CI
- Stripe webhook handler (`src/webhooks/stripe.ts`)
- GitHub webhook handler (`src/webhooks/github.ts`)
- Repository topics: `stripe`, `billing`, `metering`, `saas`, `typescript`, `nodejs`, `devops`

---

[Unreleased]: https://github.com/donny-devops/openclaw-revenue-engine/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/donny-devops/openclaw-revenue-engine/releases/tag/v0.1.0
