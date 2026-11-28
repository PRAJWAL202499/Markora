# Markora — live testing and architecture reading guide

Use this as the entry point for learning and setting up **synthetic staging**. Current contract is **0.8.0**; database head is **0007_private_archives**. The web/backend implementation passed local acceptance. No live staging deployment is currently verified. Flutter and ESP32/R307 applications remain friend-owned; a working web deployment alone does not establish their physical interoperability.

**1. Prepare your tools and separate accounts**

Open PowerShell in `D:\ATTENDANCE biometric`. Use Node22.19+ within the22.x line and npm10.9.3. Dependencies already exist in this workspace; `npm ci` is needed for a fresh checkout/computer. Build shared contracts before running operator scripts:

```powershell
Set-Location 'D:\ATTENDANCE biometric'
npm run build:contracts
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
```

Create/choose a separate Supabase **staging** project, preferably Mumbai if keeping the configured Vercel `bom1` region. Create a Vercel project for this repository with root directory at the repository root, framework Other, Node22, install `npm ci`, build `npm run build`, output `apps/web/dist`. Preserve `vercel.json`. Use a commercially permitted hosting plan for employer/business use: Vercel Hobby is personal/noncommercial; Pro or a compliant alternative is needed for business use. Supabase Free can support synthetic testing with its quotas/pausing/no automatic backup restrictions; production requires a separate owner-reviewed decision. See service-plans.md before buying anything.

Keep staging database, Vercel environment, Dropbox test app/folder and keys separate from production. If the repository has no GitHub remote/commits yet, the CLI can deploy to an established staging environment without publishing source to GitHub; scheduling/remote CI still requires a remote later.

Vercel's current [environment documentation](https://vercel.com/docs/deployments/environments) says a new project's **first deployment is Production**, even with --target=preview. For the first real Markora deployment, use an already initialized, dedicated staging project. If creating a brand-new project, the owner must first decide whether to initialize it with a harmless placeholder containing no Markora application, database connection, application secrets or production domain. Do not blindly deploy Markora as that first Production-classified deployment. No initialization/deployment is performed by this guide.

On an owner-approved Pro plan, create a custom environment named `staging` in the initialized project's Environments settings. It has independent variables and can be deployed with `--environment=staging`. Preview with branch-specific variables is also supported, but must remain separate from the production branch/services. Never import production values into staging.

Choose a stable staging hostname before setting browser security values. An authorized custom staging domain or a unique available staging-only `vercel.app` alias can be assigned to the staging deployment. Use that same HTTPS origin for AUTH_ISSUER, ALLOWED_WEB_ORIGINS and your browser tests. A newly generated commit/deployment URL changes on redeploy; repeatedly adding it and redeploying produces another URL and does not give you a stable login target.

**2. Generate the three staging keys once, privately**

JWT_SIGNING_KEY_BASE64 and APP_ENCRYPTION_KEY_BASE64 each require **32 independent random bytes encoded as standard base64**. JOB_TOKEN requires **32 random bytes in unpadded base64url** (43 characters). They are different values. Passwords or arbitrary32-character strings do not satisfy the first two formats.

You can use a trusted secret manager that supports those exact formats. Alternatively, this PowerShell/Node snippet writes a new protected local key file and prints no key values. It is for an **empty new staging setup**, not rotating keys in a populated database. Run it yourself in a private terminal; no transcript/shared screen:

```powershell
$markoraKeyDir = Join-Path (Get-Location).Path '.private\staging-first-setup'
if (Test-Path -LiteralPath $markoraKeyDir) { throw 'Directory exists; preserve existing keys.' }
New-Item -ItemType Directory -Path $markoraKeyDir | Out-Null
$markoraOwnerSid = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value
icacls $markoraKeyDir /inheritance:r /grant:r "*${markoraOwnerSid}:(OI)(CI)F" '*S-1-5-18:(OI)(CI)F' | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Private directory permissions failed; stop.' }
$markoraKeyFile = Join-Path $markoraKeyDir 'keys.env'
@'
import { randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';
const contents = [
  'JWT_SIGNING_KEY_BASE64=' + randomBytes(32).toString('base64'),
  'APP_ENCRYPTION_KEY_BASE64=' + randomBytes(32).toString('base64'),
  'JOB_TOKEN=' + randomBytes(32).toString('base64url')
].join('\n') + '\n';
writeFileSync(process.argv[2], contents, { flag: 'wx', mode: 0o600 });
console.log('Saved three staging keys privately; no values printed.');
'@ | node --input-type=module - $markoraKeyFile
```

Open that file privately and copy the values into the staging secret manager/operator `.env` and the selected Vercel staging/Preview secrets. Do not upload/send this file to chat or Git. Keep APP_ENCRYPTION_KEY_BASE64 recoverable: it encrypts MFA, QR and terminal keys already stored in the database. Replacing it later requires controlled re-encryption, not generating a new value and redeploying.

**3. Create the database roles, then migrate**

In Supabase→Connect, obtain the actual host/project reference and connection modes. Use a privileged **direct/session5432** connection for BOOTSTRAP_DATABASE_URL. Use the shared **transaction6543** pooler for runtime. The application validates role names and URL modes; copied owner URLs cannot serve as runtime URLs.

Populate the private operator `.env` with NODE_ENV=development, DATABASE_MODE=supabase, both staging auth keys, AUTH_ISSUER as a chosen stable HTTPS staging origin, ALLOWED_WEB_ORIGINS as that exact origin and BOOTSTRAP_DATABASE_URL. DATABASE_URL/MIGRATION_DATABASE_URL may remain blank until roles exist. Keep Dropbox variables all blank at this point. Obtain DATABASE_TLS_CA_BASE64 from the provider certificate if its chain requires an explicit CA; TLS verification stays on.

```powershell
npm run db:bootstrap
```

This creates `markora_migrator`, `markora_runtime` and `markora_retention` without passwords. In a private TLS-verified PostgreSQL operator connection assign passwords using prompts, never literal password SQL or secret URLs in command arguments:

```text
\password markora_migrator
\password markora_runtime
\password markora_retention
```

Use a trusted SQL client or native psql with nonsecret host/user arguments and `PGSSLMODE=verify-full` plus the provider CA if necessary. Connection templates below contain placeholders only; URL-encode the actual password and copy the actual host from Supabase. The app rejects URL query parameters such as sslmode/pgbouncer; its driver config handles TLS/pooling.

```text
DATABASE_URL=postgresql://markora_runtime.PROJECT_REF:ENCODED_RUNTIME_PASSWORD@POOLER_HOST:6543/postgres
MIGRATION_DATABASE_URL=postgresql://markora_migrator.PROJECT_REF:ENCODED_MIGRATOR_PASSWORD@POOLER_HOST:5432/postgres
```

Direct migration connections instead use plain username `markora_migrator` and the direct host on5432. All URLs must select the same staging project. Now fill those two operator `.env` entries and run:

```powershell
npm run db:migrate
npm run db:verify
npm run db:ready
```

Expect head `0007_private_archives` and successful readiness. Keep `attendance_private` outside Supabase Data API exposed schemas. Do not grant public/anon/authenticated clients access to it. Read database/README.md for grants and certificate setup. BOOTSTRAP_DATABASE_URL and MIGRATION_DATABASE_URL stay only on the private operator machine; never add them to Vercel runtime or an archive scheduler.

**4. Add the Vercel Preview environment values**

Use Vercel Project Settings→Environment Variables→the custom **staging** environment recommended above, or the correctly scoped **Preview** environment of the initialized staging project. Secret values go in its secret configuration, not the frontend. Use the same staging keys as the operator environment. For the deployed Function NODE_ENV is **production**, even though this is staging; the operator machine may keep development.

| Name | Staging value/source | Secret? |
|---|---|---|
| NODE_ENV | production | No |
| DATABASE_MODE | supabase | No |
| DATABASE_URL | custom markora_runtime.PROJECT_REF transaction6543 URL | Yes |
| JWT_SIGNING_KEY_BASE64 | first independently generated32-byte base64 key | Yes |
| APP_ENCRYPTION_KEY_BASE64 | second independently generated32-byte base64 key | Yes |
| AUTH_ISSUER | stable HTTPS staging origin, e.g. actual chosen staging hostname | No |
| ALLOWED_WEB_ORIGINS | exact HTTPS origin you open in the browser; no trailing slash/wildcard | No |
| VITE_API_BASE_URL | /api/v1 | No, public |
| JOB_TOKEN | generated32-byte base64url token | Yes |
| LOG_LEVEL | info | No |
| DATABASE_CONNECT_TIMEOUT_MS |2000 initially | No |
| DATABASE_STATEMENT_TIMEOUT_MS |2000 initially | No |
| DATABASE_TLS_CA_BASE64 | provider CA encoded base64, only if needed | Public certificate |
| STALE_SESSION_HOURS |16 initially | No |
| DROPBOX_APP_KEY | later, separate scoped Dropbox test app | Identifier |
| DROPBOX_APP_SECRET | later, same Dropbox test app | Yes |
| DROPBOX_REFRESH_TOKEN | later, completed offline OAuth | Yes |
| DROPBOX_ROOT_PATH | optional private prefix, e.g. /MarkoraStaging; blank uses App Folder root | No |

You may initially leave **all four Dropbox entries blank** and test the web/API first. Add app key, app secret and refresh token together after OAuth; a partially configured trio fails runtime validation. Leave RETENTION_DATABASE_URL **unset** for this first test. PORT, API_PROXY_TARGET, PG_BIN, OPENSSL_BIN, BOOTSTRAP_DATABASE_URL and MIGRATION_DATABASE_URL are not needed in hosted runtime. VERCEL is platform-injected, not a key you invent.

AUTH_ISSUER should remain stable across preview builds. ALLOWED_WEB_ORIGINS must include the exact stable origin used for each test. After every deployment point the staging alias/domain at the new staging deployment; test that alias, rather than its changing generated URL. Do not promote/attach a production domain for this. Do not add Supabase anon/service-role keys, QR_SIGNING_SECRET, HW_HMAC_SECRET or other VITE_ secrets: QR/HMAC keys are generated/provisioned server-side and encrypted in PostgreSQL.

**5. Build and deploy an authorized preview**

```powershell
npm run build
npm run deployment:check
npm run bundle:check
```

With the official Vercel CLI available on your operator machine:

```powershell
vercel login
vercel link
vercel deploy --environment=staging
```

Select the initialized dedicated staging project and repository root. The command above requires the custom staging environment; for an established project using Preview instead, use `vercel deploy --target=preview`. Do not use `--prod`. If the CLI is absent, obtain it from the official Vercel CLI installation guide as operator tooling; it is not a Markora package dependency. Record the actual resulting URL and read its build/Function logs, particularly Linux Argon2 packaging. Change scoped variables→redeploy whenever configuration changes.

If using a manually managed staging-only alias, point it at that exact deployment:

```powershell
vercel alias set ACTUAL_DEPLOYMENT_URL AVAILABLE_STAGING_ALIAS.vercel.app
```

The alias argument has no `https://` prefix. Use an available alias you control; never move/delete a production or someone else's alias. On each later staging deployment update this alias, unless a custom environment/branch domain is configured to follow the environment automatically. See [official alias syntax](https://vercel.com/docs/cli/alias). Open only the stable HTTPS alias configured in your Origin/issuer values.

```powershell
npm run staging:smoke -- --origin=https://ACTUAL_STAGING_HOST
```

This checks SPA/static assets, live/ready health, forbidden Origin, anonymous access and structured404. If preview protection intercepts it, privately configure the optional staging automation bypass for the script, rather than weakening app authentication. For example, store only VERCEL_AUTOMATION_BYPASS_SECRET in a new file inside the protected key directory, then run `node --env-file=.private/staging-first-setup/http.env scripts/staging-smoke.mjs --origin=https://ACTUAL_STAGING_ALIAS`. The script itself does not automatically load the root .env. `/api/v1/health/ready` must return200 before calling the database connected. A local build or `/health/live` alone is insufficient.

**6. Create the first super-admin and enable MFA**

Set the private operator `.env` ALLOWED_WEB_ORIGINS so its first entry is the actual staging HTTPS origin; provision.ts builds the activation link from that entry. Ensure MIGRATION_DATABASE_URL and the consistent staging keys/issuer are configured. In a private interactive terminal, without redirection/transcript:

```powershell
npm run admin:provision -- --login staging.owner --name "Staging Owner"
```

The command shows a private one-use activation link. Open it yourself, set the password, sign in, enroll an authenticator, save recovery codes privately and confirm a current TOTP. This first setup is allowed only once per database; there is no default admin/login. Do not rerun it by deleting the provisioning guard. Recovery is a separate owner-authorized procedure in authentication-operations.md.

**7. Test the actual product workflow with synthetic accounts**

Create an outlet (choose Asia/Kolkata), an outlet admin and fake employees. Issue their private activation links. Verify a super-admin can administer outlets and an outlet admin only its own employee records. Test logout, re-login, session revocation and an expired session.

Register a display in Displays, choose its outlet, generate a ten-minute one-use pairing token, open the same staging site's `/display` on the intended PC and pair it. Check the outlet label, rotating QR, clock, reload and revocation. No special QR display hardware is required.

For phone attendance, the friend-owned Flutter client must use the active app.md: employee NATIVE login, P-256 public-key registration, admin device approval, login with the approved device, state read, explicit IN/OUT choice, challenge and exact-byte signed punch. Keep the private device key on the phone. Verify same-body/key replay returns one event; changed bytes or stale expected version conflict. Initial state is OUT. No automatic OUT is inferred.

For hardware, provision a test terminal through Hardware and transfer its show-once HMAC credential privately to the firmware owner. Bind an employee using terminal+sensor epoch+slot+revision. Use hardware.md for challenge/batch/nonce/receipt contracts. Offline/delayed observations must appear in review without changing current live attendance automatically.

Review synthetic observations; test reason/preview/commit corrections, reports and CSV download. Without the actual Flutter/ESP32/R307 applications/devices, those physical gates remain UNVERIFIED; the executable signing examples are helpers, not a complete live-client application. No client connects directly to PostgreSQL.

**8. Add Dropbox after the basic app works**

Create a separate scoped **App Folder** Dropbox test app. Enable content.read, content.write and metadata.read; register the exact redirect `http://127.0.0.1:53682/dropbox/callback`. Privately set the local operator DROPBOX_APP_KEY and DROPBOX_APP_SECRET, then run:

```powershell
npm run dropbox:authorize -- --output .private/dropbox-staging-first/refresh.env
```

The helper prints the authorization URL, not the resulting secret. Complete the owner OAuth flow yourself; the refresh token is written to the protected ignored file. Add all three OAuth values together to the selected Vercel staging/Preview environment and the relevant private operator environment; optionally add a private root prefix, then redeploy. Do not leave a partial trio configured when running other operator scripts.

Create synthetic attendance on a local business date, then archive it after that date completes. A brand-new empty app can return a successful job with zero processed dates; that does **not** verify a Dropbox upload. After a real synthetic completed day, check verified manifest/source/revision/checksum, historical CSV download and correction→dirty→rearchive behavior.

For a manual archive, create an OS-protected `.private/staging-job.env` containing MARKORA_STAGING_ORIGIN, JOB_TOKEN and a fresh MARKORA_ARCHIVE_RUN_ID UUID; optional VERCEL_AUTOMATION_BYPASS_SECRET only if preview protection requires it. No database credentials go in this file.

```powershell
node --env-file=.private/staging-job.env scripts/invoke-archive.mjs
```

The wrapper prints safe job/count fields and sends `{run_id,max_dates:10}`. On an uncertain/failed run, retain the same UUID and exact body for its retry. Use a new UUID for a new completed run/later catch-up, not changed input under an existing UUID.

**9. Enable the prepared schedule only after manual verification**

This requires an owner-controlled GitHub remote with the workflow on its default branch, Actions enabled and a `staging` environment. Nothing is currently activated.

| GitHub setting | Name/value |
|---|---|
| Repository variable | MARKORA_STAGING_ARCHIVE_ENABLED=true only after manual staging archive passes |
| staging environment variable | MARKORA_STAGING_ORIGIN=actual HTTPS staging origin |
| staging environment secret | JOB_TOKEN=same staging backend token |
| staging environment secret, optional | VERCEL_AUTOMATION_BYPASS_SECRET=staging-only provider automation bypass |

The prepared workflow runs at19:45UTC (01:15IST), can be delayed and has manual dispatch/retry support. Its UUID stays stable across reruns. Use existing durable job records and independent missed/failed-archive alerts; a missing scheduler run cannot alert through its own nonexistent job. Do not substitute Vercel Cron's GET/Bearer for this POST/Job endpoint. Current Supabase pg_net exposes queued credential headers, so do not place JOB_TOKEN in it.

RETENTION_DATABASE_URL remains unset and no purge is scheduled. Encrypted full-database backups/offline key custody, isolated restore, monitoring/alert drills and owner production approval are separate requirements before real employee deployment. See operations-runbook.md and monitoring.md. A CSV archive is not a database backup.

**10. Read the documents in this order**

| Order | Document | What you learn |
|---|---|---|
|1|docs/SOL_CONTEXT.md — current status at the top|What actually exists, contract/head, tests, external gates and handover. Older sections are historical snapshots |
|2|README.md and docs/PROJECT_GAP_MATRIX.md|How to start, completed work versus missing hosted/physical acceptance |
|3|BRAND_IDENTITY.md and SOL_MASTER_IMPLEMENTATION_GUIDE.md|Product identity, scope, roles, locked invariants and responsibilities |
|4|docs/decisions.md|Why inherited specification conflicts were resolved. Its statuses are historical; use current context/matrix |
|5|docs/contracts/README.md and api.md|Current0.8.0 API envelopes/auth/signing/attendance/reports/archives; start here rather than historical API files |
|6|packages/contracts/openapi.json and docs/contracts/routes.md|Exact endpoint names, inputs/outputs/statuses/security. Route index is easier to browse than the large JSON |
|7|docs/contracts/app.md, hardware.md and test-vectors.json|Friend-owned phone/terminal contracts and exact cryptographic byte examples |
|8|docs/architecture/p01-foundation.md, p02-identity.md, p0506-admin.md, p07-archives.md, p08-contracts.md|Architecture evolution: hosting/private DB, auth, reviews/corrections/reports, archive/retention, final contracts. Read phase snapshots with current API docs |
|9|docs/authentication-operations.md and docs/display-operations.md|First admin/MFA/recovery and PC display/pairing lifecycle |
|10|database/README.md and migrations0001→0007|Roles, schema, constraints, state transitions and how tables were added |
|11|docs/environment-variables.md, service-plans.md and deployment.md|Exact configuration, secret scope/rotation, current provider restrictions and live setup |
|12|docs/archive-retention-operations.md, operations-runbook.md and monitoring.md|Archive/retry/dry-run/owner approval, full backup/restore/incident/rollback and real alarms |
|13|docs/acceptance/*, tests/unit/* and tests/integration/*|What has been proved and what each test exercises. Mock/synthetic acceptance is separate from live/physical proof |
|14|SOL_PROMPT_SEQUENCE.md; then reference/architectur.md and other reference files|Implementation roadmap and original background. reference/ is immutable; Version1 and superseded location/image rules are historical, not current product behavior |

**11. Understand the running architecture**

```mermaid
flowchart LR
    Web[React admin and display] --> API[Express API on Vercel]
    Phone[Friend-owned Flutter app] --> API
    Terminal[Friend-owned ESP32/R307] --> API
    Job[Protected external archive job] --> API
    API --> DB[(Private Supabase PostgreSQL)]
    API --> Files[Private Dropbox CSV archives]
```

React renders the interface and calls the API. Express verifies identity/role/outlet/MFA or device/HMAC credentials and validates inputs. PostgreSQL transactions enforce state locks, durable events, receipts and projections. Dropbox stores verified long-term CSV; the backend controls upload/download. The scheduler only calls the protected API. Permissions are enforced by the API even if a UI button is hidden. UTC is stored; outlet IANA timezone determines reporting dates.

**12. File responsibilities — root, contracts and API**

| File/group | Responsibility |
|---|---|
|package.json; package-lock.json|Workspace commands/dependency declarations; pinned exact dependency graph |
|.nvmrc; .npmrc|Node/tool installation settings |
|.env.example; .env|Documented names/template; private local operator/development values, ignored by Git/deployment |
|.gitignore; .vercelignore; .gitattributes|Exclude private/generated files; exclude private deployment uploads; normalize migration line endings |
|tsconfig.base.json; app/package tsconfig.json; tsconfig.tools.json|TypeScript compilation/check settings for application and tooling/tests |
|eslint.config.mjs; vitest.config.ts; vitest.integration.config.ts|Lint rules; unit/frontend and real PostgreSQL test configuration |
|vercel.json; api/index.mjs|Static/API rewrites, Function settings/region/trace; actual Vercel export entry |
|packages/contracts/src/index.ts|Contract version/exports, health/errors, OpenAPI assembly/security/header declarations |
|contracts/src/auth.ts; management.ts; operations.ts|Auth/session/device/account schemas; outlet/admin/display/terminal schemas; implemented identity/admin operation definitions |
|contracts/src/attendance.ts; display.ts|Challenge/punch/terminal item/ack schemas; display pairing/QR/heartbeat and admin display operations |
|contracts/src/admin-attendance.ts; archives.ts|Review/correction/report/status schemas; manifest/archive/retention request/result schemas |
|contracts/src/generated-wire.ts; packages/contracts/openapi.json; docs/contracts/routes.md|Generated wire types, published API contract and route index. Regenerate rather than editing output manually |
|apps/api/src/dev.ts; vercel.ts|Local dotenv/listening/shutdown entry; deployed Express export and Vercel pool lifecycle |
|api/src/bootstrap.ts; app.ts|Load configuration/create logger/pools/services; assemble Express middleware and all routers |
|api/src/config/env.ts; db/database.ts|Validate exact env/roles/URL mode/TLS; bounded pg pool/readiness/transaction/cleanup |
|api/src/http/middleware.ts; errors.ts; pagination.ts|Request IDs/raw UTF-8 body/security input handling; safe error mapping; bounded pagination/cursors |
|api/src/logging/logger.ts; types/express.d.ts|Redacted structured logs; TypeScript request/principal/raw-body fields |
|api/src/security/crypto.ts; audit.ts|Token/password/encryption/TOTP helpers and audit persistence |
|modules/health/router.ts|Public liveness and safe private DB readiness |
|modules/p02-router.ts|Auth/account/outlet/device/admin/terminal management routes |
|modules/p03-router.ts|Employee state/history, signed challenge/punch, terminal config/challenge/batch/heartbeat routes |
|modules/p04-router.ts|Display pair/QR/heartbeat routes |
|modules/p0506-router.ts|Admin attendance/review/correction/report/export/system-status/stale-job routes |
|modules/p07-router.ts|Archive list/download and protected archive/retention jobs |
|modules/auth/service.ts; identity.ts|Login/access/refresh/Origin/CSRF/throttling; live role/session/outlet authority |
|auth/provision.ts; password-tokens.ts; mfa.ts; self.ts|First-admin/recovery domain logic; single-use activation/reset; MFA lifecycle; own account/session operations |
|modules/accounts/service.ts; devices/service.ts|Account/outlet lifecycle/transfer; pending/approval/replacement/revocation of phones |
|modules/hardware/service.ts; terminal.ts|Admin terminal keys/reset/bindings; HMAC/nonce/online/offline ingestion and durable acknowledgments |
|modules/displays/service.ts|Pairing tokens, display credentials/revocation, shared live QR/heartbeat |
|modules/attendance/signing.ts; qr.ts|Exact-byte P-256/HMAC/canonical item verification; ATT2 generation/validation/key window |
|attendance/engine.ts; service.ts; projection.ts; admin.ts|Locked state/challenge/transition helpers; employee challenge/punch/history coordination; sessions/state from events; review and transactional preview/commit corrections |
|modules/reports/service.ts|IANA day/month ranges, interval totals and live report/CSV queries |
|modules/jobs/service.ts; lease.ts|Durable stale-session scan; fenced coordination/lease primitives |
|modules/archives/dropbox.ts; csv.ts|Private OAuth/API/metadata/checksum/download operations; deterministic archive CSV encode/parse |
|archives/service.ts; retention-plan.ts; retention.ts; owner-approval.ts|Archive/list/download/retry coordinator; dependency/cutoff deletion plan; bounded dry-run/purge with isolated role; capped run-bound owner approval rules |

API map paths abbreviated as `api/src` and `modules` above are all under `apps/api/src`; contract source paths are under `packages/contracts/src`.

**13. File responsibilities — React, database, scripts and tests**

| File/group | Responsibility |
|---|---|
|apps/web/index.html; src/main.tsx; src/App.tsx; src/styles.css|HTML mount; React startup; client route tree; shared styling |
|web/vite.config.ts|Build/static output, exact public env guard and local API proxy |
|web/src/lib/api.ts; auth.ts; useResource.ts|Credentialed HTTP/CSRF/single-flight refresh; auth calls/types; resource loading/error/retry |
|lib/attendance.ts; display.ts; activationLink.ts; health.ts; useHealth.ts|Attendance/report client functions; display transport/storage; private fragment activation parsing; health fetch/state |
|components/AuthProvider.tsx; AuthGate.tsx; AdminLayout.tsx|Session/CSRF state; UI route gates; navigation/layout. API still enforces authority |
|components/AccountEditor.tsx; OutletPicker.tsx; PageControls.tsx|Account forms; allowed outlet choice; bounded pagination |
|components/Timeline.tsx; AttendanceQr.tsx|Attendance projection display; QR rendering |
|components/Feedback.tsx; Modal.tsx; SecretPanel.tsx; StatusBadge.tsx|Loading/error/action feedback; dialogs; show-once credential panels; honest status display |
|pages/Login.tsx; Activate.tsx; MfaEnrollment.tsx; Security.tsx|Login/activation/reset/MFA/session security screens |
|pages/Outlets.tsx; Admins.tsx; Employees.tsx; Hardware.tsx; Audit.tsx|Authorized account/outlet/terminal/display administration and audit |
|pages/Attendance.tsx; Reviews.tsx; Corrections.tsx; Reports.tsx; Archives.tsx|Current attendance dashboard, review details, correction workflow, reports/CSV and verified historical downloads |
|pages/Display.tsx; SystemStatus.tsx|Paired outlet kiosk; actual available API/DB/device/job status |
|pages/Overview.tsx|Earlier health overview component; current App routes use AttendanceDashboard as Overview. File existence does not mean it is the active home screen |
|database/bootstrap/roles.sql; verify-privileges.sql|Role/private-schema bootstrap; foundation privilege verification |
|migrations/0001_foundation.sql|Private foundation/migration ledger |
|migrations/0002_identity.sql;0003_hardware_administration.sql|Accounts/auth/MFA/devices/memberships/state; terminal/display/key/sensor binding administration |
|migrations/0004_attendance_engine.sql;0005_display_pairing.sql|Attendance/challenge/receipt/terminal engine; pairing/display credentials/QR lifecycle |
|migrations/0006_admin_operations.sql;0007_private_archives.sql|Review/corrections/report-job support; archive leases/manifests/holds/approval/tombstones/retention grants |
|scripts/database.ts; migrations.ts; provision.ts|Operator DB commands; ordered checksummed migration runner; private TTY first-admin/recovery entry |
|scripts/contracts.ts; openapi-types.ts|Generate/check OpenAPI/route/wire outputs; JSON-schema-to-wire-type converter |
|scripts/p03-client-example.ts; p03-fixtures.ts; verify-signing.mjs|Executable signing helper functions; synthetic golden generation; independent OpenSSL byte verification |
|scripts/dropbox-oauth.ts; dropbox-oauth-flow.ts|Private OAuth CLI; state/PKCE/one-use callback/protected credential output |
|scripts/retention-approval.ts; invoke-archive.mjs|Private operator approval tool; protected staging archive HTTP wrapper |
|scripts/check-deployment.mjs; staging-smoke.mjs; smoke.mjs|Local deployment declarations/artifacts; actual authorized domain read-only checks; compiled local Function/dev checks |
|scripts/check-bundle.mjs; check-reference.mjs|Frontend secret/config marker checks; original12 reference hashes |
|scripts/test-postgres.ts; test-files.ts|Create/stop/remove disposable TLS/SCRAM PostgreSQL test clusters; guarded test cleanup |
|scripts/p04-preview.ts; p07-catalog.ts|Disposable display preview helper; retained-detail catalog helpers. These are tooling, not runtime services |
|tests/unit/*; web source *.test.tsx|Crypto/contracts/config/operator/client/frontend behavior tests |
|tests/integration/*|Real disposable PostgreSQL auth/authority/races/rollback/attendance/review/report/archive/retention/API/UI tests |
|tests/*fixture*; tests/p07-dropbox-mock.ts; tests/web/*|Synthetic setup, mock provider and browser/QR test support; not live account/device proof |
|.github/workflows/ci.yml; staging-archive.yml|Verification pipeline; separately gated staging daily archive invocation |
|dist/; node_modules/; .test-postgres/; .npm-cache/|Compiled output; installed dependencies; disposable test artifacts; cache. Start learning from source, not generated/cache directories |

React source paths in this table are under `apps/web/src` unless the full path is shown. No Flutter/firmware code was created in this workspace; hand those owners current app.md/hardware.md.

**14. Trace one workflow across files instead of reading alphabetically**

For phone IN: app.md→attendance.ts→p03-router.ts→auth/service.ts and identity.ts→attendance/service.ts→signing.ts/qr.ts→engine.ts→database.ts→p03-attendance.test.ts. Understand identity, signature, challenge, explicit state version, row lock, event/session/receipt commit and exact replay in that order.

For an admin correction: Corrections.tsx→lib/api.ts→admin-attendance.ts→p0506-router.ts→attendance/admin.ts→projection.ts→database.ts→p0506-operations.test.ts. Follow reason/version/preview, deliberate acknowledgment, atomic append/rebuild and receipt recovery.

For a daily archive: staging-archive.yml→invoke-archive.mjs→archives.ts→p07-router.ts→archives/service.ts→jobs/lease.ts→archives/csv.ts/dropbox.ts→p07-archives.test.ts. Follow completed local day, current source/manifest, deterministic CSV, upload/download checksum, durable result and retry. Then read retention-plan.ts/retention.ts to see why archive success alone never authorizes deletion.

When reading a function, identify its input schema, calling route, live authorization checks, tables it reads/writes, transaction boundary, response schema and test. That tells you how each file participates in the complete system.

Package version note: package.json files currently use 0.1.0 as workspace/package metadata; CONTRACT_VERSION in packages/contracts/src/index.ts uses 0.8.0 for the published API contract. Those version numbers have different purposes.
