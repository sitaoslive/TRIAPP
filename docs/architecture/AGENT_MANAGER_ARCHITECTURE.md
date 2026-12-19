# Universal AI Agent Manager & OmniRoute Architecture (Part 05)

## 1. Canonical Responsibility Boundaries
- **Universal AI Agent Manager (`apps/api/src/modules/agent-manager/`):** Single routing, model registry, prompt registry, knowledge pack, workspace-isolated cache, request coalescing, circuit breaker, subscription entitlement & telemetry engine.
- **OmniRoute (`deploy/omniroute/docker-compose.yml`):** Authorized multi-provider inference gateway on isolated Linux VPS (loopback-only + Cloudflare Tunnel `ai.trinityai.studio`), pinned version, non-root, zero exposed internal DB.
- **Claude Sonnet via Neokens:** Default strategic brain for executive planning, creative direction, and complex architecture (never wasted on routine extraction/formatting).
- **Free Models via OmniRoute:** Verified zero-marginal-cost routes (`trinity-free-fast`, `trinity-free-coding`, `trinity-free-reasoning`) — never silently escalate to paid models and never receive `confidential` or `highly_restricted` data.
- **ChatGPT Subscription-First Image Policy:** Uses official subscription eligibility when available, owner-assisted workflow (`waiting_for_owner`) when programmatic subscription is unavailable, and authorized Neokens/OpenAI API fallback — **never `fal.ai`**.

## 2. Operating Modes (Section 88)
`FREE_ONLY` | `ECONOMY` | `BALANCED` | `PREMIUM` | `SUBSCRIPTION_PREFERRED` | `EMERGENCY`

## 3. n8n Automation Catalog (`AI-MGR-01`..`AI-MGR-15`)
- `AI-MGR-01`..`AI-MGR-04`: Provider health monitoring, model catalog refresh, free quota sync & credit reconciliation.
- `AI-MGR-05`..`AI-MGR-09`: Budget threshold & outage alerts, agent evaluation dispatch, daily cost & cache reports.
- `AI-MGR-10`..`AI-MGR-15`: Model benchmarks, credential expiry alerts, OmniRoute backup verification, config sync, executive briefing & creative result ingestion.
