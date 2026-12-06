# Backend progress

## Imported snapshot — local review

- Client workspace imported the supplied backend and API contract without changing server logic or migrations.
- Re-ran backend unit tests (7/7) and the full integration suite (34/34) on disposable local PostgreSQL with UTF-8. Dropbox and Brevo used test doubles.
- Review findings for backend-owner follow-up: the documented outlet-admin management routes are absent. Monthly reports omit in-progress check-ins from their response categories and only support an end date within the selected month. Agree on any contract changes before implementation.
- Live Brevo, Dropbox, scheduler, Render and physical-phone acceptance remain pending.

Branch `prajwal`. A1–A5 backend implementation is complete. Hosted Supabase is at migration 011. Automatic attendance deletion stays disabled.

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
