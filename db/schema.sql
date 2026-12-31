CREATE TYPE matti_role AS ENUM ('member', 'moderator', 'admin');

CREATE TABLE users (
  id UUID PRIMARY KEY,
  nickname VARCHAR(24) NOT NULL,
  school_name VARCHAR(80) NOT NULL,
  band_name VARCHAR(80),
  tagline VARCHAR(120) NOT NULL DEFAULT '',
  part VARCHAR(16) NOT NULL,
  avatar_color CHAR(7) NOT NULL,
  avatar_sprite TEXT NOT NULL DEFAULT 'boy_plain'
    CHECK (avatar_sprite IN ('boy_guitar', 'girl_guitar', 'boy_plain', 'girl_plain')),
  fiscal_year SMALLINT NOT NULL,
  role matti_role NOT NULL DEFAULT 'member',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  muted_until TIMESTAMPTZ
);

CREATE TABLE invitation_codes (
  id UUID PRIMARY KEY,
  code_hash TEXT NOT NULL UNIQUE,
  school_name VARCHAR(80) NOT NULL,
  role matti_role NOT NULL DEFAULT 'member',
  expires_at TIMESTAMPTZ NOT NULL,
  max_uses INTEGER NOT NULL CHECK (max_uses > 0),
  use_count INTEGER NOT NULL DEFAULT 0 CHECK (use_count >= 0 AND use_count <= max_uses),
  revoked_at TIMESTAMPTZ
);

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE chat_tables (
  id VARCHAR(32) PRIMARY KEY,
  display_name VARCHAR(80) NOT NULL,
  current_topic VARCHAR(80),
  topic_updated_at TIMESTAMPTZ,
  topic_message_count INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE chat_messages (
  id UUID PRIMARY KEY,
  table_id VARCHAR(32) NOT NULL REFERENCES chat_tables(id),
  user_id UUID NOT NULL REFERENCES users(id),
  body VARCHAR(500) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE polls (
  id UUID PRIMARY KEY,
  table_id VARCHAR(32) NOT NULL REFERENCES chat_tables(id),
  question VARCHAR(120) NOT NULL,
  option_a VARCHAR(60) NOT NULL,
  option_b VARCHAR(60) NOT NULL,
  active BOOLEAN NOT NULL DEFAULT true
);

CREATE TABLE poll_votes (
  poll_id UUID NOT NULL REFERENCES polls(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  choice SMALLINT NOT NULL CHECK (choice IN (0, 1)),
  PRIMARY KEY (poll_id, user_id)
);

CREATE TABLE board_posts (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id),
  band_name VARCHAR(80) NOT NULL,
  school_name VARCHAR(80) NOT NULL,
  body VARCHAR(280) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL DEFAULT now() + INTERVAL '3 days'
);

CREATE TABLE reports (
  id UUID PRIMARY KEY,
  reporter_id UUID NOT NULL REFERENCES users(id),
  reported_user_id UUID NOT NULL REFERENCES users(id),
  message_id UUID REFERENCES chat_messages(id) ON DELETE SET NULL,
  reason VARCHAR(280) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at TIMESTAMPTZ
);

CREATE TABLE user_mutes (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  muted_by UUID NOT NULL REFERENCES users(id),
  muted_until TIMESTAMPTZ NOT NULL,
  reason VARCHAR(280)
);

CREATE OR REPLACE FUNCTION clear_daily_chat_state() RETURNS void
LANGUAGE plpgsql
AS $$
BEGIN
  DELETE FROM chat_messages;
  UPDATE chat_tables
  SET current_topic = NULL,
      topic_updated_at = NULL,
      topic_message_count = 0;
END;
$$;

CREATE OR REPLACE FUNCTION consume_invitation(candidate_code_hash TEXT)
RETURNS TABLE (school_name VARCHAR(80), role matti_role)
LANGUAGE plpgsql
AS $$
BEGIN
  RETURN QUERY
  UPDATE invitation_codes AS invitation
  SET use_count = invitation.use_count + 1
  WHERE invitation.code_hash = candidate_code_hash
    AND invitation.expires_at > statement_timestamp()
    AND invitation.revoked_at IS NULL
    AND invitation.use_count < invitation.max_uses
  RETURNING invitation.school_name, invitation.role;
END;
$$;

CREATE OR REPLACE FUNCTION validate_current_session(candidate_token_hash TEXT)
RETURNS TABLE (user_id UUID, role matti_role)
LANGUAGE sql
STABLE
AS $$
  SELECT account.id, account.role
  FROM sessions AS session
  JOIN users AS account ON account.id = session.user_id
  WHERE session.token_hash = candidate_token_hash
    AND session.expires_at > statement_timestamp()
    AND account.fiscal_year = CASE
      WHEN EXTRACT(MONTH FROM timezone('Asia/Tokyo', statement_timestamp())) >= 4
        THEN EXTRACT(YEAR FROM timezone('Asia/Tokyo', statement_timestamp()))::SMALLINT
      ELSE EXTRACT(YEAR FROM timezone('Asia/Tokyo', statement_timestamp()))::SMALLINT - 1
    END;
$$;
