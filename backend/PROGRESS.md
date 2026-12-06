# Backend progress

Branch `prajwal`. A1 complete. Local and hosted Supabase TLS connectivity were previously verified. A2 stages 1 and 2 complete.

- Ready under `/api/v1`: scoped outlet lists and owner outlet writes, owner holiday writes and scoped holiday reads, and scoped shift lists and writes. Outlet hours, working weekdays, and shift times have effective dates. Overnight shifts are supported.
- Ready under `/api/v1/employees`: scoped lists, manual creation, dated shift assignments and hours overrides, deactivate/reactivate, and password reset. Passwords are returned once, then A1 requires a change at login. Deactivation revokes sessions and closes eligibility after the current work date.
- Tests on disposable local PostgreSQL 18: `npm.cmd test` 3/3 and `npm.cmd run test:integration` 12/12. New tests cover duplicate names and concurrent retries, assignment history, forced password change, and session revocation.
- Stage 2 files: `migrations/004_request_receipts.sql`, `src/{app,employee-creation,employees}.js`, `test/employees.integration.js`, and `PROGRESS.md`. Stage 1 commit: `38ce198`.
- Next: A2 names-only bulk import and one-time XLSX credentials.
- Contract changes: none. The A2 routes and schema received joint approval. Apply A2 migrations to an isolated integration database before client testing. Hosted Supabase was untouched. Live Brevo and password recovery remain A5.
