CREATE SEQUENCE markora.organization_code_seq AS integer
  MINVALUE 0 MAXVALUE 999999;

ALTER TABLE markora.organizations
  ALTER COLUMN code SET DEFAULT lpad(nextval('markora.organization_code_seq')::text, 6, '0');

-- Validate newly issued codes while leaving existing codes and their organizations intact.
CREATE FUNCTION markora.validate_organization_code() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.code IS NOT DISTINCT FROM OLD.code THEN
    RETURN NEW;
  END IF;
  IF NEW.code !~ '^[0-9]{1,6}$' THEN
    RAISE EXCEPTION 'Organization codes must contain 1 to 6 digits.' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER organizations_validate_code
BEFORE INSERT OR UPDATE OF code ON markora.organizations
FOR EACH ROW EXECUTE FUNCTION markora.validate_organization_code();
