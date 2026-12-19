-- Private artifact bytes, accessible exclusively through authenticated backend authorization.
CREATE TABLE IF NOT EXISTS triapp.private_asset_payloads (
  asset_id text PRIMARY KEY REFERENCES triapp.private_assets(id) ON DELETE CASCADE,
  payload bytea NOT NULL
);
ALTER TABLE triapp.private_asset_payloads ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON triapp.private_asset_payloads FROM anon, authenticated, PUBLIC;
DROP POLICY IF EXISTS asset_payload_backend_only ON triapp.private_asset_payloads;
CREATE POLICY asset_payload_backend_only ON triapp.private_asset_payloads
  AS RESTRICTIVE FOR ALL TO authenticated USING (false) WITH CHECK (false);
