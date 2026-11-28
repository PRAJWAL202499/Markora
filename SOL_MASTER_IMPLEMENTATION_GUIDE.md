# Sol Master Implementation Guide — Web, Backend & QR Display

**Product/service name:** Markora  
**Project:** Attendance platform, based on supplied Version 2.0 handoff  
**Prepared:** 18 November 2026  
**Implementation owner:** Sol / coding agent  
**Human implementation scope:** React/Vite website, Node.js/TypeScript/Express backend, QR generation/pairing/display, Supabase/PostgreSQL integration, Dropbox CSV archive, deployment and integration contracts.

> This is an implementation handoff, not a replacement architecture. The supplied Version 2.0 architecture remains the master design except for the specific changes explicitly authorized below: remove geofencing/GPS and all image/selfie/face/evidence verification; deploy the web/API to Vercel with Supabase PostgreSQL; upload daily attendance CSVs to private Dropbox; retain attendance details for exactly 168 elapsed hours after the outlet business day ends, then purge only eligible details after verified archival and dependency checks.

---

## 0. Fresh-project workspace setup

The generated `SOL_WEB_BACKEND_QR_HANDOFF.zip` is the user's starting Codex workspace and specification bundle. It is **not** a runnable application scaffold: it contains no app source, package manifests, migrations or deployment project. The user has no separate existing application directory. Extract the ZIP and open the extracted `SOL_WEB_BACKEND_QR_HANDOFF/` folder itself in Codex. Sol must create the real application in this same folder during P01, with app source alongside (never inside) the read-only `reference/` folder. Do not ask the user to provide another repository or create a nested project directory. P00 audits the specifications and records the honest empty-app baseline; P01 scaffolds the monorepo.

## 0.1 Locked product name — Markora

The product/service name is finalized as **Markora**. Read `BRAND_IDENTITY.md` and follow it in every phase. Use exactly `Markora` across all user-facing branding, including the browser title, login, admin/super-admin navigation, QR display, emails/notifications and product help text. Do not invent alternate names, abbreviations, codenames, taglines, domains, logos or trademark claims. Until approved visual assets exist, use a clean typographic `Markora` wordmark. Keep technical identifiers and Version 2.0 contracts unchanged unless a separate technical reason requires a documented change. Record the locked name in `docs/SOL_CONTEXT.md`. This is a naming/presentation decision only; it does not authorize a change to the architecture or feature scope.

## 0.2 Permanent rules for P01–P10

The entire `reference/` directory is immutable: never modify, delete, rename, move, regenerate or add files inside it. This includes architecture, API/OpenAPI, hardware, fixtures and historical prompts. Successors belong under `docs/architecture/` and `docs/contracts/`; the active sequence is the root `SOL_PROMPT_SEQUENCE.md`. Never execute `reference/implementation-prompt.md` as an alternative prompt. Verify the P00 SHA-256 baseline with `npm run reference:check` and report the result at the end of every phase.

The latest P01 user instruction overrides the provisional 12-month policy and all earlier calendar-window summaries. The exact attendance-detail rule is:

`purge_not_before = business_day_end_utc + INTERVAL '168 hours'`

`business_day_end_utc` is the next local midnight of the business date in the outlet's configured IANA timezone, converted to UTC. Wait seven elapsed 24-hour periods after this instant. Do not interpret the policy as keeping the current date plus seven previous calendar dates; timezone changes/DST must not change the elapsed duration. All verified private Dropbox and unresolved-record gates in §8.3 also apply. No Dropbox archival or attendance-deletion implementation belongs in P01; implement both in P07.

## 1. Read the source package before doing anything

The original uploaded ZIP is a specification package, not the running application. Keep its source documents unchanged. In the generated `SOL_WEB_BACKEND_QR_HANDOFF.zip`, the unchanged source copies are in `reference/`; when working directly from the original uploaded ZIP, most of these files are at its root. Resolve the path that actually exists—do not recreate missing files or assume the app repository is inside the specification ZIP. Read the sources in this order:

1. `reference/AGENTS.md` — repository and correctness rules.
2. `reference/architectur.md` — **master Version 2.0 architecture** and system decisions.
3. `reference/original-architecture.txt` — unmodified Version 1.0 source. This is historical context only; it does not override Version 2.0.
4. `reference/phases.md` — delivery phases and acceptance gates.
5. `reference/api.md` — authentication, signing, transaction, idempotency and retry semantics.
6. `reference/openapi.json` — machine-readable route and schema contract.
7. `reference/routes.md` — generated route index; regenerate it whenever OpenAPI changes.
8. `reference/app.md` and `reference/hardware.md` — the mobile and terminal interfaces that your backend must continue to support. Read them for integration only; do not implement those clients.
9. `reference/test-vectors.json` — shared signing and HMAC interoperability fixtures.
10. `reference/README.md` and `reference/implementation-prompt.md` — original package framing and historical prompt input. The current guide and its P00–P10 prompt sequence override the historical prompt where scope differs.
11. Inspect the **actual current application repository**: `git status`, recent commits, directory tree, package manifests, migrations, source files, tests, scripts, environment examples and deployment config.

The package README originally described the reviewed workspace as having no application code. Do not assume that is still true. Work may already have been started. Re-read the current codebase and determine what is already implemented, what is partially implemented, and what is broken before changing anything.

### Authority order

1. The user's latest explicit instructions in this guide.
2. `reference/architectur.md` Version 2.0 for all unchanged architecture and domain rules.
3. `reference/api.md` and `reference/openapi.json` for exact wire contracts, after applying the authorized QR-only evidence removals.
4. `reference/phases.md` for sequencing and acceptance gates.
5. `reference/app.md`, `reference/hardware.md`, `reference/routes.md`, fixtures and historical Version 1.0 text for compatibility and background.
6. Existing code is evidence of implementation, not permission to silently change the design.

If two sources disagree, record the exact conflict in `docs/decisions.md`, state which source wins and why, update every affected contract/document/client example together, and add a regression test. Never silently choose incompatible request shapes.

---

## 2. Your implementation boundary

### You own and must implement

| Area | Responsibility |
|---|---|
| `apps/api` | Node.js + TypeScript + Express modular-monolith API; business rules, auth, RBAC, attendance transactions, QR, hardware ingestion, reviews, reports, Dropbox archive and scheduled jobs |
| `apps/web` | React/Vite admin/super-admin dashboard and outlet QR display website |
| `packages/contracts` | Shared schemas/types, updated OpenAPI, generated/maintained routes index and cross-client fixtures |
| Database / infrastructure | Supabase-hosted PostgreSQL, SQL migrations, least-privilege roles, Vercel configuration, environment validation, scheduler and deployment/rollback runbooks |
| Tests | API/unit/security tests, real PostgreSQL transaction tests, QR tests, Dropbox adapter tests, retention/archive tests and web integration tests |

### You do not own or implement

- `apps/mobile`: Flutter employee app. A friend owns its UI, secure key storage, QR scanning, request signing and retry experience.
- `firmware/esp32`: ESP32/R307 fingerprint terminal firmware. A friend owns enrollment, local fingerprint matching, explicit IN/OUT controls, flash queue and terminal HMAC implementation.

Do not create substitute Flutter or ESP32 applications. Do not expand your task into hardware firmware or mobile UI. You **must** keep the API, OpenAPI schemas, documentation, fixtures and mock integration environment compatible with those two clients. Provide their owners with the revised contract and clear breaking-change notes.

### Backend responsibilities for external clients

Even though you do not build the Flutter app or firmware, your API must implement and test their server-side flows:

- Employee activation, login, token refresh, P-256 device registration and approval/revocation.
- Employee state/history reads and challenge issuance.
- QR-token verification and the signed mobile attendance-punch endpoint.
- Hardware-device authentication, HMAC/nonce validation, challenge handling, event-batch ingestion, per-event acknowledgments, binding lookup and heartbeat.
- Offline/delayed terminal event quarantine and admin reconciliation.

---

## 3. Authorized architecture changes — QR-only presence checks

The following features are removed **completely**, not hidden behind UI toggles. Remove their code, schemas, database columns/tables, API fields/routes, generated clients, docs, test fixtures, environment settings and UI references.

### Remove geofencing and GPS

- No outlet latitude/longitude, radius, accuracy limit, tolerance or geofence policy fields.
- No GPS capture, latitude/longitude, accuracy, mock-location flag, GPS timestamp or location object in the employee punch request.
- No distance calculation, geofence policy version, geofence rejection, location-based flag or geo fallback.
- Remove `GEOFENCE_FAILED` and any equivalent location error.
- Remove the outlet map/geofence editor and all admin copy about location.
- Do not ask the mobile developer to collect or submit location.

### Remove all image and face verification/evidence

- No selfie/photo capture or upload, face detection, face embedding, face matching, liveness, image verification, photo review or photo evidence.
- No `evidence_objects` table, evidence storage bucket, photo metadata, `evidence_id` fields or photo URLs.
- Remove `/me/evidence`, `/me/evidence/{evidenceId}/content`, `/admin/evidence/{evidenceId}` and all optional evidence routes.
- Remove `/jobs/purge-evidence` and any image purge/retention workflow.
- Remove evidence/photo columns and references from `Event`, `AttendancePunch`, review objects, API schemas, OpenAPI, fixtures, CSVs and admin screens.
- Remove selfie/photo thumbnails, match scores, liveness results, photo flags and evidence-view buttons from the website.
- No image verification is part of the product, including a later optional phase, unless the owner changes this instruction.

### Keep QR and the rest of Version 2.0

The employee mobile punch proof is the short-lived outlet QR token plus the authenticated employee/device session and signed request. QR is the presence signal in the app flow. Preserve the existing QR design:

- Token shape: `ATT2.<outlet_uuid>.<kid>.<interval>.<mac>`.
- 30-second interval based on server time; accept only current or immediately previous interval, never a future interval.
- HMAC-SHA256 with a server-only, versioned per-outlet key; truncate and encode exactly as the current contract specifies.
- Server response includes `token_valid_until`, `display_refresh_at` and `server_time`.
- Display hides the prior QR at `display_refresh_at`, even if the backend still accepts the previous interval briefly.
- Pair a display using a high-entropy, single-use token, expiring after the current contract's 10-minute window; store only the scoped display credential and support revocation/rotation.
- A copied display credential can fetch QR tokens until revoked. Record abnormal use and explain this limitation; do not claim relay/cloning is impossible.
- QR signing keys never enter React, Vite, browser storage, Flutter, ESP32 or OpenAPI examples.

Keep employee P-256 device signing, device approval and server challenge flow. These prove request/device possession, not GPS presence or face identity. Keep explicit IN/OUT and all attendance correctness protections.

**Interpretation of “QR only”:** remove location and image checks from the mobile QR attendance flow. Do not remove the separately assigned R307 fingerprint-terminal integration, because the supplied Version 2.0 architecture and team split assign that to the hardware friend. The backend continues to accept terminal punches as a separate, explicitly signed source. Do not implement or change firmware.

---

## 4. Non-negotiable Version 2.0 invariants

Preserve these unless the user explicitly changes them later:

1. Every attendance action has an explicit `IN` or `OUT` intent. Never toggle intent based on the latest state.
2. Initial employee attendance state is `OUT`, version `0`.
3. `IN` is valid only from `OUT`; `OUT` is valid only from `IN`.
4. Serialize a per-employee state transition with a database row lock (`SELECT ... FOR UPDATE`) inside the same PostgreSQL transaction that writes the event, session projection, version and receipt.
5. The client supplies `expected_state_version`; on a race, one request wins and the other returns a state conflict. A conflict never changes the user's intended action.
6. Authenticate and verify the complete request signature before receipt replay. Same idempotency key + same exact request bytes returns the original stored result, including after QR/challenge expiry. Same key + changed bytes is a conflict.
7. Consume one-time challenges atomically with the terminal decision. Bind the challenge to the authenticated user/device/employee/outlet/intent/state version as the existing API contract requires.
8. QR is validated server-side using server time. No client-clock trust for QR validity.
9. Store UTC timestamps; derive local dates and report boundaries using each outlet's IANA timezone. Split cross-midnight session overlap correctly.
10. Hardware fingerprint templates stay on the sensor. The backend sees only device-scoped slot/binding identity and signed event metadata; it never receives fingerprint templates or fingerprint images.
11. Hardware identity is terminal + sensor epoch + slot + binding revision. Never reinterpret an old queued event using a new occupant of a reused slot.
12. Persist hardware capture evidence before upload. Use stable event UUID/sequence and per-item acknowledgments. Offline/delayed terminal records enter review and never mutate live state automatically.
13. Corrections are previewed and committed with projection version, explicit reason, audit history and acknowledgment if current state changes. Preserve observations and append decisions; do not overwrite old events.
14. Stale open sessions are flagged for review. Never insert an automatic midnight OUT or fabricate a departure time.
15. Enforce own-outlet personal details and write access in the API. Outlet admins may see only permitted cross-outlet aggregates; super admins have organization-wide authority. UI hiding is not authorization.
16. Recheck account, session, membership, device and display status on sensitive requests so revocation takes effect immediately.
17. Keep admin MFA, secure refresh cookies, CSRF/Origin checks, strict validation, parameterized SQL, audit logging, rate limits and secret redaction.
18. Use append-only audit and event-decision history. No broad destructive action against live data without explicit human authorization.

---

## 5. Website scope and expected areas

Implement a premium, production-minded React/Vite interface for **Markora**. Use the exact product name consistently in the browser title, login, navigation and QR display. Avoid generic dashboard templates, fake metrics and nonfunctional buttons. Follow `BRAND_IDENTITY.md`; do not invent another brand, logo or tagline. The admin website and display page may share one Vite application with route separation.

### Outlet admin

- Secure login, refresh, logout and required TOTP/MFA setup.
- Dashboard: selected outlet, date, present/currently-IN count, completed sessions, incomplete sessions and review counts. Do not infer absence where roster/holiday data does not exist.
- Today's attendance timeline with source (`APP`, `HW`, `ADMIN`), IN/OUT events, open/incomplete state and reviewed hours.
- Employee list, search, pagination, employee creation/deactivation, activation/reset link issuing and employee detail/history.
- Employee phone/device approval, revocation and replacement request handling.
- Hardware terminal list, sensor slot binding history and enrollment-to-employee mapping (the physical enrollment happens on the terminal; dashboard only manages server-side mapping).
- Review queue for delayed/offline hardware records and warnings. Show immutable capture data and historical binding revision.
- Correction preview and commit UI with before/after timelines, reason, projection version, conflict handling and current-state-change acknowledgment.
- Daily/monthly safe CSV exports within the live retention window.
- Historical archive page to select an older outlet/date and download the verified CSV from Dropbox via the backend (details in Section 8).

### Super admin

- Organization-wide outlet listing, creation, activation and timezone configuration (no geofence fields).
- Admin creation, assignment, disabling and activation reset.
- Display registration, one-time pairing token creation, display status, credential revocation and QR-key rotation.
- Terminal registration, key rotation/revocation and sensor-epoch reset; credentials shown once and never redisplayed.
- System status: API/database health, storage measurements, last successful archive, archive failures, last backup/restore evidence, job health and QR/display last seen.
- Redacted audit log and operational job history.
- Cross-outlet aggregates, but no unauthorized cross-outlet employee personal details.

### QR display website

- One-time pairing flow using the high-entropy pairing token.
- QR screen shows outlet name, a high-contrast large QR code, server time, refresh countdown and connection state; do not show employee information.
- Fetch `/display/qr` with the scoped display credential.
- Hide the stale QR at `display_refresh_at` before retrying; never keep rendering an expired QR during network failure.
- Reconnect safely and fetch a fresh token; display Offline/Expired clearly.
- Use Screen Wake Lock where supported and recover on tab visibility/device sleep.
- Support fullscreen/kiosk instructions; do not claim physical device binding or automatic copied-token detection.

---

## 6. Backend module scope

Keep the modular monolith and one API service. Use the existing repository layout if it already exists; do not move/restructure everything merely to match a suggested tree.

| Module | Required responsibilities |
|---|---|
| auth | Activation, passwords, browser/native channels, short access tokens, refresh rotation/reuse detection, session revocation, TOTP MFA |
| access / RBAC | Current-account and membership checks, outlet ownership, super-admin authority, display and job credentials |
| outlets | Outlet metadata and timezone; no coordinates or geofence policy |
| employees | Provision, update/deactivate, transfer, activation/reset, initial attendance state |
| employee devices | P-256 public key registration, pending/approved/revoked lifecycle and one active device policy |
| attendance | Challenge issuance, signed punch verification, QR verification, row-locked state transitions, events, sessions, idempotency receipts |
| hardware | Terminal registration, HMAC/nonces, challenges, scoped config/bindings, ordered batch ingestion, heartbeat and per-item acknowledgment |
| reviews / corrections | Delayed/offline review, append-only decisions, correction preview/commit, projection rebuild |
| displays | Pairing, scoped credential, QR generation/rotation/revocation, heartbeat and display polling |
| reports / exports | Day, month, summary, timezone-safe duration calculations, formula-safe CSV |
| archive / retention | Dropbox upload/download, archive manifest, verification, seven-day eligible-data purge and job ledger |
| audit / jobs | Append-only redacted audit, idempotent jobs, locks, job status, protected scheduling routes |

`apps/mobile` and `firmware/esp32` remain out of scope. Contract integration tests and test clients/mocks are in scope.

---

## 7. Vercel + Supabase target architecture

The final repository must be deployable to Vercel and Supabase without requiring a laptop-hosted API or database at runtime.

### Runtime topology

- React/Vite admin + QR display build: static Vercel deployment.
- Express/TypeScript API: Vercel Node.js Function using the Express app export/adapter. Vercel documents that the Express application is deployed as a Function and scales with traffic. Do not depend on a permanently running process, in-process scheduler or durable local filesystem.
- PostgreSQL: Supabase hosted database; application traffic reaches it only through the backend.
- Dropbox: private long-term daily attendance CSV archive, used only by the backend service.
- Scheduled jobs: a protected Vercel Cron route (or Supabase Cron invoking the protected API route) handles daily archive and retention. All jobs must be idempotent and recoverable after duplicate/missed invocations.

A single Vercel project with same-origin `/api/*` routing is preferred if the repository supports it cleanly. A separate admin Vercel project and API Vercel project is also acceptable if both use the same registrable custom domain (for example `admin.example.com` and `api.example.com`) so the existing `SameSite=Strict` refresh-cookie design remains coherent. Configure exact credentialed CORS origins; never use wildcard CORS with cookies.

### Supabase connection rules

- Supabase is the managed PostgreSQL provider, not a replacement for the Express business layer.
- Browser, Flutter and ESP32 clients must never receive `DATABASE_URL`, Supabase service-role/secret keys, QR secrets, hardware HMAC keys or Dropbox credentials.
- Use the Supabase shared pooler **transaction mode** for Vercel serverless API traffic. Set the driver pool conservatively (start at one per warm Function instance), disable prepared statements if required by the driver/pooler mode, enable TLS, and verify the chosen ORM/driver against transaction pooling.
- Use a separate migration connection/role. Migrations and PostgreSQL-native backup/restore operations may require direct or session-mode connectivity; do not run them through the transaction pooler when they require session semantics.
- Keep the application schema private. Separate migration owner from runtime least-privilege role. No anonymous/authenticated Supabase REST grants to application tables. Verify that Supabase Data API cannot bypass the app's API authorization model.
- Use real Postgres integration tests for row locks, rollback, idempotency races and deletion dependencies.

### Vercel Function rules

- Export the Express app for the Vercel adapter; keep a separate local development entry point if needed.
- Do not rely on `app.listen()` being a persistent server, in-memory state surviving invocations, timers, cron loops, local disk, or background work continuing after a response.
- Keep initialization safe across warm invocations. Configure bounded DB connections and function duration; return controlled errors and log redacted request IDs.
- Vercel's Express integration notes that `express.static()` does not serve static assets in this deployment mode. Let Vercel serve the Vite build as static output or deploy the web and API as separate projects.
- Set region close to the Supabase database where available; test real latency and concurrent API requests.
- Use a custom domain and HTTPS before production. Never bake provider domains into source code.

### Free-tier truth / deployment gate

This code must be deployable on Vercel and Supabase, and must support a free-tier test environment where plan rules permit. Do not claim the production service is guaranteed free or suitable for payroll solely because deployment succeeds:

- Vercel Hobby terms restrict use to personal/non-commercial projects. A real employer/company attendance deployment needs a plan permitted for commercial use (currently Pro or another compliant host), not Hobby.
- Vercel Hobby Cron can run once per day and only within the scheduled UTC hour, not at an exact minute. A candidate schedule is `45 19 * * *` UTC (nominally 01:15 Asia/Kolkata on the following local date); on Hobby it may run during the 19:00–19:59 UTC hour (about 00:30–01:29 IST). This is acceptable only because the job archives a completed prior local date, is idempotent and catches up missed work. Use a precise scheduler/paid plan if the owner requires an exact completion time.
- Supabase Free currently lists a 500 MB database-size quota, 1 GB file storage and 5 GB egress; the Free project also has a separate fixed 2 GB disk limit (including WAL/system overhead), and disk usage reaching 95% can put Postgres into read-only mode. Free has no automatic database backups and can pause after one week of inactivity. Distinguish the database-size quota from the physical disk limit in monitoring. This is a test/pilot trade-off, not an SLA.
- The seven-day CSV archive is not a full database backup. Maintain the separate encrypted restore/backup strategy and perform an isolated restore drill, as required by Version 2.0.
- Before launch, re-check provider pricing, plan terms, quotas, region, function duration, Dropbox quota and current API behavior. Record the actual plan and measured limits in the deployment runbook.

---

## 8. Dropbox daily CSV archive and seven-day Supabase retention

This is a new required subsystem. Implement it as part of your backend and admin website; do not make the browser upload directly to Dropbox.

### 8.1 Daily archive output

Create one private Dropbox CSV per outlet per local business date, using an unambiguous path such as:

`/AttendanceArchive/<outlet_code>/<YYYY>/<MM>/attendance_<outlet_code>_<YYYY-MM-DD>.csv`

Generate the previous completed outlet-local day after midnight plus a settlement grace period (initial target: 01:15 Asia/Kolkata). The schedule itself may run late; determine target dates from the outlet's IANA timezone and the current server time rather than trusting a date supplied by a caller. For the supplied initial deployment, Asia/Kolkata is the expected outlet timezone; retain per-outlet timezone handling.

The export must be deterministic and formula-safe. Define and version a documented CSV header. At minimum include:

- outlet ID/code/name and outlet timezone;
- local business date;
- employee ID/code/name (only columns needed by the authorized attendance register);
- session identifier, IN/OUT timestamps, local display timestamps and daily overlap seconds;
- attendance source (`APP`, `HW`, `ADMIN`), event identifiers where needed for audit;
- reviewed/finalized/incomplete status, review flag/status, and correction indicator/reason summary;
- export schema version and generation timestamp.

Represent overnight sessions as the correct overlap for each local day. Do not fabricate an OUT for open sessions. Flag open sessions as incomplete. Include resolvable pending/review warnings in a documented, stable way; never silently omit an unresolved item. Do not infer absence from missing punches because roster/holiday logic is outside this version.

### 8.2 Upload, verify and idempotency

- Create a private Dropbox scoped app. Backend-only OAuth authorization code flow requests offline access and only the minimum scopes needed to upload, read/download and inspect metadata (`files.content.write`, `files.content.read`, and `files.metadata.read` if required by the selected API calls).
- Store the Dropbox app secret and refresh token in Vercel server-side environment secrets; never in source, browser bundles, OpenAPI examples, DB plaintext, logs or committed `.env` files.
- Use the refresh token to obtain short-lived access tokens for background runs. Never depend on a manually generated short-lived access token for nightly jobs.
- Use an App Folder permission where appropriate. Do not create public/shared links for attendance files.
- Use the Dropbox API from the server. Use simple file upload for the small CSVs; handle Dropbox API errors, rate limits and retries.
- Compute SHA-256 of the exact CSV bytes. After upload, verify metadata/path/revision/size and preferably download the uploaded file server-side and compare SHA-256 before marking it verified. A successful HTTP response alone is not enough to authorize deletion.
- Make each `(outlet_id, local_date)` export idempotent. A unique archive manifest row records path, Dropbox file ID/revision, byte length, SHA-256, row count, export schema version, source projection/version, generation time, upload/verification status and purge status.
- Corrections made during the seven-day live window mark the affected archive dirty. Regenerate/re-upload and re-verify the current CSV before the date can be purged. Do not leave a Dropbox CSV stale after an accepted correction.
- A missed/failed job must be catch-up capable: the next run scans all unarchived/dirty eligible dates rather than assuming only yesterday needs work.

Suggested archive manifest status progression: `PENDING -> UPLOADED -> VERIFIED -> PURGE_ELIGIBLE -> PURGED`; failures remain visible and retryable. Store each job run and its error category. Use database locks/unique keys so overlapping invocations cannot race or upload inconsistent snapshots.

### 8.3 Seven-day retention policy in Supabase

The requested attendance-detail retention is exactly seven elapsed 24-hour periods after the local business day ends:

`purge_not_before = business_day_end_utc + INTERVAL '168 hours'`

`business_day_end_utc` is the next local midnight in the outlet's configured IANA timezone converted to UTC. Compute this instant first, then add 168 hours on the UTC timeline. Do not count the current date plus seven previous calendar dates or add seven outlet-local calendar days across DST.

- Attendance detail cannot be deleted before `purge_not_before`.
- Only after 168 hours have elapsed may a date become eligible, and only after its daily CSV is uploaded to private Dropbox and the uploaded checksum, revision, size and current source version are verified.
- Before purge, ensure there is no open attendance session, unresolved review, dirty archive, pending correction, missing archive, or current-state reference that would be broken by deletion.
- Delete eligible attendance detail in dependency-safe bounded batches: old attendance event/session/decision detail, resolved terminal ingestion detail and resolved review details, subject to the actual foreign keys and retention design.
- Preserve the compact current `attendance_state` row for each employee, active user/outlet/device/membership/binding/display configuration, QR key references, archive manifests and essential minimal idempotency/replay tombstones required to prevent event replays. Never delete data still required for current live state or authorization.
- Preserve append-only security/admin audit records under a separately defined policy unless the owner explicitly authorizes another retention period. Explain that this is metadata/audit retention, not historical attendance detail.
- If an item is open/unresolved or is needed to represent an active IN state, retain the minimal required source rows and show it as a retention exception. Never auto-close it just to permit deletion.
- Do not delete data merely because its timestamp is old. The exact elapsed-hour cutoff, archive verification, projection version, dependency checks and purge transaction are mandatory gates.
- Run deletion in bounded batches, log row counts and outcome, and monitor actual relation/index sizes. A SQL `DELETE` does not necessarily shrink the physical database file immediately; PostgreSQL reuses freed pages after vacuum. Do not run `VACUUM FULL` as a routine online job. Measure `pg_total_relation_size`, table/index bloat and actual Supabase quota.
- The owner must confirm that seven days is legally and operationally acceptable for attendance/payroll disputes before production. The application must make the policy explicit in admin settings/runbooks; do not silently describe seven-day storage as a legal requirement.

### 8.4 Historical admin download

For dates older than the live Supabase attendance-detail window:

- The admin date picker/history screen must show that the date is archived, not live.
- Outlet admins can view/download only their own outlet's archive. Super admins can select any outlet.
- Provide API operations to list available archive dates/metadata and download a specific verified archive CSV (proposed shape: `GET /admin/archives?outlet_id=...&from=...&to=...` and `GET /admin/archives/{archiveId}/download`; finalize paths in OpenAPI).
- Backend checks authorization on every request, obtains the file from Dropbox and streams it to the browser as `text/csv` with safe `Content-Disposition`.
- Do not expose Dropbox OAuth tokens, create public file links, or let the client supply arbitrary Dropbox paths/URLs.
- Log who downloaded which outlet/date archive and when.
- The post-retention view is a CSV download, not an interactive reconstruction of old rows in Supabase. Do not claim archived CSVs restore the full operational event ledger or permit old correction workflows. Any future re-import/restore workflow requires a separate approved design.

---

## 9. Contract and document updates required

The existing OpenAPI has 68 paths and 90 schemas in the supplied package. Do not hand-edit only one copy. Update the single source-of-truth contract and keep every dependent artefact in sync.

At minimum:

- Remove the `Location` schema and every reference to it.
- Remove lat/lng/radius/tolerance/accuracy properties from `Outlet`, `OutletCreate`, `OutletUpdate`, and database migrations.
- Remove `AttendancePunch.location`, `AttendancePunch.evidence_id` and `Event.evidence_id` (and other evidence references).
- Remove the evidence routes and `purge-evidence` job route.
- Remove `GEOFENCE_FAILED` and equivalent error enums/documentation.
- Remove the evidence storage, evidence_objects schema, any photo bucket and private photo URL flow.
- Remove location/evidence wording from `api.md`, `routes.md`, `app.md`, `architectur.md` (make a versioned successor/change note rather than silently overwriting the supplied master source) and test fixtures.
- Add Dropbox archive list/download and archive/retention job operations using reviewed route names and schemas.
- Add archive manifest/status types and admin historical archive UI contract.
- Keep the exact P-256 signature format and byte-level rules in `api.md`; remove only location/evidence members from the signed payload. Publish a new fixture set for the changed request body.
- Keep `/admin/export` for live-window downloads; define whether it accepts date/outlet filters and cap ranges as before.
- Regenerate `routes.md` from the updated OpenAPI source and run contract checks.

Use a new contract revision/version note. Do not edit `reference/original-architecture.txt`; it must remain unmodified historical text. Do not silently rewrite the original V2 file either: add a clearly versioned `architectur-v2.1-qr-retention.md` or a `docs/decisions.md` + amended contract as the repository's current successor. Mark superseded sections clearly so team members do not keep implementing geofence/photo requirements.

---

## 10. Required repository context protocol — never lose the thread

Create and maintain `docs/SOL_CONTEXT.md` in the actual project repository. The product/service name is locked to **Markora**; preserve this decision in every context update. A starter template is supplied as `SOL_CONTEXT_TEMPLATE.md`.

### At the beginning of every coding session / prompt

1. Read `docs/SOL_CONTEXT.md` from the repository; do not rely on chat summaries.
2. Re-read the master architecture, this guide, `AGENTS.md`, `api.md`, `openapi.json` and the relevant phase/client documents for the part being changed.
3. Run `git status --short`, inspect the last relevant commits and review the current working tree before editing.
4. Re-scan relevant source files, migrations, schemas, tests and package scripts. Confirm whether the previous prompt's reported work actually exists.
5. Compare the previous context note with the real code. The repository wins if the note is stale; correct the note.

### At the end of every prompt/phase

Update `docs/SOL_CONTEXT.md` **before** reporting completion. Include:

- current project state and the exact phase/prompt reached;
- locked product/service name: `Markora` (verify user-facing branding remains consistent);
- what was already present when the phase began;
- exact files/modules added, changed and intentionally untouched;
- schema/migration IDs and contract version changes;
- implementation completed and what remains stubbed/mock/unimplemented;
- exact commands/tests executed and actual pass/fail output summary;
- tests not run and why;
- failures encountered and how they were fixed or left open;
- known security/data-integrity risks and external credentials/accounts still required;
- deployment status (local, preview, staging, production) without claiming a deploy that did not occur;
- next prompt ID and the concrete next action, prerequisites and acceptance gate.

Never write passwords, API keys, access tokens, Dropbox refresh token, Supabase secrets, signing keys or real employee data into the context file. Use variable names and redacted placeholders only.

The context file is a concise state snapshot, not a transcript. Keep prior completed facts, replace stale next-step notes, and append a short dated history entry when useful. Do not let it grow into an unmaintainable log.

---

## 11. Sol working rules

- Work as a senior implementation engineer. Do the work, not merely return a plan, when the codebase and credentials make it possible.
- Do not begin by recreating the whole repository or replacing the architecture with your preferred stack.
- Do not add microservices, Kafka, Kubernetes, GraphQL, a different database, another frontend framework, payroll, leave management, facial recognition or new product scope.
- Use TypeScript and existing package/dependency choices where valid. Change versions only when required for compatibility/security; pin lockfiles and explain the need.
- Preserve unrelated user edits. Never use destructive Git commands to get a clean tree. Do not reset/rebase/force-push or delete files unless specifically authorized.
- The user previously intentionally removed four documentation/prompt-archive files. Do not restore or recreate those deliberately removed files as cleanup. If their exact paths are encountered, preserve their removal unless the owner explicitly asks otherwise.
- Do not spawn automated subagents unless the user explicitly asks for delegation. Human friends remain responsible for mobile and hardware.
- Do not invent environment values, provider IDs, credentials, URLs or fake production data. Use `.env.example` safe placeholders and fake fixture accounts only.
- Do not send secret-bearing files to frontend builds. Audit the built JS bundle and Git history for accidental secret exposure.
- No API route is considered complete because its controller exists: validate auth, ownership, request/response schema, transaction semantics, failure paths, logs, tests and docs.
- Never claim an operation, integration, test, physical hardware check or deployment passed unless it was actually run and observed.
- Do not use an in-memory substitute to claim PostgreSQL locking/concurrency correctness. Use real Supabase/PostgreSQL or a real PostgreSQL integration environment.
- Do not run production purge or other irreversible external actions without explicit production authorization. Implement dry-run support, row counts, archive verification and a safe approval gate.
- If credentials are unavailable, finish the adapter, typed configuration, mock tests, setup instructions and a clear external blocker; continue with unrelated work.
- Keep the current app functional after each phase. Fix regressions introduced by your change before advancing.

---

## 12. Definition of done

Your part is complete only when all of the following are evidenced:

- The React/Vite admin and QR display website builds and runs.
- The Express API runs locally for development and is deployable as a Vercel Node Function.
- The API uses hosted Supabase PostgreSQL; no runtime API/database requires the user's laptop.
- Migrations, least-privilege roles and environment validation work with separate migration/runtime credentials.
- Mobile and terminal backend routes conform to the updated OpenAPI and shared signature/HMAC fixtures.
- Explicit IN/OUT, row locking, idempotency, challenges, QR freshness, offline review and corrections pass real-Postgres tests.
- QR display pairing, refresh/expiry, stale-QR hiding, outage state and revocation work.
- All geofencing/GPS and image/evidence functionality has been removed across code, schema, APIs, docs and UI.
- Admin/super-admin flows enforce the full role model server-side.
- Daily per-outlet CSVs upload to private Dropbox, are verified, are searchable/downloadable by authorized admins, and are idempotent/catch-up capable.
- Seven-day purge is gated by verified current archive and reference checks; unresolved/open data is retained safely; purge is tested in a disposable database.
- A historical admin can download an archived CSV through the authorized backend without seeing Dropbox secrets or public links.
- Deployment/rollback, scheduler, secrets, monitoring, quota and isolated backup-restore runbooks exist.
- `docs/SOL_CONTEXT.md` reflects the real repository state and next step.

A design document, mock server, successful build or test suite by itself is not production readiness. Hardware behavior and employee-app behavior remain external integration gates until the friends test their real devices and clients.

---

## 13. Current-source links for deployment verification

Re-check these official sources immediately before deployment; limits and terms can change:

- Vercel Express deployment: https://vercel.com/docs/frameworks/backend/express
- Vercel Cron usage/pricing: https://vercel.com/docs/schedules/cron-jobs/usage-and-pricing
- Vercel Hobby terms: https://vercel.com/legal/terms
- Supabase Postgres connection methods: https://supabase.com/docs/guides/database/connecting-to-postgres
- Supabase pricing: https://supabase.com/pricing
- Supabase Cron: https://supabase.com/docs/guides/cron
- Dropbox OAuth: https://docs.dropboxapi.com/dropbox-api/docs/oauth
- Dropbox upload endpoint: https://docs.dropboxapi.com/dropbox-api/api-reference/user-endpoints/files/upload
