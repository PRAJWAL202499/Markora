# Markora ESP32/R307 backend handoff — contract 0.8.0

Firmware is friend-owned; physical capture, TLS, persistence, power loss and R307 reset remain **UNVERIFIED**. This consolidates the unchanged P03 wire protocol; no firmware feature change or implementation is added. OpenAPI/[api.md](api.md) define HTTPS `/api/v1/hardware/*` paths. Provisioned 32-byte HMAC secret is terminal-only and shown once; decoded from base64url. Keys rotate with 24-hour overlap. Never provision fixture keys.

Each transport request requires X-HW-Device-Id (canonical lowercase UUID), X-HW-Key-Id (`[a-z0-9_-]{1,64}`), X-HW-Timestamp (canonical nonnegative Unix upload seconds), X-HW-Nonce (fresh random 16 bytes,32 lowercase hex characters) and X-HW-Signature (32-byte HMAC-SHA256, canonical unpadded base64url). Sign UTF-8 LF-joined bytes, no trailing LF:

```text
ATT2-HW
<UPPERCASE method>
<exact path including /api/v1>
<device UUID>
<key ID>
<decimal upload seconds>
<lowercase hex nonce>
<lowercase SHA256 of exact raw body bytes>
```

GET uses an empty body (not `{}`), no query, alternate escaping or trailing slash. Upload timestamp must be within inclusive±120 seconds of server time. Signature verification precedes durable nonce reservation; nonce survives at least 5 minutes. Transport retries need a fresh timestamp/nonce/signature, while retaining the same immutable event item. Invalid auth/time/replay fails request-wide; no new event ack is created.

`GET /config` supplies terminal/outlet IDs, sensor_epoch, config_version, server_time, max_batch_size50, heartbeat_seconds300, online_capture_max_age_seconds15, minimum_queue_capacity2000 and offline_policy REVIEW_ALL. `GET /bindings` supplies sensor_epoch, bindings_version and items with slot/revision/employee identity. Identity is terminal+sensor_epoch+slot+binding_revision, never a global slot. Reset increments epoch only after actual physical reset confirmation; old queued facts must retain their old epoch/revision.

ONLINE: POST `/challenges` body `{event_id,slot,sensor_epoch,binding_revision,intent}` binds event/device/employee/outlet/binding/intent/version for 60 seconds. The response includes challenge_id, nonce, expires_at, server_time, expected_state_version and state. Hardware event items use challenge_id and expected_state_version, not the challenge nonce. Capture must be trustworthy, no future time, current binding, expected state and at most15 seconds old to transition live state. Delay, unknown time, clock-anchor failure or order uncertainty enters review.

POST `/events` body `{events:[...]}`,1–50 items, at most256KiB. Every item requires event_id, sequence, slot, sensor_epoch, binding_revision, intent, boot_id, monotonic_ms, capture_mode, captured_at, time_quality and last_sync_at. ONLINE also requires challenge_id/expected_state_version. OFFLINE forbids both. UNKNOWN requires captured_at:null and nullable last_sync_at; SYNCED/RTC require both UTC timestamps. Optional supersedes_event_id links only an OFFLINE replacement of this terminal's rejected original with identical capture facts. All integers are nonnegative safe integers. No employee ID from a client overrides the historical binding.

```json
{"events":[{"event_id":"55555555-5555-4555-8555-555555555555","sequence":1,"slot":2,"sensor_epoch":1,"binding_revision":1,"intent":"IN","boot_id":"33333333-3333-4333-8333-333333333333","monotonic_ms":5000,"capture_mode":"OFFLINE","captured_at":null,"time_quality":"UNKNOWN","last_sync_at":null}]}
```

Example is synthetic. Store it durably before transmission. Item identity uses constrained RFC8785 JSON (UTF-16 sorted keys, ECMAScript safe integer/string serialization, valid Unicode, no duplicate keys); request HMAC still hashes raw batch bytes. Reordering/reformatting a batch preserves identical canonical items. Uniqueness is terminal/event_id and terminal/sequence. Changed item under the same ID conflicts; another ID with an old sequence conflicts. No stale queued slot is mapped to a replacement employee.

HTTP 200 `{data:{acks:[...],server_time},request_id}` has an ack per item: `{event_id,sequence,acknowledged,disposition,receipt_id,code,retryable,state,state_version}`. ACCEPTED/REQUIRES_REVIEW/REJECTED are acknowledged only after independent durable item commits and have receipt_id. UNACKNOWLEDGED has null receipt_id: retain locally, including retryable:false, and resolve explicitly. Earlier committed items survive a later item failure. Exact duplicates replay immutable ingestion ack before age/binding checks. Request-wide schema/auth/size errors supply no new acknowledgments. GET `/events/{eventId}` returns original ingestion ack plus current disposition/attendance_event_id/review_id; review changes never mutate ingestion ack.

OFFLINE always enters durable review; stale/unmapped offline observations retain historical suggested identity or null. Stale ONLINE binding produces durable STALE_BINDING rejection. Never automatically change current attendance from offline observations. POST `/heartbeat` takes `{firmware_version,queue_depth,sensor_epoch,time_quality,last_sync_at,uptime_seconds}`, returning server_time/config_version without an attendance transition. [test-vectors.json](test-vectors.json) and independent OpenSSL verification cover byte compatibility; actual ESP32/R307 operation still needs the friends' physical tests.
