# Backend progress

Branch `prajwal`. A1 complete. Local and hosted Supabase TLS connectivity were previously verified. A2 stage 1 complete.

- Ready under `/api/v1`: scoped outlet lists and owner outlet writes, owner holiday writes and scoped holiday reads, and scoped shift lists and writes. Outlet hours, working weekdays, and shift times have effective dates. Overnight shifts are supported.
- Tests on disposable local PostgreSQL 18: `npm.cmd test` 3/3 and `npm.cmd run test:integration` 10/10. New tests exercise role and scope failures, invalid inputs, holiday changes, and dated history.
- Files: `migrations/003_outlet_calendar.sql`, `src/{app,management,outlets,shifts}.js`, `test/{calendar.integration,management-fixture}.js`, and `PROGRESS.md`.
- Next: A2 manual employee management, then names-only bulk import and one-time XLSX credentials.
- Contract changes: none. The A2 routes and schema received joint approval. Apply A2 migrations to an isolated integration database before client testing. Hosted Supabase was untouched. Live Brevo and password recovery remain A5.
