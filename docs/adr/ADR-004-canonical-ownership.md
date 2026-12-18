# ADR-004: Canonical Ownership Boundaries (APEX, TRINITY, NEXUS, Hermes, SENTINEL, FINANCE)

- **Status:** Accepted
- **Date:** 2026-12-18
- **Decision Makers:** Principal Software Architect (Directive Sections 9, 19, 20, 21)

## Context

Section 9 forbids overlapping ownership or competing orchestration, memory, or financial systems.

## Decision

Enforce strict single-owner boundaries across all modules:

| Component | Canonical Ownership |
| :--- | :--- |
| **APEX OMNI** | Executive intelligence, owner objectives, strategic decisions, mission prioritization |
| **TRINITY** | Personal assistance and operational coordination (strictly isolated from client/commercial workspaces) |
| **NEXUS** | Durable mission orchestration, execution state, task dependencies, leases, heartbeats, recovery |
| **Hermes** | Intelligent reasoning sessions, tools, skills, specialist execution, and governed outbound dispatch |
| **SENTINEL** | Independent quality, security, and evidence verification (separate from production) |
| **FINANCE** | Budget reservations, provider costs, revenue reconciliation, profitability (cannot authorize transfers/top-ups) |
| **Supabase** | Authoritative internal operational state, Auth, private object storage |
| **GHL** | Supported commercial records and native commercial operations (single sub-account) |
| **Payment Processor** | Authoritative payment and settlement status |
| **n8n** | Approved external integration workflows |
| **TRI** | Private native owner interface (Kotlin + Jetpack Compose) |

All privileged tool calls must traverse the deterministic **Tool Gateway** (`apps/api/src/modules/tools/tool-gateway.ts`), which enforces schema validation, permissions, business scope, cost policy, and approvals independent of any AI model.
