# TRINITY REBIRTH — Auto-Generated Architecture Map

> Generated from live source code by `scripts/integrity-engine.mjs` at commit `6785ca9`.

- **Discovered Source Nodes:** 306
- **Discovered Import Edges:** 957
- **Circular Dependencies:** 0
- **Architecture Fitness Violations:** 0
- **HTTP Endpoints:** 460
- **Database Tables (triapp):** 128
- **Registered UI Actions:** 130

```mermaid
flowchart TD
  Web["Owner Web Console (apps/web)"] --> API["Backend API (apps/api)"]
  Android["TRI Android Client (apps/android)"] --> API
  API --> Contracts["Shared Contracts (packages/contracts)"]
  Web --> Contracts
  API --> DB[("Supabase PostgreSQL (triapp schema)")]
  Worker["Python Worker / Hermes (services/python-worker)"] --> DB
  API --> mod_agent_fabric["module: agent-fabric"]
  API --> mod_agent_manager["module: agent-manager"]
  API --> mod_agents["module: agents"]
  API --> mod_apex["module: apex"]
  API --> mod_assets["module: assets"]
  API --> mod_auth["module: auth"]
  API --> mod_autonomous_os["module: autonomous-os"]
  API --> mod_business_dna["module: business-dna"]
  API --> mod_capabilities["module: capabilities"]
  API --> mod_capability_brain["module: capability-brain"]
  API --> mod_cinema["module: cinema"]
  API --> mod_commerce["module: commerce"]
  API --> mod_commerce_readiness["module: commerce-readiness"]
  API --> mod_company_brain["module: company-brain"]
  API --> mod_control["module: control"]
  API --> mod_enterprise_native["module: enterprise-native"]
  API --> mod_events["module: events"]
  API --> mod_excellence["module: excellence"]
  API --> mod_execution_readiness["module: execution-readiness"]
  API --> mod_financial["module: financial"]
  API --> mod_flags["module: flags"]
  API --> mod_governance["module: governance"]
  API --> mod_growth["module: growth"]
  API --> mod_hermes["module: hermes"]
  API --> mod_integrations["module: integrations"]
  API --> mod_integrity["module: integrity"]
  API --> mod_intelligence["module: intelligence"]
  API --> mod_jarvis["module: jarvis"]
  API --> mod_knowledge["module: knowledge"]
  API --> mod_learning["module: learning"]
  API --> mod_learning_intelligence["module: learning-intelligence"]
  API --> mod_mcp["module: mcp"]
  API --> mod_memory["module: memory"]
  API --> mod_missions["module: missions"]
  API --> mod_nexus["module: nexus"]
  API --> mod_omni18["module: omni18"]
  API --> mod_petwise["module: petwise"]
  API --> mod_phone["module: phone"]
  API --> mod_platform["module: platform"]
  API --> mod_proactive["module: proactive"]
  API --> mod_protocol["module: protocol"]
  API --> mod_providers["module: providers"]
  API --> mod_push["module: push"]
  API --> mod_quant["module: quant"]
  API --> mod_revenue["module: revenue"]
  API --> mod_revenue_engine["module: revenue-engine"]
  API --> mod_sandbox["module: sandbox"]
  API --> mod_security["module: security"]
  API --> mod_skills["module: skills"]
  API --> mod_tools["module: tools"]
  API --> mod_ventures["module: ventures"]
  API --> mod_voice["module: voice"]
  API --> mod_wealth["module: wealth"]
  API --> mod_webhooks["module: webhooks"]
  API --> mod_workflows["module: workflows"]
  API --> mod_workspaces["module: workspaces"]
  API --> mod_youtube["module: youtube"]
```
