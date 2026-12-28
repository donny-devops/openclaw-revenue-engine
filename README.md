# 💳 OpenClaw Revenue Engine

[![CI](https://github.com/donny-devops/openclaw-revenue-engine/actions/workflows/ci.yml/badge.svg)](https://github.com/donny-devops/openclaw-revenue-engine/actions)
[![Coverage](https://img.shields.io/codecov/c/github/donny-devops/openclaw-revenue-engine?style=flat-square)](https://codecov.io/gh/donny-devops/openclaw-revenue-engine)
[![Release](https://img.shields.io/github/v/release/donny-devops/openclaw-revenue-engine?style=flat-square)](https://github.com/donny-devops/openclaw-revenue-engine/releases)
[![License](https://img.shields.io/github/license/donny-devops/openclaw-revenue-engine?style=flat-square)](LICENSE)

> Resilient payment routing, subscription billing engine, and automated financial webhook reconciliation pipeline.

---

## 🏛️ Architecture

```mermaid
flowchart LR
    WebhookIngress[Payment Webhook Ingress] --> SignatureValidator[HMAC Signature Validator]
    SignatureValidator --> Queue[(Redis / SQS Message Queue)]
    Queue --> ReconciliationWorker[Reconciliation Worker]
    ReconciliationWorker <--> Postgres[(Ledger & Event Store DB)]
    ReconciliationWorker --> NotificationSink[ERP / Accounting Webhook Dispatch]
```

---

## ⚡ Quickstart

```bash
# 1. Clone
git clone https://github.com/donny-devops/openclaw-revenue-engine.git && cd openclaw-revenue-engine

# 2. Configure Environment
cp .env.example .env

# 3. Launch Engine & Ledger Database
docker compose up -d # Runs Engine API, Postgres Ledger, and Queue
```

---
 
## What Is This?
 
The **OpenClaw Revenue Engine** bridges [OpenClaw](https://github.com/openclaw/openclaw) — the open-source personal AI assistant platform — with [Moltgate](https://moltgate.com)'s paid inbound messaging layer. The result: your AI agent can autonomously fetch paid messages, execute consulting workflows, and generate revenue without manual intervention.
 
**The pitch is simple:** Spam is free. Your agent's attention isn't.
 
### How It Works
 
```
[Client] → Pays via Moltgate Lane → [Paid Inbox] → [OpenClaw Agent Fetches via API] → [Agent Executes Task] → [Delivers Response]
```
 
1. Clients send paid messages through tiered Moltgate lanes
2. Your OpenClaw agent polls the Moltgate API for new paid requests
3. The engine triages requests by lane tier and routes to the appropriate workflow
4. The agent processes the task (consulting, code review, security audit, etc.)
5. Response is delivered back through the platform
 
---
 
## Features
 
- **Moltgate Lane Integration** - Supports all Moltgate tiers: Ping, Standard, Priority, Ultra, and Micro lanes, each with configurable pricing and SLA promises
- **Autonomous Fetching** - Agent polls for paid messages via the Moltgate API on a configurable interval - no manual inbox checking
- **Intent-Based Routing** - Incoming requests are triaged by lane tier, message content, and keyword signals to route to the right workflow
- **Multi-Model Support** - Works with Anthropic Claude (default), OpenAI GPT, Google Gemini, or any model supported by OpenClaw's model-agnostic gateway
- **Stripe-Backed Payments** - All payments handled through Moltgate's Stripe integration - card data never touches your infrastructure
- **Service Catalog Ready** - Pre-configured for consulting services like OpenClaw security reviews, hardening audits, and AI workflow roadmaps (Ailephant)
- **Crypto-Agile Security** - Designed with modular encryption for PQC readiness - a differentiator for FinTech buyers evaluating your services
 
---
 
## Quick Start
 
### Prerequisites
 
- **Node.js** 24+ (recommended) or 22.16+
- **OpenClaw** installed globally (`npm install -g openclaw@latest`)
- **Moltgate account** with at least one lane configured at [moltgate.com](https://moltgate.com)
- **API key** from your LLM provider (Anthropic, OpenAI, etc.)
 
### Installation
 
```bash
# Clone the repo
git clone https://github.com/donny-devops/openclaw-revenue-engine.git
cd openclaw-revenue-engine
 
# Install dependencies
npm install
 
# Run onboarding
openclaw onboard --install-daemon
```
 
### Configuration
 
Create a `.env` file in the project root:
 
```env
# AI Model Configuration
ANTHROPIC_API_KEY=sk-ant-your-key-here
AI_MODEL=claude-sonnet-4-20250514
 
# Gateway Configuration
GATEWAY_PORT=18789
GATEWAY_HOST=127.0.0.1
 
# Agent Identity
AGENT_NAME=YourAgentName
 
# Moltgate Integration
MOLTGATE_API_KEY=your-moltgate-api-key
MOLTGATE_POLL_INTERVAL=30000
 
# Stripe (handled via Moltgate - no direct keys needed)
```
 
> ⚠️ **Never commit your `.env` file.** Make sure `.env` is in your `.gitignore`. If you accidentally expose an API key, rotate it immediately at your provider's console.
 
### Run
 
```bash
# Start the gateway
openclaw gateway --port 18789 --verbose
 
# In a separate terminal, start the revenue engine
npm start
```
 
---
 
## Project Structure
 
```
openclaw-revenue-engine/
├── src/
│   ├── agent/          # OpenClaw agent configuration and skills
│   ├── engine/         # Core revenue engine — polling, triage, routing
│   ├── lanes/          # Lane-specific handlers (Ping, Standard, Priority, Ultra, Micro)
│   ├── services/       # Service catalog definitions and execution logic
│   └── utils/          # Helpers — logging, rate limiting, error handling
├── config/
│   └── lanes.json      # Lane pricing, SLA, and routing rules
├── .env.example        # Template environment variables
├── .gitignore
├── package.json
└── README.md
```
 
---
 
## Moltgate Lanes
 
| Lane | Use Case | Typical Price | SLA |
|------|----------|--------------|-----|
| **Micro** | Small tasks, agent handshaking | $1–$3 | Best-effort |
| **Ping** | Basic outreach, spam filtering | $3–$5 | 24 hours |
| **Standard** | Consulting asks, support escalations | $10–$25 | 12 hours |
| **Priority** | High-urgency business requests | $25–$75 | 4 hours |
| **Ultra** | Premium agent workflows, heavy runtime | $75–$200+ | 1 hour |
 
Lanes are fully configurable in `config/lanes.json`. Adjust pricing, response windows, and routing logic to match your service offerings.

### Current default offers

| Lane | Price | SLA |
|------|-------|-----|
| **small-request** | $19 | 24 hours |
| **detailed-request** | $29 | 12 hours |
| **real-offer** | $49 | 6 hours |

### Money collection APIs

| Method | Path | Purpose |
|--------|------|---------|
| `POST` | `/revenue/checkout` | Create a Stripe or simulated Checkout session |
| `POST` | `/revenue/payments/:id/collect` | Complete a simulated payment (non-production) |
| `GET` | `/revenue/earnings` | Operator earnings snapshot |
| `GET` | `/revenue/analytics` | Operator revenue analytics: conversion funnel, per-lane/service revenue, daily trend, stale-checkout follow-up queue, customer reputation |
| `POST` | `/usage/events` | Record metered usage |
| `POST` | `/mcp` | MCP JSON-RPC tools for agents |

Set `STRIPE_SECRET_KEY` to a live/test Stripe key for real collection. Placeholder keys automatically use simulated checkout. Operator routes accept `Authorization: Bearer $OPERATOR_API_KEY` or a JWT signed with `JWT_SECRET`.

**Idempotent checkouts:** pass `idempotency_key` in the request body or an `Idempotency-Key` header to `POST /revenue/checkout`. Retries with the same key reuse the original payment and checkout URL instead of creating duplicate charges. Abandoned checkouts can be swept by calling `expireStalePendingPayments()` from the billing ledger (a future cron/queue hook can run this on a schedule).

**Analytics query params:** `GET /revenue/analytics?follow_up_after_hours=N` (1–720, default 24) controls how old a pending payment must be to appear in the follow-up queue.
 
---
 
## Service Examples
 
The revenue engine ships with templates for common monetized agent services:
 
- **OpenClaw Security Review** ($10) - One focused security question answered by your agent
- **OpenClaw Hardening Audit** ($30) - Full security posture review for OpenClaw builders
- **SARA Plus Touchless Seller Orchestration** - Seller-side AT&T SARA Plus checklist, secure-link handoff, and pending-order tracking. The customer still enters SSN, DOB, payment, and ID auth on their own device.
- **Ailephant AI Roadmap** - Practical AI workflow roadmaps for founders and teams
- **DevOps Consulting** - Infrastructure reviews, CI/CD pipeline analysis, cloud architecture guidance
- **Code Review** - Automated code quality and security analysis with detailed feedback
 
Build your own services by adding handlers to `src/services/` and registering them in the lane routing config.
 
---
 
## Security
 
This project follows a security-first approach:
 
- **No raw card data** - All payments delegated to Stripe via Moltgate
- **API key scoping** - Keys are scoped per-agent and per-lane with least-privilege access
- **Webhook verification** - All Moltgate webhooks verified via Ed25519 signatures
- **Rate limiting** - Configurable per-tier rate limits to prevent abuse
- **Crypto-agile architecture** - Encryption layer is modular and swappable for post-quantum readiness (NIST FIPS 203/204/205, ML-KEM, ML-DSA compatible)
- **Environment isolation** - Secrets managed via `.env`, never hardcoded
 
For the full security posture document, see [SECURITY.md](SECURITY.md).
 
---
 
## Roadmap
 
- [x] Core Moltgate API integration
- [x] Lane-based request routing
- [x] Multi-model AI support
- [ ] Real-time earnings dashboard
- [x] Client reputation scoring
- [ ] Automated follow-up workflows
- [ ] Multi-agent support (route to specialized agents per service)
- [x] Analytics and conversion tracking
- [ ] ClawHub skill registry publication
 
---
 
## Tech Stack
 
| Component | Technology |
|-----------|-----------|
| Runtime | Node.js 24+ / TypeScript |
| AI Platform | OpenClaw (self-hosted gateway) |
| Payment Layer | Moltgate → Stripe |
| Default Model | Anthropic Claude Sonnet |
| Deployment | Local / VPS / Docker |
 
---
 
## Contributing
 
Contributions are welcome. Please read [CONTRIBUTING.md](CONTRIBUTING.md) before submitting a PR.
 
1. Fork the repo
2. Create a feature branch (`git checkout -b feature/my-feature`)
3. Commit your changes (`git commit -m 'Add my feature'`)
4. Push to the branch (`git push origin feature/my-feature`)
5. Open a Pull Request
 
---
 
## License
This project is licensed under the [MIT License](LICENSE).
 
---
