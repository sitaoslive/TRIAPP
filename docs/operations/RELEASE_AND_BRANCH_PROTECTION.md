# Versioning, Tags & Branch Protection (D-015)

## Version source of truth

`package.json` `version` == `.env.example` `APP_VERSION` == `render.yaml`
`APP_VERSION`, enforced by `node scripts/check-env-manifest.mjs`.
Current version: see `docs/operations/COUNTS.generated.json`.

## Release check automation (D-015, dry-run)

`npm run release:check` (`scripts/release-check.mjs`) verifies version sync
across the three places, CHANGELOG entry, generated counts currency, tag
collision, and tree state — without tagging, pushing, or deploying. It
prints the exact owner tag command when ready.

## Release procedure (owner-approved; agents do not tag/push)

1. Merge the release PR to `main` with all required checks green.
2. Bump version in the three places above (semver: patch=fix, minor=feature,
   major=breaking/contract migration) and update `CHANGELOG.md`.
3. Tag the merge commit: `git tag -a vX.Y.Z -m "vX.Y.Z" && git push origin vX.Y.Z`.
   The tag is the rollback point; Render deploys reference the tagged SHA.
4. Record the deploy (tag, SHA, date, operator) in the implementation ledger.

No tags exist yet (audit D-015); the first tag should be cut from the first
owner-approved production deploy, not retroactively invented.

## Branch protection for `main` (owner action in GitHub settings)

Require: pull request before merge, at least the CI checks below passing,
branch up to date, no force-push, no deletion. Required checks should mirror
local gates: `lint:guards`, `render:validate`, env-manifest check,
migration guard, typecheck, test, build, deploy preflight. Agents cannot
change branch protection; until the owner enables it this remains PARTIAL.
