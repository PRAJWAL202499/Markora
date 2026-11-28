# Enterprise Biometric Attendance System - revised architecture

Version 2.0 | 16 November 2026 | Design and implementation handoff

This document reviews the supplied Version 1.0 architecture and replaces its implementation decisions. Target: about 300 employees across several outlets. The workspace contained no application code when reviewed. These files are a specification, not a deployed or tested attendance product.

## 1. Decisions and assumptions

Use a modular Node.js/TypeScript API, Express, PostgreSQL, a React/Vite admin and display website, Flutter for an Android first employee app, and ESP32 firmware with an R307 compatible fingerprint module. Use a single organization database with outlet ownership. Keep business decisions in the API. Start with HTTPS requests and polling; add push notifications after the pilot if they improve usability.

Assume employees punch only at their assigned outlet in version 2.0. Transfers are effective dated and blocked while an attendance session is open. Shared staff who need several outlets require a later explicit authorization model. Assume outlet admins may see aggregate counts for other outlets, but only their own employees, photographs and detailed logs. This deliberately narrows Version 1.0's organization wide access to personal data. Super admins can read and manage all outlets.

Assume an IN and an OUT button, or an equivalent deliberate selector, can be added to each fingerprint terminal. Without this interface, do not implement an automatic toggle. Hardware may record while offline, but those records enter a review queue and do not automatically change attendance. Payroll export remains a reviewed manual handoff during the pilot.

## 2. Review of Version 1.0

| Finding | Impact | Replacement |
| --- | --- | --- |
| Hardware derives intent by toggling the latest state | Two scans or an app/hardware race can become IN followed by OUT; the proposed lock does not prevent this | Explicit IN/OUT intent, state version and a stable event ID |
| Offline records use receipt time and toggle on replay | Delayed events can reverse later app events and calculate wrong hours | Preserve capture and receipt time separately; quarantine every offline/delayed event for reconciliation |
| Fingerprint slot is stored on the employee | Slot 12 on two sensors may mean different people; re-enrollment changes identity | Device scoped, versioned fingerprint bindings and an event binding revision |
| GET challenge is issued but not explicitly consumed | Replay protection is incomplete | POST challenge, bind to user/device/outlet/intent/state version, atomically consume on first terminal decision |
| Signature covers selected fields | GPS, selfie claims or idempotency may be altered outside signed fields | Sign method, path, exact body hash, challenge and idempotency identity |
| Unique idempotency key is the entire retry design | Retry after expiry may fail; different bodies may reuse a key; process crashes may lose response | Authenticate first; transactionally store request hash and original response; replay before freshness validation |
| Latest non-voided punch defines all state | Backdated corrections can change history without rebuilding sessions; initial OUT and transfer cases are undefined | Attendance events, ordered transitions, session projection and one state row per employee |
| Auto OUT at 23:55 | Invents a departure time, breaks overnight shifts and may affect wages | Flag an overdue open session; correction requires an admin reason |
| Face score and liveness come from the app | Modified clients can report success; ML Kit face detection does not supply face recognition | Defer recognition; optional live selfie is review evidence with explicit trust limits |
| QR freshness is described as physical presence proof | A live QR can be relayed; an opaque token still decodes in any scanner | Short lived signed outlet challenge plus location as risk signals; disclose relay risk |
| New display pairing supposedly detects a copied token | A copied bearer token can silently fetch the same QR; no automatic takeover proves theft | Revocable display credential, rate monitoring, TLS and short pairing lifetime; do not promise clone detection |
| JWT role/outlet is trusted indefinitely | Disabled users and transferred admins keep stale access | Check account, session, device and current membership in the database on every sensitive request |
| RLS with an unspecified server DB role | A service role/owner may bypass RLS and expose all data if used incorrectly | Private schema, no public grants, separate migration and least privilege runtime roles |
| Keepalive pings are the availability plan | Provider policies, cold starts and quota sharing may invalidate assumptions | Free services for development/pilot; choose a funded always-on API and recoverable DB before payroll use |
| Capacity assumes only punches | Indexes, audit, raw device events and PostgreSQL overhead can exhaust free DB capacity earlier | Measure actual relation/index sizes and storage growth in the pilot |
| Backup via any pooler plus fixed retention | Transaction poolers may not support dump sessions; restore misses storage, keys or roles; retention may exceed destination quota | Verify direct/session connection, encrypted dumps, config/key recovery and measured backup budget |

## 3. System boundaries

```mermaid
flowchart LR
  A[Flutter employee app] -->|HTTPS JSON + user JWT + device signature| API
  W[React admin website] -->|HTTPS JSON + user JWT| API
  Q[Outlet display browser] -->|HTTPS + display credential| API
  H[ESP32 + fingerprint sensor + intent buttons] -->|HTTPS + device HMAC| API
  API[Express modular API] --> DB[(PostgreSQL)]
  API --> S[Private optional selfie storage]
  JOB[Scheduler / protected job API] --> API
  B[Backup runner] -->|verified direct or session connection| DB
  B --> ENC[Encrypted backup destination]
```

The phone, browser and ESP32 never connect to PostgreSQL or Supabase REST. No client receives database service keys, QR signing keys or other devices' credentials. The sensor retains fingerprint templates locally. The API does not receive fingerprint images or templates. Sensor compromise can still fabricate a match; an HMAC proves possession of a terminal credential, not that a human presented a finger.

Suggested repository: `apps/api`, `apps/web`, `apps/mobile`, `firmware/esp32`, `packages/contracts`, `infra`, `tests/integration`, `docs`. Backend modules: auth, outlets, employees, devices, hardware, displays, attendance, reviews, reports, audit, jobs. One deployable API and one database are sufficient at this scale. Avoid Kafka, microservices, Kubernetes, facial embedding services and WebSockets in the initial delivery.

## 4. Attendance correctness

### 4.1 Events and state

An event records intent IN or OUT, its source, immutable identity and evidence. A state row contains employee_id, state OUT/IN, version and open_session_id. Initial state is OUT, version 0. IN is valid only from OUT; OUT only from IN. Every accepted transition increments version by one. An app request supplies expected_state_version. An online terminal receives the current version from a server challenge and sends the same version back.

Lock the employee's state row with `SELECT ... FOR UPDATE` inside the transaction. Initialize the row when the employee is created; do not depend on a UUID passed directly to a PostgreSQL bigint advisory lock. Concurrent app and hardware IN requests at version 7 produce one accepted IN and one STATE_CONFLICT. The losing client displays the new state and requires a fresh human action. It must never flip its intent automatically.

Server UTC time is effective_at for accepted online events. Store device captured_at separately for diagnostics. A terminal event whose trusted capture time is over 15 seconds before receipt, or with uncertain time, becomes REQUIRES_REVIEW. Do not label delayed replay as an online event just because Wi-Fi has returned. For mobile, a challenge expires after 60 seconds and the QR interval is at most 30 seconds; reject expired evidence, requiring a new scan.

### 4.2 Request transaction and retries

1. Parse within strict size limits. Authenticate and verify the complete signature. Check current account/device status.
2. Look up the scoped idempotency receipt. Same key and request hash returns its stored HTTP status and response without rechecking QR/challenge age. Changed body returns IDEMPOTENCY_CONFLICT. A revoked identity cannot replay a receipt.
3. Lock state and challenge rows. Check challenge binding/expiry, membership, QR, location and expected version. Atomically consume the challenge and persist a terminal receipt, including authenticated state conflicts and expired challenge errors. Validation/authentication failures before this transaction do not create receipts.
4. On acceptance, insert event, create/close session, update state, create audit/outbox work if needed, and store the response in the same transaction. Commit before responding.
5. Handle a receipt uniqueness race by loading the winner and comparing its request hash. A killed process after commit must allow the same request to recover its result.

Keep receipts for 90 days in the pilot; keep device event IDs and accepted event IDs throughout attendance retention. After receipt expiry, do not silently reuse an old event ID. Return EVENT_ALREADY_RECORDED with its current review decision. Reconciliation must never rewrite the ingestion receipt: the receipt describes ingestion, and a subsequent GET exposes the current decision.

### 4.3 Offline hardware and correction

Every captured terminal event has a stable UUID, device sequence, sensor binding revision, chosen intent, capture timestamp if known, time quality, boot ID and connectivity mode. Persist before showing a queued indication. Preserve pending records and sequence across restart. Upload in bounded ordered batches; each item receives its own durable acknowledgment. A batch may be retried verbatim with a fresh request authentication nonce.

All offline events are stored as REQUIRES_REVIEW. Preserve a suggested employee from the binding valid at capture; a stale/inactive/reassigned binding raises a review warning, never silently maps to the current occupant of that slot. An online stale binding is rejected. Out-of-order batches remain reviewable and never mutate live state. Firmware retains items on authentication failures or ambiguous transport results.

Admins reconcile one employee timeline in a transaction with its projection_version. Decisions accept offline event time, reject an event, void an accepted event or add an admin event. Require reasons. Rebuild the affected sessions from immutable original events plus append-only decisions, in effective UTC time order. Disallow equal effective timestamps for accepted transitions of one employee, first OUT, consecutive IN/OUT of the same kind, negative/overlapping sessions and unapproved cross-outlet events. If historical reconciliation would change current state, require `acknowledge_current_state_change=true` and show its before/after state in a preview. Correction does not create a new biometric observation. Preserve all earlier decisions and audit them.

The stale-session job only opens a review item after a configurable maximum open duration (default 16 hours) and a reminder threshold. It does not insert OUT. Working hours calculate the sum of closed, reviewed intervals. Open or flagged sessions are visible as incomplete. Version 2.0 does not calculate salary, overtime or statutory leave entitlement.

## 5. Data model and database rules

All identifiers are UUIDs except terminal sequence/binding revision and state versions, which use integer values within JSON safe limits. Store timestamps as `timestamptz` in UTC. Use IANA timezones, initially Asia/Kolkata. Local-day reports include overlaps across midnight; query `[local start, next local start)` converted to UTC, without assuming all days have 24 hours. An outlet timezone becomes immutable after its first accepted event so historical report dates remain stable. Do not deactivate an outlet with open sessions.

| Table | Main fields and constraints |
| --- | --- |
| outlets | id, code unique, name, timezone, lat/lng, radius_m, accuracy_limit_m, tolerance_m, active, policy_version |
| users | id, login normalized unique, name, role, active, password_hash, auth_version, created_at |
| outlet_memberships | id, user_id, outlet_id, valid_from, valid_until; one current employee/admin assignment |
| auth_sessions | id, user_id, channel, device_id if native, family_id, expiry, revoked_at, token_version |
| refresh_tokens | token hash, session_id, parent_token_id, issued_at, expires_at, used_at, revoked_at; retain used hashes until family expiry to detect reuse |
| activation_tokens / admin_mfa | hashed single-use activation tokens; encrypted TOTP seed, confirmation and recovery state |
| employee_devices | id, user_id, public_key_pem, key_fingerprint, status, approver, revoked_at; one ACTIVE per employee, unique ACTIVE key fingerprint organization-wide |
| attendance_state | employee_id PK, state, version, projection_version, open_session_id; lock target |
| attendance_events | id, employee_id, outlet_id snapshot, intent, source, effective_at if accepted, received_at, captured_at, app_device_id/hw_device_id, immutable evidence fields |
| event_decisions | id, event_id, disposition ACCEPT/REJECT/VOID, effective_at override if applicable, reason, actor_id, previous_decision_id, created_at; append only |
| attendance_sessions | id, employee_id, outlet_id, in_event_id, out_event_id nullable, starts_at, ends_at, projection_version; derived and rebuildable |
| request_receipts | principal_id, operation, idem_key, request_hash, status_code, response_json, expiry; unique scope+key |
| challenges | id, principal/device/employee/outlet, intent, expected_state_version, nonce, expires_at, consumed_at |
| hw_devices / hw_keys | device ID, outlet, status, firmware; per-device key ID, encrypted HMAC secret, expiry and overlap during rotation |
| hw_events | device_id, event_id, sequence, immutable payload/hash, binding_revision, status and suggested_employee_id; unique(device_id,event_id) and unique(device_id,sequence) |
| hw_event_decisions | id, hw_event_id, disposition, reason, actor_id, prior_decision_id, created_at; append only; ACCEPT links to a newly inserted attendance_event, retaining original capture |
| fingerprint_bindings | id, device_id, slot, revision, employee_id, valid_from/until, sensor_epoch; unique live(device_id,slot); never recycle a revision |
| displays / pairing_tokens | display ID, outlet, credential hash, status; hashed high entropy pairing token with expiry and single consumption |
| review_items | type, employee/event IDs, status OPEN/RESOLVED, decision reference; per-cause uniqueness |
| audit_log | actor_type, actor_id, action, target, redacted before/after, reason, request_id, time; append only |
| job_runs / backup_runs | run identity, status, heartbeat, timestamps, bytes, checksum, destination, restore evidence |
| evidence_objects | private storage key, owner/event, status, MIME/bytes/hash, expires_at; optional phase |

Use composite foreign keys or equivalent transactional checks so event employee/outlet/device combinations agree. Partial unique indexes enforce active device and binding rules. Index events `(employee_id,effective_at,id)`, sessions `(outlet_id,starts_at)`, hardware queue `(device_id,sequence)`, reviews `(outlet_id,status,created_at)` and audit `(created_at,id)`. Paginate with stable cursors; never fetch all employee/year records without bounds. Add indexes after examining representative query plans; partitioning is unnecessary until measurement supports it.

Put application tables in a private schema with no anon/authenticated Supabase grants. A migration role owns DDL. A runtime role has explicit read/write grants, no role management or schema creation and no UPDATE/DELETE on events, decisions or audit tables. Projection tables and expiring challenges/receipts may be updated/deleted. A separate retention role handles approved erasure and archival. Verify Supabase REST cannot access application tables. Do not assume enabling RLS protects owner/service-role connections. Restrict the API DB connection and use a small pool; verify the chosen ORM/driver with the provider's pooler mode.

## 6. Mobile, QR and location policy

Generate P-256 keys in Android Keystore or the iOS secure key storage available through a reviewed Flutter plugin. Private keys remain on the phone. Sign the entire HTTP body using the format in api.md. The server approves a device before granting attendance scope. New enrollment revokes the previous active device in the approval transaction and invalidates its sessions. Device binding raises the effort of credential sharing; it does not identify the face or prevent one physical phone holding several keys.

QR format: `ATT2.<outlet_uuid>.<kid>.<interval>.<mac>`, where interval is floor(server_unix_seconds/30) and mac is base64url of the first 16 HMAC-SHA256 bytes over the ASCII text `ATT2.<outlet_uuid>.<kid>.<interval>`. Accept only current or previous interval; never a future interval. Response gives token_valid_until, display_refresh_at and server_time. Hide the old QR at display_refresh_at even though the previous interval remains briefly acceptable. The API uses a per-outlet versioned secret. Previous keys remain valid only through the maximum active token window during rotation.

Pair displays with a random 128-bit token, shown as a link or QR in the super admin UI and consumed once in 10 minutes. Store the returned random display credential in the display browser; the deployment must defend the static site against XSS. A new pairing may revoke the prior display for that outlet by policy. A stolen credential can fetch future QR tokens until revoked. Record abnormal use and expose revocation; do not claim cryptographic physical-device binding.

Default mobile location rule: location observation age <=15 seconds, reported accuracy <=50 m, no client-reported mock location, and haversine distance <= configured radius + 15 m tolerance. Return a clear rejection reason. Both location and mock flags are client evidence. Failures use the fingerprint terminal or an audited correction. An employee OUT from outside the geofence is also rejected in this initial policy. Validate indoor GPS during the pilot and tune outlet policy deliberately; do not silently expand radius based on poor accuracy.

Version 2.0 initially has no face embeddings or recognition score. Optional camera-captured thumbnail can support review later; capture UI and an attestation claim cannot make client-reported liveness trustworthy. ML Kit detects faces and landmarks; recognition requires a separate evaluated model. Evaluate Play Integrity using server-verified responses bound to the request hash, deployment channel compatibility and actual quotas before making it an enforcement gate. Play Integrity is an Android signal, not an iOS solution. Do not base launch security on an unverified client boolean.

## 7. Access, security and privacy

Employees: own state and log; approved phone required for attendance. Outlet admins: own outlet writes and personal details, other outlets' aggregate reports. Super admins: all outlets and provisioning. Display credentials: their QR only. Hardware credentials: their device, bindings and attendance ingestion only. Jobs: allowlisted job execution only. Check resource ownership from database rows, including nested event IDs and device approvals. Hiding buttons is presentation, not authorization.

Admin MFA is required before production privileged actions. Use TOTP with encrypted seeds and hashed recovery codes; native employees use their password and approved device. Provision the first super admin using a local one-time operator command with a single-use activation token, then require TOTP setup before business administration. Do not expose a public bootstrap-super-admin endpoint. Once MFA is confirmed, password-only login must fail; restricted setup sessions apply only to unenrolled accounts. MFA reset requires a verified recovery code or a documented owner recovery process, never a password-only setup call. Access JWTs expire in 15 minutes. Browser refresh tokens use Secure, HttpOnly, SameSite=Strict cookies; require allowed Origin and session-bound CSRF header on refresh/logout. Host web and API under the same registrable domain (for example app.example.com and api.example.com), or proxy API through the web origin, so Strict cookies work. Hosting them on unrelated provider domains requires an intentional revised cookie/CSRF contract. Native refresh tokens use OS secure storage and request bodies. Rotate refresh tokens atomically with one client refresh in flight; retry uncertain refresh by logging in again. Reuse revokes its token family. Validate JWT issuer/audience/algorithm and check current session/account state. Do not put durable authority in a JWT without a live check.

TLS verification on ESP32 is mandatory; a CA bundle or maintained trust anchor must survive certificate changes. For hardware signing use per-device HMAC keys, request nonces and current request time. Request time is upload time; capture time may be old. Use flash encryption and secure boot where hardware supports them, while acknowledging that many development boards cannot provide a secure credential vault. Provision credentials locally; never commit them. Rotate key IDs with a 24-hour overlap and an explicit reprovisioning procedure for disconnected devices. Mobile key loss requires new approval.

Apply strict JSON validation, body limits, rate limits per IP and identity, exact web CORS origins, secure headers, parameterized SQL, redacted structured logs and server-generated request IDs. Validate optional image files by decoding and re-encoding rather than trusting filename/MIME. CSV exports escape formula-leading values (`=`, `+`, `-`, `@`, tab, carriage return). Never expose refresh tokens, HMAC keys, QR secrets, GPS history or photos in ordinary logs.

Confirm the organization's lawful processing basis, notices, employee alternatives, retention and deletion process under applicable Indian law with its responsible adviser. Do not label a fingerprint/face dataset as a special statutory category without verifying the current legal text and rules. Offer an audited non-biometric fallback for failures and cases requiring alternatives. Store no fingerprint templates centrally. Optional photos expire after 14 days and are excluded from backups. Attendance and audit retention default to a provisional 12 months for a pilot; the owner must set required business/legal retention before production. Retention deletion runs under controlled credentials, preserving required audit evidence in redacted form.

## 8. Deployment, cost and recovery

For development/pilot, Supabase PostgreSQL plus private storage and static hosting on Cloudflare Pages remain reasonable candidates. Render or another Node host can run the API. Provider quotas, prices, free commercial-use terms, egress, pausing, builds and scheduled-job terms have not been verified live in this review. Check official dashboards and documentation immediately before choosing a plan. Do not promise that a five-minute uptime ping prevents suspension or cold starts. Deploy separate staging and production environments with separate credentials.

An always-on API, automated recoverable database backups and a measured capacity budget are production gates when attendance affects payroll. Proposed pilot service targets: online punch API p95 <=2 seconds under 20 simultaneous clients, excluding user capture and network; a terminal shows accepted only after durable API acknowledgment. Proposed recovery targets: RPO <=24 hours and RTO <=4 hours with nightly dumps, explicitly subject to a tested restore. If the business needs lower data loss, select a plan with suitable PITR or increase verified backup frequency.

Schedule stale-session scans and retention jobs independently of outlet midnight. GitHub Actions cron may be delayed; protect every job with a run ID and database lock, expose manual dispatch and alert after missed completion. Backup runner connects through a tested direct or session-mode connection and executes a supported `pg_dump --format=custom`; pin a compatible PostgreSQL client major version. Restore into isolated PostgreSQL, apply necessary roles/extensions, verify constraints, representative employee timelines and application boot. A backup file alone is not restore evidence.

Encrypt backups with an offline-held age private key; deployment keeps only the public encryption recipient. Choose one destination after validating quota and refresh credentials. Dropbox is optional, not a required vendor. Include database data/schema, migration revision, redacted configuration manifest and separately documented recovery of master/QR/device keys. Losing the encryption master key makes encrypted DB values unusable; store its recovery copy separately under owner control. Selfie object data is excluded, so recovery marks missing evidence unavailable and never leaves broken public links. Fingerprint sensor templates require re-enrollment after sensor failure; database restoration does not restore them.

Backup retention is a storage budget decision. Before selecting 14 daily + 12 monthly backups, measure actual encrypted dump size and include overlap. Delete an older backup only after a newer backup is uploaded and checksum-verified. Alert on latest successful verified backup older than 26 hours. No job route may accept arbitrary SQL, remote download URL or destination supplied by a client.

## 9. Capacity with explicit arithmetic

300 employees x 6 punches x 365 days = 657,000 attendance events/year. At measured average total row+index cost of 0.5-2 KB/event, attendance alone is roughly 330 MB-1.31 GB/year, before sessions, audit, hardware ingestion, receipts and table bloat. These are sizing scenarios, not measured PostgreSQL values. A 500 MB database may be insufficient for a year. Measure `pg_total_relation_size`, storage and representative query latency during the pilot; plan an upgrade at projected 70% capacity with enough migration lead time.

Continuous QR refresh is outlets x 2,880 requests/day at 30 seconds. Ten displays create 28,800 requests/day. Ten terminals with five-minute heartbeat create 2,880/day, in addition to attendance, challenge, state and admin calls. Do not describe the traffic as only a few thousand requests/day. Use display operating hours if appropriate; do not weaken token expiry for cost savings. Photographs at 6 KB x 1,800/day x 14 days are about 151 MB before storage overhead, provided the 6 KB bound is actually achieved. Set a hard upload size limit rather than assuming a thumbnail size.

## 10. Remove, defer and add

Remove automatic hardware toggling, automatic midnight OUT, default employee face embeddings, public photo URLs and uptime pings as an availability guarantee. Defer facial recognition, active liveness, push, offline QR on an ESP32 TFT, multi-outlet employee rosters, payroll, leave and complex shift rules until the pilot validates the need.

Add versioned state transitions, event receipts, append-only review decisions, sensor scoped binding revisions, explicit terminal controls, durable offline queue, clock quality reporting, privilege checks against current data, admin MFA, backup restoration evidence and role-scoped API contracts. Keep a clock/RTC and network failure test in the hardware acceptance process.

## 11. Documents and source of truth

`openapi.json` is the machine-readable route/schema contract. `api.md` defines the transaction, signatures and examples that schemas cannot fully express. `routes.md` is generated from that contract. `hardware.md` and `app.md` are team instructions. `phases.md` defines delivery gates. `AGENTS.md` defines repository work rules. `implementation-prompt.md` and its PDF instruct GPT-6.1 Sol to build the implementation phase by phase.

Resolve a contract conflict explicitly before coding; do not let hardware/app teams invent endpoints independently. The API base URL is a deployment parameter; the examples use the reserved domain `https://attendance.example.com/api/v1`, which is not a live server.

