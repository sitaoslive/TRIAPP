-- ============================================================================
-- Migration 000022: APEX OMNI 12.0 Section 23 — Durable Multi-Instance Voice
-- Sessions Table (`triapp.voice_sessions`).
-- Brings triapp schema to 84/84 tables with 84/84 RLS & 0 anon grants.
-- ============================================================================

CREATE TABLE IF NOT EXISTS triapp.voice_sessions (
  session_id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES triapp.workspaces(id) ON DELETE CASCADE,
  owner_user_id text NOT NULL,
  language text NOT NULL DEFAULT 'es' CHECK (language IN ('es', 'en')),
  audio_state text NOT NULL DEFAULT 'idle' CHECK (audio_state IN ('idle', 'speaking', 'interrupted')),
  operation_state text NOT NULL DEFAULT 'idle' CHECK (operation_state IN ('idle', 'running', 'completed', 'cancelled')),
  active_operation_id text,
  last_result_json text,
  turn_count integer NOT NULL DEFAULT 0 CHECK (turn_count >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_triapp_voice_sessions_ws_owner
  ON triapp.voice_sessions (workspace_id, owner_user_id, updated_at DESC);

ALTER TABLE triapp.voice_sessions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS voice_sessions_owner_select ON triapp.voice_sessions;
CREATE POLICY voice_sessions_owner_select ON triapp.voice_sessions
  FOR SELECT TO authenticated
  USING (
    owner_user_id = (SELECT auth.uid())::text
    AND EXISTS (
      SELECT 1 FROM triapp.workspace_memberships wm
      WHERE wm.workspace_id = voice_sessions.workspace_id
        AND wm.user_id = (SELECT auth.uid())::text
    )
  );

REVOKE ALL ON TABLE triapp.voice_sessions FROM anon;
