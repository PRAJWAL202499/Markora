ALTER TABLE markora.users
  DROP CONSTRAINT users_deleted_outlet_admin_inactive,
  ADD CONSTRAINT users_deleted_account_inactive
    CHECK (deleted_at IS NULL OR (role IN ('OUTLET_ADMIN', 'EMPLOYEE') AND NOT active));
