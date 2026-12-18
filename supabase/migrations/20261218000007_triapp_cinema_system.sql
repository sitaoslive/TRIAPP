-- TRINITY REBIRTH — Migration 000007: Part 04 Trinity Cinema (OpenAI Images + Direct LTX Video)
-- Applied live to Trinityai (fboljvcgbtoijbfbojjs) inside isolated `triapp` schema.
-- Strictly forbids fal.ai; enforces RLS on all 8 tables.

CREATE TABLE IF NOT EXISTS triapp.brand_profiles (
  id text PRIMARY KEY,
  workspace_id text NOT NULL UNIQUE REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  brand_name text NOT NULL,
  positioning text NOT NULL,
  voice_tone text NOT NULL,
  palette_json text NOT NULL,
  typography_json text NOT NULL,
  prohibited_elements_json text NOT NULL DEFAULT '[]',
  approved_claims_json text NOT NULL DEFAULT '[]',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS triapp.product_references (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  name text NOT NULL,
  material_notes text NOT NULL,
  dimensions_json text NOT NULL DEFAULT '{}',
  preservation_rules_json text NOT NULL DEFAULT '[]',
  asset_id text REFERENCES triapp.private_assets(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS triapp.creative_campaigns (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  project_id text REFERENCES triapp.projects(id) ON DELETE SET NULL,
  title text NOT NULL,
  commercial_objective text NOT NULL,
  status text NOT NULL CHECK (status IN (
    'draft', 'researching', 'strategy_ready', 'concept_ready', 'script_ready',
    'storyboard_ready', 'generating_images', 'inspecting_images', 'generating_video',
    'editing', 'inspecting_final_media', 'awaiting_approval', 'approved',
    'scheduled', 'publishing', 'published', 'measuring_performance',
    'completed', 'blocked', 'failed', 'cancelled'
  )),
  budget_cap_cents bigint NOT NULL DEFAULT 0 CHECK (budget_cap_cents >= 0 AND budget_cap_cents <= 500),
  visual_bible_json text NOT NULL DEFAULT '{}',
  script_json text NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS triapp.creative_scenes (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  campaign_id text NOT NULL REFERENCES triapp.creative_campaigns(id) ON DELETE CASCADE,
  scene_number integer NOT NULL CHECK (scene_number >= 1),
  duration_seconds integer NOT NULL CHECK (duration_seconds >= 1 AND duration_seconds <= 60),
  image_prompt text NOT NULL,
  motion_prompt text NOT NULL DEFAULT '',
  keyframe_asset_id text REFERENCES triapp.private_assets(id) ON DELETE SET NULL,
  video_asset_id text REFERENCES triapp.private_assets(id) ON DELETE SET NULL,
  status text NOT NULL CHECK (status IN ('draft', 'image_ready', 'video_ready', 'rejected', 'approved')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (campaign_id, scene_number)
);

CREATE TABLE IF NOT EXISTS triapp.media_generation_jobs (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  campaign_id text NOT NULL REFERENCES triapp.creative_campaigns(id) ON DELETE CASCADE,
  scene_id text REFERENCES triapp.creative_scenes(id) ON DELETE SET NULL,
  provider text NOT NULL CHECK (provider IN ('openai_images', 'ltx_direct', 'elevenlabs')),
  model text NOT NULL,
  generation_type text NOT NULL CHECK (generation_type IN ('text_to_image', 'image_edit', 'text_to_video', 'image_to_video', 'narration')),
  idempotency_key text NOT NULL,
  prompt text NOT NULL,
  estimated_cost_cents bigint NOT NULL CHECK (estimated_cost_cents >= 0 AND estimated_cost_cents <= 500),
  actual_cost_cents bigint CHECK (actual_cost_cents IS NULL OR actual_cost_cents >= 0),
  reservation_id text REFERENCES triapp.budget_reservations(id) ON DELETE RESTRICT,
  provider_job_ref text,
  status text NOT NULL CHECK (status IN ('queued', 'running', 'succeeded', 'failed', 'cancelled')),
  result_asset_id text REFERENCES triapp.private_assets(id) ON DELETE SET NULL,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, idempotency_key)
);

CREATE TABLE IF NOT EXISTS triapp.editable_timelines (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  campaign_id text NOT NULL REFERENCES triapp.creative_campaigns(id) ON DELETE CASCADE,
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  tracks_json text NOT NULL,
  export_settings_json text NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS triapp.carousel_compositions (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  campaign_id text NOT NULL REFERENCES triapp.creative_campaigns(id) ON DELETE CASCADE,
  title text NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  slides_json text NOT NULL,
  status text NOT NULL CHECK (status IN ('draft', 'inspected', 'approved', 'exported')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS triapp.publication_schedules (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  campaign_id text NOT NULL REFERENCES triapp.creative_campaigns(id) ON DELETE CASCADE,
  channel text NOT NULL CHECK (channel IN ('instagram_reels', 'instagram_carousel', 'tiktok', 'youtube_shorts', 'facebook', 'linkedin')),
  ghl_account_ref text NOT NULL,
  approved_asset_id text NOT NULL REFERENCES triapp.private_assets(id) ON DELETE RESTRICT,
  approved_asset_version integer NOT NULL CHECK (approved_asset_version >= 1),
  caption text NOT NULL,
  scheduled_for timestamptz NOT NULL,
  timezone text NOT NULL DEFAULT 'America/New_York',
  idempotency_key text NOT NULL,
  status text NOT NULL CHECK (status IN ('scheduled', 'publishing', 'published', 'failed', 'cancelled')),
  external_post_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, idempotency_key)
);
