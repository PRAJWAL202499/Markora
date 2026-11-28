# Markora environment and secret configuration

Existing names are reused. S=staging backend, P=production backend after approval, O=private operator, L=local development. Runtime values belong in Vercel Project Settings→Environment Variables for exactly Preview/staging or Production. Use Secret type where supported; record originals in the owner secret manager before saving. Redeploy after any change. Keep staging/production projects, roles, keys, Dropbox folders and job credentials separate. Never paste secret values into chat, terminal output, source, CI logs or VITE_ fields. `.env` is ignored and untouched; `.vercelignore` excludes private inputs.

| Name | Purpose/environments | Secret/source | Rotation/configuration |
|---|---|---|---|
| NODE_ENV | S/P production; L development | No | Vercel production runtime required even for Preview |
| PORT, LOG_LEVEL | L listener; S/P logging | No, defaults3000/info | Keep logs redacted; no runtime port dependency |
| ALLOWED_WEB_ORIGINS | S/P exact deployed HTTPS origin(s), L local | No, chosen deployed origin | Update/redeploy; no wildcard/trailing slash; same-origin preferred |
| DATABASE_URL | S/P custom markora_runtime.project shared6543 URL | Yes, Supabase Connect + privately assigned role password | Rotate custom role with private psql password prompt; update/redeploy and check readiness, then retire old credential |
| DATABASE_MODE | S/P supabase; disposable harness test | No | Never test on Vercel |
| DATABASE_CONNECT_TIMEOUT_MS, DATABASE_STATEMENT_TIMEOUT_MS | S/P bounded waits, defaults2000 each | No | Measure before adjusting; existing pg pool max1, idle10s/lifetime60s |
| DATABASE_TLS_CA_BASE64 | Optional S/P/O trusted provider CA | Public certificate, Supabase dashboard | Refresh certificate trust; never disable TLS verification |
| JWT_SIGNING_KEY_BASE64 | S/P HS256 access token key | Yes, independent random32 bytes standard base64 from secure generator | Maintenance re-login/revocation across deployment versions; update/redeploy, prevent rollback to obsolete key |
| APP_ENCRYPTION_KEY_BASE64 | S/P MFA/QR/hardware envelope master key | Yes, independent random32 bytes standard base64 | Offline old/new key recovery and reviewed decrypt/reseal migration FIRST; simple variable replacement loses encrypted data; see runbook |
| AUTH_ISSUER | S/P stable HTTPS token issuer origin | No, owner chosen | Stable per environment; change invalidates tokens/re-login; no guessed production domain |
| JOB_TOKEN | S/P protected POST jobs; staging Actions environment | Yes, random32 bytes unpadded base64url43 chars | Disable scheduler, update backend and Actions secret together, redeploy/manualverify, enable after success |
| STALE_SESSION_HOURS | S/P stale warning threshold1–168/default16 | No | Independent of exact168-hour retention |
| DROPBOX_APP_KEY, DROPBOX_APP_SECRET | S/P/O scoped App Folder app | Key identifier/nonsecret; secret is confidential, Developer Console | Separate test/production apps; replace app OAuth credentials/token together; reverify private access |
| DROPBOX_REFRESH_TOKEN | S/P offline OAuth | Yes, existing private PKCE loopback helper output | Reauthorize into new ignored .private directory, transfer securely, redeploy/reverify then revoke old consent/token |
| DROPBOX_ROOT_PATH | S/P optional private folder prefix | No, chosen App Folder-relative prefix | Do not move existing archive paths casually; manifest path verification depends on it |
| RETENTION_DATABASE_URL | Optional separate markora_retention shared6543 URL | Yes | **Leave unset for prepared staging/production serving.** Purge requires independent approval/backup/restore gates. Rotate separately if later authorized |
| BOOTSTRAP_DATABASE_URL | O only role-management operator | Yes, direct/session5432 owner | Private operator machine only; never runtime/Actions archive job; rotate in provider |
| MIGRATION_DATABASE_URL | O only markora_migrator direct/session5432 | Yes | Private operator connection; runtime cannot run migrations/DDL |
| VITE_API_BASE_URL | Build/browser, exact /api/v1 | No, single allowed public API path | Preserve same-origin; all other user VITE_ keys rejected |
| API_PROXY_TARGET | L Vite dev proxy | No, loopback/default | Omit hosted; static/API rewrites handle hosting |
| PG_BIN, OPENSSL_BIN | O/disposable native executables | No, installed tools | Never production data fixture mode |
| VERCEL | Provider injected platform guard | No | Do not spoof; test DB configuration rejected on Vercel |

QR signing keys and terminal HMAC keys are **not environment variables**: existing server generation/provisioning stores encrypted per-outlet/per-terminal keys in PostgreSQL under APP_ENCRYPTION_KEY_BASE64. Rotation uses the existing super-admin QR/hardware operations; phones receive no QR key. Browser refresh/CSRF use the existing JWT/encryption/session system; no new session-signing variable exists. Old QR_SIGNING_SECRET/HW_HMAC_SECRET canaries in historical CI are inert exposure tests, not deployment configuration. No Supabase anon/service-role key is needed by Markora's clients.

Infrastructure/operator-only names (not a parallel server configuration):

| Name/location | Purpose | Secret/rotation |
|---|---|---|
| MARKORA_STAGING_ARCHIVE_ENABLED — GitHub repository variable | Explicit activation gate, default absent/false | No; set true only after owner-authorized staging/manual test; false disables |
| MARKORA_STAGING_ORIGIN — GitHub staging environment variable/operator process | Exact authorized staging HTTPS origin | No; update after deployment/rollback, verify routing before enable |
| JOB_TOKEN — GitHub staging environment secret | Same staging backend token | Secret; synchronized rotation above |
| VERCEL_AUTOMATION_BYPASS_SECRET — staging environment secret | Optional protected-preview automation access | Secret; staging-only provider bypass. Omit if unnecessary, never shared with production |
| MARKORA_ARCHIVE_RUN_ID — invocation process/input | Existing failed/uncertain UUID, or a fresh operator UUID | No; retain exactly for retries |
| MARKORA_RUN_IDENTITY — runner process | repository:GitHub run_id; stable across rerun attempts | No; generates deterministic UUID, never includes secrets |
| PGSERVICE, PGSERVICEFILE, PGPASSFILE — O only | Native backup/restore private service/password files | Service name/path nonsecret; file contents secret, OS protected; rotate provider passwords |
| AGE_RECIPIENT — O approved backup runner | Public age encryption recipient | Public; verify offline key custody before rotation; private identity never Vercel/CI |

**Missing for live staging:** Vercel project/team/deploy/env permissions and account-plan verification; separate Supabase project/region, DATABASE_URL, MIGRATION_DATABASE_URL and validated BOOTSTRAP_DATABASE_URL; AUTH_ISSUER and exact HTTPS ALLOWED_WEB_ORIGINS; independently generated staging JWT_SIGNING_KEY_BASE64/APP_ENCRYPTION_KEY_BASE64 (local keys are not assumed staging); JOB_TOKEN; DROPBOX_APP_KEY/DROPBOX_APP_SECRET/DROPBOX_REFRESH_TOKEN; optional DROPBOX_ROOT_PATH. Runtime/Dropbox connections and issuer are blank; two valid local auth keys and an unvalidated bootstrap entry are present but were not printed or reused. Remote GitHub/Actions/staging-environment/secret permissions are also absent. RETENTION_DATABASE_URL is intentionally not requested for serving/archives.

Owner setup: create/choose authorized separate staging accounts/project with accepted plan; copy custom-role connections from Supabase Connect into the private operator secret store; set backend values in Vercel Preview scope; complete Dropbox offline OAuth through the existing ignored output helper; set GitHub staging origin/JOB_TOKEN/optional bypass privately. Do not use auto-generated owner database URLs or import production variables into Preview. No actual secret value should be supplied in a Codex prompt.
