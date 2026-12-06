# Backend progress

## A4 stage 2 — bulk attendance

- Added one preview/confirm flow for ordinary and holiday attendance, explicit selections and Select All with a dated outlet/shift filter. Confirmation processes the frozen selection, reports stale records, preserves timestamps and atomically writes attendance, audit entries and the retry receipt. Existing A2 preview storage is reused under a separate type.
- Files: `src/{admin-attendance,app,attendance-bulk,attendance-schedule}.js`, `test/attendance.integration.js` and this log. No migration in this stage.
- `node --test test/attendance.integration.js test/attendance-schedule.integration.js` passed 10/10 on disposable PostgreSQL 18. Coverage includes scope, dated shift selection, outstanding checkouts, rollback on audit failure, concurrent retries, holiday credit and duplicate prevention.
- Contract discrepancy: the API table lists optional bulk `checkIn`/`checkOut`. V4.1 preserves timestamps in bulk and puts timestamp edits in the individual workflow. The bulk endpoint rejects those fields and directs clients to individual corrections. Shared documents are unchanged. Next: live reports, downloads and notifications.

## A4 stage 1 — scoped corrections, audit and review resolution

- Added scoped attendance, review and audit reads, audited individual corrections, idempotent review resolution and shared missing-checkout detection. Signed next-day IN succeeds after manual resolution even when the prior OUT remains unknown.
- Files: `migrations/009_attendance_audit.sql`, `src/{admin-attendance,app,attendance,attendance-records}.js`, `test/attendance.integration.js` and this log.
- On disposable PostgreSQL 18, `npm.cmd test` passed 7/7 and `node --test test/attendance.integration.js` passed 7/7, including tenant/outlet guards, historical corrections, audit mutation rejection and signed A3 punches.
- Shared API and schema documents are unchanged. Next: bulk attendance preview and confirmation. Hosted migration pending final local verification.

Branch `prajwal`. A1–A3 backend implementation complete. Migrations 001–008 are applied to the configured Supabase database. Real-phone and client-app verification is pending.

## A3 stage 1 — effective schedules

- Added a backend schedule resolver using existing A2 tables and dated employee eligibility, outlet calendars, assignments and overrides. Resolves an explicit outlet-local work date to UTC start/end and the V4.1 late cutoff. It handles overnight shifts and scopes lookups to the employee, outlet and tenant.
- Files: `src/attendance-schedule.js`, `test/attendance-schedule.integration.js`, `PROGRESS.md`.
- `node --test test/attendance-schedule.integration.js` passed 1/1. `npm.cmd test` passed 3/3. `npm.cmd run test:integration` passed 17/17, including the A2 import suite. Database writes were confined to disposable local PostgreSQL 18.

## A3 stage 2 — confirmed attendance decisions

- Added internal rules for the inclusive late cutoff, off-day status, early checkout, normal completion and prior missing checkout taking priority over the current cutoff. The rules use the stored end time for an existing scan and leave early or missing checkouts pending without assigning a half day or inventing an OUT.
- Files: `src/attendance-rules.js`, `test/attendance-rules.test.js`, `PROGRESS.md`. `npm.cmd test` passed 6/6. `npm.cmd run test:integration` passed 17/17 on disposable local PostgreSQL 18, including the optimized A2 bulk import tests.

## A3 stage 3 — approved attendance windows

- Added the inclusive 30-minute early IN boundary and the inclusive four-hour OUT grace period to the existing internal rules. Missing OUT becomes incomplete only after the grace period. Existing overnight work dates, the inclusive late cutoff, and admin-only half-day decisions are preserved.
- Updated the approved rules in `docs/API_CONTRACT.md` and `docs/CONTEXT.md`. Files also changed in this stage: `src/attendance-rules.js`, `test/attendance-rules.test.js` and this log. No API routes or migrations.
- `npm.cmd test` passed 6/6, including exact millisecond boundary tests. `npm.cmd run test:integration` passed 17/17 on disposable local PostgreSQL 18, including A2 import regressions.
- Next: present the API, schema, signing, replay, QR, work-date selection and persistence proposal for joint approval before implementing live A3 routes.

## A3 stage 4 — technical proposal for joint approval

- [A3 technical proposal](../docs/A3_TECHNICAL_PROPOSAL.md) specifies settings, devices, kiosks and attendance routes, database changes, P-256 device proof, receipt-based replay protection, kiosk pairing, and HS256 QR tokens. It proposes signing the server-selected work date to prevent late or duplicate OUT requests from closing another shift.
- Files: `docs/A3_TECHNICAL_PROPOSAL.md`, `docs/API_CONTRACT.md`, `docs/DATABASE.md` and this log. A Node documentation check verified all 15 endpoint entries against the shared API, cross-links and signed work-date alignment. This stage changed documentation only. The stage 3 backend results above are the latest test run.
- Next and blocker: backend and client owners must jointly approve the proposal before migrations or routes are implemented. Device lifecycle, pairing, QR validation, atomic punches and their integration tests remain pending. Live admin correction remains A4.

## A3 stage 5 — shift-end cap and missing-checkout handoff

- The effective IN deadline is now the earlier of start plus the organization allowance and scheduled end. The existing decisions accept the deadline itself and reject a scan immediately afterward. Covered daytime and overnight shifts with oversized allowances.
- Files: `src/attendance-schedule.js`, `test/attendance-schedule.integration.js`, the shared A3 proposal, API, database and context docs, and this log. Docs specify request-time detection for A3 and detection in admin pending reviews and attendance reports for A4. No routes or migrations.
- `npm.cmd test` passed 6/6 and `npm.cmd run test:integration` passed 17/17 on disposable local PostgreSQL 18, including A2 import regressions.
- Backend owner approved the proposal with clarifications. Next: publish the signing vector and localhost cookie instructions for client-owner confirmation.

## A3 stage 6 — client signing and cookie handoff

- Specified exact signed bytes, P-256 SPKI and DER/Base64 encodings, the signed work date, and a shared public verification vector. Documented same-site localhost development and unchanged production cookie attributes.
- Files: `docs/A3_TECHNICAL_PROPOSAL.md`, `docs/API_CONTRACT.md`, `docs/A3_SIGNING_VECTOR.json`, `test/a3-signing-vector.test.js` and this log.
- `node --test backend/test/a3-signing-vector.test.js` passed 1/1 and `npm.cmd test` passed 7/7. A JDK 22 `SHA256withECDSA` check passed for the same vector and rejected the changed work date. Headless Chrome returned the Secure, HttpOnly cookie on a credentialed request between two localhost ports using synthetic endpoints. Android Keystore and real kiosk acceptance remain pending. The stage 5 PostgreSQL run remains the latest database test.
- Next and blocker: client-owner confirmation of the API and signing format. The contract and vector were provided for review in chat. Dependent routes, migrations and their acceptance tests remain pending.

## A3 stage 7 — device lifecycle

- Joint approval recorded. Client verified the signing vector; the shared contract now shows all seven signed lines and the action work-date mapping.
- Added migration 006, employee enrollment/status, scoped admin list/approval/revocation, and atomic replacement. A2 employee lists now show the stored device status. Updated device/session code and integration fixtures.
- `npm.cmd run test:integration` passed 18/18 on disposable PostgreSQL, including concurrent replacement and the full A1/A2 regression suite. Next: kiosk pairing, settings and rotating QR.

## A3 stage 8 — organization settings, kiosks and QR

- Added migration 007 and super-admin settings and kiosk routes. Kiosk pairing consumes a five-minute code once, issues the restricted Secure, HttpOnly cookie, and supports immediate revocation. QR reads sign fresh scoped HS256 tokens and use the current 5–30 second interval.
- Files: migration 007, `src/{app,config,kiosks,qr-token,settings}.js`, `.env.example`, and kiosk/config tests. Configure `ATTENDANCE_QR_SECRET` on the API server to enable QR issuance.
- `npm.cmd test` passed 7/7. `node --test test/kiosks.integration.js test/devices.integration.js` passed 2/2 on disposable PostgreSQL, including concurrent pairing, scope, expiry, cookie attributes and settings bounds. Next: attendance persistence and punch acceptance.

## A3 stage 9 — signed punches and personal attendance

- Migration 008 adds attendance and review storage. Employee today, punch and history endpoints are ready. Punches verify the approved key and scoped QR, use the signed work-date target and serialize attendance, review and replay receipt writes. History and today detect missing checkout after the grace period. Early and holiday work preserve actual timestamps for review.
- Files: migration 008, `src/attendance*.js`, route wiring, small scope/key helpers, attendance integration tests, and backend README.
- `npm.cmd test` passed 7/7. `npm.cmd run test:integration` passed 24/24 on disposable PostgreSQL, including tampered and expired QR, cross-tenant and wrong-outlet scans, replay and rollback, overlapping and overnight work dates, holidays, missing checkout, and A1/A2 regressions.
- Next: apply migrations 006–008 to hosted Supabase and verify schema/TLS and anonymous route guards without writing test data. Real-phone and client integration are pending.

## A3 stage 10 — hosted migration and handoff

- Applied `006_employee_devices.sql`, `007_kiosks.sql` and `008_attendance.sql` using the existing migrator and certificate-verified TLS to the configured Supabase pooler. A read-only transaction verified migration history, four new tables, the existing receipts table and three uniqueness indexes.
- A local Express instance connected to Supabase returned 401 for eight anonymous GETs and a punch, and 403 for pairing without a trusted origin. The hosted smoke created no application records.
- Headless Chrome paired against the real Express routes backed by disposable PostgreSQL and fetched a QR over the Secure, HttpOnly localhost cookie. Final local suites passed 7/7 unit and HTTP tests and 24/24 PostgreSQL integration tests.
- Client handoff: [API contract](../docs/API_CONTRACT.md) and [signing vector](../docs/A3_SIGNING_VECTOR.json). Configure `ATTENDANCE_QR_SECRET` in the API environment before live QR issuance. Client-app and real-phone verification remain pending. Admin review resolution, audit and reports are A4.

## A1/A2 handoff

- Ready under `/api/v1`: scoped outlet lists and owner outlet writes, owner holiday writes and scoped holiday reads, and scoped shift lists and writes. Outlet hours, working weekdays, and shift times have effective dates. Overnight shifts are supported.
- Ready under `/api/v1/employees`: scoped lists, manual creation, dated shift assignments and hours overrides, deactivate/reactivate, and password reset. Passwords are returned once, then A1 requires a change at login. Deactivation revokes sessions and closes eligibility after the current work date.
- Bulk endpoints: `GET /employees/import-template`, `POST /employees/import/preview`, and `POST /employees/import/confirm` under `/api/v1`. The owner selects an outlet and shift. Outlet admins are bound to their assigned outlet. A preview accepts names-only CSV/XLSX up to 500 rows and 2 MB, expires after 15 minutes, and flags invalid and duplicate rows. Confirmation creates all valid employees atomically and serves the XLSX once.
- Performance: 500-row end-to-end confirmation fell from 181 to 53 seconds locally. The optimized run verified 500 distinct passwords, the Excel workbook, scoped employee count, and rejection of a replay. For 30 scrypt hashes, serial execution took 10.7 seconds, width two took 4.8 seconds, and width three took 3.2 seconds. The 500-row employee database phase fell from 2,001 statements and 499 ms to 6 statements and 75 ms locally. XLSX generation took 10–12 ms. Hosted read-only round trips had a 47 ms median across 12 samples.
- Confirm runs up to three hashes at a time, based on CPU and worker availability, with the original scrypt parameters. Each API instance handles one bulk confirm at a time. A second preview receives a retryable 429 without consuming it. The database still enforces unique usernames and one-time delivery across instances.
- Verification: `npm.cmd test` passed 3/3 and `npm.cmd run test:integration` passed 16/16 on disposable local PostgreSQL 18. Hosted read-only smoke verified migration history, the new tables and index, and TLS. Four anonymous A2 reads returned 401 and incomplete login returned 400. All test records were local.
- Follow-up files: `src/{employee-creation,employee-import}.js`, `test/employee-import.integration.js`, and `PROGRESS.md`. Existing environment, TLS configuration, password settings, dependencies, and API schemas were preserved.
- Next: B2 client and real-phone verification, including deployed request timeouts for large confirms. A3 starts only when requested.
