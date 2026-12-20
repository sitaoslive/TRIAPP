-- Legacy inspections remain readable but cannot certify a mission without a trusted binding.
ALTER TABLE triapp.quality_inspections ADD COLUMN IF NOT EXISTS artifact_binding_json text;
REVOKE INSERT, UPDATE, DELETE ON triapp.quality_inspections FROM anon, authenticated, PUBLIC;
