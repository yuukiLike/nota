-- PostgreSQL delivers one notification per distinct owner at commit. A rollback
-- delivers none, and concurrent writers need no extra locks on account rows.
CREATE OR REPLACE FUNCTION nota_notify_owner() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'DELETE' THEN
    PERFORM pg_notify('nota_sync', NEW.owner);
  END IF;
  IF TG_OP = 'DELETE' OR (TG_OP = 'UPDATE' AND OLD.owner IS DISTINCT FROM NEW.owner) THEN
    PERFORM pg_notify('nota_sync', OLD.owner);
  END IF;
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION nota_notify_todo() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify('nota_sync', owner) FROM nota_runs WHERE id IN (OLD.run, NEW.run);
  RETURN NULL;
END;
$$;

CREATE OR REPLACE TRIGGER nota_sync AFTER INSERT OR UPDATE OR DELETE ON nota_runs
  FOR EACH ROW EXECUTE FUNCTION nota_notify_owner();
CREATE OR REPLACE TRIGGER nota_sync AFTER INSERT OR UPDATE OR DELETE ON nota_todos
  FOR EACH ROW EXECUTE FUNCTION nota_notify_todo();
CREATE OR REPLACE TRIGGER nota_sync AFTER UPDATE OR DELETE ON nota_sessions
  FOR EACH ROW EXECUTE FUNCTION nota_notify_owner();
CREATE OR REPLACE TRIGGER nota_sync AFTER INSERT OR DELETE ON nota_devices
  FOR EACH ROW EXECUTE FUNCTION nota_notify_owner();
-- Ignore routine last_seen heartbeats, even if they also report the same version.
CREATE OR REPLACE TRIGGER nota_sync_device_update AFTER UPDATE ON nota_devices
  FOR EACH ROW WHEN (
    (OLD.owner, OLD.label, OLD.version, OLD.revoked_at, OLD.expires, OLD.token_hash)
    IS DISTINCT FROM
    (NEW.owner, NEW.label, NEW.version, NEW.revoked_at, NEW.expires, NEW.token_hash)
  ) EXECUTE FUNCTION nota_notify_owner();
