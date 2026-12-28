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
-- A slot remains occupied across worker crashes, cancellation and confirmation.
CREATE UNIQUE INDEX IF NOT EXISTS nota_free_slots ON nota_runs(owner,bill_day,slot) WHERE state <> 'failed';
CREATE INDEX IF NOT EXISTS nota_inbox ON nota_runs(owner,serial DESC);
CREATE INDEX IF NOT EXISTS nota_work ON nota_runs(serial) WHERE state IN ('queued','running');
CREATE TABLE IF NOT EXISTS nota_todos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run uuid NOT NULL UNIQUE REFERENCES nota_runs,
  title text NOT NULL,
  done boolean NOT NULL DEFAULT false,
  created timestamptz NOT NULL DEFAULT clock_timestamp()
);
