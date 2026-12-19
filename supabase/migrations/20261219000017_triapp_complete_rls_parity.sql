-- ============================================================================
-- Migration 000017: Complete RLS & Policy Parity for Cinema & AI Agent Tables
-- Guarantees fresh-database migration replay matches live Supabase Trinityai
-- 68/68 RLS-enabled tables, 68/68 authenticated policies, and 0 anon grants.
-- ============================================================================

ALTER TABLE triapp.brand_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE triapp.product_references ENABLE ROW LEVEL SECURITY;
ALTER TABLE triapp.creative_campaigns ENABLE ROW LEVEL SECURITY;
ALTER TABLE triapp.creative_scenes ENABLE ROW LEVEL SECURITY;
ALTER TABLE triapp.media_generation_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE triapp.editable_timelines ENABLE ROW LEVEL SECURITY;
ALTER TABLE triapp.carousel_compositions ENABLE ROW LEVEL SECURITY;
ALTER TABLE triapp.publication_schedules ENABLE ROW LEVEL SECURITY;
ALTER TABLE triapp.model_registry ENABLE ROW LEVEL SECURITY;
ALTER TABLE triapp.prompt_registry ENABLE ROW LEVEL SECURITY;
ALTER TABLE triapp.knowledge_packs ENABLE ROW LEVEL SECURITY;
ALTER TABLE triapp.inference_cache ENABLE ROW LEVEL SECURITY;
ALTER TABLE triapp.routing_decisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE triapp.subscription_entitlements ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS brand_profiles_member_select ON triapp.brand_profiles;
CREATE POLICY brand_profiles_member_select ON triapp.brand_profiles
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = brand_profiles.workspace_id AND wm.user_id = (SELECT auth.uid())::text));

DROP POLICY IF EXISTS product_references_member_select ON triapp.product_references;
CREATE POLICY product_references_member_select ON triapp.product_references
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = product_references.workspace_id AND wm.user_id = (SELECT auth.uid())::text));

DROP POLICY IF EXISTS creative_campaigns_member_select ON triapp.creative_campaigns;
CREATE POLICY creative_campaigns_member_select ON triapp.creative_campaigns
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = creative_campaigns.workspace_id AND wm.user_id = (SELECT auth.uid())::text));

DROP POLICY IF EXISTS creative_scenes_member_select ON triapp.creative_scenes;
CREATE POLICY creative_scenes_member_select ON triapp.creative_scenes
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = creative_scenes.workspace_id AND wm.user_id = (SELECT auth.uid())::text));

DROP POLICY IF EXISTS media_generation_jobs_member_select ON triapp.media_generation_jobs;
CREATE POLICY media_generation_jobs_member_select ON triapp.media_generation_jobs
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = media_generation_jobs.workspace_id AND wm.user_id = (SELECT auth.uid())::text));

DROP POLICY IF EXISTS editable_timelines_member_select ON triapp.editable_timelines;
CREATE POLICY editable_timelines_member_select ON triapp.editable_timelines
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = editable_timelines.workspace_id AND wm.user_id = (SELECT auth.uid())::text));

DROP POLICY IF EXISTS carousel_compositions_member_select ON triapp.carousel_compositions;
CREATE POLICY carousel_compositions_member_select ON triapp.carousel_compositions
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = carousel_compositions.workspace_id AND wm.user_id = (SELECT auth.uid())::text));

DROP POLICY IF EXISTS publication_schedules_member_select ON triapp.publication_schedules;
CREATE POLICY publication_schedules_member_select ON triapp.publication_schedules
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = publication_schedules.workspace_id AND wm.user_id = (SELECT auth.uid())::text));

DROP POLICY IF EXISTS model_registry_auth_select ON triapp.model_registry;
CREATE POLICY model_registry_auth_select ON triapp.model_registry
  FOR SELECT TO authenticated
  USING (health_status <> 'disabled'::text);

DROP POLICY IF EXISTS prompt_registry_member_select ON triapp.prompt_registry;
CREATE POLICY prompt_registry_member_select ON triapp.prompt_registry
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = prompt_registry.workspace_id AND wm.user_id = (SELECT auth.uid())::text));

DROP POLICY IF EXISTS knowledge_packs_member_select ON triapp.knowledge_packs;
CREATE POLICY knowledge_packs_member_select ON triapp.knowledge_packs
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = knowledge_packs.workspace_id AND wm.user_id = (SELECT auth.uid())::text));

DROP POLICY IF EXISTS inference_cache_member_select ON triapp.inference_cache;
CREATE POLICY inference_cache_member_select ON triapp.inference_cache
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = inference_cache.workspace_id AND wm.user_id = (SELECT auth.uid())::text));

DROP POLICY IF EXISTS routing_decisions_member_select ON triapp.routing_decisions;
CREATE POLICY routing_decisions_member_select ON triapp.routing_decisions
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = routing_decisions.workspace_id AND wm.user_id = (SELECT auth.uid())::text));

DROP POLICY IF EXISTS subscription_entitlements_member_select ON triapp.subscription_entitlements;
CREATE POLICY subscription_entitlements_member_select ON triapp.subscription_entitlements
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM triapp.workspace_memberships wm WHERE wm.workspace_id = subscription_entitlements.workspace_id AND wm.user_id = (SELECT auth.uid())::text));

REVOKE ALL ON TABLE
  triapp.brand_profiles,
  triapp.product_references,
  triapp.creative_campaigns,
  triapp.creative_scenes,
  triapp.media_generation_jobs,
  triapp.editable_timelines,
  triapp.carousel_compositions,
  triapp.publication_schedules,
  triapp.model_registry,
  triapp.prompt_registry,
  triapp.knowledge_packs,
  triapp.inference_cache,
  triapp.routing_decisions,
  triapp.subscription_entitlements
FROM anon;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  triapp.brand_profiles,
  triapp.product_references,
  triapp.creative_campaigns,
  triapp.creative_scenes,
  triapp.media_generation_jobs,
  triapp.editable_timelines,
  triapp.carousel_compositions,
  triapp.publication_schedules,
  triapp.model_registry,
  triapp.prompt_registry,
  triapp.knowledge_packs,
  triapp.inference_cache,
  triapp.routing_decisions,
  triapp.subscription_entitlements
TO authenticated, service_role;
