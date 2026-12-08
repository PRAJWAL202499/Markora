# Shared logical database contract — proposed

The [approved A3 technical contract](A3_TECHNICAL_PROPOSAL.md#postgresql-and-attendance-transactions) specifies the device, kiosk, attendance and review rows and the existing receipts they use. The [approved A5 design](A5_TECHNICAL_PROPOSAL.md#database-fields) specifies Dropbox connections, OAuth state and export jobs.
A owns SQL migrations in backend/migrations/. Use PostgreSQL UUID primary keys, UTC timestamptz, local date for work dates. Tenant-owned rows carry organization_id; composite foreign keys prevent cross-tenant references. Enforce outlet scope in API. Privileged credentials backend only. Use transactions for account creation, punches, corrections, bulk operations, approvals. Schema below is a logical starting point, not executed SQL. Freeze exact names/types with both developers before implementation; no independent changes.

| Entity | Essential fields / constraints |
|---|---|
| organizations | id, code text globally unique, name, created_at, employee_code_counter |
| organization_settings | organization_id PK, qr_interval_seconds default 30 check 5–30, late_allowance_minutes nonnegative, weekly_export_day/time, settings_version |
| outlets | id, organization_id, name, timezone; unique tenant/id |
| outlet_schedules | outlet_id, organization_id, effective_from/to, opening_time, closing_time, working_days; no overlapping effective ranges |
| outlet_holidays | organization_id, outlet_id, work_date, name; unique outlet/date |
| users | id, organization_id, outlet_id nullable, username normalized, password_hash, role, active, must_change_password, email nullable, email_verified_at, deleted_at nullable; unique org/username including deleted accounts; outlet required for outlet admins/employees |
| employees | id, user_id unique, organization_id, outlet_id, employee_code, full_name; unique org/code; no job_role |
| employee_active_periods | employee_id, active_from, active_to; historical reporting excludes inactive periods |
| shifts | id, organization_id, outlet_id, name |
| shift_versions | shift_id, effective_from/to, start_time,end_time; preserve edits |
| shift_assignments | employee_id, shift_id, effective_from/to, optional start/end overrides; nonoverlap |
| sessions | user_id or kiosk_id, token_hash, expires_at, revoked_at; never plaintext |
| auth_tokens | user_id, purpose VERIFY_EMAIL/RESET, token_hash, expires_at, used_at |
| employee_devices | id, employee_id, organization_id, public_key, label, status, approved_at, revoked_at; partial unique approved per employee |
| kiosks | id, organization_id, outlet_id, name, active, pairing_code_hash, pairing_expiry, pairing_used_at |
| attendance | id, organization_id, outlet_id, employee_id, work_date, check_in/out nullable, status, late, credit numeric nullable, scheduled_start/end UTC, cutoff_at UTC (earlier of start plus allowance and end), applied_schedule_snapshot; unique employee/work_date; check OUT >= IN if both exist |
| attendance_audit_logs | id, organization_id, outlet_id, employee_id, attendance_id, work_date, actor_user_id, before_json, after_json, reason, created_at; append-only via app; no cascading deletion |
| reviews | id, organization_id, outlet_id, employee_id, attendance_id nullable, device_id nullable, type, state, created_at, resolved_at, resolved_by; one open review per issue |
| notifications | id, organization_id, recipient_user_id, type, related_id, read_at, created_at; scope checked on retrieval |
| request_receipts | organization_id, actor_id, operation, request_id, payload_hash, outcome (no secrets); unique org/actor/operation/request_id |
| bulk_previews | id, organization_id, actor_id, type, validated_payload, expires_at, consumed_at; no credentials |
| dropbox_connections | organization_id unique, encrypted refresh token, account reference, status |
| export_jobs | id, organization_id, type WEEKLY/MONTHLY, period_start/end, revision, path, status, attempts, last_error, last_success; unique org/type/period; update revision on correction |

Migrations 013–014 permit `users.deleted_at` on inactive outlet admins and employees. The session revocation trigger handles soft deletion in the same transaction. Employee deletion also revokes pending and approved device keys and closes the active period after the outlet-local deletion date when the employee is active. Retaining user and employee rows preserves historical attendance, reports and audit references, and reserves usernames and employee codes.

Migration 015 adds a six-digit text default backed by a sequence and validates new and changed organization codes as 1–6 ASCII digits. The existing unique constraint applies to all codes. The migration preserves existing codes, and registration skips occupied codes when allocating new ones.

Logical entities may be combined when equivalent invariants are maintained; avoid extra service layers. Store report totals by query initially, no duplicate source of truth; historical summaries can be retained when safe archive policy is agreed. No hard deletion of employees or attendance. 35-day target is not permission to purge: archive access, historical correction, audit preservation and verified export must be resolved first. Retain records until then. Use indexes for org/outlet/date, employee/work_date, pending reviews, username and due export jobs. Seed two test tenants, two outlets in one tenant, duplicate usernames across tenants, morning and overnight shifts. No real credentials/data in repo. Test concurrent duplicate punches, scoped reads/writes, duplicate generated names, deactivation, review state, historical schedules, bulk idempotency and report totals. Use same migration history on both dev/staging environments; only A creates migrations.
