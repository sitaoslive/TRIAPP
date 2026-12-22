# TRI phone app — action map

Generated from `expo/lib/tri/actionMap.ts`. Every server call the app can make, the screens that use it, and what guards it.
Checked against the TRIAPP route manifest at 8856a58 2026-12-22 by `expo/lib/tri/contract/contract.test.ts`: every call exists on the server. `/health/live` and `/health/ready` are not in the manifest because the server registers them outside its core routes (apps/api/src/http/server.ts); they are kept.

| Call | Method | Path | Screens | Changes state | Server policy | Guard |
|---|---|---|---|---|---|---|
| healthLive | GET | `/health/live` | /health | no | outside manifest |  |
| healthReady | GET | `/health/ready` | /health | no | outside manifest |  |
| login | POST | `/v1/auth/login` | session | yes | session_mutation | Password goes only to the server set by the build |
| session | GET | `/v1/auth/session` | session | no | read_only |  |
| refresh | POST | `/v1/auth/refresh` | session | no (question sent by POST) | session_mutation |  |
| logout | POST | `/v1/auth/logout` | session | yes | authenticated_mutation | Clears this phone whatever the server answers |
| pushTokens | GET | `/v1/devices/push-token` | /notifications | no | read_only |  |
| registerPushToken | POST | `/v1/devices/push-token` |  | yes | authenticated_mutation | Not used by any screen yet |
| workspaces | GET | `/v1/workspaces` | session | no | read_only |  |
| createWorkspace | POST | `/v1/workspaces` | /workspaces | yes | authenticated_mutation | Sent once; the server answer is shown |
| briefing | GET | `/v1/apex/briefing` | /home | no | read_only |  |
| decisions | GET | `/v1/apex/decisions` | /personal, /review | no | read_only |  |
| command | POST | `/v1/jarvis/command` | /apex | yes | authenticated_mutation | Sent once; if the answer is lost the outcome is marked unknown |
| advise | POST | `/v1/jarvis/command` | /mission/[id] | yes | authenticated_mutation | Sent only when the owner taps, after the screen says which text goes to the AI model |
| voiceStart | POST | `/v1/voice/sessions` | /apex | no (question sent by POST) | authenticated_mutation |  |
| voiceUtterance | POST | `/v1/voice/utterance` | /apex | yes | authenticated_mutation | Sent once; if the answer is lost the outcome is marked unknown |
| voiceInterrupt | POST | `/v1/voice/interrupt-audio` | /apex | no (question sent by POST) | authenticated_mutation |  |
| voiceCancel | POST | `/v1/voice/cancel-operation` | /apex | no (question sent by POST) | authenticated_mutation |  |
| voiceNegotiate | POST | `/v1/voice/negotiate-mode` |  | no (question sent by POST) | authenticated_mutation |  |
| approvals | GET | `/v1/approvals` | /approvals, /control, /home | no | read_only |  |
| decideApproval | POST | `/v1/approvals/decide` | /approvals | yes | authenticated_mutation | Unlock, written reason, confirmation, then read back from the server |
| emergencyWorkspace | POST | `/v1/controls/emergency` | /emergency | yes | authenticated_mutation | Written reason and confirmation; unlock before resuming |
| auditLogs | GET | `/v1/audit-logs` | /emergency, /home, /security | no | read_only |  |
| agents | GET | `/v1/agents` | /agents | no | read_only |  |
| agentReadiness | GET | `/v1/agents/readiness` | /agents | no | read_only |  |
| teams | GET | `/v1/teams` | /departments | no | read_only |  |
| heartbeats | GET | `/v1/nexus/heartbeats` | /home, /missions | no | read_only |  |
| hermesSessions | GET | `/v1/hermes/sessions` | /missions | no | read_only |  |
| eventSnapshot | GET | `/v1/events/stream` | /missions, /notifications | no | read_only |  |
| modelReadiness | GET | `/v1/model-gateway/readiness` | /optimizer | no | read_only |  |
| routingDashboard | GET | `/v1/agent-manager/dashboard` | /finance, /optimizer | no | read_only |  |
| providersHealth | GET | `/v1/agent-manager/providers/health` | /optimizer | no | read_only |  |
| integrations | GET | `/v1/integrations/health` | /health, /home | no | read_only |  |
| integrity | GET | `/v1/integrity/dashboard` | /control, /health | no | read_only |  |
| platformCapabilities | GET | `/v1/integrity/capabilities` | /coverage | no | read_only |  |
| securityPosture | GET | `/v1/sentinel/security-posture` | /control, /security | no | read_only |  |
| pnl | GET | `/v1/commerce/pnl` | /finance | no | read_only |  |
| weeklyReview | GET | `/v1/wealth/weekly-review` | /review | no | read_only |  |
| memory | GET | `/v1/memory` | /memory | no | read_only |  |
| memoryConflicts | GET | `/v1/memory/conflicts` | /memory | no | read_only |  |
| memoryExplain | POST | `/v1/memory/explain` | /memory | no (question sent by POST) | authenticated_mutation |  |
| memoryCorrect | POST | `/v1/memory/correct` |  | yes | authenticated_mutation | Not used by any screen yet |
| memoryForget | POST | `/v1/memory/forget` | /memory | yes | authenticated_mutation | Confirmation |
| goals | GET | `/v1/intelligence/goals` | /personal, /review | no | read_only |  |
| ideas | GET | `/v1/wealth/ideas` | /personal, /studio | no | read_only |  |
| inbox | GET | `/v1/inbox` | /inbox | no | read_only |  |
| search | POST | `/v1/search/global` | /search | no (question sent by POST) | authenticated_mutation |  |
| revenueOverview | GET | `/v1/revenue/overview` | /revenue, /workspaces | no | read_only |  |
| business | GET | `/v1/revenue/businesses/detail` | /business/[id] | no | read_only |  |
| financeReport | GET | `/v1/revenue/finance/report` | /business/[id] | no | read_only |  |
| venturesStatus | GET | `/v1/ventures/status` | /ventures | no | read_only |  |
| venturesPilots | GET | `/v1/ventures/pilots` | /ventures | no | read_only |  |
| offers | GET | `/v1/revenue/offers` | /revenue, /selling | no | read_only |  |
| opportunities | GET | `/v1/revenue/opportunities` | /revenue | no | read_only |  |
| kdpProjects | GET | `/v1/revenue/kdp/projects` | /products, /studio | no | read_only |  |
| kdpPackages | GET | `/v1/revenue/kdp/packages` | /products, watch | no | read_only |  |
| products | GET | `/v1/revenue/products` | /products, /selling | no | read_only |  |
| quantStatus | GET | `/v1/quant/status` | /quant | no | read_only |  |
| quantStrategies | GET | `/v1/quant/strategies` | /quant | no | read_only |  |
| quantBots | GET | `/v1/quant/bots` | /quant | no | read_only |  |
| quantOrders | GET | `/v1/quant/orders` | /quant | no | read_only |  |
| quantExperiments | GET | `/v1/quant/experiments` | /quant | no | read_only |  |
| quantEmergency | POST | `/v1/quant/emergency/:action` | /emergency | yes | authenticated_mutation | Written reason and confirmation; unlock before resuming |
| growthStatus | GET | `/v1/growth/status` | /growth | no | read_only |  |
| growthPilots | GET | `/v1/growth/pilots` | /growth | no | read_only |  |
| acquisitionDashboard | GET | `/v1/acquisition/dashboard` | /growth | no | read_only |  |
| prospects | GET | `/v1/acquisition/prospects` | /growth | no | read_only |  |
| ghlCapabilities | GET | `/v1/ghl/capabilities` | /ghl | no | read_only |  |
| youtubePlans | GET | `/v1/youtube/plans` | /studio, /youtube | no | read_only |  |
| creativeTaste | GET | `/v1/learning/creative-taste/profile` | /departments, /learning | no | read_only |  |
| learningRecords | GET | `/v1/learning/records` | /learning, watch | no | read_only |  |
| skillDashboard | GET | `/v1/skill-factory/dashboard` | /skills, /studio | no | read_only |  |
| skillTemplates | GET | `/v1/skill-factory/templates` | /skills | no | read_only |  |
| workflowCatalog | GET | `/v1/workflows/catalog` | /skills | no | read_only |  |
| scheduleCatalog | GET | `/v1/schedules/catalog` | /skills | no | read_only |  |
| teachSkill | POST | `/v1/skill-factory/auto-build` | /skills | yes | authenticated_mutation | Sent once; the skill stays off until the owner switches it on |
| captureIdea | POST | `/v1/wealth/ideas` | /studio | yes | authenticated_mutation | Sent once; the server answer is shown |
| skillsEmergencyPause | POST | `/v1/skill-factory/emergency/pause` | /emergency | yes | authenticated_mutation | Written reason and confirmation |
| apifyActors | GET | `/v1/acquisition/apify/actors` | /markets | no | read_only |  |
| markets | GET | `/v1/acquisition/markets` | /markets | no | read_only |  |
| unitEconomics | GET | `/v1/acquisition/unit-economics` | /markets | no | read_only |  |
| pilotReport | GET | `/v1/acquisition/pilot/report` | /markets | no | read_only |  |
| portfolio | GET | `/v1/acquisition/portfolio` | /markets | no | read_only |  |
| growthUpstreams | GET | `/v1/growth/upstreams` | /markets | no | read_only |  |
| forecastVsActual | GET | `/v1/revenue/finance/forecast-vs-actual` | /wealth, /learning | no | read_only |  |
| wealthCenter | GET | `/v1/wealth/center` | /wealth, /, watch | no | read_only |  |
| wealthReadiness | GET | `/v1/wealth/readiness` | /wealth, /, watch | no | read_only |  |
| wealthVentures | GET | `/v1/wealth/ventures` | /wealth | no | read_only |  |
| artCollections | GET | `/v1/wealth/art/collections` | /wealth | no | read_only |  |
| playbooks | GET | `/v1/wealth/playbooks` | /wealth | no | read_only |  |
| businessTypes | GET | `/v1/revenue/business-types` | /catalogue | no | read_only |  |
| businesses | GET | `/v1/revenue/businesses` | /catalogue, /approvals | no | read_only |  |
| marketplaces | GET | `/v1/revenue/marketplaces` | /catalogue, watch | no | read_only |  |
| pilotCatalogue | GET | `/v1/revenue/pilot-catalogue` | /catalogue | no | read_only |  |
| agenticCatalog | GET | `/v1/agentic-commerce/catalog` | /catalogue | no | read_only |  |
| ventureUpstreams | GET | `/v1/ventures/upstreams` | /venture-rules | no | read_only |  |
| ventureServices | GET | `/v1/ventures/services` | /venture-rules | no | read_only |  |
| ventureSchedules | GET | `/v1/ventures/schedules` | /venture-rules | no | read_only |  |
| licenseDecisions | GET | `/v1/ventures/license-decisions` | /venture-rules | no | read_only |  |
| commissioning | GET | `/v1/ventures/commissioning` | /venture-rules | no | read_only |  |
| quantRiskPolicy | GET | `/v1/quant/risk-policy` | /quant-desk, watch | no | read_only |  |
| quantUpstream | GET | `/v1/quant/upstream` | /quant-desk | no | read_only |  |
| quantBrokers | GET | `/v1/quant/brokers` | /quant-desk | no | read_only |  |
| quantDesk | GET | `/v1/quant/desk` | /quant-desk | no | read_only |  |
| quantDivision | GET | `/v1/quant/division` | /quant-desk | no | read_only |  |
| recoverableSessions | GET | `/v1/hermes/sessions/recoverable` | /missions | no | read_only |  |
| integrityJourneys | GET | `/v1/integrity/journeys` | /release, watch | no | read_only |  |
| releaseGate | GET | `/v1/integrity/release-gate` | /release, /, watch | no | read_only |  |
| prospectDetail | GET | `/v1/acquisition/prospects/detail` | /prospect/[id] | no | read_only |  |
| acquisitionRoles | GET | `/v1/acquisition/roles` | /markets | no | read_only |  |
| showroomCatalog | GET | `/v1/showroom/catalog` | /catalogue | no | read_only |  |
