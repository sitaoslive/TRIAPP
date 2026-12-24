-- expand-contract: expand
-- rollback: keep new enterprise_* tables when rolling back application code; removing them requires a later reviewed migration.
-- Stage 4 native enterprise integration (RC 80dd670 ported into TRIAPP).
-- Additive enterprise_-prefixed tables only; no existing table is altered.
-- Apply to staging after review; production remains NO-GO until
-- independently certified and explicitly authorized by the owner.
-- Claim pattern (concurrency-safe, implemented in
-- apps/api/src/modules/enterprise-native/enterprise-native.ts):
--   UPDATE enterprise_missions SET status='running', worker=$1,
--     fence=fence+1, lease_expires_at=$2, attempts=attempts+1, updated_at=$3
--   WHERE id=(SELECT id FROM enterprise_missions
--             WHERE status='queued'
--                OR (status='running' AND lease_expires_at<$3)
--             ORDER BY priority DESC, created_at ASC
--             FOR UPDATE SKIP LOCKED LIMIT 1)
--   RETURNING *;
BEGIN;
CREATE TABLE IF NOT EXISTS enterprise_principals (
  id TEXT PRIMARY KEY, token_hash TEXT UNIQUE NOT NULL, scopes TEXT NOT NULL,
  businesses TEXT NOT NULL, expires_at DOUBLE PRECISION, revoked INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS enterprise_requirements (
  id TEXT PRIMARY KEY, parent_id TEXT, business TEXT NOT NULL, type TEXT NOT NULL,
  title TEXT NOT NULL, source TEXT NOT NULL, status TEXT NOT NULL,
  dependencies TEXT DEFAULT '[]', evidence TEXT DEFAULT '[]', superseded_by TEXT,
  version INTEGER DEFAULT 1, updated_at DOUBLE PRECISION);
CREATE TABLE IF NOT EXISTS enterprise_missions (
  id TEXT PRIMARY KEY, idempotency_key TEXT UNIQUE NOT NULL, requirement_id TEXT,
  business TEXT NOT NULL, title TEXT NOT NULL, status TEXT DEFAULT 'queued',
  priority INTEGER DEFAULT 50, budget_cents INTEGER DEFAULT 0,
  spent_cents INTEGER DEFAULT 0, worker TEXT, fence INTEGER DEFAULT 0,
  lease_expires_at DOUBLE PRECISION, attempts INTEGER DEFAULT 0,
  max_attempts INTEGER DEFAULT 3, checkpoint TEXT, result TEXT,
  created_at DOUBLE PRECISION, updated_at DOUBLE PRECISION);
CREATE INDEX IF NOT EXISTS enterprise_missions_claim_idx
  ON enterprise_missions(status, priority, created_at);
CREATE TABLE IF NOT EXISTS enterprise_mission_events (
  id TEXT PRIMARY KEY, mission_id TEXT, business TEXT, kind TEXT, detail TEXT,
  cost_cents INTEGER DEFAULT 0, ts DOUBLE PRECISION);
CREATE TABLE IF NOT EXISTS enterprise_approvals (
  id TEXT PRIMARY KEY, business TEXT NOT NULL, action_hash TEXT NOT NULL,
  nonce TEXT NOT NULL, expires_at DOUBLE PRECISION NOT NULL,
  consumed_at DOUBLE PRECISION, created_at DOUBLE PRECISION);
CREATE TABLE IF NOT EXISTS enterprise_inbox (
  provider TEXT, event_id TEXT, payload TEXT, status TEXT DEFAULT 'received',
  PRIMARY KEY (provider, event_id));
CREATE TABLE IF NOT EXISTS enterprise_outbox (
  id TEXT PRIMARY KEY, idempotency_key TEXT UNIQUE NOT NULL, business TEXT NOT NULL,
  effect TEXT NOT NULL, status TEXT DEFAULT 'pending', result TEXT,
  created_at DOUBLE PRECISION);
CREATE TABLE IF NOT EXISTS enterprise_ledger (
  id TEXT PRIMARY KEY, idempotency_key TEXT UNIQUE NOT NULL, business TEXT NOT NULL,
  kind TEXT NOT NULL, amount_cents INTEGER NOT NULL, synthetic INTEGER DEFAULT 0,
  ts DOUBLE PRECISION);
CREATE TABLE IF NOT EXISTS enterprise_learning (
  id TEXT PRIMARY KEY, topic TEXT, failure TEXT, correction TEXT,
  regression TEXT, ts DOUBLE PRECISION);
COMMIT;
-- Rollback: redeploy previous app version; enterprise_* tables are ignored by old code.
