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
  ADD COLUMN IF NOT EXISTS school_registration_id UUID;

ALTER TABLE public.matti_invite_codes
  ADD COLUMN IF NOT EXISTS label TEXT NOT NULL DEFAULT '招待コード';

ALTER TABLE public.matti_profiles
  ADD COLUMN IF NOT EXISTS role TEXT NOT NULL DEFAULT 'member',
  ADD COLUMN IF NOT EXISTS avatar_sprite TEXT NOT NULL DEFAULT 'boy_plain',
  ADD COLUMN IF NOT EXISTS fiscal_year INTEGER NOT NULL
    DEFAULT (EXTRACT(YEAR FROM timezone('Asia/Tokyo', now()))
      - CASE WHEN EXTRACT(MONTH FROM timezone('Asia/Tokyo', now())) < 4 THEN 1 ELSE 0 END),
  ADD COLUMN IF NOT EXISTS muted_until TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS invite_code_id UUID
    REFERENCES public.matti_invite_codes(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS activity_area TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS official_instagram_url TEXT,
  ADD COLUMN IF NOT EXISTS official_x_url TEXT,
  ADD COLUMN IF NOT EXISTS official_youtube_url TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.matti_profiles'::regclass
      AND conname = 'matti_profiles_avatar_sprite_check'
  ) THEN
    ALTER TABLE public.matti_profiles
      ADD CONSTRAINT matti_profiles_avatar_sprite_check
      CHECK (avatar_sprite IN ('boy_guitar', 'girl_guitar', 'boy_plain', 'girl_plain'));
  END IF;
END;
$$;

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

CREATE TABLE IF NOT EXISTS public.matti_http_chat_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  table_id TEXT NOT NULL CHECK (table_id IN ('table-1', 'table-2', 'table-3')),
  user_id TEXT NOT NULL REFERENCES public.matti_profiles(user_id) ON DELETE CASCADE,
  nickname TEXT NOT NULL,
  avatar_color TEXT NOT NULL,
  part TEXT NOT NULL,
  body TEXT NOT NULL CHECK (char_length(body) BETWEEN 1 AND 300),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS matti_http_chat_messages_created_idx
  ON public.matti_http_chat_messages(created_at DESC);
CREATE INDEX IF NOT EXISTS matti_http_chat_messages_table_created_idx
  ON public.matti_http_chat_messages(table_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.matti_board_posts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT NOT NULL REFERENCES public.matti_profiles(user_id) ON DELETE CASCADE,
  band_name TEXT NOT NULL CHECK (char_length(band_name) BETWEEN 1 AND 40),
  school_name TEXT NOT NULL,
  part TEXT NOT NULL,
  body TEXT NOT NULL CHECK (char_length(body) BETWEEN 1 AND 180),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS matti_board_posts_expires_created_idx
  ON public.matti_board_posts(expires_at, created_at DESC);

CREATE TABLE IF NOT EXISTS public.matti_room_presence (
  user_id TEXT PRIMARY KEY REFERENCES public.matti_profiles(user_id) ON DELETE CASCADE,
  school_name TEXT NOT NULL,
  x DOUBLE PRECISION NOT NULL CHECK (x BETWEEN 5 AND 95),
  y DOUBLE PRECISION NOT NULL CHECK (y BETWEEN 5 AND 95),
  direction TEXT NOT NULL CHECK (direction IN ('up', 'down', 'left', 'right')),
  sitting_table_id TEXT CHECK (sitting_table_id IS NULL OR sitting_table_id IN ('table-1', 'table-2', 'table-3')),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS matti_room_presence_school_updated_idx
  ON public.matti_room_presence(school_name, updated_at DESC);

CREATE TABLE IF NOT EXISTS public.matti_poll_votes (
  table_id TEXT NOT NULL CHECK (table_id IN ('table-1', 'table-2', 'table-3')),
  user_id TEXT NOT NULL REFERENCES public.matti_profiles(user_id) ON DELETE CASCADE,
  choice SMALLINT NOT NULL CHECK (choice IN (0, 1)),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (table_id, user_id)
);

CREATE TABLE IF NOT EXISTS public.matti_room_overrides (
  target_key TEXT PRIMARY KEY,
  action TEXT NOT NULL CHECK (action IN ('open', 'close')),
  expires_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT matti_room_overrides_target_key_check
    CHECK (target_key = 'all' OR target_key LIKE 'school:%')
);

CREATE INDEX IF NOT EXISTS matti_room_overrides_expires_at_idx
  ON public.matti_room_overrides(expires_at);

CREATE TABLE IF NOT EXISTS public.matti_room_patrol_slots (
  slot_key TEXT PRIMARY KEY,
  status TEXT NOT NULL DEFAULT 'claimed'
    CHECK (status IN ('claimed', 'sent', 'failed')),
  claimed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  sent_at TIMESTAMPTZ
);

INSERT INTO public.matti_room_patrol_slots (slot_key, status, claimed_at, sent_at)
VALUES (
  'poll-interval',
  'sent',
  '1970-01-01 00:00:00+00',
  '1970-01-01 00:00:00+00'
)
ON CONFLICT (slot_key) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.matti_school_registrations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  source TEXT NOT NULL DEFAULT 'school'
    CHECK (source IN ('school', 'tutti')),
  school_name TEXT NOT NULL CHECK (char_length(school_name) <= 100),
  club_name TEXT NOT NULL CHECK (char_length(club_name) <= 80),
  applicant_name TEXT NOT NULL CHECK (char_length(applicant_name) <= 80),
  applicant_role TEXT NOT NULL CHECK (char_length(applicant_role) <= 40),
  applicant_email TEXT NOT NULL CHECK (char_length(applicant_email) <= 254),
  advisor_email TEXT NOT NULL CHECK (char_length(advisor_email) <= 254),
  tutti_admin_email TEXT CHECK (tutti_admin_email IS NULL OR char_length(tutti_admin_email) <= 254),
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

ALTER TABLE public.matti_school_registrations
  ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'school'
    CHECK (source IN ('school', 'tutti')),
  ADD COLUMN IF NOT EXISTS tutti_admin_email TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.matti_school_registrations'::regclass
      AND conname = 'matti_school_registrations_tutti_email_check'
  ) THEN
    ALTER TABLE public.matti_school_registrations
      ADD CONSTRAINT matti_school_registrations_tutti_email_check
      CHECK (
        (source = 'tutti' AND tutti_admin_email IS NOT NULL AND char_length(tutti_admin_email) <= 254)
        OR (source = 'school' AND tutti_admin_email IS NULL)
      );
  END IF;
END;
$$;

CREATE INDEX IF NOT EXISTS matti_school_registrations_status_submitted_idx
  ON public.matti_school_registrations(status, submitted_at DESC);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.matti_invite_codes'::regclass
      AND conname = 'matti_invite_codes_school_registration_id_fkey'
  ) THEN
    ALTER TABLE public.matti_invite_codes
      ADD CONSTRAINT matti_invite_codes_school_registration_id_fkey
      FOREIGN KEY (school_registration_id)
      REFERENCES public.matti_school_registrations(id) ON DELETE SET NULL;
  END IF;
END;
$$;

CREATE INDEX IF NOT EXISTS matti_invite_codes_school_registration_idx
  ON public.matti_invite_codes(school_registration_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.matti_school_settings (
  registration_id UUID PRIMARY KEY
    REFERENCES public.matti_school_registrations(id) ON DELETE CASCADE,
  passphrase_hash TEXT NOT NULL
    CHECK (
      split_part(passphrase_hash, '$', 1) = 'scrypt'
      AND split_part(passphrase_hash, '$', 2) = '16384'
      AND split_part(passphrase_hash, '$', 3) = '8'
      AND split_part(passphrase_hash, '$', 4) = '1'
      AND split_part(passphrase_hash, '$', 5) ~ '^[0-9a-f]{32}$'
      AND split_part(passphrase_hash, '$', 6) ~ '^[0-9a-f]{128}$'
    ),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.matti_school_management_tokens (
  id UUID PRIMARY KEY,
  registration_id UUID NOT NULL
    REFERENCES public.matti_school_registrations(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE
    CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  failed_attempts INTEGER NOT NULL DEFAULT 0 CHECK (failed_attempts >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS matti_school_management_tokens_registration_idx
  ON public.matti_school_management_tokens(registration_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.matti_school_invite_issuances (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  registration_id UUID NOT NULL
    REFERENCES public.matti_school_registrations(id) ON DELETE CASCADE,
  invite_code_id UUID NOT NULL
    REFERENCES public.matti_invite_codes(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS matti_school_invite_issuances_registration_idx
  ON public.matti_school_invite_issuances(registration_id, created_at DESC);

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

ALTER TABLE public.matti_school_setup_tokens
  ADD COLUMN IF NOT EXISTS failed_attempts INTEGER NOT NULL DEFAULT 0
    CHECK (failed_attempts >= 0);

DROP FUNCTION IF EXISTS public.matti_claim_school_registration(UUID, TEXT, TIMESTAMPTZ, TEXT);
DROP FUNCTION IF EXISTS public.matti_claim_school_registration(UUID, TEXT, TIMESTAMPTZ, TEXT, UUID);

CREATE FUNCTION public.matti_claim_school_registration(
  p_registration_id UUID,
  p_token_hash TEXT,
  p_expires_at TIMESTAMPTZ,
  p_decided_by TEXT,
  p_setup_token_id UUID
)
RETURNS TABLE (
  setup_token_id UUID,
  registration_id UUID,
  source TEXT,
  school_name TEXT,
  club_name TEXT,
  applicant_name TEXT,
  applicant_email TEXT,
  advisor_email TEXT,
  tutti_admin_email TEXT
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
    OR p_token_hash !~ '^[0-9a-f]{64}$'
    OR p_setup_token_id IS NULL THEN
    RAISE EXCEPTION 'Invalid school setup token parameters';
  END IF;

  INSERT INTO public.matti_school_setup_tokens (
    id, registration_id, token_hash, expires_at
  ) VALUES (
    p_setup_token_id, registration.id, p_token_hash, p_expires_at
  );

  UPDATE public.matti_school_registrations AS application
  SET status = 'approved',
      notification_status = 'pending',
      decided_at = statement_timestamp(),
      decided_by = p_decided_by,
      invite_code_id = NULL
  WHERE application.id = p_registration_id;

  RETURN QUERY
  SELECT p_setup_token_id, registration.id, registration.source, registration.school_name,
         registration.club_name, registration.applicant_name, registration.applicant_email,
         registration.advisor_email, registration.tutti_admin_email;
END;
$$;

DROP FUNCTION IF EXISTS public.matti_complete_school_setup(
  TEXT, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT
);
DROP FUNCTION IF EXISTS public.matti_complete_school_setup(
  UUID, TEXT, TEXT, TEXT, TEXT, INTEGER, TIMESTAMPTZ
);

DROP FUNCTION IF EXISTS public.matti_get_school_setup_info(UUID, TEXT);

CREATE FUNCTION public.matti_get_school_setup_info(
  p_challenge_id UUID,
  p_token_hash TEXT
)
RETURNS TABLE (school_name TEXT, club_name TEXT, source TEXT)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT application.school_name, application.club_name, application.source
  FROM public.matti_school_setup_tokens AS setup_token
  JOIN public.matti_school_registrations AS application
    ON application.id = setup_token.registration_id
  WHERE setup_token.id = p_challenge_id
    AND setup_token.token_hash = p_token_hash
    AND setup_token.used_at IS NULL
    AND setup_token.expires_at > statement_timestamp()
    AND setup_token.failed_attempts < 5
    AND application.status = 'approved'
    AND application.source = 'tutti'
$$;

CREATE FUNCTION public.matti_complete_school_setup(
  p_challenge_id UUID,
  p_token_hash TEXT,
  p_passphrase_hash TEXT,
  p_invite_code_hash TEXT,
  p_label TEXT,
  p_max_uses INTEGER,
  p_expires_at TIMESTAMPTZ
)
RETURNS TABLE (
  registration_id UUID,
  school_name TEXT,
  club_name TEXT,
  source TEXT,
  invite_code_id UUID,
  max_uses INTEGER,
  expires_at TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  school_registration_id UUID;
  registration_school_name TEXT;
  registration_club_name TEXT;
  registration_source TEXT;
  invite_id UUID;
  invite_max_uses INTEGER;
  invite_expires_at TIMESTAMPTZ;
  invite_label TEXT;
BEGIN
  IF p_token_hash IS NULL OR p_token_hash !~ '^[0-9a-f]{64}$'
    OR p_invite_code_hash IS NULL OR p_invite_code_hash !~ '^[0-9a-f]{64}$'
    OR p_passphrase_hash IS NULL
    OR split_part(p_passphrase_hash, '$', 1) <> 'scrypt'
    OR split_part(p_passphrase_hash, '$', 2) <> '16384'
    OR split_part(p_passphrase_hash, '$', 3) <> '8'
    OR split_part(p_passphrase_hash, '$', 4) <> '1'
    OR split_part(p_passphrase_hash, '$', 5) !~ '^[0-9a-f]{32}$'
    OR split_part(p_passphrase_hash, '$', 6) !~ '^[0-9a-f]{128}$'
    OR p_label IS NULL OR length(p_label) NOT BETWEEN 1 AND 80
    OR p_max_uses IS NULL OR p_max_uses NOT BETWEEN 1 AND 10000
    OR p_expires_at IS NULL OR p_expires_at <= statement_timestamp()
    OR p_expires_at > statement_timestamp() + INTERVAL '3650 days' THEN
    RETURN;
  END IF;

  SELECT setup_token.registration_id
  INTO school_registration_id
  FROM public.matti_school_setup_tokens AS setup_token
  WHERE (p_challenge_id IS NULL OR setup_token.id = p_challenge_id)
    AND setup_token.token_hash = p_token_hash
    AND setup_token.used_at IS NULL
    AND setup_token.expires_at > statement_timestamp()
    AND setup_token.failed_attempts < 5
  FOR UPDATE;

  IF school_registration_id IS NULL THEN
    RETURN;
  END IF;

  SELECT application.school_name, application.club_name, application.source
  INTO registration_school_name, registration_club_name, registration_source
  FROM public.matti_school_registrations AS application
  WHERE application.id = school_registration_id
    AND application.status = 'approved';

  IF NOT FOUND THEN
    RETURN;
  END IF;

  IF registration_source = 'tutti' THEN
    invite_max_uses := 10000;
    invite_expires_at := statement_timestamp() + INTERVAL '3650 days';
    invite_label := 'Tutti専用招待コード';
  ELSE
    IF p_expires_at > statement_timestamp() + INTERVAL '365 days' THEN
      RETURN;
    END IF;
    invite_max_uses := p_max_uses;
    invite_expires_at := p_expires_at;
    invite_label := p_label;
  END IF;

  IF p_challenge_id IS NULL THEN
    UPDATE public.matti_school_setup_tokens AS setup_token
    SET used_at = statement_timestamp()
    WHERE setup_token.token_hash = p_token_hash
      AND setup_token.used_at IS NULL
      AND setup_token.expires_at > statement_timestamp()
      AND setup_token.failed_attempts < 5
    RETURNING setup_token.registration_id INTO school_registration_id;
  ELSE
    UPDATE public.matti_school_setup_tokens AS setup_token
    SET used_at = statement_timestamp()
    WHERE setup_token.id = p_challenge_id
      AND setup_token.token_hash = p_token_hash
      AND setup_token.used_at IS NULL
      AND setup_token.expires_at > statement_timestamp()
      AND setup_token.failed_attempts < 5
    RETURNING setup_token.registration_id INTO school_registration_id;
    IF NOT FOUND THEN
      UPDATE public.matti_school_setup_tokens AS setup_token
      SET failed_attempts = failed_attempts + 1
      WHERE setup_token.id = p_challenge_id
        AND setup_token.used_at IS NULL
        AND setup_token.expires_at > statement_timestamp()
        AND setup_token.failed_attempts < 5;
    END IF;
  END IF;

  IF school_registration_id IS NULL THEN
    RETURN;
  END IF;

  INSERT INTO public.matti_school_settings(registration_id, passphrase_hash)
  VALUES (school_registration_id, p_passphrase_hash);

  INSERT INTO public.matti_invite_codes (
    code, label, passphrase_hash, school_name, role, max_uses, expires_at,
    school_registration_id
  ) VALUES (
    p_invite_code_hash, invite_label, p_passphrase_hash, registration_school_name,
    'member', invite_max_uses, invite_expires_at, school_registration_id
  ) RETURNING id INTO invite_id;

  INSERT INTO public.matti_school_invite_issuances(registration_id, invite_code_id)
  VALUES (school_registration_id, invite_id);

  UPDATE public.matti_school_registrations AS application
  SET invite_code_id = invite_id
  WHERE application.id = school_registration_id;

  RETURN QUERY
  SELECT school_registration_id, registration_school_name, registration_club_name,
         registration_source, invite_id, invite_max_uses, invite_expires_at;
END;
$$;

DROP FUNCTION IF EXISTS public.matti_request_school_management(
  TEXT, TEXT, UUID, TEXT, TIMESTAMPTZ
);

CREATE FUNCTION public.matti_request_school_management(
  p_school_name TEXT,
  p_email TEXT,
  p_challenge_id UUID,
  p_token_hash TEXT,
  p_expires_at TIMESTAMPTZ
)
RETURNS TABLE (
  registration_id UUID,
  school_name TEXT,
  source TEXT,
  applicant_email TEXT,
  advisor_email TEXT,
  tutti_admin_email TEXT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  school_id UUID;
BEGIN
  IF p_school_name IS NULL OR length(trim(p_school_name)) NOT BETWEEN 1 AND 100
    OR p_email IS NULL OR length(trim(p_email)) NOT BETWEEN 3 AND 254
    OR p_challenge_id IS NULL
    OR p_token_hash IS NULL OR p_token_hash !~ '^[0-9a-f]{64}$'
    OR p_expires_at IS NULL OR p_expires_at <= statement_timestamp()
    OR p_expires_at > statement_timestamp() + INTERVAL '21 minutes' THEN
    RETURN;
  END IF;

  SELECT application.id INTO school_id
  FROM public.matti_school_registrations AS application
  WHERE application.status = 'approved'
    AND lower(application.school_name) = lower(trim(p_school_name))
    AND (lower(application.applicant_email) = lower(trim(p_email))
      OR lower(application.advisor_email) = lower(trim(p_email))
      OR lower(application.tutti_admin_email) = lower(trim(p_email)))
  ORDER BY application.decided_at DESC NULLS LAST, application.submitted_at DESC
  LIMIT 1
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  IF (SELECT count(*) FROM public.matti_school_management_tokens AS token
      WHERE token.registration_id = school_id
        AND token.created_at > statement_timestamp() - INTERVAL '10 minutes') >= 3
    OR (SELECT count(*) FROM public.matti_school_management_tokens AS token
      WHERE token.registration_id = school_id
        AND token.created_at > statement_timestamp() - INTERVAL '24 hours') >= 10 THEN
    RETURN;
  END IF;

  UPDATE public.matti_school_management_tokens AS token
  SET used_at = statement_timestamp()
  WHERE token.registration_id = school_id
    AND token.used_at IS NULL;

  INSERT INTO public.matti_school_management_tokens(
    id, registration_id, token_hash, expires_at
  ) VALUES (p_challenge_id, school_id, p_token_hash, p_expires_at);

  RETURN QUERY
  SELECT application.id, application.school_name, application.source,
         application.applicant_email, application.advisor_email, application.tutti_admin_email
  FROM public.matti_school_registrations AS application
  WHERE application.id = school_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.matti_manage_school(
  p_challenge_id UUID,
  p_token_hash TEXT,
  p_action TEXT,
  p_passphrase_hash TEXT,
  p_invite_code_hash TEXT,
  p_label TEXT,
  p_max_uses INTEGER,
  p_expires_at TIMESTAMPTZ
)
RETURNS TABLE (result TEXT, created_invite_id UUID)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  token_row public.matti_school_management_tokens%ROWTYPE;
  application public.matti_school_registrations%ROWTYPE;
  passphrase_valid BOOLEAN;
  invite_id UUID;
  weekly_limit CONSTANT INTEGER := 2;
  monthly_limit CONSTANT INTEGER := 5;
BEGIN
  SELECT * INTO token_row
  FROM public.matti_school_management_tokens AS token
  WHERE token.id = p_challenge_id
  FOR UPDATE;

  IF NOT FOUND OR token_row.used_at IS NOT NULL
    OR token_row.expires_at <= statement_timestamp()
    OR token_row.failed_attempts >= 5 THEN
    RETURN QUERY SELECT 'invalid'::TEXT, NULL::UUID;
    RETURN;
  END IF;

  IF p_token_hash IS NULL OR p_token_hash !~ '^[0-9a-f]{64}$' OR token_row.token_hash <> p_token_hash THEN
    UPDATE public.matti_school_management_tokens AS token
    SET failed_attempts = failed_attempts + 1
    WHERE token.id = p_challenge_id;
    RETURN QUERY SELECT 'invalid'::TEXT, NULL::UUID;
    RETURN;
  END IF;

  SELECT * INTO application
  FROM public.matti_school_registrations AS registration
  WHERE registration.id = token_row.registration_id
    AND registration.status = 'approved'
  FOR UPDATE;

  IF NOT FOUND OR p_action IS NULL OR p_action NOT IN ('rotate', 'change_passphrase') THEN
    RETURN QUERY SELECT 'invalid'::TEXT, NULL::UUID;
    RETURN;
  END IF;

  passphrase_valid := split_part(p_passphrase_hash, '$', 1) = 'scrypt'
    AND split_part(p_passphrase_hash, '$', 2) = '16384'
    AND split_part(p_passphrase_hash, '$', 3) = '8'
    AND split_part(p_passphrase_hash, '$', 4) = '1'
    AND split_part(p_passphrase_hash, '$', 5) ~ '^[0-9a-f]{32}$'
    AND split_part(p_passphrase_hash, '$', 6) ~ '^[0-9a-f]{128}$';

  IF p_action = 'change_passphrase' AND NOT coalesce(passphrase_valid, false) THEN
    RETURN QUERY SELECT 'invalid'::TEXT, NULL::UUID;
    RETURN;
  END IF;

  IF p_action = 'rotate' THEN
    IF p_invite_code_hash IS NULL OR p_invite_code_hash !~ '^[0-9a-f]{64}$'
      OR p_label IS NULL OR length(p_label) NOT BETWEEN 1 AND 80
      OR p_max_uses IS NULL OR p_max_uses NOT BETWEEN 1 AND 10000
      OR p_expires_at IS NULL OR p_expires_at <= statement_timestamp()
      OR p_expires_at > statement_timestamp() + INTERVAL '365 days' THEN
      RETURN QUERY SELECT 'invalid'::TEXT, NULL::UUID;
      RETURN;
    END IF;

    IF (SELECT count(*) FROM public.matti_school_invite_issuances AS issuance
        WHERE issuance.registration_id = token_row.registration_id
          AND issuance.created_at > statement_timestamp() - INTERVAL '7 days') >= weekly_limit
      OR (SELECT count(*) FROM public.matti_school_invite_issuances AS issuance
        WHERE issuance.registration_id = token_row.registration_id
          AND issuance.created_at > statement_timestamp() - INTERVAL '30 days') >= monthly_limit THEN
      RETURN QUERY SELECT 'limit'::TEXT, NULL::UUID;
      RETURN;
    END IF;
  END IF;

  IF p_action = 'rotate' THEN
    PERFORM 1 FROM public.matti_school_settings AS settings
    WHERE settings.registration_id = token_row.registration_id
    FOR UPDATE;
    IF NOT FOUND THEN
      RETURN QUERY SELECT 'invalid'::TEXT, NULL::UUID;
      RETURN;
    END IF;
  ELSE
    UPDATE public.matti_school_settings AS settings
    SET passphrase_hash = p_passphrase_hash,
        updated_at = statement_timestamp()
    WHERE settings.registration_id = token_row.registration_id;
    IF NOT FOUND THEN
      RETURN QUERY SELECT 'invalid'::TEXT, NULL::UUID;
      RETURN;
    END IF;
    UPDATE public.matti_invite_codes AS invite
    SET passphrase_hash = p_passphrase_hash
    WHERE invite.school_registration_id = token_row.registration_id;
  END IF;

  IF p_action IN ('initialize', 'rotate') THEN
    UPDATE public.matti_invite_codes AS invite
    SET is_active = false
    WHERE invite.school_registration_id = token_row.registration_id
      AND invite.is_active;

    INSERT INTO public.matti_invite_codes (
      code, label, passphrase_hash, school_name, role, max_uses, expires_at,
      school_registration_id
    ) VALUES (
      p_invite_code_hash, p_label,
      (SELECT settings.passphrase_hash FROM public.matti_school_settings AS settings
        WHERE settings.registration_id = token_row.registration_id),
      application.school_name, 'member', p_max_uses, p_expires_at,
      token_row.registration_id
    ) RETURNING id INTO invite_id;

    INSERT INTO public.matti_school_invite_issuances(registration_id, invite_code_id)
    VALUES (token_row.registration_id, invite_id);

    UPDATE public.matti_school_registrations AS registration
    SET invite_code_id = invite_id
    WHERE registration.id = token_row.registration_id;
  END IF;

  UPDATE public.matti_school_management_tokens AS token
  SET used_at = statement_timestamp()
  WHERE token.id = p_challenge_id;

  RETURN QUERY SELECT 'ok'::TEXT, invite_id;
END;
$$;

DROP FUNCTION IF EXISTS public.matti_join_with_invite(
  TEXT, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT
);
DROP FUNCTION IF EXISTS public.matti_join_with_invite(
  TEXT, TEXT, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT
);
DROP FUNCTION IF EXISTS public.matti_join_with_invite(
  TEXT, TEXT, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT
);

CREATE FUNCTION public.matti_join_with_invite(
  p_code_hash TEXT,
  p_passphrase_hash TEXT,
  p_user_id UUID,
  p_token_hash TEXT,
  p_nickname TEXT,
  p_avatar TEXT,
  p_avatar_sprite TEXT,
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
  avatar_sprite TEXT,
  expires_at TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  invitation public.matti_invite_codes%ROWTYPE;
  expected_passphrase_hash TEXT;
  invitation_id UUID;
  current_fiscal_year INTEGER;
  session_expiry TIMESTAMPTZ;
BEGIN
  SELECT * INTO invitation
  FROM public.matti_invite_codes AS invite
  WHERE invite.code = p_code_hash;

  IF NOT FOUND THEN
    RETURN;
  END IF;
  invitation_id := invitation.id;

  IF invitation.school_registration_id IS NULL THEN
    expected_passphrase_hash := invitation.passphrase_hash;
  ELSE
    SELECT settings.passphrase_hash INTO expected_passphrase_hash
    FROM public.matti_school_settings AS settings
    WHERE settings.registration_id = invitation.school_registration_id
    FOR SHARE;
  END IF;

  SELECT * INTO invitation
  FROM public.matti_invite_codes AS invite
  WHERE invite.id = invitation_id
  FOR UPDATE;

  IF NOT FOUND OR NOT invitation.is_active
    OR invitation.expires_at <= statement_timestamp()
    OR invitation.used_count >= invitation.max_uses THEN
    RETURN;
  END IF;

  IF expected_passphrase_hash IS NULL OR p_passphrase_hash IS NULL
    OR expected_passphrase_hash <> p_passphrase_hash THEN
    RETURN;
  END IF;
  IF p_avatar_sprite IS NULL
    OR p_avatar_sprite NOT IN ('boy_guitar', 'girl_guitar', 'boy_plain', 'girl_plain') THEN
    RETURN;
  END IF;

  UPDATE public.matti_invite_codes AS invite
  SET used_count = invite.used_count + 1
  WHERE invite.id = invitation.id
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
    user_id, nickname, avatar, avatar_sprite, school_name, part, favorite_band, bio,
    auth_provider, updated_at, role, fiscal_year, muted_until, invite_code_id
  ) VALUES (
    p_user_id::TEXT, p_nickname, p_avatar, p_avatar_sprite, invitation.school_name, p_part,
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
         profile.avatar_sprite::TEXT,
         session_expiry
  FROM public.matti_profiles AS profile
  WHERE profile.user_id = p_user_id::TEXT;
END;
$$;

DROP FUNCTION IF EXISTS public.matti_validate_session(TEXT);
CREATE FUNCTION public.matti_validate_session(p_token_hash TEXT)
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
  avatar_sprite TEXT,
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
         profile.avatar_sprite::TEXT,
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
    'matti_http_chat_messages',
    'matti_board_posts',
    'matti_room_presence',
    'matti_poll_votes',
    'matti_room_overrides',
    'matti_room_patrol_slots',
    'matti_school_registrations',
    'matti_school_setup_tokens',
    'matti_school_settings',
    'matti_school_management_tokens',
    'matti_school_invite_issuances'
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
  TEXT, TEXT, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT
) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.matti_validate_session(TEXT)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.matti_claim_school_registration(
  UUID, TEXT, TIMESTAMPTZ, TEXT, UUID
) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.matti_complete_school_setup(
  UUID, TEXT, TEXT, TEXT, TEXT, INTEGER, TIMESTAMPTZ
) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.matti_get_school_setup_info(UUID, TEXT)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.matti_request_school_management(
  TEXT, TEXT, UUID, TEXT, TIMESTAMPTZ
) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.matti_manage_school(
  UUID, TEXT, TEXT, TEXT, TEXT, TEXT, INTEGER, TIMESTAMPTZ
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.matti_join_with_invite(
  TEXT, TEXT, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT
) TO service_role;
GRANT EXECUTE ON FUNCTION public.matti_validate_session(TEXT)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.matti_claim_school_registration(
  UUID, TEXT, TIMESTAMPTZ, TEXT, UUID
) TO service_role;
GRANT EXECUTE ON FUNCTION public.matti_complete_school_setup(
  UUID, TEXT, TEXT, TEXT, TEXT, INTEGER, TIMESTAMPTZ
) TO service_role;
GRANT EXECUTE ON FUNCTION public.matti_get_school_setup_info(UUID, TEXT)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.matti_request_school_management(
  TEXT, TEXT, UUID, TEXT, TIMESTAMPTZ
) TO service_role;
GRANT EXECUTE ON FUNCTION public.matti_manage_school(
  UUID, TEXT, TEXT, TEXT, TEXT, TEXT, INTEGER, TIMESTAMPTZ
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
