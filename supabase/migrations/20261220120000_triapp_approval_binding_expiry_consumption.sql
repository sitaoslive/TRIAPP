-- C-008: approvals bind to a payload hash, expire, and are single-use.
-- Additive only; existing rows keep NULL hash/expiry and are treated as
-- expired/unbound by the application (fail-closed, never grandfathered).
ALTER TABLE triapp.approval_requests ADD COLUMN IF NOT EXISTS payload_hash TEXT;
ALTER TABLE triapp.approval_requests ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ;
ALTER TABLE triapp.approval_requests ADD COLUMN IF NOT EXISTS consumed_at TIMESTAMPTZ;
ALTER TABLE triapp.approval_requests ADD COLUMN IF NOT EXISTS consumed_by TEXT;
CREATE INDEX IF NOT EXISTS idx_triapp_approval_requests_expiry
  ON triapp.approval_requests (workspace_id, status, expires_at);
