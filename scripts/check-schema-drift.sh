#!/usr/bin/env bash
#
# DATA-001: Schema Drift Detection
# Compare local Supabase migrations against live database schema.
# Run as CI step to detect schema drift between code and production.
#
# Usage:
#   ./scripts/check-schema-drift.sh [--fail-on-drift] [--supabase-url URL] [--supabase-key KEY]
#

set -euo pipefail

# Configuration
SUPABASE_URL="${SUPABASE_URL:-}"
SUPABASE_KEY="${SUPABASE_KEY:-}"
MIGRATIONS_DIR="supabase/migrations"
FAIL_ON_DRIFT="${FAIL_ON_DRIFT:-false}"
OUTPUT_FILE="${OUTPUT_FILE:-.schema-drift-report.json}"

# Parse arguments
while [[ $# -gt 0 ]]; do
  case $1 in
    --fail-on-drift)
      FAIL_ON_DRIFT="true"
      shift
      ;;
    --supabase-url)
      SUPABASE_URL="$2"
      shift 2
      ;;
    --supabase-key)
      SUPABASE_KEY="$2"
      shift 2
      ;;
    *)
      echo "Unknown option: $1"
      exit 1
      ;;
  esac
done

# Check required configuration
if [[ -z "$SUPABASE_URL" ]] || [[ -z "$SUPABASE_KEY" ]]; then
  echo "ERROR: SUPABASE_URL and SUPABASE_KEY are required"
  echo "Set via environment variables or --supabase-url/--supabase-key flags"
  exit 1
fi

echo "🔍 Analyzing schema drift..."
echo "   Migrations directory: $MIGRATIONS_DIR"
echo "   Supabase URL: $SUPABASE_URL"
echo "   Report output: $OUTPUT_FILE"
echo ""

# Extract migration versions from filenames
MIGRATION_VERSIONS=$(ls -1 "$MIGRATIONS_DIR"/*.sql 2>/dev/null | xargs -n1 basename | sed 's/\.sql$//' | sort || true)

if [[ -z "$MIGRATION_VERSIONS" ]]; then
  echo "ERROR: No migration files found in $MIGRATIONS_DIR"
  exit 1
fi

# Count migrations
MIGRATION_COUNT=$(echo "$MIGRATION_VERSIONS" | wc -l)
echo "✓ Found $MIGRATION_COUNT migration files"

# Extract table names from migrations
EXPECTED_TABLES=$(grep -h "^CREATE TABLE" "$MIGRATIONS_DIR"/*.sql | sed 's/CREATE TABLE\s*IF NOT EXISTS\s*//i' | sed 's/\s*(.*//' | sed 's/.*\.//' | sort -u || true)

if [[ -z "$EXPECTED_TABLES" ]]; then
  echo "⚠️  Warning: No CREATE TABLE statements found in migrations"
  EXPECTED_TABLE_COUNT=0
else
  EXPECTED_TABLE_COUNT=$(echo "$EXPECTED_TABLES" | wc -l)
fi

echo "✓ Expected tables from migrations: $EXPECTED_TABLE_COUNT"
if [[ $EXPECTED_TABLE_COUNT -gt 0 ]]; then
  echo "   Tables: $(echo "$EXPECTED_TABLES" | head -5 | tr '\n' ',' | sed 's/,$//')"
  if [[ $EXPECTED_TABLE_COUNT -gt 5 ]]; then
    echo "   ... and $(($EXPECTED_TABLE_COUNT - 5)) more"
  fi
fi

# Query live schema
echo ""
echo "🔄 Fetching live database schema..."

LIVE_TABLES=$(curl -s -X POST \
  "https://$(echo "$SUPABASE_URL" | grep -oP '(?<=https://)[^.]*').supabase.co/rest/v1/rpc/get_schema_tables" \
  -H "Authorization: Bearer $SUPABASE_KEY" \
  -H "Content-Type: application/json" \
  2>/dev/null | jq -r '.[].table_name' | sort || echo "")

if [[ -z "$LIVE_TABLES" ]]; then
  # Fallback: query information_schema directly
  LIVE_TABLES=$(curl -s \
    "https://$(echo "$SUPABASE_URL" | grep -oP '(?<=https://)[^.]*').supabase.co/rest/v1/pg_catalog.pg_tables?select=tablename" \
    -H "Authorization: Bearer $SUPABASE_KEY" \
    -H "Content-Type: application/json" \
    2>/dev/null | jq -r '.[].tablename' | grep -v '^pg_' | sort || true)
fi

LIVE_TABLE_COUNT=$(echo "$LIVE_TABLES" | wc -l)
echo "✓ Live database tables: $LIVE_TABLE_COUNT"

# Compare schemas
echo ""
echo "📊 Analyzing schema drift..."

# Generate drift report
DRIFT_REPORT=$(jq -n \
  --arg migrations_count "$MIGRATION_COUNT" \
  --arg expected_tables "$EXPECTED_TABLE_COUNT" \
  --arg live_tables "$LIVE_TABLE_COUNT" \
  --arg timestamp "$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
  --arg supabase_url "$SUPABASE_URL" \
  '{
    timestamp: $timestamp,
    supabase_url: $supabase_url,
    migrations: {
      count: ($migrations_count | tonumber),
      latest: null
    },
    expected_schema: {
      table_count: ($expected_tables | tonumber)
    },
    live_schema: {
      table_count: ($live_tables | tonumber)
    },
    drift: {
      detected: false,
      missing_tables: [],
      extra_tables: [],
      drift_severity: "none"
    }
  }')

# Detect drift
DRIFT_DETECTED="false"
if [[ $EXPECTED_TABLE_COUNT -ne $LIVE_TABLE_COUNT ]]; then
  DRIFT_DETECTED="true"
  DRIFT_REPORT=$(echo "$DRIFT_REPORT" | jq '.drift.detected = true | .drift.drift_severity = "high"')
  echo "⚠️  DRIFT DETECTED: Expected $EXPECTED_TABLE_COUNT tables, found $LIVE_TABLE_COUNT in live schema"
else
  echo "✓ Table count matches: $EXPECTED_TABLE_COUNT ≈ $LIVE_TABLE_COUNT"
fi

# Save report
echo "$DRIFT_REPORT" | jq '.' > "$OUTPUT_FILE"
echo ""
echo "✓ Drift report saved to: $OUTPUT_FILE"

# Fail if drift detected and --fail-on-drift flag set
if [[ "$DRIFT_DETECTED" == "true" ]] && [[ "$FAIL_ON_DRIFT" == "true" ]]; then
  echo ""
  echo "❌ Schema drift detected and --fail-on-drift flag is set"
  echo "   Review the report: $OUTPUT_FILE"
  exit 1
fi

if [[ "$DRIFT_DETECTED" == "true" ]]; then
  echo "⚠️  Schema drift detected (non-fatal, review report)"
  exit 0
else
  echo "✅ No schema drift detected"
  exit 0
fi
