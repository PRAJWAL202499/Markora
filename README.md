# Markora

For first live staging setup, exact environment values and an architecture/file reading map, start with [START_LIVE_TESTING.md](docs/START_LIVE_TESTING.md).

P01–P08 local implementation and acceptance are complete: authoritative Express authentication/attendance, terminal ingestion, shared ATT2 display, immutable reviews/corrections, local reports and private Dropbox archive/retention workflows. Contract **0.8.0**, **83 paths / 89 operations / 150 schemas**; PostgreSQL head **0007_private_archives**, **44 tables**. **P09 hosting/operations configuration is prepared; live staging is BLOCKED/UNVERIFIED** by missing provider projects/authorization/credentials. No production operation or account upgrade occurred. See [deployment](docs/deployment.md), [environment names/setup](docs/environment-variables.md) and [current API/Flutter/hardware contracts](docs/contracts/README.md). Physical clients, live providers/schedules/monitoring and actual encrypted backup/isolated restore remain unverified.

Use Node 22.19+ in the Node 22 line and npm 10.9.3. The lockfile pins dependencies.

```powershell
npm ci
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
npm run dev
```

Open http://localhost:5173. The development API listens on 127.0.0.1:3000. Without database/authentication configuration, liveness returns 200, readiness/authentication return an honest 503, and the protected UI shows the connection state. Configure the private database and independent server authentication keys, migrate, then use the controlled operator setup. There is no ordinary local database fallback or default account.

```powershell
npm run check
npm run test:integration
npm run test:smoke
```

The integration harness starts its own disposable PostgreSQL 15+ cluster with verified TLS/SCRAM, generated test credentials and an isolated loopback port. It never uses a hosted or existing database. Install PostgreSQL binaries and OpenSSL, or set PG_BIN/OPENSSL_BIN in the shell. It stops and removes only its generated cluster.

Read [authentication operations](docs/authentication-operations.md), [P03 integration contract](docs/contracts/p03-attendance.md), [display operations](docs/display-operations.md), [P05/P06 semantics](docs/contracts/p0506-admin.md) and [P07 architecture](docs/architecture/p07-archives.md) for the implemented workflows. [Archive/retention operations](docs/archive-retention-operations.md) covers private OAuth, owner approvals, dry-run, repair, page reuse and separate encrypted full-backup/isolated-restore gates. [P07 acceptance](docs/acceptance/p07-archives.md) records verification. docs/deployment.md, database/README.md and docs/SOL_CONTEXT.md retain hosted limits/context. Next prompt: **P08 — Contract regeneration and cross-client integration hardening**, deferred.

Current relevant verification covers **126 unit/frontend + 165 PostgreSQL/API/UI unique cases**, with one full run and focused failure repairs; types/lint/contracts/build/bundle/smoke and all 12 original reference hashes pass. Details, including one unreproduced activation-fixture 500 and the nonfatal bundle-size warning, are in P07 acceptance. Optional server-only `JOB_TOKEN` protects stale/archive/retention jobs; `STALE_SESSION_HOURS` defaults to 16. Retention defaults to dry-run, uses a separate connection and requires owner authorization in production. No recurring provider schedule or production purge was performed.

All of reference/ is immutable historical input. Run `npm run reference:check` every phase. The active sequence is SOL_PROMPT_SEQUENCE.md. Exact attendance retention is `purge_not_before = business_day_end_utc + INTERVAL '168 hours'`: compute the next outlet-local midnight in its IANA timezone first, convert to UTC, then add elapsed hours. Every current archive and dependency gate must pass. No production purge is performed during implementation/testing.
