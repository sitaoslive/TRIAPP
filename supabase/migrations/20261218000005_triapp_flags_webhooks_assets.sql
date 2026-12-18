-- TRINITY REBIRTH — Migration 000005: Feature Flags, Webhook Receipts & Private Assets
-- Isolated inside `triapp` schema on Trinityai (zero impact on `public.*`).

CREATE TABLE IF NOT EXISTS triapp.feature_flags (
  flag_key text NOT NULL,
  scope_type text NOT NULL CHECK (scope_type IN ('global', 'environment', 'workspace', 'provider', 'agent', 'commercial')),
  scope_id text NOT NULL,
  enabled boolean NOT NULL DEFAULT false,
  owner text NOT NULL,
  purpose text NOT NULL,
  rollback_behavior text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (flag_key, scope_type, scope_id)
);

CREATE TABLE IF NOT EXISTS triapp.webhook_receipts (
  id text PRIMARY KEY,
  provider text NOT NULL,
  external_event_id text NOT NULL,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  signature_verified boolean NOT NULL,
  payload_sha256 text NOT NULL,
  status text NOT NULL CHECK (status IN ('accepted', 'processed', 'rejected', 'duplicate')),
  received_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider, external_event_id)
);

CREATE INDEX IF NOT EXISTS idx_triapp_webhook_receipts_workspace_received
  ON triapp.webhook_receipts (workspace_id, received_at DESC);

CREATE TABLE IF NOT EXISTS triapp.private_assets (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  owner_user_id text NOT NULL,
  asset_type text NOT NULL CHECK (asset_type IN ('digital_product', 'art_design', 'video', 'image', 'document', 'software_artifact', 'agent_evidence')),
  filename text NOT NULL,
  mime_type text NOT NULL,
  byte_size bigint NOT NULL CHECK (byte_size >= 0),
  sha256_checksum text NOT NULL,
  storage_key text NOT NULL UNIQUE,
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  metadata_json text NOT NULL DEFAULT '{}',
  deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_triapp_private_assets_workspace_type
  ON triapp.private_assets (workspace_id, asset_type);

DROP TRIGGER IF EXISTS trg_set_updated_at ON triapp.feature_flags;
CREATE TRIGGER trg_set_updated_at
  BEFORE UPDATE ON triapp.feature_flags
  FOR EACH ROW EXECUTE FUNCTION triapp.set_updated_at();

DROP TRIGGER IF EXISTS trg_set_updated_at ON triapp.private_assets;
CREATE TRIGGER trg_set_updated_at
  BEFORE UPDATE ON triapp.private_assets
  FOR EACH ROW EXECUTE FUNCTION triapp.set_updated_at();

ALTER TABLE triapp.feature_flags ENABLE ROW LEVEL SECURITY;
ALTER TABLE triapp.webhook_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE triapp.private_assets ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS feature_flags_auth_select ON triapp.feature_flags;
CREATE POLICY feature_flags_auth_select
  ON triapp.feature_flags
  FOR SELECT
  TO authenticated
  USING (
    scope_type IN ('global', 'environment', 'provider', 'agent', 'commercial')
    OR (
      scope_type = 'workspace'
      AND EXISTS (
        SELECT 1 FROM triapp.workspace_memberships wm
        WHERE wm.workspace_id = feature_flags.scope_id
          AND wm.user_id = (select auth.uid())::text
      )
    )
  );

DROP POLICY IF EXISTS webhook_receipts_member_select ON triapp.webhook_receipts;
CREATE POLICY webhook_receipts_member_select
  ON triapp.webhook_receipts
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM triapp.workspace_memberships wm
      WHERE wm.workspace_id = webhook_receipts.workspace_id
        AND wm.user_id = (select auth.uid())::text
    )
  );

DROP POLICY IF EXISTS private_assets_member_select ON triapp.private_assets;
CREATE POLICY private_assets_member_select
  ON triapp.private_assets
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM triapp.workspace_memberships wm
      WHERE wm.workspace_id = private_assets.workspace_id
        AND wm.user_id = (select auth.uid())::text
    )
  );

GRANT ALL ON ALL TABLES IN SCHEMA triapp TO service_role;
GRANT SELECT ON ALL TABLES IN SCHEMA triapp TO authenticated;
