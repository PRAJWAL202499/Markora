# backend progress — current snapshot
Status: A1 complete. Local PostgreSQL and real Express API verified.
Branch: `prajwal`.
Completed: Express and PostgreSQL configuration, private `markora` schema with tenant/outlet keys, atomic registration, salted scrypt passwords, revocable 12-hour sessions, web CSRF checks, account roles and first-login password change. Email verification uses hashed 24-hour tokens. Registration preserves the tenant if delivery fails, with resend available to its super admin.
Verified: `npm.cmd ci` succeeded, `npm.cmd test` 3/3, `npm.cmd run test:integration` 8/8 on isolated PostgreSQL 18.7 with mocked Brevo. `npm.cmd run db:migrate` and `npm.cmd run db:seed` applied then reported current on rerun. Server startup, seeded mobile login and scoped `/auth/me` passed.
Ready under `/api/v1/auth`: register, login, me, logout, change-password, verify-email and resend-verification. Local seed codes `demo-north` and `demo-south` share usernames `owner`, `admin` and `employee`. See `README.md` for client wiring and setup.
Files: `.env.example`, package files, `src/`, `migrations/001_foundation.sql`, `migrations/002_revoke_sessions.sql`, `test/`, `README.md`.
Next: A2 when explicitly requested.
Pending external checks: hosted Supabase connectivity and migration smoke test. Live Brevo delivery and forgot/reset password are scheduled for A5.
Contract changes: none.
