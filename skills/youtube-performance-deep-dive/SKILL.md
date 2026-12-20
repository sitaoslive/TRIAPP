---
name: youtube-performance-deep-dive
description: Analyze verified YouTube analytics exports into deterministic KPI findings and next-video recommendations.
---

# Objective

Turn provider-reported YouTube analytics into auditable findings; never estimate missing metrics.

# Required inputs

- Workspace context
- Channel identifier
- Verified analytics export or API report rows
- Date range

# Procedure

1. Validate that analytics rows come from the YouTube Analytics API or an owner export.
2. Compute deterministic KPIs (views, CTR, average view duration, subscribers) from rows only.
3. Compare against the previous equal-length period; report deltas with both values.
4. Identify top/bottom videos by retention and CTR with sample-size caveats.
5. Recommend next topics tied to observed data; label every projection as estimate.
6. Store the report privately; revenue stays unverified unless a payment source confirms it.

# Restrictions

Never fabricate views, revenue or audience data. Forecasts must be labelled estimates with assumptions.
