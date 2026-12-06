# Backend progress

Branch `prajwal`. A1–A4 are complete. Hosted Supabase is at migration 010. A5 recovery and deployment preparation are complete locally.

## A5 stage 7 — archived corrections

- Individual corrections, review resolutions and bulk confirmations queue revised weekly and monthly exports in the attendance transaction. Duplicate receipts and unchanged corrections leave revisions unchanged. Concurrent uploads and corrections preserve the newer revision for the next trigger.
- `node --test test/dropbox.integration.js test/attendance.integration.js` passed 12/12 on fresh disposable PostgreSQL 18 with mocked Dropbox HTTPS. Confirmed refresh after 35 days, stable paths, corrected CSV values, tenant isolation and retained attendance and audit rows.
- Files: `src/admin-attendance.js`, `test/dropbox.integration.js` and this log. Next: production setup, full regression and migration verification.

## A5 stage 6 — scheduled exports, history and retry

- Added weekly settings, persisted catch-up for weekly and monthly periods, protected `POST /internal/exports/run`, and shared report CSV generation. Overnight checkout windows can defer an export. Dropbox uploads overwrite a stable path. History and retries are super-admin scoped. Failed jobs create in-app alerts.
- `node --test test/dropbox.integration.js test/kiosks.integration.js test/attendance-reports.integration.js` passed 5/5 using disposable PostgreSQL 18 and mocked Dropbox HTTPS. Covered missed runs, overlapping triggers, month boundary, checkout deferral, ambiguous upload success followed by retry, and notification scope.
- Files: `src/{app,attendance-reports,dropbox-client,export-jobs,export-routes,export-schedule,notifications,server,settings}.js`, the Dropbox test and this log. Next: historical correction refresh and production handoff. No additional migration.

## A5 stage 5 — tenant Dropbox OAuth

- Added migration 011, per-organization OAuth connection/disconnect, ten-minute single-use state bound to the initiating web session, and AES-GCM encrypted refresh tokens bound to the tenant. Status reads the stored connection and scheduling cursors.
- `node --test test/dropbox.integration.js test/schema.integration.js` passed 4/4 using disposable PostgreSQL 18 and mocked Dropbox HTTPS. Checked role and cookie scope, replay, expiry, cancellation, exchange failure, cross-tenant decryption and disconnect.
- Files: `migrations/011_dropbox_exports.sql`, `src/{app,dropbox-client,dropbox-routes,export-schedule,server}.js`, the Dropbox test and fixture, callback contract and this log. Next: weekly settings, history and scheduler. Hosted migration and live credentials remain pending.

## A5 stage 4 — joint approval and contract

- Both owners approved Dropbox connections, export jobs, weekly settings, the HTTPS trigger and monthly timing. Synchronized the weekly settings fields, export history and retry responses, and server-provided `nextRun` before implementation.
- Files: `docs/{API_CONTRACT,A5_TECHNICAL_PROPOSAL,CONTEXT,DATABASE}.md` and this log. `git diff --check` passed. Next: Dropbox OAuth and export storage. No runtime or live database change.

## A5 stage 3 — deployment preparation and export handoff

- Added the free Render Blueprint, `GET /healthz`, operator-controlled startup steps and the remaining requirements for the 35-day retention target. Automatic attendance deletion stays disabled.
- Compared the proposed B5 routes with the shared contract. The backend owner approved the design direction. The client owner has yet to confirm the routes, export job fields and scheduling. The [joint approval proposal](../docs/A5_TECHNICAL_PROPOSAL.md) records the decisions and proposed schema. No Dropbox code, shared schema change, migration or Render deployment.
- Final regression commands from `backend/`: `npm.cmd test` passed 7/7 and `npm.cmd run test:integration` passed 31/31 on fresh disposable local PostgreSQL 18. These cover A1–A4 plus A5 recovery. Parsed the Blueprint with PyYAML and verified its service, branch, health and secret settings.
- A local production-mode process with disposable TLS PostgreSQL rejected an untrusted certificate, then returned health 204 and anonymous auth 401 with the trusted certificate. A separate read-only Supabase check verified the client peer certificate and migration 010. Automatic approval review declined launching a production-mode process with the saved hosted environment, so production startup was tested on the disposable database.
- Files: `render.yaml`, `backend/src/app.js`, `backend/test/scaffold.test.js`, `backend/README.md`, `docs/A5_TECHNICAL_PROPOSAL.md` and this log.
- Next: after recorded client-owner approval, implement Dropbox OAuth, weekly settings, scheduled jobs, retry/failure notifications and correction refresh. Live Brevo needs a configured key, verified sender and test inbox. Live Dropbox and Render scheduler acceptance remain pending.

## A5 stage 2 — Brevo password recovery

- Added verified super-admin recovery over Brevo HTTPS, generic responses, rate limits, 15-minute hashed single-use reset tokens and prior-session revocation. Documented [live Brevo acceptance and B5 recovery handoff](README.md#brevo-setup-and-live-acceptance).
- `npm.cmd test` passed 7/7. `node --test test/auth.integration.js test/attendance.integration.js` passed 15/15 on disposable PostgreSQL 18 with mocked Brevo.
- Files: `src/{app,auth,password-recovery,server,verification}.js`, `test/auth.integration.js`, `.env.example`, `README.md` and this log. No schema or shared contract change. Commit `d91c46e`. Next was deployment preparation and joint approval.

## A5 stage 1 — bulk attendance documentation

- Reconciled the [bulk attendance contract](../docs/API_CONTRACT.md#attendance-and-reviews) with A4, including optional shift filtering and timestamp preservation. Individual attendance and review endpoints handle timestamp corrections.
- Files: `docs/API_CONTRACT.md` and this log. `git diff --check` passed. Attendance regressions passed in stage 2. Commit `9d0ee47`. Next was recovery.

## A1–A4 baseline

- Hosted migrations 001–010 were verified and prior hosted checks were read-only after migration. The [A4 handoff](README.md#a4-admin-attendance-integration) and [A3 signing vector](../docs/A3_SIGNING_VECTOR.json) cover client integration. Real-phone and kiosk acceptance still need client-owner verification.
