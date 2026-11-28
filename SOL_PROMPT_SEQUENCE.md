# Markora — Sol Prompt Sequence (P00 to P10)

**How to use:** This handoff package is the initial Codex workspace, not an existing app repository. Extract the ZIP and open the extracted `SOL_WEB_BACKEND_QR_HANDOFF` folder itself in Codex. Keep `reference/` read-only. P00 audits the specification workspace and records that the application is not built yet; P01 creates the real monorepo in this same folder. Give one prompt at a time, in order. Do not paste all prompts into one request. Sol must update `docs/SOL_CONTEXT.md` before finishing every prompt and reread it plus the actual source tree at the beginning of the next prompt.

The master guide's rules apply to every prompt. A phase is not complete because Sol says it is complete; it must provide runnable implementation and test evidence. Since this package starts without application code, P00 must not pretend that an existing app was audited. Later, if source code exists, preserve and verify it rather than duplicating it.

**Permanent P01–P10 rules:** all of `reference/` is immutable; verify the P00 SHA-256 baseline and report it every phase. Never execute its historical implementation prompt as an alternative to this sequence. Create successors under `docs/architecture/` or `docs/contracts/`. Attendance-detail retention is exactly `purge_not_before = business_day_end_utc + INTERVAL '168 hours'`, where business-day end is the next local midnight in the outlet's IANA timezone converted to UTC. This overrides provisional 12-month retention and earlier calendar-window wording. Verified private Dropbox archival and all unresolved-record/current-state gates are mandatory. Implement archival/deletion in P07, never P01.

**Brand lock for every prompt:** The finalized product/service name is **Markora**. Read `BRAND_IDENTITY.md` and use exactly `Markora` for every user-facing product label, browser title, login, navigation, QR display and notification. Never introduce an alternate brand, abbreviation, codename or made-up tagline. Keep technical identifiers/contracts unchanged. Preserve this decision in `docs/SOL_CONTEXT.md` after every phase.

---

## P00 — Read the complete specification package, initialise project context and lock scope

```text
You are Sol, the implementation agent for the attendance system. This is a NEW PROJECT WORKSPACE. The user has no pre-existing application directory. The folder open in Codex is the extracted SOL_WEB_BACKEND_QR_HANDOFF package itself. It currently contains the implementation instructions and read-only architecture references, but no runnable application. Do not ask the user for another repository or search for a sibling app directory. P01 will create the actual application in this same workspace.

First inspect the workspace root and read BRAND_IDENTITY.md, SOL_MASTER_IMPLEMENTATION_GUIDE.md, SOL_CONTEXT_TEMPLATE.md, README_SOL_HANDOFF.md and every source document listed in the guide. Record the locked product/service name `Markora` in docs/SOL_CONTEXT.md and follow it in all future phases. Treat reference/architectur.md as the master Version 2.0 architecture; reference/original-architecture.txt is unmodified historical Version 1.0 context only. Read the complete source files; do not infer missing sections from summaries.

Workspace rules:
- Keep `reference/` read-only. Do not edit, rename, delete, regenerate or move its source files. The source files are authoritative reference material, not application source code.
- Build the actual application alongside `reference/`, in this workspace, during P01 and later phases. Do not create a second nested project directory.
- There is no existing app code, package manifest, migration set, Git history or deployment to audit unless your inspection proves otherwise. Check whether `.git` exists before running Git commands; do not report missing Git metadata as an application failure. Do not invent previous commits.
- Do not install dependencies, create the app in P00, run migrations, provision external resources, deploy, or perform destructive operations. P00 is specification review and baseline setup only.
- The user previously identified four intentionally removed documentation/prompt-archive files in an earlier workspace. Do not guess their names or recreate unrelated missing files. The files actually present in this handoff package are intentional and must remain intact.

Scope lock:
- I own apps/api (Node/TypeScript/Express), apps/web (React/Vite admin + QR display), packages/contracts, Supabase/PostgreSQL migrations, Vercel deployment, Dropbox CSV archive/retention, API contracts and tests.
- I do not implement Flutter apps/mobile or ESP32/R307 firmware. Friends own those. I must implement and test the backend endpoints and keep their updated OpenAPI/contracts/fixtures compatible.
- Completely remove GPS/geofencing/location requirements and all image/selfie/face/liveness/evidence verification. Keep the short-lived signed outlet QR flow, employee P-256 device signatures, explicit IN/OUT state machine, separate signed fingerprint-terminal API integration, offline hardware review and corrections.
- Keep all other Version 2.0 architecture invariants unless the user explicitly changes them.
- Deployment target is Vercel Node Functions + React/Vite static site, Supabase-hosted PostgreSQL and private Dropbox archive. The API and DB must not depend on the user's laptop at runtime.

Authority order:
1. Latest explicit user instructions in SOL_MASTER_IMPLEMENTATION_GUIDE.md.
2. reference/architectur.md Version 2.0.
3. reference/api.md and reference/openapi.json, after the authorized QR-only evidence removals.
4. reference/phases.md and remaining client/hardware/test references.
5. Historical Version 1.0 is background only and never overrides Version 2.0.

P00 deliverables:
1. Verify the source package file inventory and read all source-of-truth documents. Record exact paths and relevant revisions in docs/SOL_CONTEXT.md, created from SOL_CONTEXT_TEMPLATE.md.
2. Record the honest initial state: no runnable app, package manifests, migrations, tests, Vercel project or Supabase project were supplied in this workspace, unless inspection finds otherwise. Mark P01-P10 as not implemented/unverified rather than claiming they pass.
3. Create docs/PROJECT_GAP_MATRIX.md with each P01-P10 deliverable, source reference, acceptance evidence required and initial status `NOT IMPLEMENTED`.
4. Create docs/decisions.md only for actual contradictions found in the source material. Do not invent decisions. Record the authorized removals as user decisions in the context file.
5. List required external accounts and environment-variable NAMES only. Never request, print or create secrets in Markdown.
6. State the proposed next action: P01 creates the application monorepo inside this same workspace.

Do not begin implementation in P00. Do not rewrite or simplify Version 2.0. Do not add GPS, geofencing, face/image verification, or other features outside scope. At the end, report files read, commands run, any source conflicts, files created and the exact P01 next step.
```

---

## P01 — Stabilize the web/API monorepo and remote Supabase foundation

```text
Continue with P01. First read docs/SOL_CONTEXT.md, docs/PROJECT_GAP_MATRIX.md, this master guide, reference/AGENTS.md, reference/architectur.md and relevant reference/phases.md sections. Inspect the actual workspace again and verify P00 findings.

This is the first application implementation phase. The product/service name is `Markora`; implement that exact name consistently in user-facing UI. If this workspace still contains only the handoff guides and `reference/`, CREATE the actual application from scratch here. Do not ask for another repository and do not put application code inside `reference/`. Create the workspace root manifest and lockfile, `apps/api`, `apps/web`, `packages/contracts`, the database/migration location selected from Version 2.0, tests, scripts, CI and Vercel configuration. If any valid implementation files already exist from a previous run, inspect and preserve them instead of replacing them. If `.git` does not exist, initialize a local Git repository without creating a remote or making destructive changes.

Implement/stabilize the owned foundation only:
- Node.js + TypeScript + Express API with clear module boundaries and shared request/error handling.
- React + Vite web app with admin/display route separation and a premium design foundation that reuses existing branding/components.
- Shared packages/contracts and a single source of truth for API schemas.
- Validated environment configuration, safe .env.example, structured redacted logging, request IDs, strict body limits, security headers, exact CORS/credential configuration, health/live and health/ready endpoints.
- Database connection and migrations for Supabase PostgreSQL. No runtime local-only DB. Local tools may be used for tests, but the deployed/test application must be able to use the hosted Supabase project through env configuration.
- Create distinct migration-owner and runtime least-privilege roles; put application tables in a private schema. Keep Supabase service-role/secret keys out of every browser/mobile/hardware bundle.
- Build a Vercel-compatible Node Function entry for Express and a local development entry. Do not depend on a persistent app.listen process, local disk, in-memory locks/state or an always-running scheduler. Vite static assets must be served by Vercel, not by Express.static in the Vercel Function.
- Configure Supabase transaction-pooler compatibility for serverless: bounded pool (start at one connection per warm instance), no unsupported prepared statements, TLS, and tested connection cleanup. Migrations/pg_dump must use a suitable direct/session connection separately.
- Add local startup/test scripts, CI build/test/lint/typecheck and a deployment configuration scaffold. Keep provider URLs/config in environment variables.

Do not choose Supabase REST as the app's business layer. All browser, employee-app and hardware operations go through Express. Do not implement auth or attendance domain logic in this phase beyond health/basic DB readiness.

Check current official Vercel/Supabase docs before finalizing any deployment settings. Do not claim the free tier is production-reliable. Include plan caveats in docs/deployment.md.

Acceptance:
1. API builds and runs locally and has a Vercel Function entry.
2. React/Vite builds to static assets.
3. A safe DB connectivity/readiness check works against the configured Supabase Postgres connection.
4. Migration/runtime roles are separated and private schema grants are testable.
5. Typecheck/lint/unit/build commands pass.
6. docs/SOL_CONTEXT.md is updated with exact files, commands, outputs, migration head, known gaps and next prompt P02.

Do not deploy to production, create real employee accounts or run destructive migrations. If Supabase credentials are unavailable, finish the adapter and tests with an explicitly labelled test Postgres environment, document the blocker, and continue other work.
```

---

## P02 — Authentication, authorization, provisioning and account lifecycle

```text
Continue with P02. Read docs/SOL_CONTEXT.md, the guide, AGENTS.md, architectur.md sections 5 and 7, api.md authentication/signature rules, openapi.json and current auth/database code. Re-read the actual codebase and preserve existing valid implementation.

Implement the backend and web flows for:
- First super-admin provisioning through a local/operator-controlled one-time process; no public bootstrap-super-admin endpoint.
- Employee/admin activation and password setup/reset using single-use hashed tokens.
- Browser and native login channels; short-lived access JWTs; rotating refresh tokens; refresh reuse detection and session-family revocation.
- Browser refresh in Secure, HttpOnly, SameSite=Strict cookie with allowed-Origin and session-bound CSRF checks. Never put a browser refresh token in localStorage. Set exact cookie/domain behavior consistent with same-origin API or subdomains under one registrable custom domain.
- Native employee sessions with P-256 public-key registration, pending device state, admin approval, replacement request, revocation and one active approved device per employee. Private keys remain on the phone; backend stores the public key only.
- TOTP enrollment/confirmation and MFA enforcement for privileged admin actions; secure recovery-code handling.
- Current account/session/membership/device status checks on each protected request; role and outlet ownership checks from DB rows, never JWT/UI claims alone.
- Outlet/admin/employee CRUD and transfer rules from Version 2.0, including initial attendance_state OUT/version 0.
- Super-admin display registration/status/ownership/revocation metadata, terminal provisioning/rotation/revocation and audit views. Actual display pairing tokens/protocol and QR generation remain P04 under the latest user instruction.
- Premium web login, MFA setup, account/employee/admin management and empty/error/loading states; no nonfunctional controls.

Remove all outlet GPS/geofence columns and forms as soon as those modules are touched. No location or photo/evidence settings should be built. Do not implement Flutter or terminal firmware.

Use Argon2id or another already-approved strong password hash, parameterized SQL, strict request validation and rate limiting. Secrets only in environment/provider secret storage. Add negative tests for disabled users, wrong outlet, revoked sessions/devices, privilege escalation, refresh reuse, CSRF/origin failures and MFA bypass.

Acceptance:
- The auth/account lifecycle and admin provisioning flows work end-to-end through the web/API.
- Outlet admins can manage only their own outlet's personal data; super admins can manage all; employees can access only their own scopes.
- Refresh, revocation, device approval and MFA tests pass.
- No public DB/service key or QR/HW secret is exposed.
- docs/SOL_CONTEXT.md is updated with migration IDs, tests, remaining defects and next prompt P03.
```

---

## P03 — Attendance state machine and employee/hardware backend APIs

```text
Continue with P03. Re-read docs/SOL_CONTEXT.md, master guide, AGENTS.md, architectur.md sections 4-5, api.md sections 2-7, OpenAPI Attendance/Hardware schemas, app.md punch flow, hardware.md event protocol and test-vectors.json. Re-scan all related source code before changing it.

Implement the authoritative backend attendance engine. Do not implement Flutter screens or ESP32 firmware.

Mobile/app backend:
- Read employee state/history with stable pagination and outlet-local date handling.
- Issue one-time attendance challenges bound to authenticated user, approved device, employee, outlet, explicit IN/OUT intent and expected state version.
- Verify P-256 ECDSA signature over the exact raw UTF-8 HTTP body and the precise signing message in api.md. Preserve exact body bytes; don't reserialize before signature verification.
- Verify the `ATT2` outlet QR server-side and reject expired/future/wrong-outlet tokens.
- Remove location and evidence/photo fields completely from the punch schema and request verification. A mobile punch must not collect, expect, parse, persist or log GPS/photo information.

Hardware backend:
- Per-terminal HMAC signature, key ID, timestamp, fresh nonce and replay protections.
- Terminal config, binding lookup, challenge, event-batch ingestion, per-event durable acknowledgment and heartbeat routes.
- Device-scoped fingerprint identity: terminal + sensor epoch + slot + binding revision.
- Store stable event UUID, sequence, capture timestamp, time quality, boot/connectivity metadata and immutable payload/hash.
- Online valid terminal event can be accepted; offline/delayed/uncertain events become REQUIRES_REVIEW and never alter live state automatically.
- Preserve queued records on partial failure and reject stale binding reuse.

Attendance transaction invariants:
- Per-employee `SELECT ... FOR UPDATE` lock.
- Explicit IN/OUT alternating from OUT/version 0.
- expected_state_version required.
- Same-intent app/hardware race: exactly one acceptance and one conflict, never auto-toggle.
- Authenticate/signature-check before idempotency replay; same key+same bytes returns the original stored response even after challenge/QR expiry; same key+different bytes conflicts.
- Consume challenge, persist receipt, event, session projection, state version and audit/outbox work atomically.
- Handle uniqueness races and crash-after-commit recovery.
- Never insert midnight OUT. Open sessions remain incomplete and are flagged for review.

Use actual PostgreSQL for transaction and concurrency tests. Add tests for duplicate keys, different bytes under same key, expired challenge replay, challenge reuse, concurrent IN, concurrent app/hardware IN, process/transaction rollback, device revocation, invalid signatures, invalid QR, wrong outlet, stale binding, partial hardware acks and delayed offline events.

Update OpenAPI, api.md, routes.md, shared fixtures and mock server together. Preserve the agreed client response/error shapes unless there is a documented contract decision.

Acceptance:
- Core transaction and signing tests pass against real PostgreSQL.
- Mobile and firmware owners can consume the updated example contract/fixtures without implementing a location/photo path.
- No geofence/evidence references remain in the touched API/database layers.
- docs/SOL_CONTEXT.md is updated with test evidence, contract revision and next prompt P04.
```

---

## P04 — QR pairing, token service and outlet display website

```text
Continue with P04. Read docs/SOL_CONTEXT.md, the master guide, architectur.md QR section, api.md, current OpenAPI Display/QR operations, app.md display section and existing display/frontend/backend code. Re-read actual code before editing.

Implement the complete QR subsystem and display website:
- Super admin registers an outlet display, issues a random high-entropy single-use pairing token and can revoke/re-pair it.
- Pair token expires at the existing 10-minute limit and can be consumed only once.
- Successful pairing issues an opaque credential scoped to that display/outlet only. Never return signing keys or DB credentials.
- Display credential can read only its active outlet QR and send its own heartbeat.
- QR format, HMAC bytes, 30-second interval calculation, current/previous interval acceptance, future interval rejection, per-outlet versioned key and rotation overlap must match the architecture/api contract exactly.
- QR endpoint returns server_time, token_valid_until and display_refresh_at.
- QR page renders a high-contrast, sufficiently large QR code, outlet name, server clock, countdown, online/offline and expired states.
- The display hides the previous QR exactly at display_refresh_at; don't leave a stale token visible when fetch/refresh fails.
- Heartbeat approximately every 300 seconds, with last-seen/status visible to super admin. QR fetch updates last-seen as specified.
- Handle browser visibility, device sleep, Screen Wake Lock when supported, reconnect and credential revocation.
- Make the display UI kiosk-friendly and responsive without adding employee details.
- Keep copied credential / QR relay limitations honest. Add rate monitoring, audit and revocation; do not claim anti-relay is perfect.

Add server tests for expired pairing, reuse, wrong outlet, revoked display, current/previous/future QR interval, key rotation, stale QR hiding and token scope. Add browser tests for render/refresh/offline/wake-lock fallback. No GPS, selfie or image verification anywhere.

Acceptance:
- Full pairing-to-live-QR flow works in development and tests.
- QR generation/validation uses a shared deterministic test vector.
- Display screen does not display stale QR after expiry or connectivity loss.
- docs/SOL_CONTEXT.md is updated and next prompt is P05.
```

---

## P05 — Admin and super-admin dashboard implementation

```text
Continue with P05. Re-read docs/SOL_CONTEXT.md, the master guide, architectur.md, app.md Admin website section, routes.md Admin/SuperAdmin sections, OpenAPI schemas and existing React components. Inspect existing UI before redesigning or replacing anything.

Implement the owned admin web application in React/Vite with a coherent premium design branded consistently as `Markora`. Use the exact spelling/capitalization in browser title, login and navigation; do not invent an alternate logo/name/tagline. Preserve the API as the single source of authority; every protected write must be authorized again by Express.

Outlet-admin pages:
- Login and TOTP/MFA setup/verification.
- Dashboard cards and selected date/outlet; distinguish currently IN, completed, incomplete and review-needed records. Never invent absent/headcount/late metrics that lack roster/shift source data.
- Attendance daily timeline with local time, source (APP/HW/ADMIN), status and session state.
- Employee list/search/detail/create/deactivate/activation link and month history.
- Phone-device approval, replacement and revoke flows.
- Hardware terminal list and sensor binding management; mapping is server-side only, physical enrollment remains on the friend's ESP32 terminal.
- Review queue/detail and correction preview/commit flows.
- Live-window daily/monthly CSV export.
- Historical archive screen placeholder/route and API integration hook, ready for P07.

Super-admin pages:
- Outlets and admins, display provisioning/pairing/revocation, terminal provisioning/key rotation/sensor reset, system status, storage/job/archive/backup health and audit.
- Cross-outlet aggregates only for outlet admins; no cross-outlet employee personal details.

UI requirements:
- Use real API data, not fabricated charts or hardcoded demo counts.
- Add loading, empty, error, permission-denied, expired-session and retry states.
- Search, filter and pagination must be server-backed where appropriate.
- Destructive actions require a clear confirmation and a meaningful server response.
- Disable or explain stale controls on a 409 conflict; don't silently retry a correction or reverse intent.
- Keep accessible labels, keyboard navigation, contrast and responsive behavior.
- No GPS/map/geofence, photo/selfie/face score, image evidence or related wording/components.

Acceptance:
- Outlet and super-admin pages support the current API flows end to end.
- Role-based access is correct even when a user directly calls the API.
- No fake metrics or dead controls remain.
- Browser tests cover important admin journeys and error states.
- docs/SOL_CONTEXT.md is updated with screens/APIs completed, defects and next prompt P06.
```

---

## P06 — Reviews, corrections, reports and safe CSV exports

```text
Continue with P06. Read docs/SOL_CONTEXT.md, master guide, architectur.md attendance/review/reporting sections, api.md, phases.md acceptance gates, routes.md, existing SQL and tests. Re-read current implementation first.

Implement the remaining attendance operations and reporting:
- Review queue for delayed/offline hardware events with immutable capture facts, source terminal, sequence, captured/received times, sensor epoch, slot, binding revision and current review decision.
- Append-only accept/reject/reconcile decisions; never overwrite the original capture observation.
- Per-employee correction preview and commit with reason, projection_version, full before/after timeline, current-state-change acknowledgment and concurrency conflict handling.
- Rebuild session projections transactionally and validate alternation, timestamp ordering, non-overlap, nonnegative interval and outlet ownership.
- Stale open-session job flags incomplete sessions only; no automatic OUT.
- Day/month reports use outlet IANA timezone and UTC storage; correctly split overnight session overlap by local day.
- Preserve distinction between accepted, pending, rejected, voided and incomplete hours.
- Generate formula-injection-safe CSV; escape cells beginning with `=`, `+`, `-`, `@`, tab or carriage return. Limit report/export date ranges as the contract requires.
- Admin can download live-window CSV only from currently retained DB attendance detail.

Do not infer absence from no attendance event. The system has no roster, holiday or leave source. Do not add payroll/statutory overtime calculations.

Test cross-midnight intervals, corrections that change current state, corrections with stale projection version, concurrent corrections, delayed hardware event acceptance/rejection, missing OUT and CSV formula injection. Use real Postgres for transaction tests.

Acceptance:
- Admin review and correction workflows work with append-only audit history.
- Reports and exports are timezone-safe and safe to open in spreadsheet software.
- Open/incomplete sessions are visible and never auto-closed.
- docs/SOL_CONTEXT.md updated; next prompt P07.
```

---

## P07 — Dropbox daily CSV archive, historical download and seven-day retention

```text
Continue with P07. Read docs/SOL_CONTEXT.md, master guide Section 8, architectur.md backup/retention/data model sections, current migrations, API/OpenAPI, and existing reporting/retention code. Inspect actual DB dependencies before writing destructive SQL.

Implement the complete private Dropbox archive subsystem and admin historical CSV downloads.

Dropbox integration:
- Backend-only OAuth code flow with offline access and long-lived refresh token. Minimum scopes for content write/read and metadata read only as needed.
- Config variables by name only in docs: DROPBOX_APP_KEY, DROPBOX_APP_SECRET, DROPBOX_REFRESH_TOKEN, DROPBOX_ROOT_PATH, plus the protected job secret. Never commit values or expose them to Vite.
- Use a private App Folder where possible. No public/shared links and no browser-side Dropbox calls.
- One deterministic CSV per outlet per local day at `/AttendanceArchive/<outlet_code>/<YYYY>/<MM>/attendance_<outlet_code>_<YYYY-MM-DD>.csv`.
- Stable versioned CSV schema with outlet/date/employee/session/event/source/timing/status/review/correction data; split overnight duration correctly; do not invent an OUT or absence.
- Compute SHA-256 for exact CSV bytes; upload; verify Dropbox path/revision/size and preferably download and re-hash before declaring VERIFIED.
- Archive manifest unique on outlet + local date with file ID/path/revision, size, checksum, row count, schema version, source projection/version, status and timestamps.
- Retry/catch-up missed jobs. Same input is idempotent. If an accepted correction changes a still-retained day, mark its archive dirty and re-upload/re-verify before purge.

Historical admin API/UI:
- Add authenticated archive-list and archive-download endpoints; agree final exact paths in OpenAPI before coding them.
- Outlet admins can only list/download their own outlet. Super admins can access all outlets.
- Backend fetches/streams CSV from Dropbox as `text/csv` and safe `Content-Disposition`; do not pass arbitrary Dropbox path/URL from client.
- Add audit record for archive download. UI distinguishes live DB data from archived CSV-only data. Historical view is download-only, not a reconstructed editable DB timeline.

Retention:
- The exact rule is `purge_not_before = business_day_end_utc + INTERVAL '168 hours'`.
- `business_day_end_utc` is the next local midnight of the business date in the outlet's configured IANA timezone, converted to UTC. Add 168 elapsed hours after this instant.
- Do not interpret this as retaining the current date plus seven previous calendar dates, or as adding seven local calendar days across DST.
- Attendance details can only be deleted after all of these conditions hold: 168 hours have elapsed; the corresponding daily CSV has been uploaded to private Dropbox; the uploaded checksum, revision, size and current source version are verified; and no unresolved review, correction, open session or active attendance-state dependency requires the records.
- Check latest archive checksum/source version, no dirty export, no unresolved review/correction, no open session and no reference from current attendance_state before purge.
- Delete in safe dependency order and bounded batches. Preserve current attendance_state; current users/outlets/devices/memberships/bindings/QR keys; archive manifests; essential replay/idempotency tombstones; and security/admin audit metadata under its own retention policy.
- Preserve minimal source rows needed for an open session or unresolved review as a visible retention exception. Do not auto-close to make them deletable.
- Record purge row counts, outcome, job ID and error. Build a dry-run option and make production purge require explicit owner authorization.
- Run VACUUM/ANALYZE only according to safe operational guidance; don't run VACUUM FULL as a casual scheduled fix. Explain/test that DELETE may free pages for reuse without shrinking the physical DB volume immediately.
- CSV archive is not a full Postgres backup. Preserve the encrypted backup/isolated restore requirement from Version 2.0.

Add automated tests for Dropbox token refresh (mocked), upload failure, verification mismatch, duplicate scheduled invocation, corrected/re-uploaded archive, archive manifest transaction, missing archive preventing purge, unresolved review preventing purge, open session preventing purge, current-state references, exact 168-hour cutoff (immediately before/at/after, IANA midnight conversion and DST), bounded deletion and role-scoped download. Test purge only in disposable PostgreSQL, never production.

Acceptance:
1. A daily outlet CSV is generated and uploaded to a private Dropbox test app.
2. File bytes/checksum/revision are verified before manifest status becomes VERIFIED.
3. An authorized admin can list and download archived dates through Express; unauthorized outlet access fails.
4. Purge is blocked if any verification/reference/review precondition fails and succeeds only in safe test data.
5. Job retry/catch-up and correction re-archive logic pass.
6. docs/SOL_CONTEXT.md updated with actual Dropbox test results, env variables still required, migration IDs and next prompt P08.
```

---

## P08 — Contract regeneration and cross-client integration hardening

```text
Continue with P08. Read docs/SOL_CONTEXT.md, master guide, the current successor architecture, AGENTS.md, OpenAPI, api.md, routes.md, app.md, hardware.md, test-vectors.json and all client-facing API code. Re-read the codebase and compare it to the exact files previously reported as changed.

Bring every shared contract and integration artefact into sync:
- OpenAPI is the source of truth; update version, paths, components, auth declarations, request/response schemas, status codes and examples.
- Regenerate routes.md and generated TypeScript clients/types if the repository uses them.
- Update api.md signing/idempotency/challenge/QR/hardware/report/review/dropbox archive semantics.
- Update app.md as a compatibility note for the Flutter friend: QR challenge + signed punch contains no GPS/location/photo/evidence fields; describe exact new request body and errors. Do not implement Flutter.
- Update hardware.md only when backend contract changes affect firmware: exact HMAC bytes, nonce, batch item, acknowledgments, binding revision, offline review. Do not implement firmware.
- Remove all GPS/geofence/image/evidence schemas, routes, env variables, UI labels, migrations and fixtures from active docs/contracts/code. Keep the historical Version 1.0 file unmodified and clearly label it historical.
- Regenerate golden signature fixtures after request-body change; validate real byte encoding/signing behavior with an independent implementation or test harness, not a test that copies the implementation's answer.
- Test all documented routes for auth scope, payload validation, response shape and error mapping. Ensure no undocumented public route exists.
- Run full unit, integration, typecheck, lint, build, OpenAPI validation and database migration tests.

Use actual PostgreSQL for state-lock and transaction acceptance. If no real phone or terminal is available, mark those physical interoperability gates UNVERIFIED; do not claim a simulation proves the hardware.

Acceptance:
- API, OpenAPI, routes, app/hardware docs and test fixtures agree exactly.
- No location/photo/evidence fields or operations remain active.
- All in-scope tests pass; external mobile/hardware gates are honestly listed.
- docs/SOL_CONTEXT.md updated with the exact contract revision and next prompt P09.
```

---

## P09 — Vercel/Supabase/Dropbox deployment and operations runbooks

```text
Continue with P09. Read docs/SOL_CONTEXT.md, master guide deployment/retention sections, current Vercel/Supabase/Dropbox official docs and repository deployment configuration. Confirm plan terms, quotas, region, function limits and scheduler behavior at implementation time; do not rely on old pricing guesses.

Make the project deployable to the target services:
- Vercel React/Vite static build and Express Node Function. Ensure Vercel routing serves the SPA and routes API traffic to Express correctly. Never depend on Express.static for Vercel static assets.
- Supabase hosted PostgreSQL using server-side transaction-pooler connection for serverless runtime; separate migration and backup connection settings. Ensure database stays private and only backend has DB access.
- Exact same-site cookie strategy for browser refresh: same origin or admin/api subdomains under one custom registrable domain; exact CORS allowlist; Secure/HttpOnly/SameSite=Strict cookie; CSRF+Origin validation.
- Vercel environment configuration for API/JWT/session/MFA/QR/HW/DB/Dropbox/job secrets. Include a variable table but no real values. No client bundle may contain secrets.
- Configure health/live and health/ready monitoring, error logs, archive job status, backup status, alerts on failed/missed archive or backup and storage/DB utilization.
- Configure a daily protected schedule. If using Vercel Cron on Hobby, respect once-per-day and within-the-scheduled-UTC-hour timing; choose a schedule after the previous IST day ends and make the task archive the previous completed local date. If exact execution is required, use a precise scheduler/plan. If using Supabase Cron + pg_net, secure the service token in Vault and call the same protected job endpoint; document the UTC-to-IST conversion.
- The archive/retention job must be idempotent, concurrency-locked, catch-up capable and safe after a timeout. Use durable job-run rows and no in-process timers.
- Add separate staging and production environments. Test deployment previews against staging DB, never production data.
- Create database migration, rollback, secret rotation, Dropbox OAuth connection, archive re-run, historical CSV download, seven-day purge dry-run/authorization, backup/restore and incident runbooks.
- Keep encrypted full database backups and perform a restore into isolated Postgres. Daily attendance CSVs are not backups.
- Verify Vercel plan usage policy. Hobby is non-commercial/personal-only; never configure a real employer production deployment on Hobby if that violates current terms. Document paid/alternate hosting requirement.
- Verify Supabase Free quota/pausing/backups; mark it as test/pilot only unless the owner accepts the availability/recovery risk and upgrades.

Do not publish production deployment, run destructive retention or expose public URLs/secrets without the owner explicitly authorizing the deployment/action. You may create preview/staging deployment only if configured credentials and user authorization permit it.

Acceptance:
- Clean deployment to Vercel preview/staging succeeds.
- API can reach the hosted Supabase DB with least-privilege runtime credentials.
- Admin/browser cookies, CORS, QR display, Dropbox archive and scheduled job are tested through the deployed domains.
- A scheduled job can be invoked manually and idempotently; no real purge is triggered without approval.
- Runbooks include exact commands/variables/rollback and measured service limitations.
- docs/SOL_CONTEXT.md updated with deployment URLs only if actually deployed, service plans, verified quotas, blockers and next prompt P10.
```

---

## P10 — Final acceptance, pilot readiness and handover

```text
Continue with P10. Read docs/SOL_CONTEXT.md, master guide, all active architecture/contracts, phases.md and the final deployed code. Re-read the repository and re-run the verification commands rather than trusting previous reports.

Perform the final owned-scope acceptance review:
- Build/typecheck/lint/unit/integration tests and migration consistency.
- Auth, role scoping, refresh rotation, MFA, device/display/HW revocation and secrets audit.
- Concurrent same-intent app/hardware requests, exact idempotency replay, changed body conflict, challenge reuse/expiry and QR interval/rotation tests.
- Hardware stale binding, partial acknowledgment, delayed/offline review and no automatic live-state mutation.
- Corrections, projection versions, open sessions, timezone split and CSV injection tests.
- No GPS/geofence/location or image/selfie/face/evidence implementation remains in active repository/database/API/docs/UI.
- Dropbox archive verify/retry/catch-up/dirty-correction and authorized historical download.
- Seven-day retention boundary, archive-before-purge and all safety exceptions in disposable DB. Do not execute production deletion.
- Vercel + Supabase deployment smoke tests, secret exposure scan, database permissions, CORS/cookies/CSRF and monitoring.
- Backup creation plus isolated restore; a CSV alone is not accepted as backup evidence.

Create a final handover report with:
1. Features actually implemented.
2. Exact repository paths/modules changed.
3. Architecture/contract/schema versions.
4. Exact verification commands and test results.
5. External gates: real Android signature check, real ESP32/R307 check, employee/admin pilot, production Dropbox authorization, legal retention approval, hosting plan and monitoring.
6. Known limitations and rollback/fallback procedure.
7. What the human must do next; do not claim payroll readiness without pilot sign-off.

Update docs/SOL_CONTEXT.md with final status, remaining external gates and the correct next human action. Never claim production-ready when a mandatory gate is unverified. Do not deploy/publish or run production destructive actions without the user's relevant authorization.
```

---

## Optional continuation prompt (after any phase)

```text
Continue from the next incomplete prompt in SOL_PROMPT_SEQUENCE.md. First re-read docs/SOL_CONTEXT.md, SOL_MASTER_IMPLEMENTATION_GUIDE.md, the relevant source architecture/contracts and the actual current codebase. Verify the previous phase's reported changes and tests. Preserve all existing work and user changes. Fix defects that block the next acceptance gate. Implement the next phase only; do not skip dependencies or change unrelated architecture. Update docs/SOL_CONTEXT.md with exact files, migration/contract versions, commands/results, remaining risks and the next concrete step before reporting back.
```
