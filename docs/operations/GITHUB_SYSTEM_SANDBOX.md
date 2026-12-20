# GitHub system sandbox

## Run it

Open **Actions → TRIAPP — Isolated System Sandbox**. It executes on pull requests targeting main, main pushes, and sandbox/* branches. After the workflow is on the default branch, use Run workflow to dispatch a run on the chosen branch. A run is scoped to the checked-out SHA; it makes no deployment, sends no customer communication, and requires no provider secret.

The system job retrieves package dependencies, then drops the environment to an explicit allowlist, executes as the non-root runner inside a new Linux network namespace with only loopback, and fails before invoking the app if credentials, a real .env, a wrong commit, or an external network interface are detected. The fresh hosted runner is discarded after the job. This protects normal test execution from accidental production calls; it is not a containment guarantee for malicious code with runner privileges. Dependency installation happens before network isolation. Tests use fixture and synthetic data only.

The gates reuse existing repository scripts: Render blueprint, guards, integrity audit, production build, strict types, complete Vitest with coverage, commercial scenarios, all Python tests, compiled API smoke test, commissioning report, and backup/restore. The final report refuses empty, skipped, failing or missing JUnit suites. One or more nonzero gates fails the job; all gates run even after a failed one where prerequisites allow an attempt. The backup bundle is verified with checksum and restore proof in temporary storage, never uploaded. A successful commissioning report is not proof of live credentials.

The separate Android job uses JDK 17, Gradle 8.9 and SDK 35 to attempt debug compilation, available JVM unit tests and lint. Build dependencies can be retrieved on the Internet; this job uses no provider credentials and does not contact the application backend. No production signing or APK release. A unit test NO-SOURCE result is not evidence of executed tests.

## Evidence and release boundaries

The GitHub Actions run summary and 14-day evidence artifacts contain per-gate logs, JUnit results, coverage summary, exact checkout SHA and explicit failures. Android reports are separate. A green sandbox never authorizes production. No paid execution or external GHL, Stripe, Telegram, AI, Supabase or Render endpoints are invoked by the loopback-only job.

Live gates are separate and presently blocked until dedicated test-mode credentials, actual GHL payment-trigger runtime evidence, processor test settlement, verified product delivery and refund/entitlement reversal, fully isolated staging database, and Android emulator/physical device acceptance exist. This workflow does not provision those services. It does not certify 100% code coverage, real delivery, or every possible business flow; coverage is reported rather than fabricated. Do not put production keys or customer data into this public repository or Actions artifacts.

Local syntax precheck: YAML parsed and bash -n passed. Full fresh pre-commit execution was not possible in the author environment (GitHub clone TLS issue); GitHub Actions is the independent execution gate. Keep PR unmerged until the new run and its reports are reviewed.
