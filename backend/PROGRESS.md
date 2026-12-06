# Backend progress

Branch `prajwal`. A1 and A2 complete. Local and hosted Supabase TLS connectivity were previously verified for A1.

- Ready under `/api/v1`: scoped outlet lists and owner outlet writes, owner holiday writes and scoped holiday reads, and scoped shift lists and writes. Outlet hours, working weekdays, and shift times have effective dates. Overnight shifts are supported.
- Ready under `/api/v1/employees`: scoped lists, manual creation, dated shift assignments and hours overrides, deactivate/reactivate, and password reset. Passwords are returned once, then A1 requires a change at login. Deactivation revokes sessions and closes eligibility after the current work date.
- Bulk endpoints: `GET /employees/import-template`, `POST /employees/import/preview`, and `POST /employees/import/confirm` under `/api/v1`. The owner selects an outlet and shift. Outlet admins are bound to their assigned outlet. A preview accepts names-only CSV/XLSX up to 500 rows and 2 MB, expires after 15 minutes, and flags invalid and duplicate rows. Confirmation creates all valid employees atomically and serves the XLSX once.
- Verification: `npm.cmd ci --ignore-scripts --no-audit --no-fund` succeeded. On disposable local PostgreSQL 18, `npm.cmd test` passed 3/3 and `npm.cmd run test:integration` passed 15/15, including rollback and credential replay. An independent openpyxl check read the exported workbook and verified literal formula-like text. `npm.cmd audit --omit=dev --ignore-scripts` reported 0 known vulnerabilities.
- A 500-row confirmation generated 500 distinct credentials and took 181 seconds locally with the existing scrypt settings. Client and hosting timeouts for large confirms remain unverified.
- Stage 3 files: `migrations/005_employee_import.sql`, `src/{app,employee-creation,employee-import,employee-xlsx,employees}.js`, `test/{employee-import.integration,xlsx-test-fixture}.js`, package files, and `PROGRESS.md`. Stage 1 commit `38ce198`, stage 2 commit `5f3af88`.
- Contract changes: none. A2 routes and schema received joint approval. Apply migrations 003–005 to an isolated integration database for B2. Generated mobile credentials were verified through the API. Client integration and real-phone verification remain pending.
- Next: A3 when requested. Hosted Supabase, environment and TLS configuration were untouched. Live Brevo and password recovery remain A5.
