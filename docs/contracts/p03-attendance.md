# Markora attendance and terminal integration — contract 0.3.0

> Historical phase snapshot. Current contract0.8.0 and consolidated semantics are in docs/contracts/api.md, app.md and hardware.md; current hosting/operations are in docs/deployment.md.

The active specification is `packages/contracts/openapi.json`, generated from the shared TypeScript/Zod contracts. Routes use `/api/v1`; `docs/contracts/routes.md` lists implemented operations. Original Version 2.0 files under `reference/` remain immutable. This revision adds ten P03 operations to P01/P02. It introduces no Flutter app, firmware, display pairing, QR generation, admin correction workflow or archive/deletion job.

## Employee client

Reuse P02 NATIVE login/refresh and device registration/approval. `GET /me/state` and `GET /me/attendance?month=2026-11` permit employee BOOTSTRAP sessions. Attendance writes require a FULL native session with its currently ACTIVE P-256 device. Identity, active account/session/device and current enabled outlet membership come from PostgreSQL. Browser administrators cannot punch. No request accepts an employee identity or ownership claim.

`GET /me/state` returns employee_id, OUT/IN, state_version, projection_version, nullable open_session and last_event, review_count, assigned outlet and server_time. Sessions include duration_seconds=null and INCOMPLETE while open. They remain open across midnight. Closed sessions report integer elapsed UTC seconds and REVIEWED status.

`GET /me/attendance` requires one local `month` (YYYY-MM, years 1000–9999), default limit 100/max 200 and an optional opaque cursor. Its half-open month boundaries use the current assigned outlet's IANA timezone; each event/session retains its original outlet ID. Events sort by effective_at/id. Cursors bind employee, current membership, month and limit and pin a state-version high-water mark, so concurrent new punches cannot duplicate a page or extend its event snapshot. Session intervals overlap the relevant event page/month, remain bounded to limit+1, and may repeat by ID across pages; clients deduplicate sessions. An otherwise empty month still includes an overlapping open session. A transfer invalidates prior membership-bound cursors. P06 must extend snapshot invalidation for timeline corrections when that workflow is introduced.

Choose explicit IN or OUT and submit `POST /attendance/challenges` with `X-Device-Id`:

```json
{"outlet_id":"11111111-1111-4111-8111-111111111111","intent":"IN","expected_state_version":0}
```

The result contains challenge_id, 32-byte base64url nonce, 60-second expires_at, server_time, expected_state_version and current state. The database binds employee, approved device, outlet, intent and expected version. A committed terminal outcome consumes the challenge; an unrelated challenge ID/binding cannot consume someone else's challenge.

Build the following body once, retain its exact UTF-8 bytes for uncertain retries, and sign those bytes through the **unchanged** `ATT2-APP` protocol in `reference/api.md` §3:

```json
{"idempotency_key":"55555555-5555-4555-8555-555555555555","device_id":"22222222-2222-4222-8222-222222222222","outlet_id":"11111111-1111-4111-8111-111111111111","challenge_id":"33333333-3333-4333-8333-333333333333","nonce":"AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8","intent":"IN","expected_state_version":0,"qr_token":"ATT2.illustrative-not-valid","captured_at":"2026-11-16T03:30:00Z"}
```

`POST /attendance/punches` requires Authorization Bearer, X-Device-Id and X-Device-Signature. SHA-256 hashes the exact received body bytes; the message is `ATT2-APP`, `POST`, `/api/v1/attendance/punches`, device_id, challenge_id, nonce, idempotency_key and lowercase body hash, joined by LF with no trailing LF. Signature is ECDSA P-256/SHA-256, ASN.1 DER, unpadded base64url; registration stays PEM SPKI. Neither body parsing nor response serialization reconstructs the signed body. Authentication headers/signatures may change between retries; identical body bytes determine receipt identity.

The active punch strictly excludes all GPS/location, photo/image, face/liveness/evidence and client employee-ID fields. This is the coordinated D001/D002 change from the original request schema. `captured_at` is diagnostic; accepted effective_at is server UTC time after locking, never client time.

Success is HTTP 201 with `data: {disposition:"ACCEPTED",event_id,effective_at,state,state_version,projection_version}` and request_id. STATE_CONFLICT (409) includes current_state/current_state_version. A conflict requires a fresh human choice; never infer/toggle intent.

Receipt scope is user/device/APP_PUNCH/idempotency_key. Current authority and device signature are checked **before** receipt replay. Exact bytes replay original HTTP status and the full original JSON response, including its request_id, even after QR/challenge expiry or process loss after commit. The new transport X-Request-Id identifies this attempt. Same key with different bytes yields IDEMPOTENCY_CONFLICT. Receipts and raw bytes persist for the original 90-day replay requirement; no cleanup runs in P03. Bound challenge terminal errors, including state conflicts and expiry, also persist and replay. Structural/auth/signature/unrelated-binding failures create no receipt.

## ATT2 validator and P04 boundary

Validation preserves `ATT2.<outlet_uuid>.<kid>.<interval>.<mac>`: canonical lowercase outlet UUID, key ID, nonnegative decimal interval and first 16 HMAC-SHA256 bytes as canonical unpadded base64url. Signed ASCII prefix includes all first four components. Active per-outlet encrypted keys use the existing server encryption key with AAD `qr:<outlet_uuid>:<kid>` and enforce issued/expiry/revocation times. Only floor(server_seconds/30) or its previous interval passes; future tokens fail QR_FUTURE, older tokens QR_EXPIRED. Format/tampering/key failures use QR_INVALID/QR_SIGNATURE_INVALID.

One shared rotating outlet QR serves multiple employees; validation never consumes or replaces it. P03 has no production token generator or display credential/pairing route. P04 must provision these keys and apply the original maximum-token-window expiry to retiring keys. Test fixture generation is synthetic tooling only.

## Terminal client

P02 continues to provision/rotate/revoke the terminal's show-once per-device 32-byte HMAC credential. All six `/hardware/*` routes require the unchanged `ATT2-HW` signing protocol in `reference/api.md` §4 and `reference/hardware.md`: uppercase method, exact path including `/api/v1`, device ID, designated key ID, decimal upload seconds, fresh 16-byte lowercase-hex nonce and raw-body lowercase SHA-256, joined by LF without a trailing LF. HMAC-SHA256 uses the decoded credential and constant-time verification. Upload time must be within inclusive ±120 seconds. Signature verification precedes durable nonce reservation; nonces remain at least five minutes. GET hashes an empty body and accepts no query/trailing/encoded alternative path. Retry transport with fresh time/nonce/signature while preserving each event.

- `GET /hardware/config`: device/outlet IDs, configuration version, sensor epoch, server time, max batch 50, heartbeat 300 seconds, REVIEW_ALL offline policy, online capture max age 15 seconds and minimum queue target 2,000.
- `GET /hardware/bindings`: current ACTIVE map for this terminal/epoch, with immutable slot/revision/employee identity; bindings_version uses P02 config_version. Never treat slot as global identity. No credentials are returned.
- `POST /hardware/challenges`: event_id, slot, sensor_epoch, binding_revision and intent; returns the same 60-second challenge shape. It maps only current assigned/active employees, binds this event/device/employee/outlet/binding/intent/version and rejects an incorrect transition.
- `POST /hardware/events`: `{events:[...]}`, 1–50 items and <=256 KiB. Each item uses the original HwEvent fields, including UUID, sequence, chosen intent, capture_mode, captured_at, time_quality, last_sync_at, boot_id and monotonic_ms. ONLINE requires challenge_id/expected_state_version; OFFLINE forbids them. UNKNOWN requires captured_at=null; SYNCED/RTC require capture and sync timestamps.
- `GET /hardware/events/{eventId}`: only this terminal's stored immutable ingestion acknowledgment, current append-only review disposition, linked attendance_event_id and review_id.
- `POST /hardware/heartbeat`: firmware_version, queue_depth, sensor_epoch, time_quality, last_sync_at and uptime_seconds. Updates P02 terminal status and returns server_time/config_version; never advances attendance.

Whole-request authentication/structural validation precedes item commits. Observation hashes use RFC8785 canonicalization for this constrained safe-integer/well-formed-Unicode JSON domain, with duplicate object keys rejected. Batch reordering or equivalent JSON serialization preserves the item identity. Database uniqueness is terminal/event_id and terminal/sequence. Exact event duplicates replay their immutable ingestion ack before checking original challenge age/binding. Changed item bytes under the same event identity return unacknowledged IDEMPOTENCY_CONFLICT; another ID using an existing sequence returns unacknowledged SEQUENCE_CONFLICT.

Each item has an independent transaction. ACCEPTED, REQUIRES_REVIEW and terminal REJECTED acknowledgments require durable receipt_id (the immutable hardware record's ID). Item failures return UNACKNOWLEDGED, receipt_id=null and appropriate retryability; previously committed items remain acknowledged. A valid batch with item results returns 200. Retain unacknowledged local records even when retryable=false. Request-wide authentication/structural/size failures create no new observation acknowledgment.

Only a current-binding, unexpired-challenge, matching-version ONLINE event with trusted capture at/before receipt and at most 15 seconds old may transition live attendance. Offline, delayed, unknown time, future capture, invalid clock anchor and out-of-order observations persist in REQUIRES_REVIEW with original capture facts and durable review/outbox entries. Stale ONLINE bindings produce durable STALE_BINDING rejection. Offline stale/missing mappings preserve the historical binding's suggested employee, or null if unmapped, and raise a review cause; they never map to the current slot occupant. A new supersedes_event_id is allowed only for an OFFLINE record with the same immutable capture facts as that terminal's rejected original. P06 must validate linked-observation decisions when implementing reconciliation.

## Atomicity and verification

Attendance acceptance uses `SELECT ... FOR UPDATE` on the P02 employee state row, explicit expected version and alternating transitions. The transaction commits challenge consumption, receipt, immutable event, session projection, state/projection versions, audit and durable outbox together. A shared transaction-level lock on P02's existing administration key excludes concurrent configuration writes while independent punches continue to compete on the employee row. Terminal transactions additionally lock their terminal row, serializing same-terminal event/sequence races. These are PostgreSQL locks/constraints, not process maps. The exact 168-hour detail-retention decision remains unchanged; actual archive/deletion is P07.

`scripts/p03-client-example.ts` contains executable Node examples for both external teams. `docs/contracts/p03-signing-fixtures.json` has exact UTF-8/hex/hash/message/signature/key and ATT2 vectors. They are prominently synthetic, contain public unsafe test credentials and static expired times, and are never production credentials. Regenerate deliberately with `npx tsx scripts/p03-fixtures.ts`; ECDSA signatures may vary but verification must pass. These examples and real PostgreSQL tests establish local backend behavior, not physical Android or ESP32/R307 interoperability. Hosted Supabase/Vercel remain unverified.
