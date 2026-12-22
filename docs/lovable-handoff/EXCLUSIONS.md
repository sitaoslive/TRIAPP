# Exclusions — Never Include in a Lovable Handoff

The following must **never** be uploaded to Lovable (or any third-party
builder), in any form — not as files, not pasted into prompts, not in
screenshots, not in commit history:

- `.git/` directory, repository history, branches, tags, or bundle files.
- `.env` files or any actual environment **values** (variable names in docs
  are configuration names only; values are secrets).
- Credentials of any kind: API keys, tokens, passwords, session cookies,
  signing keystores, service-account JSON, webhook secrets, database URLs.
- Database dumps, backups, exports, or row-level data of any kind.
- Personal or customer records: names with contact details, emails, phone
  numbers, addresses, payment data, client project files.
- Raw transcripts, private documents, memory/knowledge-base contents, or
  owner life-brain data.
- Any file marked as exposure-related, and any file whose contents have not
  been reviewed for this handoff. (Historical note: secret values once
  reached this repo's history in an example env file; rotation is an
  owner-side pending action. History is therefore doubly excluded — sharing
  history would re-share exposed values.)
- Provider configuration that would let a third party act as TRIAPP
  (webhook URLs with secrets, sender identities, automation definitions
  wired to live accounts).

When in doubt, exclude it. The pack is designed so that nothing above is
needed to build the client: spec, tokens, contract snapshot, and synthetic
fixtures are sufficient.

## Pre-upload scan procedure

Run against the exact directory/ZIP that will be uploaded, immediately
before upload, and record the output with the owner's approval:

1. List every file in the upload set; confirm each one is in this pack (or
   explicitly owner-approved reference material). Any unexpected file stops
   the upload.
2. Content scan for secret-shaped strings, e.g.:
   `grep -RInE '(sb_secret_|sk-[A-Za-z0-9]{16,}|ghp_[A-Za-z0-9]{16,}|AKIA[0-9A-Z]{16}|-----BEGIN [A-Z ]*PRIVATE KEY-----|postgres(ql)?://[^ ]+:[^ ]+@|Bearer [A-Za-z0-9._-]{16,})' <upload-dir>`
   Any hit stops the upload until reviewed and removed.
3. Content scan for real-data shapes: email addresses, phone numbers, and
   known personal/customer identifiers. Synthetic fixtures use
   `*_synthetic_*` IDs and contain no emails — any email-shaped string is a
   stop signal.
4. Confirm no `.git`, `.env*`, `*.keystore`, `*.pem`, `*.key`, dump, or
   backup files exist anywhere in the set (`find <upload-dir> -name ...`).
5. If the repo's guard tooling is available in the working checkout, also
   run `npm run lint:guards` there; the pack must introduce zero violations.
6. Owner reviews the file list + scan output and approves the specific
   upload. Approval for one upload does not carry to the next.
