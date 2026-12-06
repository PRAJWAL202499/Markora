# backend progress — current snapshot
Status: A1 complete. Local PostgreSQL and hosted Supabase verified.
Branch: `prajwal`.
Completed: Express and PostgreSQL configuration, private `markora` schema with tenant/outlet keys, atomic registration, salted scrypt passwords, revocable 12-hour sessions, web CSRF checks, account roles and first-login password change. Email verification uses hashed 24-hour tokens. Registration preserves the tenant if delivery fails, with resend available to its super admin.
Local verification: `npm.cmd ci` succeeded, `npm.cmd test` 3/3, `npm.cmd run test:integration` 8/8 on PostgreSQL 18.7 with mocked Brevo. Migration and seed reruns, server startup, seeded mobile login and scoped `/auth/me` passed.
Hosted verification: `node --env-file=.env --input-type=module` verified client TLS with `DATABASE_CA_FILE` and read both A1 migration records in a read-only transaction. On port 3000, `GET /api/v1/auth/me` returned 401, missing login fields returned 400, and login for a confirmed nonexistent tenant returned 401. No hosted seed, test records, or sessions were created.
Git: `git check-ignore` confirmed `.env` variants and credential exports are ignored. A quiet `git grep --cached` found no configured credential values.
Ready under `/api/v1/auth`: register, login, me, logout, change-password, verify-email and resend-verification. Local seed codes `demo-north` and `demo-south` share usernames `owner`, `admin` and `employee`. See `README.md` for client wiring and setup.
Files: `PROGRESS.md` in this follow-up.
Next: A2 when explicitly requested.
Pending external checks: live Brevo delivery and forgot/reset password are scheduled for A5.
Contract changes: none.
