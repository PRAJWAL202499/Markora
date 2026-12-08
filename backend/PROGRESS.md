# Backend progress

Branch `prajwal`. Hosted Supabase is at migration 015. Automatic attendance deletion stays disabled.

## Hosted rollout and frontend handoff

- The existing migration runner applied `014_employee_soft_delete.sql` and `015_numeric_organization_codes.sql` over verified TLS 1.3. Read-only checks confirmed both migration records, the deletion constraint, the session and code triggers, the text code default and uniqueness. The existing organization code snapshot matched before and after. No hosted application rows were written during the rollout.
- A separate local HTTP smoke test passed for changing an employee's name, assigned shift and individual hours while retaining the employee code and historical assignment.
- The API revision awaits deployment. Coordinate registration with the updated API because older revisions submit alphabetic codes that migration 015 rejects. The [API contract](../docs/API_CONTRACT.md) has the exact requests and responses for frontend integration. Rollout notes changed in `backend/README.md` and this log.

## Employee passwords

- Employees can choose 10–128 characters on first login and subsequent password changes. The existing admin policy, temporary-password generator, scrypt format and parameters stay in use.
- `node --test test/auth.integration.js test/employees.integration.js test/outlet-admins.integration.js` passed 14/14. Full regression passed with `npm.cmd test` (7/7) and `npm.cmd run test:integration` (41/41) on separate disposable PostgreSQL 18.7 databases. Integration tests mocked Brevo and Dropbox.
- Changed `src/auth.js`, `src/passwords.js`, the auth integration tests and the API and context docs.

## Numeric organization codes

- Registration generates globally unique six-digit text codes. Existing codes keep working for sign-in and recovery. Migration 015 validates new and changed codes without rewriting existing rows.
- `node --test test/auth.integration.js test/schema.integration.js test/attendance-schedule.integration.js` passed 11/11 on fresh disposable PostgreSQL 18.7. A separate upgrade check from 013 preserved fixture codes and legacy login, skipped an occupied numeric code and confirmed migration reruns are idempotent.
- Changed migration 015, registration and development seed, integration tests and fixtures, and API, context, database and demo docs.

## Employee soft deletion

- Added `DELETE /api/v1/employees/:id` for the organization's super admin. Reuses dated employment periods and the session trigger, revokes pending and approved devices, and preserves attendance, monthly reports and audit records. Employee editing and outlet-admin deletion use the existing endpoints.
- `node --test test/employees.integration.js test/outlet-admins.integration.js test/devices.integration.js test/attendance-reports.integration.js` passed 10/10 on disposable PostgreSQL 18.7.
- Changed migration 014, `src/employees.js`, `src/devices.js`, the employee integration tests and the shared API, context and database docs.

## Outlet-admin soft deletion

- Super admins can delete a same-organization outlet admin with `DELETE /api/v1/outlet-admins/:id`, which returns `200` and `{"data":{"ok":true}}`. The account is deactivated, sessions are revoked atomically and the username stays reserved. Historical attendance and audit references are preserved. Lists exclude deleted accounts, and repeat delete, status changes and resets return `404 NOT_FOUND`.
- `node --test test/outlet-admins.integration.js` passed 4/4. `npm.cmd run test:integration` passed 39/39 on a separate fresh disposable local PostgreSQL database. `npm.cmd test` passed 7/7 with loopback access after the sandbox denied the HTTP scaffold test's connection. Brevo and Dropbox were mocked.
- Applied `013_outlet_admin_soft_delete.sql` using the existing migration runner and Supabase CA with verified TLS 1.3. Read-only checks confirmed the migration record, nullable timestamp column, validated constraint and enabled revocation trigger. The rollout wrote no hosted application records. The API revision awaits deployment.
- Changed `src/{auth,outlet-admins,session}.js`, `test/outlet-admins.integration.js`, migration 013, the backend README and the shared database and API contracts. Next is deploy the tested revision and wire the client to remove a deleted row and refresh the list and total. No backend blockers.

## Outlet-scoped kiosk management

- Outlet admins can register and pair kiosks in their assigned outlet and list or revoke those kiosks. Super admins retain organization-wide scope and exclusive access to organization settings. The [API contract](../docs/API_CONTRACT.md#devices-and-kiosk) and A3 technical proposal document the request and response formats.
- `node --test test/kiosks.integration.js test/attendance.integration.js` passed 11/11 on a disposable PostgreSQL 18 database. Tests cover role and outlet scope, single-use pairing, secure cookies, QR expiry and kiosk revocation during attendance validation.
- Changed `src/kiosks.js`, `test/kiosks.integration.js`, `test/attendance.integration.js` and the two shared API documents. No database migration for kiosk permissions. Next is client integration after the backend revision is deployed. No kiosk backend blockers.

## A2 follow-up — outlet-admin accounts

- `59e908f` adds the four `/api/v1/outlet-admins` routes for super admins. They use account IDs, enforce organization and outlet scope, and share the tenant-wide username constraint with the other roles. Migration `012_outlet_admin_full_name.sql` adds nullable `users.full_name` for legacy compatibility. New accounts and resets use the shared temporary-password generator and require a password change. The existing database trigger revokes sessions on reset and deactivation.
- Changed `src/outlet-admins.js`, app routing, shared name and password helpers and their employee callers, `test/outlet-admins.integration.js`, migration 012 and the [API contract](../docs/API_CONTRACT.md#organization-administration).
- `node --test test/outlet-admins.integration.js` passed 3/3 and `npm.cmd run test:integration` passed 37/37 on separate fresh disposable PostgreSQL 18.7 databases. `npm.cmd test` passed 7/7. The successful HTTP test runs used host network access for loopback. Brevo and Dropbox were mocked in regression tests.
- Applied migration 012 to hosted Supabase with the configured CA and verified TLS peer authorization. Read-only checks confirmed the migration entry, nullable text column, enabled revocation trigger and admin projection. The local API connected to Supabase returned health 204 and anonymous 401 on all four routes. The rollout created no hosted accounts or application records. The API revision has not been deployed.
- Frontend handoff: use the paginated `data.items` list with optional `outletId`. Update rows using the PATCH response's `data` object. Display `data.temporaryPassword` once from create or reset and keep it out of client persistence and logs. The existing web login takes organization code, username and password. Route `mustChangePassword: true` to password change, then prompt for fresh sign-in. Allow a null name when rendering legacy accounts.
- Next: deploy the committed API revision when ready and wire the web account management screen. No backend blockers for this follow-up.

## A5 stage 8 — production setup and final verification

- Configured Render and documented Dropbox, Brevo, scheduler, retention and B5 client handoff. The [backend README](README.md#dropbox-credentials-and-b5-integration) has environment values and live acceptance steps.
- `npm.cmd test` passed 7/7. `npm.cmd run test:integration` passed 34/34 on fresh disposable PostgreSQL 18. Dropbox and Brevo HTTPS were mocked.
- Parsed the Render Blueprint with PyYAML and checked the free service, branch, health check, environment placeholders and CA path. Local production startup rejected an untrusted database certificate. With the trusted certificate it served health 204, returned 401 for anonymous Dropbox and scheduler requests, and returned 200 for an authenticated idle scheduler trigger.
- After passing regressions, `npm.cmd run db:migrate` applied `011_dropbox_exports.sql` to Supabase. A read-only check verified the TLS peer certificate, the migration entry, the three new tables and the scheduler index. No hosted attendance writes or Render deployment.
- Files: `.env.example`, `README.md`, `render.yaml`, `docs/A5_TECHNICAL_PROPOSAL.md` and this log. Next is B5 integration and live acceptance. The available environment lacks complete Dropbox and Brevo credentials. Render needs an independent HTTPS trigger and does not guarantee on-time execution.

## A5 staged implementation

| Commit | Completed and verified |
| --- | --- |
| `2a4994f` | Historical corrections now refresh matching weekly and monthly jobs in the attendance transaction. Dropbox and attendance integration tests passed 12/12 with corrections over 35 days old, overlapping uploads, stable paths and no duplicate effects. Files `src/admin-attendance.js` and `test/dropbox.integration.js`. |
| `805da29` | Weekly settings, authenticated scheduling, CSV exports, history, retries and failure alerts. Dropbox, kiosk and report integration tests passed 5/5. Files `src/{app,attendance-reports,dropbox-client,export-jobs,export-routes,export-schedule,notifications,server,settings}.js` and the Dropbox test. |
| `7df5693` | Tenant Dropbox OAuth, session-bound state, encrypted refresh credentials and migration 011. Dropbox and schema integration tests passed 4/4. Files `migrations/011_dropbox_exports.sql`, Dropbox services and routes, export timing, app startup, fixture and callback contract. |
| `4ea913f` | Recorded both owners' approval and synchronized weekly settings, history, retry and `nextRun` in the shared contract. `git diff --check` passed. Files in `docs/` and this log. |
| `acb76c4` | Added the Render Blueprint, health check and archival requirements. Production startup tested locally with TLS. Files `render.yaml`, app, scaffold test and setup docs. |
| `d91c46e` | Brevo HTTPS super-admin recovery, 15-minute hashed single-use tokens and session revocation. Unit tests passed 7/7 and auth/attendance integration tests passed 15/15. Files in auth, startup, environment, tests and setup docs. |
| `9d0ee47` | Reconciled A4 bulk documentation. Bulk preserves timestamps and individual routes handle timestamp edits. `git diff --check` passed and attendance regressions passed in the recovery stage. |

The [A4 handoff](README.md#a4-admin-attendance-integration) and [A3 signing vector](../docs/A3_SIGNING_VECTOR.json) cover prior client integration. B5 UI, real-phone and kiosk acceptance still need client-owner verification.
