CREATE FUNCTION markora.revoke_user_sessions() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE markora.sessions SET revoked_at = now()
  WHERE organization_id = NEW.organization_id AND user_id = NEW.id AND revoked_at IS NULL;
  RETURN NEW;
END;
$$;

CREATE TRIGGER users_revoke_sessions
AFTER UPDATE OF password_hash, active ON markora.users
FOR EACH ROW
WHEN (OLD.password_hash IS DISTINCT FROM NEW.password_hash OR (OLD.active AND NOT NEW.active))
EXECUTE FUNCTION markora.revoke_user_sessions();
