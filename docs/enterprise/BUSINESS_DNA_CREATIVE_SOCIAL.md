# Business DNA, Creative Studio, Social Intelligence

Every business is generated from a reusable Business DNA configuration:
`businesses/<id>/` carries 17 files (business, strategy, economics, brand,
audience, offers, channels, customer-journey, workforce, integrations,
permissions, budget, objectives, experiments, quality-standards,
operating-procedures, lifecycle). Validate with
`node businesses/validate-dna.mjs`. Atomé customer information never enters
Trinity marketing workflows; LEX confidential legal information and personal
data stay isolated (`permissions.yaml` excluded worlds, fail-closed).

## Money rules
Booked revenue, collected cash, settled cash, operating profit and
distributable profit are distinct (`dnaFinanceDistinctions`). Scaling decisions
use distributable profit only — never bookings — so the system cannot scale a
business that looks profitable while consuming cash. Synthetic/test money is
never real. Profitable businesses receive additional resources within
approved limits; unprofitable experiments pause at their stop-loss threshold;
new opportunities receive limited validation budgets. Automation potential
does not guarantee profitability: actual demand validation is required
(`dnaAllocateResources`).

## Creative Studio
Internal premium production department with agency stages: story brief →
concept → script/copy → storyboard frames → production → independent QA →
exact-batch approval → publish → measure (`dnaCreativeGate`). Story-first,
flagship QA >= 95 / validation >= 92, producer never scores own work,
critical defects override score, publish only on exact-batch approval.

## Channels and Social Intelligence
Every channel contract declares purpose, audience, objective and conversion
destination (Pinterest evergreen discovery, email owned/repeat, WhatsApp
consented conversations, website conversion, Telegram community/retention,
plus social discovery/authority). Identical content everywhere is rejected;
each channel gets an adaptation. The Social Intelligence Engine
(`dnaSocialIntelligence`) monitors performance, retention, hooks, comments,
search demand, conversion attribution and platform restrictions, and
recommends scale / iterate hook / fix restriction / hold.

Production NO-GO. Verified revenue USD 0. Nothing here publishes, spends, or
sends outbound.
