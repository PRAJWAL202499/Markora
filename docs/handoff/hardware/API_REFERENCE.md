# ESP32/R307 API reference

**Markora 0.8.0.** All paths below are relative to **/api/v1**. The scoped OpenAPI contains the original published operations and all referenced schemas for six signed terminal operations, two public probes and eleven operator operations. [Scoped OpenAPI 3.1.0](../shared/openapi-hardware.json)

## Common transport

Use verified HTTPS. Every **/hardware/** route needs all five headers below. Sign the **exact path including /api/v1**, HTTP method and raw body hash. Every transport attempt gets a fresh timestamp/nonce. Signed GETs send zero bytes and no query. POSTs send uncompressed UTF-8 JSON and **Content-Type: application/json**.

| Header | Exact representation |
| --- | --- |
| X-HW-Device-Id | Lowercase UUID of this terminal. |
| X-HW-Key-Id | [a-z0-9_-]{1,64}. |
| X-HW-Timestamp | Canonical nonnegative Unix seconds, 0 or nonzero leading digit followed by up to 12 more digits. Within inclusive ±120 seconds. |
| X-HW-Nonce | Fresh random 16 bytes encoded as 32 lowercase hex characters. |
| X-HW-Signature | 32-byte HMAC-SHA256 encoded as 43 unpadded base64url chars. |

[Exact signing and raw bytes](HMAC_AND_NONCE.md)

Success returns **{data,request_id}** except for a 204 with no body. Errors return **{error:{code,message,retryable,details},request_id}**. X-Request-Id identifies the current HTTP attempt. Use lowercase UUIDs, UTC ISO timestamps ending Z and safe integers 0–9,007,199,254,740,991 in the listed fields. Unlisted inputs are invalid. In tables, **?** indicates optional and **or null** indicates required nullable data.

## Public and signed terminal routes

| Method and path | Request | Success data | Domain behavior and errors |
| --- | --- | --- | --- |
| **GET /health/live** | Public, empty body/query. | 200 **{status:"OK"}**. | Basic process health. |
| **GET /health/ready** | Public, empty body/query. | 200 **{status:"OK"}**. | 503 **DEPENDENCY_UNAVAILABLE** when DB readiness fails. |
| **GET /hardware/config** | Signed empty GET. | 200 **TerminalConfig**. | Indicates active configuration and server clock, current epoch and supported queue policy. |
| **GET /hardware/bindings** | Signed empty GET. | 200 **{sensor_epoch,bindings_version,items:Binding[]}**. | Active bindings for the current epoch, sorted by slot. |
| **POST /hardware/challenges** | Signed **{event_id,slot,sensor_epoch,binding_revision,intent}**. | 200 **Challenge**. | 409 **STALE_BINDING**, **STATE_CONFLICT**, **EVENT_ALREADY_RECORDED**. Event already recorded can include original **details.ingestion**. Membership can return 403 **OUTLET_FORBIDDEN** or **ACCOUNT_DISABLED**. |
| **POST /hardware/events** | Signed **{events:HardwareEvent[]}**, 1–50, total maximum 256 KiB. | 200 **{acks:Ack[],server_time}** with independent item results. | Request-wide validation/auth/size errors have no new acks. See dispositions below. |
| **GET /hardware/events/{eventId}** | Signed empty GET, canonical terminal-issued event UUID in path. | 200 **{event_id,sequence,ingestion:Ack,current_disposition,attendance_event_id,review_id}**. | 404 **RESOURCE_NOT_FOUND** when absent or outside this terminal. current_disposition enum ACCEPTED/REQUIRES_REVIEW/REJECTED/VOIDED. The last two IDs are UUID or null. |
| **POST /hardware/heartbeat** | Signed **{firmware_version,queue_depth,sensor_epoch,time_quality,last_sync_at,uptime_seconds}**. firmware_version string max 80 chars. Time quality SYNCED/RTC/UNKNOWN, last_sync_at UTC or null. Queue/epoch/uptime safe integers. | 200 **{server_time,config_version}**. | 409 **STALE_BINDING** for epoch mismatch. Updates liveness and diagnostics. |

**TerminalConfig** data has required **device_id**, **outlet_id** (UUIDs), **config_version**, **sensor_epoch**, **server_time**, **max_batch_size** (50), **heartbeat_seconds** (300), **online_capture_max_age_seconds** (15), **minimum_queue_capacity** (2000), **offline_policy** (REVIEW_ALL). Time is UTC and numerical values use safe integers. **Binding** has **id**, **device_id**, **employee_id** (UUIDs), **slot**, **sensor_epoch**, **revision** (safe integers), **active** (boolean), **valid_from** (UTC), **valid_until** (UTC or null). **Challenge** has **challenge_id**, **nonce** (43-character token), **expires_at**, **server_time**, **expected_state_version**, **state** (IN/OUT). Its 60-second proof uses the challenge ID and expected version in the item. Its nonce is separate from the transport nonce and is not an item field.

### Event and acknowledgment models

| HardwareEvent fields | Rules |
| --- | --- |
| **event_id**, **boot_id** | UUIDs. Event ID identifies one observation across retries. Boot ID identifies the boot in which it was captured. |
| **sequence**, **slot**, **sensor_epoch**, **binding_revision**, **monotonic_ms** | Nonnegative safe integers. Preserve sequence and original binding across retries and reboot. |
| **intent**, **capture_mode**, **time_quality** | IN/OUT, ONLINE/OFFLINE, and SYNCED/RTC/UNKNOWN, respectively. |
| **captured_at**, **last_sync_at** | Both required. UTC times for SYNCED/RTC. For UNKNOWN, captured_at must be null and last_sync_at is UTC or null. |
| **challenge_id**, **expected_state_version** | UUID and safe integer. Required on ONLINE, forbidden on OFFLINE. |
| **supersedes_event_id?** | UUID. Its allowed business use is a distinct OFFLINE item linked to this terminal's retained, durably rejected copy of the same capture. |

**Ack** has required **event_id**, **sequence**, **acknowledged** (boolean), **disposition**, **receipt_id** (UUID or null), **code** (string), **retryable** (boolean), **state** (IN/OUT or null), **state_version** (safe integer or null).

| Ack disposition | Representative codes and outcome |
| --- | --- |
| **ACCEPTED** | **ACCEPTED**, durable receipt, state/version reflect the transition at ingestion. |
| **REQUIRES_REVIEW** | **OFFLINE_REVIEW_REQUIRED**, **STALE_BINDING_REVIEW_REQUIRED**, **CAPTURE_REVIEW_REQUIRED**, or **OUT_OF_ORDER_REVIEW_REQUIRED**. Durable receipt with no live state change for this observation. |
| **REJECTED** | **STALE_BINDING**, **STATE_CONFLICT**, **CHALLENGE_FORBIDDEN**, **CHALLENGE_USED**, **CHALLENGE_EXPIRED**, **OUTLET_FORBIDDEN**, **ACCOUNT_DISABLED**, or **SUPERSESSION_CONFLICT** according to the failed rule. Durable receipt. |
| **UNACKNOWLEDGED** | **IDEMPOTENCY_CONFLICT**, **SEQUENCE_CONFLICT**, **DEPENDENCY_UNAVAILABLE**, or another item failure. No receipt. Keep the item and inspect retryable/code. |

### Request-wide failures

**400 VALIDATION_ERROR** covers structural invalidity, signed path/body misuse, invalid query and duplicate keys in observations. **400 SIGNATURE_FORMAT_INVALID** covers invalid signature text/length/encoding. **401 AUTH_REQUIRED** covers missing or malformed terminal identity headers and unavailable keys. **401 SIGNATURE_INVALID** means the MAC does not verify. **401 HW_TIMESTAMP_INVALID** means upload time is outside tolerance. **401 HW_NONCE_REPLAY** requires fresh transport proof. **403 TERMINAL_REVOKED** covers unavailable terminal or inactive outlet. Other common errors include **403 ORIGIN_FORBIDDEN** for a disallowed supplied Origin, **404 RESOURCE_NOT_FOUND**, **409 DATA_CONFLICT**, **413 PAYLOAD_TOO_LARGE**, **415 UNSUPPORTED_MEDIA_TYPE**, **429 RATE_LIMITED**, **500 INTERNAL_ERROR**, **503 DEPENDENCY_UNAVAILABLE**. OpenAPI lists potential HTTP response statuses. A hardware batch's durable rejection or review uses its own item context even with HTTP 200. [Common HTTP/errors](../shared/HTTP_AND_RETRY.md) · [Queue and recovery](OFFLINE_AND_BATCH_SYNC.md)

## Operator-only routes

FULL BROWSER MFA administrators use the management UI, with Bearer access and approved **Origin** and **X-CSRF-Token** on writes. **Super** means super administrator. **Scoped** means an authorized outlet admin or super administrator. Firmware needs no operator access. A **reason** is trimmed text of 10–1,000 characters. Pages take optional **limit** (1–200, default 100) and opaque **cursor**, and return **{items,next_cursor}** with next_cursor string or null. Slot path is a canonical decimal safe integer within actual sensor capabilities.

| Method and path | Role and request | Success data | Important errors |
| --- | --- | --- | --- |
| **GET /super/hardware** | Super, page query. | 200 page of **Terminal**. | 400 **INVALID_CURSOR**. |
| **POST /super/hardware** | Super, **{id,outlet_id,label}**, label 1–80 trimmed chars. | 201 **{device:Terminal,secret_base64url}** shown once. | 409 **OUTLET_DISABLED** or **DATA_CONFLICT**. |
| **GET /admin/hardware** | Scoped, page query. | 200 page of **Terminal**. | 400 **INVALID_CURSOR**. |
| **GET /admin/hardware/{hwDeviceId}** | Scoped, empty query/body. | 200 **Terminal**. | 404 unavailable/outside scope. |
| **GET /super/hardware/{hwDeviceId}/keys** | Super, page query. | 200 page of **KeyMeta**. | 400 **INVALID_CURSOR**, 404 unavailable. |
| **POST /super/hardware/{hwDeviceId}/rotate-key** | Super, **{reason}**. | 200 **{device_id,key_id,secret_base64url,old_key_expires_at}**. | 409 **TERMINAL_REVOKED**, 404 unavailable. |
| **POST /super/hardware/{hwDeviceId}/revoke** | Super, **{reason}**. | 200 revoked **Terminal**. | 404 unavailable. |
| **POST /super/hardware/{hwDeviceId}/sensor-reset** | Super, **{expected_sensor_epoch,confirm_physical_reset:true,reason}**. | 200 **Terminal** with new epoch, ended former bindings. | 409 **SENSOR_EPOCH_CONFLICT**, 404 unavailable. |
| **GET /admin/hardware/{hwDeviceId}/bindings** | Scoped, page query. | 200 page of **Binding**, including historical status. | 400 **INVALID_CURSOR**, 404 unavailable/outside scope. |
| **PUT /admin/hardware/{hwDeviceId}/bindings/{slot}** | Scoped, **{employee_id,sensor_epoch,reason}**. | 200 **Binding** with new revision. | 409 **BINDING_CONFLICT**, 404 unavailable/outside scope. |
| **DELETE /admin/hardware/{hwDeviceId}/bindings/{slot}** | Scoped, JSON **{expected_revision,reason}**. | 204 empty, binding ended. | 409 **STALE_BINDING**, 404 unavailable/outside scope. |

**Terminal** fields are **id**, **outlet_id** (UUIDs), **label** (string), **status** ACTIVE/REVOKED, **key_id** (string), **sensor_epoch**, **config_version**, **queue_depth** (safe integers), **last_seen**, **revoked_at** (UTC or null), **firmware_version** (string or null). **KeyMeta** includes **key_id**, **issued_at** (UTC), **expires_at**, **revoked_at** (UTC or null). Only a successful issuance or rotation returns private credential material to the admin. Keep it in the protected provisioning procedure. Admin auth failures include **AUTH_REQUIRED**, **MFA_REQUIRED**, **PERMISSION_DENIED**, **ORIGIN_FORBIDDEN**, and **CSRF_INVALID**.

[Scoped schemas](../shared/openapi-hardware.json) · [Full synthetic event journey](examples/synthetic-journey.json)
