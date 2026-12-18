# Open-Source Intelligence Adoption Matrix & License Inventory (Prompt 03, Sections 4–6 & 69)

Every candidate repository is classified before adoption: `Adopt`, `Adopt selectively`, `Reference only`, `Benchmark`, `Defer`, or `Reject`. Uncommissioned external services remain fail-closed.

| Domain | Candidate Repository | License | Decision | Canonical Trinity Owner | Rationale & Commercial Notes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Primary Intelligence Runtime** | `NousResearch/hermes-agent` | MIT | `Adopt selectively` | `services/python-worker` + `HermesSessionService` | Isolated runtime behind NEXUS & Financial Governor; never receives admin DB keys |
| **Assistant UX Patterns** | `openclaw/openclaw` | MIT | `Reference only` | `APEX` / `TRI` | Avoid duplicate executive runtime; borrow proactive UX concepts only |
| **Real-Time Voice** | `livekit/agents` vs `pipecat-ai/pipecat` | Apache-2.0 / BSD-2-Clause | `Adopt selectively` (`pipecat` / `ElevenLabs` first) | `TRI` Voice Adapter | Reuse existing ElevenLabs before commissioning LiveKit media server |
| **Local STT / VAD / TTS** | `SYSTRAN/faster-whisper`, `snakers4/silero-vad`, `hexgrad/kokoro`, `dscripka/openWakeWord` | MIT / Apache-2.0 | `Benchmark` | `services/python-worker` | Benchmark ES/EN latency & RAM on host before activation; explicit mic permission only |
| **Model Gateway** | `BerriAI/litellm` | MIT | `Adopt selectively` | `apps/api/src/modules/providers/model-gateway.ts` | Single canonical gateway; custom adapter for Neokens after API verification |
| **Local Inference** | `ollama/ollama` | MIT | `Adopt selectively` | `ModelGateway` | Zero-cost local routine classification/embeddings when host GPU/RAM allows |
| **Browser Automation** | `microsoft/playwright` + `browser-use/browser-use` | Apache-2.0 / MIT | `Adopt selectively` | Governed Tool Gateway | Prefer official APIs first; never bypass CAPTCHAs or platform terms |
| **Computer Operations** | `OpenInterpreter/open-interpreter` | AGPL-3.0 | `Reject` | `Hermes` sandbox | AGPL license & overlapping execution engine; use isolated Hermes tools |
| **MCP Framework** | `modelcontextprotocol/servers` | MIT | `Adopt` (governed) | `McpServerRegistry` (`triapp.mcp_servers`) | Explicit version pinning, license check, default-disabled |
| **Research Engine** | `unclecode/crawl4ai` + `Apify` | Apache-2.0 | `Adopt selectively` | Research Adapter | Structured provenance & retrieval date mandatory |
| **Semantic Memory** | `pgvector/pgvector` (Supabase) | PostgreSQL License | `Adopt` | `ScopedMemoryService` | Single authoritative memory store in Supabase Postgres |
| **Graph Memory** | `mem0ai/mem0`, `getzep/graphiti` | Apache-2.0 | `Defer` | `ScopedMemoryService` | Evaluate only after pgvector benchmarks show concrete gap |
| **Document Ingestion** | `docling-project/docling` / `microsoft/markitdown` | MIT | `Adopt selectively` | `DocumentIngestionService` | Content-hash deduplication + untrusted data sanitization |
| **Software Factory** | `All-Hands-AI/OpenHands`, `Aider-AI/aider` | MIT / Apache-2.0 | `Benchmark` | Isolated worktree executor | Never allow self-approval or modification of unrelated repos |
| **Creative & Video** | `Comfy-Org/ComfyUI`, `Lightricks/LTX-Video`, `FFmpeg/FFmpeg` | GPL/LGPL/Apache | `Adopt selectively` | Creative Adapter | Verify LGPL/GPL build flags for FFmpeg; hosted LTX API separate from weights |
| **Graphic / Carousel** | `fabricjs/fabric.js` | MIT | `Adopt selectively` | Studio Web UI | Preserves editable slide compositions |
| **Visual Inspection** | `opencv/opencv` | Apache-2.0 | `Adopt selectively` | `SENTINEL` | Deterministic resolution/frame integrity checks |
| **Art Engineering** | `openscad/openscad`, `FreeCAD/FreeCAD`, `blender/blender` | GPL / LGPL | `Adopt selectively` | Atomé Design Workspace | Programmatic CAD/3D files; physical prototype required before manufacturability claims |
| **Durable Execution** | `temporalio/temporal`, `graphile/worker` | MIT | `Defer` | `NEXUS` (`triapp.nexus_jobs`) | Native Postgres `FOR UPDATE SKIP LOCKED` NEXUS is sufficient and avoids infra overhead |
| **Smart Home** | `home-assistant/core` | Apache-2.0 | `Defer` | Optional Personal HQ | Explicitly optional; isolated from commercial workspaces |
| **Analytics** | `PostHog/posthog`, `metabase/metabase` | MIT / AGPL | `Defer` | `CommerceAndFinancialLedger` | Inspect GHL & native P&L ledger first to avoid duplicate pipelines |
| **Agent Evals & Tracing** | `promptfoo/promptfoo`, `open-telemetry` | MIT / Apache-2.0 | `Adopt selectively` | CI + Observability | Versioned benchmark datasets & correlation IDs |
| **Security Toolchain** | `gitleaks/gitleaks`, `semgrep/semgrep`, `aquasecurity/trivy` | MIT / LGPL / Apache-2.0 | `Adopt` | CI Security Stage | Supplements native `scripts/ci-guards.mjs` |
| **Encrypted Backups** | `restic/restic` | BSD-2-Clause | `Adopt selectively` | `scripts/backup-repo.mjs` | Supplements verified offline `git bundle` + `.sha256` snapshots |
