-- P07: private CSV manifests, fenced jobs and separately privileged retention.
-- Bootstrap must create the isolated markora_retention role before this migration.
CREATE FUNCTION attendance_private.archive_day_end(business_date date, timezone_name text)
RETURNS timestamptz LANGUAGE sql STABLE SET search_path = pg_catalog SET timezone = 'UTC'
AS $$ SELECT (business_date + 1)::timestamp AT TIME ZONE timezone_name $$;
CREATE FUNCTION attendance_private.archive_purge_deadline(business_date date, timezone_name text)
RETURNS timestamptz LANGUAGE sql STABLE SET search_path = pg_catalog SET timezone = 'UTC'
AS $$ SELECT attendance_private.archive_day_end(business_date, timezone_name) + INTERVAL '168 hours' $$;

CREATE TABLE attendance_private.archive_manifests (
  id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  outlet_id uuid NOT NULL REFERENCES attendance_private.outlets(id),
  business_date date NOT NULL,
  business_day_end_utc timestamptz NOT NULL,
  purge_not_before timestamptz NOT NULL,
  required_source_version bigint NOT NULL DEFAULT 1 CHECK (required_source_version BETWEEN 1 AND 9007199254740991),
  verified_source_version bigint CHECK (verified_source_version BETWEEN 1 AND 9007199254740991),
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','UPLOADED','VERIFIED','FAILED')),
  dirty boolean NOT NULL DEFAULT true,
  dropbox_file_id text, dropbox_path text, dropbox_revision text,
  file_size bigint CHECK (file_size BETWEEN 0 AND 4194304),
  sha256 text CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  row_count integer CHECK (row_count BETWEEN 0 AND 100000),
  schema_version text, source_projection text,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  generated_at timestamptz, uploaded_at timestamptz, verified_at timestamptz,
  attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  last_error_code text, next_retry_at timestamptz,
  purged_at timestamptz, live_detail_count integer NOT NULL DEFAULT 0 CHECK (live_detail_count >= 0),
  retention_checked_at timestamptz, retention_block_reasons text[] NOT NULL DEFAULT '{}',
  UNIQUE (outlet_id,business_date),
  CHECK (purge_not_before - business_day_end_utc = INTERVAL '168 hours'),
  CHECK (status <> 'VERIFIED' OR (NOT dirty AND verified_source_version IS NOT NULL AND verified_source_version = required_source_version
    AND dropbox_file_id IS NOT NULL AND dropbox_file_id ~ '^id:[A-Za-z0-9_-]+$' AND dropbox_path IS NOT NULL AND dropbox_path LIKE '/%'
    AND dropbox_revision IS NOT NULL AND length(dropbox_revision) > 0 AND file_size IS NOT NULL AND sha256 IS NOT NULL
    AND row_count IS NOT NULL AND schema_version IS NOT NULL AND source_projection IS NOT NULL
    AND generated_at IS NOT NULL AND uploaded_at IS NOT NULL AND verified_at IS NOT NULL))
);
CREATE INDEX archive_work ON attendance_private.archive_manifests(business_date,outlet_id) WHERE dirty OR status <> 'VERIFIED';
CREATE INDEX archive_retention ON attendance_private.archive_manifests(purge_not_before,outlet_id);
CREATE TABLE attendance_private.archive_attempts (
  id uuid PRIMARY KEY, archive_id uuid NOT NULL REFERENCES attendance_private.archive_manifests(id),
  run_id uuid NOT NULL, source_version bigint NOT NULL,
  status text NOT NULL CHECK (status IN ('GENERATED','UPLOADED','VERIFIED','FAILED','OUTDATED')),
  expected_sha256 text NOT NULL CHECK (expected_sha256 ~ '^[0-9a-f]{64}$'),
  expected_size integer NOT NULL, row_count integer NOT NULL, source_projection text NOT NULL,
  dropbox_file_id text, dropbox_path text, dropbox_revision text,
  started_at timestamptz NOT NULL DEFAULT clock_timestamp(), uploaded_at timestamptz, finished_at timestamptz,
  error_code text, retry_after_seconds integer
);
CREATE INDEX archive_attempt_history ON attendance_private.archive_attempts(archive_id,started_at DESC);
-- Identities only. Frozen CSV rows remain in Dropbox, never a duplicate SQL ledger.
CREATE TABLE attendance_private.archive_row_tombstones (
  archive_id uuid NOT NULL REFERENCES attendance_private.archive_manifests(id),
  record_type text NOT NULL, record_id text NOT NULL,
  PRIMARY KEY (archive_id,record_type,record_id)
);
CREATE TABLE attendance_private.attendance_event_tombstones (
  id uuid PRIMARY KEY, employee_id uuid NOT NULL REFERENCES attendance_private.attendance_state(employee_id),
  outlet_id uuid NOT NULL REFERENCES attendance_private.outlets(id),
  archived_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE attendance_private.hw_event_tombstones (
  id uuid PRIMARY KEY, device_id uuid NOT NULL REFERENCES attendance_private.hw_devices(id),
  event_id uuid NOT NULL, sequence bigint NOT NULL,
  payload_hash text NOT NULL CHECK (payload_hash ~ '^[0-9a-f]{64}$'),
  ingestion_ack jsonb NOT NULL, current_disposition text NOT NULL,
  attendance_event_id uuid, archived_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (device_id,event_id), UNIQUE (device_id,sequence)
);
-- Minimal interval guards prevent corrections from colliding with erased intervals.
CREATE TABLE attendance_private.purged_session_guards (
  id uuid PRIMARY KEY, employee_id uuid NOT NULL REFERENCES attendance_private.attendance_state(employee_id),
  outlet_id uuid NOT NULL REFERENCES attendance_private.outlets(id),
  starts_at timestamptz NOT NULL, ends_at timestamptz NOT NULL CHECK (ends_at > starts_at),
  archived_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX purged_session_overlap ON attendance_private.purged_session_guards(employee_id,starts_at,ends_at);
CREATE TABLE attendance_private.correction_holds (
  preview_hash text PRIMARY KEY CHECK (preview_hash ~ '^[0-9a-f]{64}$'),
  employee_id uuid NOT NULL REFERENCES attendance_private.attendance_state(employee_id),
  actor_id uuid NOT NULL REFERENCES attendance_private.users(id),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(), expires_at timestamptz NOT NULL,
  resolved_at timestamptz
);
CREATE INDEX correction_hold_pending ON attendance_private.correction_holds(employee_id,expires_at) WHERE resolved_at IS NULL;
ALTER TABLE attendance_private.correction_history ADD COLUMN detail_purged_at timestamptz;
ALTER TABLE attendance_private.job_runs DROP CONSTRAINT job_runs_name_check;
ALTER TABLE attendance_private.job_runs ADD CONSTRAINT job_runs_name_check CHECK (name IN ('SCAN_STALE_SESSIONS','ARCHIVE_ATTENDANCE','APPLY_RETENTION'));
ALTER TABLE attendance_private.job_runs ADD COLUMN input_hash text;
ALTER TABLE attendance_private.job_runs ADD COLUMN attempt_count integer NOT NULL DEFAULT 1;
ALTER TABLE attendance_private.job_runs ADD COLUMN heartbeat_at timestamptz;
ALTER TABLE attendance_private.job_runs ADD COLUMN result jsonb;
CREATE TABLE attendance_private.job_leases (
  name text PRIMARY KEY CHECK (name IN ('ARCHIVE_ATTENDANCE','APPLY_RETENTION')),
  run_id uuid NOT NULL REFERENCES attendance_private.job_runs(run_id),
  token uuid NOT NULL, expires_at timestamptz NOT NULL
);
-- Only the migration owner can create/revoke owner approvals. JobBearer cannot.
CREATE TABLE attendance_private.retention_owner_approvals (
  id uuid PRIMARY KEY, run_id uuid NOT NULL UNIQUE,
  owner_name text NOT NULL CHECK (length(owner_name) BETWEEN 3 AND 200),
  reason text NOT NULL CHECK (length(reason) BETWEEN 10 AND 1000),
  max_rows integer NOT NULL CHECK (max_rows BETWEEN 1 AND 5000),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(), expires_at timestamptz NOT NULL,
  revoked_at timestamptz, used_at timestamptz,
  CHECK (expires_at > created_at AND expires_at <= created_at + INTERVAL '1 hour')
);

CREATE FUNCTION attendance_private.archive_manifest_dates() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog SET timezone = 'UTC' AS $$
DECLARE tz text;
BEGIN
  SELECT timezone INTO STRICT tz FROM attendance_private.outlets WHERE id=NEW.outlet_id;
  NEW.business_day_end_utc := attendance_private.archive_day_end(NEW.business_date,tz);
  NEW.purge_not_before := NEW.business_day_end_utc + INTERVAL '168 hours';
  RETURN NEW;
END $$;
CREATE TRIGGER archive_dates BEFORE INSERT ON attendance_private.archive_manifests FOR EACH ROW EXECUTE FUNCTION attendance_private.archive_manifest_dates();
CREATE FUNCTION attendance_private.touch_archive_range(outlet uuid, starts timestamptz, ends timestamptz)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog SET timezone = 'UTC' AS $$
DECLARE tz text;
BEGIN
  IF starts IS NULL OR outlet IS NULL OR session_user = 'markora_retention' THEN RETURN; END IF;
  SELECT timezone INTO STRICT tz FROM attendance_private.outlets WHERE id=outlet;
  INSERT INTO attendance_private.archive_manifests(outlet_id,business_date,business_day_end_utc,purge_not_before)
  SELECT outlet,d::date,attendance_private.archive_day_end(d::date,tz),attendance_private.archive_purge_deadline(d::date,tz)
  FROM generate_series((starts AT TIME ZONE tz)::date::timestamp,
    (COALESCE(ends,clock_timestamp()) AT TIME ZONE tz)::date::timestamp,INTERVAL '1 day') d
  ON CONFLICT (outlet_id,business_date) DO UPDATE SET
    required_source_version=archive_manifests.required_source_version+1, dirty=true, status='PENDING',next_retry_at=NULL;
END $$;
CREATE FUNCTION attendance_private.invalidate_archive_source() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog SET timezone = 'UTC' AS $$
DECLARE r jsonb; target record; version_projection jsonb;
BEGIN
  IF session_user = 'markora_retention' THEN RETURN NULL; END IF;
  FOR r IN SELECT value FROM jsonb_array_elements(CASE TG_OP WHEN 'INSERT' THEN jsonb_build_array(to_jsonb(NEW)) WHEN 'DELETE' THEN jsonb_build_array(to_jsonb(OLD)) ELSE jsonb_build_array(to_jsonb(OLD),to_jsonb(NEW)) END) LOOP
    IF TG_TABLE_NAME='attendance_events' THEN
      PERFORM attendance_private.touch_archive_range((r->>'outlet_id')::uuid,(r->>'effective_at')::timestamptz,(r->>'effective_at')::timestamptz);
    ELSIF TG_TABLE_NAME='attendance_sessions' THEN
      PERFORM attendance_private.touch_archive_range((r->>'outlet_id')::uuid,(r->>'starts_at')::timestamptz,(r->>'ends_at')::timestamptz);
    ELSIF TG_TABLE_NAME='hw_events' THEN
      PERFORM attendance_private.touch_archive_range((r->>'outlet_id')::uuid,COALESCE((r->'observation'->>'captured_at')::timestamptz,(r->>'received_at')::timestamptz),COALESCE((r->'observation'->>'captured_at')::timestamptz,(r->>'received_at')::timestamptz));
    ELSIF TG_TABLE_NAME='event_decisions' THEN
      FOR target IN SELECT outlet_id,effective_at FROM attendance_private.attendance_events WHERE id=(r->>'event_id')::uuid LOOP
        PERFORM attendance_private.touch_archive_range(target.outlet_id,target.effective_at,target.effective_at);
      END LOOP;
    ELSIF TG_TABLE_NAME='hw_event_decisions' THEN
      FOR target IN SELECT outlet_id,COALESCE((observation->>'captured_at')::timestamptz,received_at) AS at FROM attendance_private.hw_events WHERE id=(r->>'hw_event_id')::uuid LOOP
        PERFORM attendance_private.touch_archive_range(target.outlet_id,target.at,target.at);
      END LOOP;
    ELSIF TG_TABLE_NAME IN ('review_items','review_notes') THEN
      FOR target IN SELECT q.outlet_id,COALESCE(s.starts_at,(h.observation->>'captured_at')::timestamptz,h.received_at,q.created_at) AS at,
          CASE WHEN s.id IS NOT NULL THEN s.ends_at ELSE COALESCE((h.observation->>'captured_at')::timestamptz,h.received_at,q.created_at) END AS ends
        FROM attendance_private.review_items q LEFT JOIN attendance_private.hw_events h ON h.id=q.hw_event_id LEFT JOIN attendance_private.attendance_sessions s ON s.id=q.session_id
        WHERE q.id=CASE WHEN TG_TABLE_NAME='review_notes' THEN (r->>'review_id')::uuid ELSE (r->>'id')::uuid END LOOP
        PERFORM attendance_private.touch_archive_range(target.outlet_id,target.at,target.ends);
      END LOOP;
    ELSIF TG_TABLE_NAME='correction_history' THEN
      FOR version_projection IN SELECT r->'before_projection' UNION ALL SELECT r->'after_projection' LOOP
        FOR target IN SELECT (x->>'outlet_id')::uuid AS outlet_id,min((x->>'effective_at')::timestamptz) AS starts,max((x->>'effective_at')::timestamptz) AS ends
          FROM jsonb_array_elements(version_projection->'events') x GROUP BY x->>'outlet_id' LOOP
          PERFORM attendance_private.touch_archive_range(target.outlet_id,target.starts,target.ends);
        END LOOP;
        FOR target IN SELECT (x->>'outlet_id')::uuid AS outlet_id,(x->>'starts_at')::timestamptz AS starts,(x->>'ends_at')::timestamptz AS ends FROM jsonb_array_elements(version_projection->'sessions') x LOOP
          PERFORM attendance_private.touch_archive_range(target.outlet_id,target.starts,target.ends);
        END LOOP;
      END LOOP;
    END IF;
  END LOOP;
  RETURN NULL;
END $$;
CREATE TRIGGER archive_event_source AFTER INSERT ON attendance_private.attendance_events FOR EACH ROW EXECUTE FUNCTION attendance_private.invalidate_archive_source();
CREATE TRIGGER archive_hardware_source AFTER INSERT ON attendance_private.hw_events FOR EACH ROW EXECUTE FUNCTION attendance_private.invalidate_archive_source();
CREATE TRIGGER archive_session_source AFTER INSERT OR UPDATE OR DELETE ON attendance_private.attendance_sessions FOR EACH ROW EXECUTE FUNCTION attendance_private.invalidate_archive_source();
CREATE TRIGGER archive_event_decision_source AFTER INSERT ON attendance_private.event_decisions FOR EACH ROW EXECUTE FUNCTION attendance_private.invalidate_archive_source();
CREATE TRIGGER archive_hardware_decision_source AFTER INSERT ON attendance_private.hw_event_decisions FOR EACH ROW EXECUTE FUNCTION attendance_private.invalidate_archive_source();
CREATE TRIGGER archive_review_source AFTER INSERT OR UPDATE ON attendance_private.review_items FOR EACH ROW EXECUTE FUNCTION attendance_private.invalidate_archive_source();
CREATE TRIGGER archive_review_note_source AFTER INSERT ON attendance_private.review_notes FOR EACH ROW EXECUTE FUNCTION attendance_private.invalidate_archive_source();
CREATE TRIGGER archive_correction_source AFTER INSERT ON attendance_private.correction_history FOR EACH ROW EXECUTE FUNCTION attendance_private.invalidate_archive_source();
CREATE FUNCTION attendance_private.archive_identity_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog SET timezone = 'UTC' AS $$
DECLARE target record;
BEGIN
  IF TG_TABLE_NAME='outlets' THEN
    IF EXISTS (SELECT 1 FROM attendance_private.archive_manifests WHERE outlet_id=OLD.id) AND (OLD.timezone<>NEW.timezone OR OLD.code<>NEW.code) THEN
      RAISE EXCEPTION 'Archived outlet code/timezone is immutable' USING ERRCODE='23514';
    END IF;
    IF OLD.name IS DISTINCT FROM NEW.name THEN UPDATE attendance_private.archive_manifests SET required_source_version=required_source_version+1,dirty=true,status='PENDING',next_retry_at=NULL WHERE outlet_id=OLD.id; END IF;
  ELSIF OLD.name IS DISTINCT FROM NEW.name OR OLD.login IS DISTINCT FROM NEW.login THEN
    -- Dates with purged rows preserve their frozen names. Only retained rows change.
    FOR target IN SELECT outlet_id,min(at) AS starts,max(at) AS ends FROM (
      SELECT outlet_id,effective_at AS at FROM attendance_private.attendance_events WHERE employee_id=OLD.id
      UNION ALL SELECT outlet_id,COALESCE((observation->>'captured_at')::timestamptz,received_at) FROM attendance_private.hw_events WHERE suggested_employee_id=OLD.id
      UNION ALL SELECT outlet_id,starts_at FROM attendance_private.attendance_sessions WHERE employee_id=OLD.id
      UNION ALL SELECT outlet_id,COALESCE(ends_at,clock_timestamp()) FROM attendance_private.attendance_sessions WHERE employee_id=OLD.id
    ) x GROUP BY outlet_id LOOP PERFORM attendance_private.touch_archive_range(target.outlet_id,target.starts,target.ends); END LOOP;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER archive_outlet_identity BEFORE UPDATE ON attendance_private.outlets FOR EACH ROW EXECUTE FUNCTION attendance_private.archive_identity_change();
CREATE TRIGGER archive_employee_identity BEFORE UPDATE OF name,login ON attendance_private.users FOR EACH ROW EXECUTE FUNCTION attendance_private.archive_identity_change();

GRANT EXECUTE ON FUNCTION attendance_private.archive_day_end(date,text),attendance_private.archive_purge_deadline(date,text) TO markora_runtime,markora_retention;
GRANT SELECT,INSERT,UPDATE ON attendance_private.archive_manifests,attendance_private.archive_attempts,
  attendance_private.job_leases TO markora_runtime;
GRANT SELECT,INSERT,UPDATE ON attendance_private.correction_holds TO markora_runtime;
GRANT SELECT ON attendance_private.archive_row_tombstones,attendance_private.attendance_event_tombstones,
  attendance_private.hw_event_tombstones,attendance_private.purged_session_guards TO markora_runtime;
GRANT SELECT ON attendance_private.schema_migrations,attendance_private.outlets,attendance_private.users,
  attendance_private.auth_sessions,attendance_private.admin_mfa,attendance_private.employee_devices,
  attendance_private.outlet_memberships,attendance_private.attendance_state,attendance_private.attendance_challenges,
  attendance_private.event_decisions,attendance_private.hw_event_decisions,attendance_private.review_items,
  attendance_private.review_notes,attendance_private.attendance_sessions,attendance_private.attendance_events,
  attendance_private.hw_events,attendance_private.attendance_outbox,attendance_private.correction_history,
  attendance_private.correction_holds,attendance_private.archive_manifests,attendance_private.retention_owner_approvals,
  attendance_private.attendance_event_tombstones,attendance_private.hw_event_tombstones,
  attendance_private.purged_session_guards,attendance_private.archive_row_tombstones TO markora_retention;
GRANT DELETE ON attendance_private.attendance_sessions,attendance_private.attendance_events,
  attendance_private.hw_events,attendance_private.hw_event_decisions,attendance_private.event_decisions,
  attendance_private.review_items,attendance_private.review_notes,attendance_private.attendance_outbox TO markora_retention;
GRANT INSERT ON attendance_private.attendance_event_tombstones,attendance_private.hw_event_tombstones,
  attendance_private.purged_session_guards,attendance_private.archive_row_tombstones,attendance_private.audit_log TO markora_retention;
GRANT UPDATE (operations,before_projection,after_projection,detail_purged_at) ON attendance_private.correction_history TO markora_retention;
GRANT UPDATE (purged_at,live_detail_count,retention_checked_at,retention_block_reasons,status,dirty,last_error_code,next_retry_at) ON attendance_private.archive_manifests TO markora_retention;
GRANT UPDATE (used_at) ON attendance_private.retention_owner_approvals TO markora_retention;
GRANT SELECT,INSERT,UPDATE ON attendance_private.job_runs,attendance_private.job_leases TO markora_retention;
-- No runtime DELETE on immutable source, no retention DDL/config/state/audit DELETE.
-- Backfill work identities for existing P01-P06 retained observations/projections.
SELECT attendance_private.touch_archive_range(outlet_id,min(effective_at),max(effective_at)) FROM attendance_private.attendance_events GROUP BY outlet_id;
SELECT attendance_private.touch_archive_range(outlet_id,min(COALESCE((observation->>'captured_at')::timestamptz,received_at)),max(COALESCE((observation->>'captured_at')::timestamptz,received_at))) FROM attendance_private.hw_events GROUP BY outlet_id;
SELECT attendance_private.touch_archive_range(outlet_id,starts_at,ends_at) FROM attendance_private.attendance_sessions;
