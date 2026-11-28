# API contract and request flows

Version 2.0 | 16 November 2026

The reserved example base URL is `https://attendance.example.com/api/v1`. Replace it with the deployed API URL. No endpoint in this package is live. Every path in routes.md and openapi.json is relative to `/api/v1`. Health checks use `/api/v1/health/live` and `/api/v1/health/ready`.

## 1. Common HTTP rules

JSON uses UTF-8 and Content-Type application/json. Timestamps are RFC3339 UTC (`2026-11-16T03:30:00Z`). Dates are outlet local dates (`2026-11-16`); month is `2026-11`. UUIDs are lowercase canonical form. Versions and sequence are nonnegative integers <=9,007,199,254,740,991. GPS latitude/longitude are decimal degrees; accuracy and radius are meters. Durations are integer seconds.

Success JSON contains `data` and `request_id`. Errors contain `error: {code,message,retryable,details}` and `request_id`. Return X-Request-Id. List responses put `items` and nullable `next_cursor` under data. Default page limit 100; maximum 200. A cursor is an opaque server-issued token bound to the filters; changing filters invalidates it. A log range is one month per request. A reports/export range is at most 31 days. All object schemas reject unknown keys unless explicitly declared as free metadata.

| HTTP | Code examples | Client behavior |
| --- | --- | --- |
| 400 | VALIDATION_ERROR, INVALID_CURSOR, SIGNATURE_FORMAT_INVALID | Fix request; no automatic retry |
| 401 | AUTH_REQUIRED, TOKEN_EXPIRED, SIGNATURE_INVALID, HW_NONCE_REPLAY | Refresh/login or repair provisioned identity |
| 403 | ACCOUNT_DISABLED, DEVICE_NOT_APPROVED, OUTLET_FORBIDDEN, MFA_REQUIRED, GEOFENCE_FAILED, DISPLAY_REVOKED | Explain rejection and use authorized fallback |
| 404 | RESOURCE_NOT_FOUND | Do not expose an unauthorized object's existence |
| 409 | STATE_CONFLICT, IDEMPOTENCY_CONFLICT, CHALLENGE_USED, STALE_BINDING, PROJECTION_CONFLICT, EVENT_ALREADY_RECORDED, SEQUENCE_CONFLICT | Inspect returned state/decision; never change intent automatically |
| 410 | CHALLENGE_EXPIRED, QR_EXPIRED, PAIRING_EXPIRED | Obtain new evidence; exact committed retry still replays first |
| 413 | PAYLOAD_TOO_LARGE | Respect body/batch limits |
| 422 | TIMELINE_INVALID, EVIDENCE_INVALID | Correct review operations or evidence |
| 429 | RATE_LIMITED | Honor Retry-After, apply jitter |
| 503 | DEPENDENCY_UNAVAILABLE | Keep uncertain request/event; retry with backoff |

STATE_CONFLICT details include current_state and current_state_version. PROJECTION_CONFLICT includes current_projection_version. Error messages are useful but client control flow uses code. Regular JSON body limit: 64 KiB; hardware batch: 256 KiB and <=50 items; optional raw evidence upload: 128 KiB. No database errors or stack traces reach clients.

## 2. Authentication and authority

User routes use `Authorization: Bearer <access_jwt>`. Native login selects channel NATIVE and may identify a registered `device_id`; its session is tied to that device. Missing/unapproved device yields BOOTSTRAP scope. Browser sessions use channel BROWSER and never get mobile attendance scope. Bootstrap permits activation-related MFA setup, own state/log, own device registration/status/replacement request and refresh/logout; business administration and attendance require FULL scope and the appropriate role/MFA state. `/auth/activate` consumes a single-use hashed token and sets a password; it does not log in or bypass admin MFA.

Login returns access_token, expires_in=900, scope, user and csrf_token for BROWSER, or refresh_token for NATIVE. Browser refresh credential is delivered only in a Secure HttpOnly SameSite=Strict cookie, path `/api/v1/auth`. Check allowed Origin on browser login/refresh/logout; require X-CSRF-Token linked to the session on refresh/logout. Browser refresh/logout bodies contain channel only. NATIVE sends channel and refresh_token in its body. Login/refresh browser response never contains refresh_token. Refresh rotates and revokes reused families; native/browser clients serialize refresh calls. JWT authority is checked against current user/session/membership/device rows.

Admin TOTP setup/confirm is allowed in its restricted authenticated bootstrap session only before enrollment. Setup returns a one-time provisioning URI and recovery codes; confirmation verifies a six-digit code and returns status only. Admin login requires totp_code after enrollment; password-only login cannot issue a setup session for an enrolled admin. Recovery is a controlled owner process; do not expose a public MFA bypass. An admin activation link is reissued only by a super admin. Password reset activation revokes sessions; existing device approval and confirmed MFA remain unless separately revoked. Provision the first super admin through a local one-time operator command, not a public route.

Browser web/API deployments must share a registrable domain or use a same-origin API proxy for SameSite=Strict refresh cookies. A pages.dev website calling an unrelated onrender.com API is cross-site and will not satisfy this cookie design. Exact CORS origin allowlisting remains required for different same-site origins.

Display routes use `Authorization: Display <credential>` returned once from pairing. Hardware uses the HMAC headers below. Job routes use `Authorization: Job <secret>` from a server-held allowlist credential, not a user JWT. No client supplies arbitrary DB connection or backup destination. Show-once device/rotation responses are super admin only; logs redact them.

## 3. Mobile signature format

POST /attendance/punches requires X-Device-Id and X-Device-Signature. The signature is base64url without padding, ECDSA SHA-256 using P-256, ASN.1 DER encoded. Public key registration is PEM SPKI (`BEGIN PUBLIC KEY`). The body includes device_id, idempotency_key, challenge_id and nonce; the header device must equal the body and approved session device.

Compute lowercase hex SHA-256 of the exact UTF-8 request body bytes. Construct the following UTF-8 message with LF separators and **no trailing LF**:

```text
ATT2-APP
POST
/api/v1/attendance/punches
<device_id>
<challenge_id>
<challenge_nonce>
<idempotency_key>
<lowercase_hex_body_sha256>
```

Sign this message using SHA-256/ECDSA, then base64url-encode the DER result. Do not hash twice unless the platform explicitly accepts a prehashed digest. Never sign a subset of JSON fields. The server verifies the raw body it received. Authentication headers may refresh between retries; the body and device signature remain identical. Golden vectors must include exact UTF-8 body hex, signed-message bytes, public key and signature. Randomized ECDSA may produce different valid signatures, so verification is the assertion rather than deterministic signature equality.

## 4. Hardware request signing

All `/hardware/*` endpoints require X-HW-Device-Id, X-HW-Key-Id, X-HW-Timestamp, X-HW-Nonce and X-HW-Signature. Timestamp is current upload Unix seconds as decimal ASCII, accepted within +/-120 seconds. Nonce is 16 random bytes as 32 lowercase hex characters, unique per transport attempt and retained server-side at least 5 minutes. Verify signature before reserving nonce. A retry sends fresh timestamp/nonce/signature and identical event data. GET has an empty body (SHA256 of zero bytes) and no Content-Type requirement. Hardware paths have no query parameters or trailing slash; proxy must preserve the documented request path.

Construct UTF-8 with LF separators, no trailing LF:

```text
ATT2-HW
<uppercase_method>
<exact_path_including_/api/v1>
<device_uuid>
<key_id>
<unix_request_seconds>
<32_lowercase_hex_nonce>
<lowercase_hex_sha256_raw_body>
```

Signature = base64url(HMAC-SHA256(decoded 32-byte device secret, message)). Decode provisioned secret from base64url once. Use constant-time comparison. Bind the authenticated terminal to its current outlet. Key overlap is explicitly configured for rotation; do not accept arbitrary historical key IDs.

This provides request integrity/authentication and transport replay protection. It cannot establish a real fingerprint scan after firmware or sensor compromise. TLS validation remains mandatory.

## 5. App requests and responses

The UUIDs below are illustrative; they do not refer to configured users or devices.

```json
// POST /attendance/challenges (user JWT + X-Device-Id)
{"outlet_id":"11111111-1111-4111-8111-111111111111","intent":"IN","expected_state_version":7}
```

The response supplies challenge_id, nonce, expires_at, server_time, expected_state_version and state. A challenge issuance can return STATE_CONFLICT. A nonce is 32 random bytes base64url. A challenge is bound to the authenticated session device and outlet and is never reusable after a committed terminal decision.

```json
// POST /attendance/punches (same JWT + device ID/signature headers)
{"idempotency_key":"55555555-5555-4555-8555-555555555555","device_id":"22222222-2222-4222-8222-222222222222","outlet_id":"11111111-1111-4111-8111-111111111111","challenge_id":"33333333-3333-4333-8333-333333333333","nonce":"server-issued-base64url-nonce","intent":"IN","expected_state_version":7,"qr_token":"ATT2.11111111-1111-4111-8111-111111111111.k1.interval.mac","location":{"lat":12.9716,"lng":77.5946,"accuracy_m":12,"observed_at":"2026-11-16T03:29:57Z","mock_reported":false},"captured_at":"2026-11-16T03:30:00Z"}
```

`qr_token` above shows field order, not a valid signed QR. The generator produces signing fixtures from synthetic credentials during implementation. Optional `evidence_id` is allowed only when Phase 9 evidence is enabled; no `face_score` or `liveness_ok` field is accepted.

```json
// 201; an exact retry returns this same stored status/data
{"data":{"disposition":"ACCEPTED","event_id":"44444444-4444-4444-8444-444444444444","effective_at":"2026-11-16T03:30:01Z","state":"IN","state_version":8,"projection_version":8},"request_id":"request-uuid"}
```

Receipt scope is `(user_id, device_id, operation, idempotency_key)`. Compute request hash from the exact raw body. On replay return the stored original response including original request_id; the current transport X-Request-Id may identify the new attempt. Client captured_at does not become the accepted effective time.

## 6. Hardware requests and per-item acknowledgment

POST /hardware/challenges body:

```json
{"event_id":"66666666-6666-4666-8666-666666666666","slot":12,"sensor_epoch":2,"binding_revision":4,"intent":"IN"}
```

POST /hardware/events body (authentication identifies device; body does not choose another device):

```json
{"events":[{"event_id":"66666666-6666-4666-8666-666666666666","sequence":901,"slot":12,"sensor_epoch":2,"binding_revision":4,"intent":"IN","capture_mode":"ONLINE","captured_at":"2026-11-16T03:30:00Z","time_quality":"SYNCED","last_sync_at":"2026-11-16T03:25:00Z","boot_id":"77777777-7777-4777-8777-777777777777","monotonic_ms":300000,"challenge_id":"33333333-3333-4333-8333-333333333333","expected_state_version":7}]}
```

OFFLINE items omit challenge_id and expected_state_version. UNKNOWN time_quality requires captured_at=null. RTC/SYNCED time must include captured_at and last_sync_at; these are device claims reviewed for uncertainty/skew. A supersedes_event_id may link a new offline record to a previously rejected uncertain online observation; only one may ultimately be accepted in reconciliation.

```json
// 200, per-item outcomes; this is a review example
{"data":{"acks":[{"event_id":"66666666-6666-4666-8666-666666666666","sequence":901,"acknowledged":true,"disposition":"REQUIRES_REVIEW","receipt_id":"88888888-8888-4888-8888-888888888888","code":"OFFLINE_REVIEW_REQUIRED","retryable":false,"state":null,"state_version":null}],"server_time":"2026-11-16T04:10:00Z"},"request_id":"request-uuid"}
```

Valid terminal event identity is `(authenticated_device_id,event_id)` plus unique `(device_id,sequence)`. Compute immutable payload hash with RFC 8785 JSON canonicalization of each item so batch order/transport reserialization does not change event identity. Restrict numeric ranges and strings to canonicalization-safe values. A previously ingested identical item returns its immutable ingestion acknowledgment even if review later accepts/rejects it. GET /hardware/events/{eventId} returns the current review status. A changed item under its ID returns an unacknowledged IDEMPOTENCY_CONFLICT; a reused sequence with another ID returns unacknowledged SEQUENCE_CONFLICT. Preserve the offending local record for service; retryable=false is not permission to delete an unacknowledged record.

Each item is processed in its own transaction after whole-request authentication, body-size and structural validation. ACCEPTED and REQUIRES_REVIEW require durable event/receipt storage. A terminal REJECTED acknowledgment also requires a durable rejection receipt. Transient database failure yields acknowledged=false, retryable=true and no receipt. A server-wide unavailable dependency may return 503 for the entire batch. A valid batch always returns 200 when it includes item outcomes; do not use 207.

ONLINE first submission requires its bound challenge, matching current binding and version. If challenge expired/used, persist terminal rejection; if challenge valid but capture age >15 seconds or time uncertain, record review. OFFLINE submission never requires a fresh challenge. Historical binding identity is preserved; missing/stale/revoked mapping triggers review. The endpoint never toggles or rewrites prior accepted history.

## 7. Review and correction

Preview and commit both address `/admin/employees/{employeeId}/corrections/...` and contain projection_version, operations and reason. GET `/admin/reviews/{reviewId}` provides immutable hardware capture evidence and historical binding identity for this decision. Operations are ADD (intent + effective_at), ACCEPT_HW (target hardware event + reviewed effective_at), REJECT_HW (target hardware event) or VOID_EVENT (target accepted event). Target IDs must belong to that employee; ADD uses the employee's effective outlet membership. Never guess an employee from a currently reused slot. An unmapped observation can be rejected with POST `/admin/hardware-events/{eventId}/reject`; if independently verified information establishes attendance, an admin can create an audited ADD event for the verified employee with a reason referencing the rejected observation. The unknown hardware capture itself does not become a verified fingerprint match. All operations together must produce a valid timeline. Maximum 100 operations. A linked superseding observation cannot double-count a scan.

Hardware review decisions append to hw_event_decisions. ACCEPT_HW creates a linked immutable attendance_event and updates its employee projection in the same transaction; REJECT_HW records a hardware decision. Subsequent VOID_EVENT appends an attendance decision and a corresponding hardware decision so both status views agree. Ingestion acknowledgments remain unchanged. Resolving/rejecting a raw hardware record never deletes its evidence.

Preview returns a five-minute signed preview_token bound to actor/employee/projection/normalized operations/reason, before/after state, affected sessions and warnings. Commit also sends preview_token, idempotency_key and acknowledge_current_state_change. Commit locks employee projection and verifies preview data/token/version. If current state would change and acknowledgment is false, reject TIMELINE_INVALID. Emit append-only decisions and audit, increment projection_version, rebuild sessions; increment state_version if current state/open-session identity changes. Do not increment live state merely because an old closed interval changed. The response lists decisions and the new state/projection.

POST `/admin/reviews/{reviewId}/resolve` resolves evidence/stale-session warnings after a note; it does not accept a hardware event or fabricate OUT. An offline attendance decision must go through correction preview/commit. Exports include only reviewed, closed durations and separate incomplete/open indicators. A missing event is not an absence rule.

## 8. Provisioning, jobs and optional evidence

Display pairing token is a random 128-bit secret, expires after ten minutes and is consumed once. POST /display/pair returns the display credential once. GET /display/qr returns qr_token, display_refresh_at, token_valid_until, server_time and outlet summary. For interval i, token_valid_until is boundary `(i+2)*30`; display_refresh_at is `(i+1)*30`. Do not display through token_valid_until. A QR copied from one outlet is rejected for another outlet or employee assignment.

Hardware register/rotate secrets and display pairing generation are super admin routes. Device binding mutation paths include hwDeviceId and slot; update creates a new revision rather than overwriting historical identity. DELETE revokes live binding. Sensor reset route increments epoch and revokes all live bindings only after the operator confirms physical reset.

Jobs use a body run_id UUID, unique per named invocation. Repeated run_id returns stored status; overlapping job names use a database lease and return JOB_ALREADY_RUNNING. Jobs are scan-stale-sessions, purge-evidence, apply-retention and record-backup. Backup recording accepts a checksum, size, fixed configured destination identifier and timestamps; it only records trusted runner evidence. System status distinguishes uploaded backup from verified restore.

Optional evidence routes are defined but return FEATURE_DISABLED until Phase 9 is enabled. POST /me/evidence creates a private pending object with size, MIME and SHA-256 declaration. PUT /me/evidence/{id}/content uploads raw JPEG bytes (<=128 KiB) to the API, which decodes, validates declared hash/bytes and re-encodes privately. A completed object can be attached once to a punch by its owner. Authorized admin GET /admin/evidence/{id} returns a signed private URL valid 60 seconds. Unattached objects expire after one hour; attached photos after 14 days. No public selfie_url is stored on a punch.

## 9. Contract evolution

openapi.json contains every supported version 2.0 method/path and schema; routes.md is generated from it. api.md defines additional state/transaction/signing rules. Route wrappers, CSRF/header differences, max payload sizes and idempotent mutation behavior are explicit. Most ordinary administrative resource creation returns 201, reads/updates 200, deletion/logout 204. Administrative resource retries use client resource IDs/versions where declared; attendance/correction/job retries use the defined idempotency identities. Do not automatically repeat a show-once secret rotation after an uncertain response: inspect device state and deliberately rotate again if the first new secret was lost.

Changing an endpoint, required field, signature or disposition requires a coordinated contract revision and client fixture update. Serve the pinned contract in the repo; it is not a permission to expose secrets through a Swagger UI in production.
