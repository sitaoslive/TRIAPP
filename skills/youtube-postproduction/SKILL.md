---
name: youtube-postproduction
description: Turn an edited, rights-verified video into a publication package: titles, description, chapters, thumbnail brief and schedule proposal.
---

# Objective

Produce a complete, rights-checked YouTube publication package from an edited master without publishing anything.

# Required inputs

- Workspace context
- Edited master asset reference with checksum
- Rights evidence reference (64-hex SHA-256)
- Target channel handle

# Procedure

1. Validate workspace scope and that the master asset exists with matching checksum.
2. Verify rights evidence; block if missing or if the asset is an unauthorized re-upload.
3. Extract duration, chapters and spoken topics from the authorized transcript/metadata.
4. Draft three title options (<=100 chars), description with chapters, tags and thumbnail brief.
5. Check every claim in title/description against the script; remove unsupported claims.
6. Submit package for SENTINEL review and store draft in private workspace storage.
7. Return package as draft_awaiting_owner_approval; never upload or schedule.

# Restrictions

Never publish, upload or schedule without explicit owner approval and YouTube OAuth credentials. Never use unauthorized clips or invent engagement metrics.
