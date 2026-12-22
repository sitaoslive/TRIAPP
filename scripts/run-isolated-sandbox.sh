#!/usr/bin/env bash
# Runs only in the isolated runner namespace; never loads or accepts provider credentials.
set -euo pipefail

: "${SANDBOX_EVIDENCE_DIR:?Missing evidence directory}"
: "${SANDBOX_EXPECTED_SHA:?Missing expected Git commit}"
: "${TMPDIR:?Missing dedicated temporary directory}"

# Fail closed before executing any application command.
[[ "$(id -u)" != 0 ]]
[[ "$(git rev-parse HEAD)" == "$SANDBOX_EXPECTED_SHA" ]]
[[ "$(ip -o link show | wc -l)" -eq 1 ]]
[[ -z "$(ip -4 route show default)" && -z "$(ip -6 route show default)" ]]
[[ ! -e .env && ! -e apps/api/.env && ! -e apps/web/.env && ! -e services/python-worker/.env ]]
for key in GHL_API_KEY STRIPE_SECRET_KEY STRIPE_WEBHOOK_SECRET DATABASE_URL SUPABASE_URL SUPABASE_SERVICE_ROLE_KEY OPENAI_API_KEY NEOKENS_API_KEY RENDER_API_KEY TELEGRAM_BOT_TOKEN ELEVENLABS_API_KEY LTX_API_KEY OMNIROUTE_BASE_URL; do
  [[ -z "${!key:-}" ]] || { echo "Blocked credential variable: $key" >&2; exit 1; }
done

mkdir -p "$SANDBOX_EVIDENCE_DIR"
evidence="$SANDBOX_EVIDENCE_DIR"
printf 'gate\tresult\texit_code\n' > "$evidence/gates.tsv"
printf 'commit=%s\nnode=%s\npython=%s\n' "$(git rev-parse HEAD)" "$(node --version)" "$(python --version)" > "$evidence/environment.txt"
ip -o link show >> "$evidence/environment.txt"
failed=0
run_gate() {
  local gate="$1"
  shift
  local rc=0
  echo "=== $gate ==="
  "$@" > "$evidence/$gate.log" 2>&1 || rc=$?
  cat "$evidence/$gate.log"
  if (( rc == 0 )); then
    printf '%s\tPASS\t0\n' "$gate" >> "$evidence/gates.tsv"
  else
    printf '%s\tFAIL\t%s\n' "$gate" "$rc" >> "$evidence/gates.tsv"
    failed=1
  fi
}

run_gate render-blueprint npm run render:validate
run_gate security-guards npm run lint:guards
run_gate integrity-audit npm run integrity:audit
run_gate schema-parity npm run schema:check
run_gate migration-sequence npm run migrations:guard
run_gate production-build npm run build
run_gate strict-typecheck npm run typecheck
run_gate full-vitest npm run test -- --coverage --coverage.reporter=text-summary --coverage.reporter=json-summary --coverage.reportsDirectory="$evidence/coverage" --reporter=default --reporter=junit --outputFile.junit="$evidence/vitest.xml"
run_gate commercial-sandbox npm run test -- apps/api/test/commercial-sandbox-9-scenarios.test.ts apps/api/test/phase2-e2e-sandbox-25-scenarios.test.ts --reporter=default --reporter=junit --outputFile.junit="$evidence/commercial.xml"
run_gate python-worker python -m pytest -q services/python-worker/tests --junitxml="$evidence/python.xml"
run_gate compiled-api-preflight npm run deploy:preflight
# Missing credentials are expected in the sandbox, not evidence of live readiness.
run_gate commissioning-report npm run commission:verify -- --allow-missing

backup_restore() {
  export TRIAPP_BACKUP_DIR="$TMPDIR/backup"
  git update-ref refs/heads/sandbox-acceptance-snapshot "$SANDBOX_EXPECTED_SHA" || return
  npm run backup:verify || return
  local hash_file
  hash_file="$(find "$TRIAPP_BACKUP_DIR" -maxdepth 1 -name '*.bundle.sha256' -print -quit)"
  [[ -n "$hash_file" ]] || return 1
  ( cd "$TRIAPP_BACKUP_DIR" && sha256sum --check -- "$(basename "$hash_file")" ) || return
  git clone --no-checkout "${hash_file%.sha256}" "$TMPDIR/restore-check" || return
  git -C "$TMPDIR/restore-check" cat-file -e "${SANDBOX_EXPECTED_SHA}^{commit}" || return
  # Bundle stays in temporary storage; never upload repository history.
}
run_gate backup-restore backup_restore

verify_reports() {
  python - "$evidence" <<'PY'
import pathlib, sys, xml.etree.ElementTree as ET
root = pathlib.Path(sys.argv[1])
# S24/S25 are intentional, named BLOCKED scenarios (physical Samsung device /
# live provider round-trip). They are reported as blocked, never as passed.
# Any other skipped test, and any failure/error, still fails this gate.
allowed_blocked = ("S24 BLOCKED_DEVICE:", "S25 BLOCKED_LIVE:")
for name in ("vitest.xml", "commercial.xml", "python.xml"):
    report = ET.parse(root / name).getroot()
    cases = list(report.iter("testcase"))
    bad = [c for c in cases if any(c.find(tag) is not None for tag in ("failure", "error"))]
    skipped = [c for c in cases if c.find("skipped") is not None]
    unexpected_skipped = [
        c for c in skipped
        if not any(marker in c.get("name", "") for marker in allowed_blocked)
    ]
    if not cases or bad or unexpected_skipped:
        raise SystemExit(
            f"{name}: {len(cases)} cases, {len(bad)} failed/error, "
            f"{len(unexpected_skipped)} unexpected skipped; blocked"
        )
    passed = len(cases) - len(skipped)
    print(f"{name}: {passed} passed; 0 failed/error; {len(skipped)} named BLOCKED skipped (not certified)")
PY
}
run_gate report-integrity verify_reports

{
  echo '| Gate | Result | Exit code |'
  echo '|---|---|---|'
  tail -n +2 "$evidence/gates.tsv" | while IFS=$'\t' read -r gate result rc; do
    printf '| %s | %s | %s |\n' "$gate" "$result" "$rc"
  done
  echo
  if (( failed == 0 )); then
    echo '**PASS — isolated system checks only; S24/S25 remain BLOCKED (device/live), no live certification.**'
  else
    echo '**BLOCKED — one or more mandatory sandbox gates failed.**'
  fi
} > "$evidence/summary.md"
exit "$failed"
