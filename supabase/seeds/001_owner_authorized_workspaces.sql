-- Part 18 Section 8: Idempotent Owner-Authorized Workspace & Prepaid Budget Commissioning
-- Provisions ONLY the 7 owner-authorized workspaces and prepaid-only budget policies.
-- Zero invented sales, zero fake customers, zero fabricated financial metrics.
-- Preserves all legacy public.* tables and unrelated projects untouched.

DO $$
DECLARE
  v_owner_id text;
  v_now timestamptz := now();
BEGIN
  SELECT id::text INTO v_owner_id FROM auth.users ORDER BY created_at ASC LIMIT 1;
  IF v_owner_id IS NULL THEN
    RAISE EXCEPTION 'No authenticated owner user found in auth.users';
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
