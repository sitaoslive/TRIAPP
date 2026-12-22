# TRIAPP contract coverage

Generated from the TRIAPP repository at 8856a58 2026-12-22 (docs/contracts/route-manifest.json). The app calls 110 of the server's 326 routes. The contract names routes and their policy; reply formats are handler-defined, so each route below needs its reply read from the handler before a screen can show it.

## By server module

| Module | Routes | Read-only | Used by the app |
|---|---|---|---|
| revenue | 46 | 13 | 13 |
| acquisition | 27 | 9 | 9 |
| skill-factory | 21 | 4 | 4 |
| quant | 20 | 10 | 13 |
| wealth | 19 | 7 | 8 |
| agent-manager | 16 | 4 | 2 |
| cinema | 12 | 0 | 0 |
| intelligence | 10 | 2 | 1 |
| hermes | 8 | 2 | 2 |
| integrity | 8 | 4 | 4 |
| showroom | 8 | 1 | 1 |
| ventures | 8 | 7 | 7 |
| commerce | 7 | 1 | 1 |
| memory | 7 | 3 | 5 |
| apex | 6 | 2 | 2 |
| learning | 6 | 2 | 2 |
| observability | 5 | 4 | 0 |
| voice | 5 | 0 | 5 |
| auth | 4 | 1 | 4 |
| growth | 4 | 3 | 3 |
| nexus | 4 | 1 | 1 |
| platform | 4 | 2 | 0 |
| agentic-commerce | 3 | 1 | 1 |
| agents | 3 | 2 | 2 |
| approvals | 3 | 1 | 2 |
| assets | 3 | 1 | 0 |
| customers | 3 | 1 | 0 |
| devices | 3 | 1 | 2 |
| funnels | 3 | 1 | 0 |
| ghl | 3 | 1 | 1 |
| inbox | 3 | 1 | 1 |
| model-gateway | 3 | 2 | 1 |
| protocol | 3 | 1 | 0 |
| financial | 2 | 0 | 0 |
| flags | 2 | 1 | 0 |
| mcp | 2 | 1 | 0 |
| missions | 2 | 0 | 0 |
| sentinel | 2 | 1 | 1 |
| skills | 2 | 0 | 0 |
| webhooks | 2 | 0 | 0 |
| workspaces | 2 | 1 | 2 |
| youtube | 2 | 1 | 1 |
| attribution | 1 | 0 | 0 |
| audit-logs | 1 | 1 | 1 |
| budgets | 1 | 0 | 0 |
| capabilities | 1 | 1 | 0 |
| computer-control | 1 | 0 | 0 |
| controls | 1 | 0 | 1 |
| delegations | 1 | 0 | 0 |
| events | 1 | 1 | 1 |
| integrations | 1 | 1 | 1 |
| jarvis | 1 | 0 | 1 |
| knowledge | 1 | 0 | 0 |
| proactive | 1 | 0 | 0 |
| projects | 1 | 0 | 0 |
| render | 1 | 1 | 0 |
| revenue-quant | 1 | 0 | 0 |
| schedules | 1 | 1 | 1 |
| search | 1 | 0 | 1 |
| software-factory | 1 | 0 | 0 |
| teams | 1 | 1 | 1 |
| workflows | 1 | 1 | 1 |

## Read-only routes the app does not show yet (21)

These change nothing on the server. Those that need an id the app cannot obtain are listed under BT-18.

- `GET /v1/agent-manager/models`
- `GET /v1/agent-manager/slash-commands`
- `GET /v1/assets`
- `GET /v1/capabilities`
- `GET /v1/customers/360`
- `GET /v1/flags/check`
- `GET /v1/funnels/bottleneck`
- `GET /v1/intelligence/source-of-truth`
- `GET /v1/mcp/servers`
- `GET /v1/memory/export`
- `GET /v1/model-gateway/qwen4`
- `GET /v1/observability/dr-status`
- `GET /v1/observability/incidents/correlate`
- `GET /v1/observability/traces`
- `GET /v1/observability/traces/analyze`
- `GET /v1/platform/compute-benchmarks`
- `GET /v1/platform/oss-evaluations`
- `GET /v1/protocol/capabilities`
- `GET /v1/render/readiness`
- `GET /v1/skill-factory/dependencies/impact`
- `GET /v1/skill-factory/packages/export`

## By department

The Departments screen (`expo/app/departments.tsx`, from `expo/lib/tri/departments.ts`) groups the same routes by the owner's departments and shows, for each, the readable server routes the app shows and the ones it does not yet. Marketing campaigns, creative brands and YouTube Shorts have no read route on the server (BT-17).

| Department | Server routes | Readable | Shown | State | Readable, not shown |
|---|---|---|---|---|---|
| YouTube and Shorts | 2 | 1 | 1 | complete | none |
| Branding and creative | 15 | 1 | 1 | complete | none |
| Marketing and growth | 38 | 14 | 12 | partial | `/v1/customers/360`, `/v1/funnels/bottleneck` |
| CRM (GoHighLevel) | 4 | 1 | 1 | complete | none |
| Publishing (KDP) | 13 | 2 | 2 | complete | none |
| Finance | 24 | 10 | 10 | complete | none |
| Sales and commerce | 45 | 11 | 11 | complete | none |
| Ventures | 8 | 7 | 7 | complete | none |
| Trading (paper only) | 20 | 10 | 10 | complete | none |
| Skills and automation | 25 | 6 | 4 | partial | `/v1/skill-factory/dependencies/impact`, `/v1/skill-factory/packages/export` |
| Operations and missions | 15 | 3 | 3 | complete | none |
| Security and control | 15 | 7 | 7 | complete | none |
