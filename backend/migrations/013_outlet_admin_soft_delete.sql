ALTER TABLE markora.users
  ADD COLUMN deleted_at timestamptz,
  ADD CONSTRAINT users_deleted_outlet_admin_inactive
    CHECK (deleted_at IS NULL OR (role = 'OUTLET_ADMIN' AND NOT active));

-- Also revoke sessions when an already inactive account is deleted.
CREATE OR REPLACE TRIGGER users_revoke_sessions
AFTER UPDATE OF password_hash, active, deleted_at ON markora.users
FOR EACH ROW
WHEN (OLD.password_hash IS DISTINCT FROM NEW.password_hash OR (OLD.active AND NOT NEW.active)
  OR (OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL))
EXECUTE FUNCTION markora.revoke_user_sessions();
