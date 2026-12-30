BEGIN;

CREATE TABLE IF NOT EXISTS public.matti_invite_codes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT NOT NULL UNIQUE,
  label TEXT NOT NULL DEFAULT '招待コード',
  passphrase_hash TEXT NOT NULL,
  school_name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'member'
    CHECK (role IN ('member', 'sub_mod', 'admin')),
  max_uses INTEGER NOT NULL CHECK (max_uses > 0),
  used_count INTEGER NOT NULL DEFAULT 0
    CHECK (used_count >= 0 AND used_count <= max_uses),
  expires_at TIMESTAMPTZ NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT matti_invite_codes_sha256 CHECK (code ~ '^[0-9a-f]{64}$')
);

ALTER TABLE public.matti_invite_codes
  ADD COLUMN IF NOT EXISTS label TEXT NOT NULL DEFAULT '招待コード';

ALTER TABLE public.matti_profiles
  ADD COLUMN IF NOT EXISTS role TEXT NOT NULL DEFAULT 'member',
  ADD COLUMN IF NOT EXISTS fiscal_year INTEGER NOT NULL
    DEFAULT (EXTRACT(YEAR FROM timezone('Asia/Tokyo', now()))
      - CASE WHEN EXTRACT(MONTH FROM timezone('Asia/Tokyo', now())) < 4 THEN 1 ELSE 0 END),
  ADD COLUMN IF NOT EXISTS muted_until TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS invite_code_id UUID
    REFERENCES public.matti_invite_codes(id) ON DELETE SET NULL;

UPDATE public.matti_profiles
SET role = 'sub_mod'
WHERE role = 'moderator';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.matti_profiles'::regclass
      AND conname = 'matti_profiles_role_check'
  ) THEN
    ALTER TABLE public.matti_profiles
      ADD CONSTRAINT matti_profiles_role_check
      CHECK (role IN ('member', 'sub_mod', 'admin'));
  END IF;
END;
$$;

ALTER TABLE public.matti_tables
  ADD COLUMN IF NOT EXISTS current_topic TEXT,
  ADD COLUMN IF NOT EXISTS topic_updated_at TIMESTAMPTZ;

-- Existing matti_profiles.user_id is TEXT, so profile-linked IDs must also be TEXT.
CREATE TABLE IF NOT EXISTS public.matti_sessions (
  token_hash TEXT PRIMARY KEY
    CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  user_id TEXT NOT NULL
    REFERENCES public.matti_profiles(user_id) ON DELETE CASCADE,
  invite_code_id UUID
    REFERENCES public.matti_invite_codes(id) ON DELETE SET NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS matti_sessions_user_id_idx
  ON public.matti_sessions(user_id);

CREATE TABLE IF NOT EXISTS public.matti_reports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reporter_id TEXT NOT NULL
    REFERENCES public.matti_profiles(user_id) ON DELETE CASCADE,
  target_user_id TEXT NOT NULL
    REFERENCES public.matti_profiles(user_id) ON DELETE CASCADE,
  table_id TEXT NOT NULL,
  reason TEXT NOT NULL CHECK (char_length(reason) <= 280),
  status TEXT NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'reviewing', 'resolved', 'dismissed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS matti_reports_status_created_idx
  ON public.matti_reports(status, created_at DESC);

CREATE TABLE IF NOT EXISTS public.matti_safety_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_type TEXT NOT NULL CHECK (event_type IN ('filter_block', 'ai_warning')),
  table_id TEXT NOT NULL,
  excerpt TEXT NOT NULL CHECK (char_length(excerpt) <= 120),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS matti_safety_events_created_idx
  ON public.matti_safety_events(created_at DESC);

CREATE TABLE IF NOT EXISTS public.matti_school_registrations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_name TEXT NOT NULL CHECK (char_length(school_name) <= 100),
  club_name TEXT NOT NULL CHECK (char_length(club_name) <= 80),
  applicant_name TEXT NOT NULL CHECK (char_length(applicant_name) <= 80),
  applicant_role TEXT NOT NULL CHECK (char_length(applicant_role) <= 40),
  applicant_email TEXT NOT NULL CHECK (char_length(applicant_email) <= 254),
  advisor_email TEXT NOT NULL CHECK (char_length(advisor_email) <= 254),
  activity_memo TEXT NOT NULL DEFAULT '' CHECK (char_length(activity_memo) <= 1000),
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'rejected')),
  notification_status TEXT NOT NULL DEFAULT 'not_sent'
    CHECK (notification_status IN ('not_sent', 'pending', 'sent', 'failed')),
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  decided_at TIMESTAMPTZ,
  decided_by TEXT REFERENCES public.matti_profiles(user_id) ON DELETE SET NULL,
  invite_code_id UUID REFERENCES public.matti_invite_codes(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS matti_school_registrations_status_submitted_idx
  ON public.matti_school_registrations(status, submitted_at DESC);

CREATE TABLE IF NOT EXISTS public.matti_school_setup_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  registration_id UUID NOT NULL
    REFERENCES public.matti_school_registrations(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE
    CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS matti_school_setup_tokens_registration_idx
  ON public.matti_school_setup_tokens(registration_id);

CREATE OR REPLACE FUNCTION public.matti_claim_school_registration(
  p_registration_id UUID,
  p_token_hash TEXT,
  p_expires_at TIMESTAMPTZ,
  p_decided_by TEXT
)
RETURNS TABLE (
  registration_id UUID,
  school_name TEXT,
  applicant_name TEXT,
  applicant_email TEXT,
  advisor_email TEXT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  registration public.matti_school_registrations%ROWTYPE;
BEGIN
  SELECT * INTO registration
  FROM public.matti_school_registrations AS application
  WHERE application.id = p_registration_id
  FOR UPDATE;

  IF NOT FOUND OR registration.status <> 'pending' THEN
    RETURN;
  END IF;

  IF p_expires_at <= statement_timestamp()
    OR p_expires_at > statement_timestamp() + INTERVAL '24 hours 5 seconds'
    OR p_token_hash !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'Invalid school setup token parameters';
  END IF;

  INSERT INTO public.matti_school_setup_tokens (
    registration_id, token_hash, expires_at
  ) VALUES (
    registration.id, p_token_hash, p_expires_at
  );

  UPDATE public.matti_school_registrations AS application
  SET status = 'approved',
      notification_status = 'pending',
      decided_at = statement_timestamp(),
      decided_by = p_decided_by,
      invite_code_id = NULL
  WHERE application.id = p_registration_id;

  RETURN QUERY
  SELECT registration.id, registration.school_name, registration.applicant_name,
         registration.applicant_email, registration.advisor_email;
END;
$$;

CREATE OR REPLACE FUNCTION public.matti_complete_school_setup(
  p_token_hash TEXT,
  p_user_id UUID,
  p_session_hash TEXT,
  p_nickname TEXT,
  p_avatar TEXT,
  p_part TEXT,
  p_favorite_band TEXT,
  p_bio TEXT
)
RETURNS TABLE (
  user_id UUID,
  nickname TEXT,
  avatar TEXT,
  school_name TEXT,
  part TEXT,
  favorite_band TEXT,
  bio TEXT,
  role TEXT,
  fiscal_year INTEGER,
  muted_until TIMESTAMPTZ,
  invite_code_id UUID,
  expires_at TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  registration_id UUID;
  registration_school_name TEXT;
  session_expiry TIMESTAMPTZ;
BEGIN
  IF p_token_hash !~ '^[0-9a-f]{64}$'
    OR p_session_hash !~ '^[0-9a-f]{64}$' THEN
    RETURN;
  END IF;

  UPDATE public.matti_school_setup_tokens AS setup_token
  SET used_at = statement_timestamp()
  WHERE setup_token.token_hash = p_token_hash
    AND setup_token.used_at IS NULL
    AND setup_token.expires_at > statement_timestamp()
  RETURNING setup_token.registration_id INTO registration_id;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  SELECT application.school_name
  INTO registration_school_name
  FROM public.matti_school_registrations AS application
  WHERE application.id = registration_id
    AND application.status = 'approved';

  IF NOT FOUND THEN
    RETURN;
  END IF;

  session_expiry := statement_timestamp() + INTERVAL '7 days';

  INSERT INTO public.matti_profiles (
    user_id, nickname, avatar, school_name, part, favorite_band, bio,
    auth_provider, updated_at, role, fiscal_year, muted_until, invite_code_id
  ) VALUES (
    p_user_id::TEXT, p_nickname, p_avatar, registration_school_name, p_part,
    p_favorite_band, p_bio, 'invite', statement_timestamp(),
    'member',
    EXTRACT(YEAR FROM timezone('Asia/Tokyo', statement_timestamp()))::INTEGER
      - CASE
          WHEN EXTRACT(MONTH FROM timezone('Asia/Tokyo', statement_timestamp())) < 4 THEN 1
          ELSE 0
        END,
    NULL, NULL
  );

  INSERT INTO public.matti_sessions(token_hash, user_id, invite_code_id, expires_at)
  VALUES (p_session_hash, p_user_id::TEXT, NULL, session_expiry);

  RETURN QUERY
  SELECT profile.user_id::UUID, profile.nickname::TEXT, profile.avatar::TEXT,
         profile.school_name::TEXT, profile.part::TEXT,
         profile.favorite_band::TEXT, profile.bio::TEXT, profile.role::TEXT,
         profile.fiscal_year, profile.muted_until, profile.invite_code_id,
         session_expiry
  FROM public.matti_profiles AS profile
  WHERE profile.user_id = p_user_id::TEXT;
END;
$$;

CREATE OR REPLACE FUNCTION public.matti_join_with_invite(
  p_code_hash TEXT,
  p_user_id UUID,
  p_token_hash TEXT,
  p_nickname TEXT,
  p_avatar TEXT,
  p_part TEXT,
  p_favorite_band TEXT,
  p_bio TEXT
)
RETURNS TABLE (
  user_id UUID,
  nickname TEXT,
  avatar TEXT,
  school_name TEXT,
  part TEXT,
  favorite_band TEXT,
  bio TEXT,
  role TEXT,
  fiscal_year INTEGER,
  muted_until TIMESTAMPTZ,
  invite_code_id UUID,
  expires_at TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  invitation public.matti_invite_codes%ROWTYPE;
  current_fiscal_year INTEGER;
  session_expiry TIMESTAMPTZ;
BEGIN
  UPDATE public.matti_invite_codes AS invite
  SET used_count = invite.used_count + 1
  WHERE invite.code = p_code_hash
    AND invite.is_active
    AND invite.expires_at > statement_timestamp()
    AND invite.used_count < invite.max_uses
  RETURNING invite.* INTO invitation;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  current_fiscal_year :=
    EXTRACT(YEAR FROM timezone('Asia/Tokyo', statement_timestamp()))::INTEGER
    - CASE
        WHEN EXTRACT(MONTH FROM timezone('Asia/Tokyo', statement_timestamp())) < 4 THEN 1
        ELSE 0
      END;
  session_expiry := LEAST(
    statement_timestamp() + INTERVAL '7 days',
    invitation.expires_at
  );

  INSERT INTO public.matti_profiles (
    user_id, nickname, avatar, school_name, part, favorite_band, bio,
    auth_provider, updated_at, role, fiscal_year, muted_until, invite_code_id
  ) VALUES (
    p_user_id::TEXT, p_nickname, p_avatar, invitation.school_name, p_part,
    p_favorite_band, p_bio, 'invite', statement_timestamp(),
    invitation.role, current_fiscal_year, NULL, invitation.id
  );

  INSERT INTO public.matti_sessions(token_hash, user_id, invite_code_id, expires_at)
  VALUES (p_token_hash, p_user_id::TEXT, invitation.id, session_expiry);

  RETURN QUERY
  SELECT profile.user_id::UUID, profile.nickname::TEXT, profile.avatar::TEXT,
         profile.school_name::TEXT, profile.part::TEXT,
         profile.favorite_band::TEXT, profile.bio::TEXT, profile.role::TEXT,
         profile.fiscal_year, profile.muted_until, profile.invite_code_id,
         session_expiry
  FROM public.matti_profiles AS profile
  WHERE profile.user_id = p_user_id::TEXT;
END;
$$;

CREATE OR REPLACE FUNCTION public.matti_validate_session(p_token_hash TEXT)
RETURNS TABLE (
  user_id UUID,
  nickname TEXT,
  avatar TEXT,
  school_name TEXT,
  part TEXT,
  favorite_band TEXT,
  bio TEXT,
  role TEXT,
  fiscal_year INTEGER,
  muted_until TIMESTAMPTZ,
  invite_code_id UUID,
  expires_at TIMESTAMPTZ
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT profile.user_id::UUID, profile.nickname::TEXT, profile.avatar::TEXT,
         profile.school_name::TEXT, profile.part::TEXT,
         profile.favorite_band::TEXT, profile.bio::TEXT, profile.role::TEXT,
         profile.fiscal_year, profile.muted_until, profile.invite_code_id,
         session_row.expires_at
  FROM public.matti_sessions AS session_row
  JOIN public.matti_profiles AS profile ON profile.user_id = session_row.user_id
  LEFT JOIN public.matti_invite_codes AS invite ON invite.id = session_row.invite_code_id
  WHERE session_row.token_hash = p_token_hash
    AND session_row.revoked_at IS NULL
    AND session_row.expires_at > statement_timestamp()
    AND (session_row.invite_code_id IS NULL OR invite.id IS NOT NULL)
    AND profile.fiscal_year =
      EXTRACT(YEAR FROM timezone('Asia/Tokyo', statement_timestamp()))::INTEGER
      - CASE
          WHEN EXTRACT(MONTH FROM timezone('Asia/Tokyo', statement_timestamp())) < 4 THEN 1
          ELSE 0
        END;
$$;

CREATE OR REPLACE FUNCTION public.matti_clear_daily_chat_state()
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  DELETE FROM public.matti_messages;
  UPDATE public.matti_tables
  SET current_topic = NULL,
      topic_updated_at = NULL;
END;
$$;

DO $$
DECLARE
  table_name TEXT;
  existing_policy RECORD;
  protected_tables TEXT[] := ARRAY[
    'matti_profiles',
    'matti_tables',
    'matti_seats',
    'matti_messages',
    'matti_presence',
    'matti_cards',
    'matti_othello',
    'matti_invite_codes',
    'matti_sessions',
    'matti_reports',
    'matti_safety_events',
    'matti_school_registrations',
    'matti_school_setup_tokens'
  ];
BEGIN
  FOR existing_policy IN
    SELECT tablename, policyname
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = ANY(protected_tables)
  LOOP
    EXECUTE format(
      'DROP POLICY %I ON public.%I',
      existing_policy.policyname,
      existing_policy.tablename
    );
  END LOOP;

  FOREACH table_name IN ARRAY protected_tables LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon, authenticated', table_name);
    EXECUTE format('GRANT ALL ON TABLE public.%I TO service_role', table_name);
    EXECUTE format(
      'CREATE POLICY deny_client_access ON public.%I FOR ALL TO anon, authenticated USING (false) WITH CHECK (false)',
      table_name
    );
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public.matti_join_with_invite(
  TEXT, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT
) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.matti_validate_session(TEXT)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.matti_claim_school_registration(
  UUID, TEXT, TIMESTAMPTZ, TEXT
) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.matti_complete_school_setup(
  TEXT, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.matti_join_with_invite(
  TEXT, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT
) TO service_role;
GRANT EXECUTE ON FUNCTION public.matti_validate_session(TEXT)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.matti_claim_school_registration(
  UUID, TEXT, TIMESTAMPTZ, TEXT
) TO service_role;
GRANT EXECUTE ON FUNCTION public.matti_complete_school_setup(
  TEXT, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT
) TO service_role;
REVOKE ALL ON FUNCTION public.matti_clear_daily_chat_state()
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.matti_clear_daily_chat_state()
  TO service_role;

ALTER DEFAULT PRIVILEGES IN SCHEMA public
  REVOKE ALL ON TABLES FROM anon, authenticated;

DROP FUNCTION IF EXISTS public.matti_approve_school_registration(
  UUID, TEXT, TEXT, INTEGER, TIMESTAMPTZ, TEXT
);

COMMIT;
