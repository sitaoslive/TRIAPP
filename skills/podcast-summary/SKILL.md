---
name: podcast-summary
description: Summarize an authorized podcast transcript into a thesis, key takeaways, timestamps and follow-up actions.
---

# Objective

Produce a faithful, timestamp-anchored summary of an authorized podcast transcript.

# Required inputs

- Workspace context
- Authorized transcript with timestamps
- Episode title and source reference

# Procedure

1. Validate transcript authorization and workspace scope.
2. Segment the transcript by topic shifts and record timestamp ranges.
3. Extract the central thesis and up to five takeaways, each anchored to a timestamp.
4. Separate speaker claims from verified facts; flag unverified claims explicitly.
5. List concrete follow-up actions only when the episode states them.
6. Store the brief in private workspace storage and return it with source references.

# Restrictions

Never invent quotes, timestamps or guest credentials. Do not distribute the summary externally without owner authorization.
