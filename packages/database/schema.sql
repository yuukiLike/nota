CREATE TABLE IF NOT EXISTS nota_accounts (
  id text PRIMARY KEY
);
CREATE TABLE IF NOT EXISTS nota_sessions (
  token_hash text PRIMARY KEY,
  owner text NOT NULL REFERENCES nota_accounts,
  expires timestamptz NOT NULL DEFAULT now()+interval '7 days'
);
CREATE TABLE IF NOT EXISTS nota_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  serial bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  owner text NOT NULL REFERENCES nota_accounts,
  request_key uuid NOT NULL,
  fingerprint text NOT NULL,
  bill_day date NOT NULL,
  slot smallint NOT NULL CHECK (slot BETWEEN 1 AND 10),
  created timestamptz NOT NULL DEFAULT clock_timestamp(),
  input text NOT NULL,
  audio bytea,
  verified boolean NOT NULL,
  state text NOT NULL DEFAULT 'queued' CHECK (state IN ('queued','running','ready','failed')),
  generation int NOT NULL DEFAULT 0,
  lease_until timestamptz,
  result jsonb,
  failure text,
  proposal text CHECK (proposal IN ('pending','confirmed','cancelled')),
  expires timestamptz,
  UNIQUE(owner,request_key)
);
-- A development reset releases slots without changing the original billing day
-- or the recording identity. Build the replacement before retiring the old index.
ALTER TABLE nota_runs ADD COLUMN IF NOT EXISTS quota_reset_at timestamptz;
CREATE UNIQUE INDEX IF NOT EXISTS nota_active_free_slots ON nota_runs(owner,bill_day,slot)
  WHERE state <> 'failed' AND quota_reset_at IS NULL;
DROP INDEX IF EXISTS nota_free_slots;
-- A capture can outlive an HTTP request, a device session and a billing day.
-- Keep this identity even after the user removes the audio bytes.
ALTER TABLE nota_runs ADD COLUMN IF NOT EXISTS recording_id uuid;
CREATE UNIQUE INDEX IF NOT EXISTS nota_recording_owner ON nota_runs(owner,recording_id)
  WHERE recording_id IS NOT NULL;
-- Remember secondary request keys only when a client retried a recording
-- under a new key. Normal submissions already have nota_runs.request_key.
CREATE TABLE IF NOT EXISTS nota_request_aliases (
  owner text NOT NULL REFERENCES nota_accounts,
  request_key uuid NOT NULL,
  run uuid NOT NULL REFERENCES nota_runs ON DELETE CASCADE,
  PRIMARY KEY(owner, request_key)
);
CREATE INDEX IF NOT EXISTS nota_inbox ON nota_runs(owner,serial DESC);
CREATE INDEX IF NOT EXISTS nota_work ON nota_runs(serial) WHERE state IN ('queued','running');
CREATE TABLE IF NOT EXISTS nota_todos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run uuid NOT NULL UNIQUE REFERENCES nota_runs,
  title text NOT NULL,
  done boolean NOT NULL DEFAULT false,
  created timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE nota_todos ADD COLUMN IF NOT EXISTS remind_at timestamptz;

-- Rotating the account password also invalidates pending codes and device credentials.
CREATE TABLE IF NOT EXISTS nota_pair_codes (
  owner text NOT NULL REFERENCES nota_accounts,
  kind text NOT NULL CHECK (kind IN ('atom','mobile')),
  code_hash text UNIQUE NOT NULL,
  issuer text NOT NULL REFERENCES nota_sessions(token_hash) ON DELETE CASCADE,
  expires timestamptz NOT NULL,
  PRIMARY KEY(owner, kind)
);
CREATE TABLE IF NOT EXISTS nota_devices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner text NOT NULL REFERENCES nota_accounts,
  kind text NOT NULL CHECK (kind IN ('atom','mobile')),
  label text NOT NULL,
  board_id text UNIQUE,
  version text,
  token_hash text UNIQUE NOT NULL,
  created timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires timestamptz NOT NULL DEFAULT clock_timestamp() + interval '30 days'
);
CREATE INDEX IF NOT EXISTS nota_device_owner ON nota_devices(owner);

-- A board may be transferred. Its activation date survives, but its account-local
-- name and all recordings remain with the original binding.
CREATE TABLE IF NOT EXISTS nota_hardware (
  board_id text PRIMARY KEY,
  board text NOT NULL CHECK (board IN ('atoms3','atoms3r')),
  first_activated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
INSERT INTO nota_hardware(board_id,board,first_activated_at)
  SELECT board_id,CASE WHEN label LIKE 'ATOMS3R · %' THEN 'atoms3r' ELSE 'atoms3' END,created
  FROM nota_devices WHERE board_id IS NOT NULL AND kind='atom'
  ON CONFLICT(board_id) DO NOTHING;
ALTER TABLE nota_devices ADD COLUMN IF NOT EXISTS last_seen timestamptz;
ALTER TABLE nota_devices ADD COLUMN IF NOT EXISTS revoked_at timestamptz;
ALTER TABLE nota_runs ADD COLUMN IF NOT EXISTS device_id uuid REFERENCES nota_devices(id);
-- Legacy submissions have no reliable source. Do not relabel them as web.
ALTER TABLE nota_runs ADD COLUMN IF NOT EXISTS source_kind text CHECK (source_kind IN ('atom','mobile','web'));
CREATE INDEX IF NOT EXISTS nota_run_source ON nota_runs(owner,device_id,serial DESC);
ALTER TABLE nota_todos ADD COLUMN IF NOT EXISTS notification_device_id uuid REFERENCES nota_devices(id);
CREATE INDEX IF NOT EXISTS nota_notification_owner ON nota_todos(notification_device_id)
  WHERE notification_device_id IS NOT NULL;

-- A native write may have succeeded even if its response was lost. Keep its
-- reservation through device revocation and task completion until reconciled.
-- The Mac is local to the server. Its ID never grants a device login.
ALTER TABLE nota_todos ADD COLUMN IF NOT EXISTS apple_device_id uuid REFERENCES nota_devices(id);
ALTER TABLE nota_todos ADD COLUMN IF NOT EXISTS apple_mac_id uuid;
ALTER TABLE nota_todos ADD COLUMN IF NOT EXISTS apple_attempt uuid
  CHECK (num_nonnulls(apple_device_id,apple_mac_id) = CASE WHEN apple_attempt IS NULL THEN 0 ELSE 1 END);
ALTER TABLE nota_todos ADD COLUMN IF NOT EXISTS apple_saved boolean NOT NULL DEFAULT false
  CHECK (NOT apple_saved OR (apple_attempt IS NOT NULL AND notification_device_id IS NULL));

CREATE OR REPLACE VIEW nota_device_sources AS
  SELECT d.id,d.owner,d.kind,d.revoked_at,d.expires,
         CASE WHEN d.kind='mobile' OR EXISTS (
           SELECT FROM nota_devices other
           WHERE other.owner=d.owner AND other.id<>d.id AND other.label=d.label
         ) THEN d.label || ' · ' || right(d.id::text, 6) ELSE d.label END AS label
  FROM nota_devices d;
CREATE TABLE IF NOT EXISTS nota_voiceprints (
  owner text PRIMARY KEY REFERENCES nota_accounts,
  template bytea NOT NULL,
  consented timestamptz NOT NULL DEFAULT clock_timestamp()
);

-- Pre-migration work has no recorded consent for external processing.
ALTER TABLE nota_runs ADD COLUMN IF NOT EXISTS processing text NOT NULL DEFAULT 'offline/manual';

-- A queued run keeps the agent and permissions selected at submission.
ALTER TABLE nota_accounts ADD COLUMN IF NOT EXISTS studio jsonb;
ALTER TABLE nota_runs ADD COLUMN IF NOT EXISTS agent jsonb;
ALTER TABLE nota_runs ADD COLUMN IF NOT EXISTS starred boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS nota_vocabulary (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner text NOT NULL REFERENCES nota_accounts,
  term text NOT NULL,
  aliases text[] NOT NULL DEFAULT '{}',
  category text NOT NULL,
  context text NOT NULL DEFAULT '',
  source text NOT NULL CHECK (source IN ('manual','correction')),
  confirmed boolean NOT NULL,
  revision integer NOT NULL DEFAULT 1,
  updated timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (owner, term)
);
