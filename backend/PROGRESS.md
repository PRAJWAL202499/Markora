# Backend progress

Branch `prajwal`. A1–A4 backend implementation is complete. Supabase has migrations 001–010.

## A5 stage 2 — Brevo password recovery

- Implemented verified super-admin recovery through Brevo HTTPS, generic forgot-password responses, rate limits, and hashed single-use 15-minute reset tokens. Reset revokes prior sessions and consumes outstanding reset links.
- `npm.cmd test` passed 7/7 with loopback access. `node --test test/auth.integration.js test/attendance.integration.js` passed 15/15 using disposable local PostgreSQL 18. Brevo responses were mocked.
- Files: `src/{app,auth,password-recovery,server,verification}.js`, `test/auth.integration.js`, `.env.example`, `README.md` and this log. No schema or shared contract change.
- Next: Dropbox/export implementation after shared A5 scheduling and schema decisions are confirmed. Live verification and recovery need Brevo credentials and a test inbox. Setup and acceptance steps are in the README.

## A5 stage 1 — bulk attendance contract

- Updated `docs/API_CONTRACT.md` to match the A4 preview parameters, including optional shift filtering. Bulk marking preserves punch timestamps. Timestamp corrections use the individual attendance or review route.
- `git diff --check` passed. Next: recovery and export stages. No schema change.

## A4 stage 4 — hosted migration and smoke verification

- After local regressions passed, `npm.cmd run db:migrate` applied `009_attendance_audit.sql` and `010_notifications.sql` to configured Supabase over certificate-verified TLS.
- A read-only query verified both migration entries, both tables, the append-only audit trigger and notification uniqueness. All 12 A4 routes returned 401 for anonymous requests from a local Express instance configured for Supabase. Hosted smoke created no application records.
- Files: this progress log. Web, mobile and real-phone acceptance remain pending. A5 has not started.

## A4 stage 3 — reports and notifications

- Added live outlet-local month-to-date summaries, report filters and monthly/daily CSV and XLSX downloads. Reports derive absences from the cutoff, count holidays and holiday work separately, and open missing-checkout reviews even when the employee makes no further requests.
- Added the scoped in-app bell with per-recipient read state. The review list includes attendance exceptions and device approvals. Use existing device routes to resolve device approvals. Reading an alert leaves its review open.
- Files: `migrations/010_notifications.sql`, `src/{admin-attendance,app,attendance-reports,employee-xlsx,notifications}.js`, `test/attendance-reports.integration.js`, `README.md` and this log. Commit `e31c406`.
- `npm.cmd test` passed 7/7. `npm.cmd run test:integration` passed 30/30 on fresh disposable PostgreSQL 18, including all A1–A3 regressions and A4 scope, audit integrity, historical corrections, bulk rollback/retries, holiday credits, reports, notifications and signed next-day check-in.

## A4 stage 2 — bulk attendance

- Preview/confirm handles ordinary and holiday attendance with explicit selections or Select All on the dated outlet/shift filter. It freezes the selection, reports stale records and checkout conflicts, prevents duplicate effects, and writes attendance and audit atomically. Reuses the existing preview table under a separate type.
- Files: `src/{admin-attendance,app,attendance-bulk,attendance-schedule}.js`, `test/attendance.integration.js` and this log. Commit `5b643e1`.
- `node --test test/attendance.integration.js test/attendance-schedule.integration.js` passed 10/10 on disposable PostgreSQL 18.
- Shared contract discrepancy: the API table lists optional bulk `checkIn`/`checkOut` while V4.1 puts timestamp edits in the individual workflow. Bulk preserves punch timestamps and rejects those fields. Shared contract documents are unchanged.

## A4 stage 1 — scoped corrections, audit and reviews

- Added scoped attendance, review and audit reads, audited individual corrections, idempotent review resolution, and shared missing-checkout detection. Successful resolution unblocks the next signed check-in even if the old checkout time is unknown.
- Files: `migrations/009_attendance_audit.sql`, `src/{admin-attendance,app,attendance,attendance-records}.js`, `test/attendance.integration.js` and this log. Commit `bfca1c0`.
- `npm.cmd test` passed 7/7. `node --test test/attendance.integration.js` passed 7/7 on disposable PostgreSQL 18.

## Integration handoff

- [A4 backend usage](README.md#a4-admin-attendance-integration), [shared routes](../docs/API_CONTRACT.md#attendance-and-reviews), and [A3 signing vector](../docs/A3_SIGNING_VECTOR.json).
- A1–A3 backend rollout was verified through migration 008. Real-phone/kiosk and client UI acceptance still require B-side verification. A5 remains pending.
