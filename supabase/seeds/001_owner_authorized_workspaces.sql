-- Part 18 Section 8: Idempotent Owner-Authorized Workspace & Prepaid Budget Commissioning
-- Provisions ONLY the 7 owner-authorized workspaces and prepaid-only budget policies.
-- Zero invented sales, zero fake customers, zero fabricated financial metrics.
-- Preserves all legacy public.* tables and unrelated projects untouched.

-- A-011: owner identity must be explicit, never "the first auth user".
-- Set exactly one before running, e.g.:
--   SET app.seed_owner_email = 'owner@example.com';   -- or
--   SET app.seed_owner_user_id = '<auth.users uuid>';
-- (mirrors TRINITY_SEED_OWNER_EMAIL / TRINITY_SEED_OWNER_USER_ID env vars)
DO $$
DECLARE
  v_owner_id text;
  v_owner_email text := nullif(current_setting('app.seed_owner_email', true), '');
  v_owner_uuid text := nullif(current_setting('app.seed_owner_user_id', true), '');
  v_now timestamptz := now();
BEGIN
  IF v_owner_uuid IS NOT NULL THEN
    SELECT id::text INTO v_owner_id FROM auth.users WHERE id::text = v_owner_uuid;
  ELSIF v_owner_email IS NOT NULL THEN
    SELECT id::text INTO v_owner_id FROM auth.users WHERE lower(email) = lower(v_owner_email);
  ELSE
    RAISE EXCEPTION 'Seed owner not configured: SET app.seed_owner_email or app.seed_owner_user_id (fail-closed, A-011)';
  END IF;
  IF v_owner_id IS NULL THEN
    RAISE EXCEPTION 'Configured seed owner not found in auth.users';
  END IF;

  INSERT INTO triapp.workspaces (id, slug, name, created_at) VALUES
    ('ws-personal-hq',       'personal-hq',        'Personal HQ',        v_now),
    ('ws-trinity-ad',        'trinity-ad',         'Trinity Ad',         v_now),
    ('ws-trinity-to-start',  'trinity-to-start',   'Trinity To Start',   v_now),
    ('ws-trinity-action-lab','trinity-action-lab', 'Trinity Action Lab', v_now),
    ('ws-telegram-academy',  'telegram-academy',   'Telegram Academy',   v_now),
    ('ws-petwise',           'petwise',            'PETWISE',            v_now),
    ('ws-atome-design',      'atome-design',       'Atomé Design',       v_now)
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO triapp.workspace_memberships (workspace_id, user_id, role, created_at) VALUES
    ('ws-personal-hq',        v_owner_id, 'owner', v_now),
    ('ws-trinity-ad',         v_owner_id, 'owner', v_now),
    ('ws-trinity-to-start',   v_owner_id, 'owner', v_now),
    ('ws-trinity-action-lab', v_owner_id, 'owner', v_now),
    ('ws-telegram-academy',   v_owner_id, 'owner', v_now),
    ('ws-petwise',            v_owner_id, 'owner', v_now),
    ('ws-atome-design',       v_owner_id, 'owner', v_now)
  ON CONFLICT (workspace_id, user_id) DO NOTHING;

  INSERT INTO triapp.budget_policies (workspace_id, prepaid_only, daily_cap_cents, weekly_cap_cents, monthly_cap_cents, updated_at) VALUES
    ('ws-personal-hq',        true, 500, 2000, 5000, v_now),
    ('ws-trinity-ad',         true, 500, 2000, 5000, v_now),
    ('ws-trinity-to-start',   true, 500, 2000, 5000, v_now),
    ('ws-trinity-action-lab', true, 500, 2000, 5000, v_now),
    ('ws-telegram-academy',   true, 500, 2000, 5000, v_now),
    ('ws-petwise',            true, 500, 2000, 5000, v_now),
    ('ws-atome-design',       true, 500, 2000, 5000, v_now)
  ON CONFLICT (workspace_id) DO NOTHING;
END $$;
