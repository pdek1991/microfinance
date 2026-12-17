-- ============================================================================
-- fix_admin_users.sql
-- Run this in Supabase SQL Editor to ensure:
--   - pdek    (password: pdek)    is active ADMIN
--   - dmkadam (password: dmkadam) is active ADMIN
-- without touching any customer or loan data.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Recreate verify_user_password cleanly supporting both public and extensions schemas
CREATE OR REPLACE FUNCTION public.verify_user_password(
  p_identifier TEXT,
  p_password TEXT
)
RETURNS TABLE (
  id UUID,
  username TEXT,
  full_name TEXT,
  email TEXT,
  role TEXT,
  is_active BOOLEAN
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, extensions
AS $$
  SELECT
    p.id,
    p.username,
    p.full_name,
    p.email,
    p.role,
    p.is_active
  FROM public.profiles p
  WHERE (
    LOWER(COALESCE(p.username, '')) = LOWER(TRIM(p_identifier))
    OR LOWER(p.email) = LOWER(TRIM(p_identifier))
  )
    AND p.is_active = true
    AND p.password_hash IS NOT NULL
    AND p.password_hash = crypt(p_password, p.password_hash)
  LIMIT 1;
$$;

DO $$
DECLARE
  v_pdek_id UUID;
  v_dmkadam_id UUID;
  v_pdek_hash TEXT := crypt('pdek', gen_salt('bf'));
  v_dmkadam_hash TEXT := crypt('dmkadam', gen_salt('bf'));
BEGIN
  -- 1. Fix / Create pdek (password: pdek)
  SELECT id INTO v_pdek_id FROM auth.users WHERE LOWER(email) = 'pdek@microfinance.local' LIMIT 1;
  IF v_pdek_id IS NULL THEN
    v_pdek_id := gen_random_uuid();
    INSERT INTO auth.users (
      instance_id, id, aud, role, email, encrypted_password,
      email_confirmed_at, raw_app_meta_data, raw_user_meta_data,
      created_at, updated_at, confirmation_token, recovery_token, email_change_token_new, email_change
    )
    VALUES (
      '00000000-0000-0000-0000-000000000000',
      v_pdek_id, 'authenticated', 'authenticated',
      'pdek@microfinance.local', v_pdek_hash,
      NOW(),
      '{"provider":"email","providers":["email"]}'::jsonb,
      '{"username":"pdek","full_name":"pdek"}'::jsonb,
      NOW(), NOW(), '', '', '', ''
    );

    INSERT INTO auth.identities (
      id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at
    )
    VALUES (
      gen_random_uuid(), v_pdek_id, v_pdek_id::TEXT,
      jsonb_build_object('sub', v_pdek_id::TEXT, 'email', 'pdek@microfinance.local'),
      'email', NOW(), NOW(), NOW()
    )
    ON CONFLICT DO NOTHING;
  ELSE
    UPDATE auth.users
    SET encrypted_password = v_pdek_hash,
        email_confirmed_at = COALESCE(email_confirmed_at, NOW()),
        updated_at = NOW()
    WHERE id = v_pdek_id;
  END IF;

  INSERT INTO public.profiles (id, username, full_name, email, role, password_hash, is_active)
  VALUES (v_pdek_id, 'pdek', 'pdek', 'pdek@microfinance.local', 'ADMIN', v_pdek_hash, true)
  ON CONFLICT (id) DO UPDATE SET
    username = 'pdek',
    full_name = 'pdek',
    role = 'ADMIN',
    password_hash = v_pdek_hash,
    is_active = true;

  -- 2. Fix / Create dmkadam (password: dmkadam)
  SELECT id INTO v_dmkadam_id FROM auth.users WHERE LOWER(email) = 'dmkadam@microfinance.local' LIMIT 1;
  IF v_dmkadam_id IS NULL THEN
    v_dmkadam_id := gen_random_uuid();
    INSERT INTO auth.users (
      instance_id, id, aud, role, email, encrypted_password,
      email_confirmed_at, raw_app_meta_data, raw_user_meta_data,
      created_at, updated_at, confirmation_token, recovery_token, email_change_token_new, email_change
    )
    VALUES (
      '00000000-0000-0000-0000-000000000000',
      v_dmkadam_id, 'authenticated', 'authenticated',
      'dmkadam@microfinance.local', v_dmkadam_hash,
      NOW(),
      '{"provider":"email","providers":["email"]}'::jsonb,
      '{"username":"dmkadam","full_name":"dmkadam"}'::jsonb,
      NOW(), NOW(), '', '', '', ''
    );

    INSERT INTO auth.identities (
      id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at
    )
    VALUES (
      gen_random_uuid(), v_dmkadam_id, v_dmkadam_id::TEXT,
      jsonb_build_object('sub', v_dmkadam_id::TEXT, 'email', 'dmkadam@microfinance.local'),
      'email', NOW(), NOW(), NOW()
    )
    ON CONFLICT DO NOTHING;
  ELSE
    UPDATE auth.users
    SET encrypted_password = v_dmkadam_hash,
        email_confirmed_at = COALESCE(email_confirmed_at, NOW()),
        updated_at = NOW()
    WHERE id = v_dmkadam_id;
  END IF;

  INSERT INTO public.profiles (id, username, full_name, email, role, password_hash, is_active)
  VALUES (v_dmkadam_id, 'dmkadam', 'dmkadam', 'dmkadam@microfinance.local', 'ADMIN', v_dmkadam_hash, true)
  ON CONFLICT (id) DO UPDATE SET
    username = 'dmkadam',
    full_name = 'dmkadam',
    role = 'ADMIN',
    password_hash = v_dmkadam_hash,
    is_active = true;
END $$;
