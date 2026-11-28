# Flutter API reference

**Markora 0.8.0.** Add **/api/v1** before every path below. The scoped OpenAPI includes the exact operation attributes, parameters, named request/response schemas, constraints, and generic error envelopes for **21 employee/public operations** and **six operator touchpoints**. It preserves the BROWSER alternative in shared auth schemas. Your Flutter app uses **NATIVE**. [Scoped OpenAPI 3.1.0](../shared/openapi-flutter.json)

## Request and response conventions

- For JSON writes use **Content-Type: application/json** and exact UTF-8. The native Bearer is **Authorization: Bearer <access token>**. It is required for protected reads, device methods and signed attendance. NATIVE refresh/logout use a refresh credential in the body. Native calls do not need browser cookies or CSRF. For public calls use no credentials other than any explicitly documented issued-link token.
- Success fields below are under **data**, plus top-level **request_id**. HTTP 204 has no body. In fields below **?** means optional and **or null** marks required nullable values. UUID means lowercase UUID. Times use UTC ISO with Z. Use the exact field names and enums. Unlisted query or JSON fields can fail. GET takes no body.
- For paged routes pass optional query **limit** (integer 1–200, default 100) and **cursor** (nonempty string up to 2,000). The result page has **items** and **next_cursor** (string or null). Treat the cursor as opaque and reuse compatible query context. Paged month history also needs **month** in YYYY-MM with valid month and nonzero four-digit year.
- Standard server codes are **400 VALIDATION_ERROR**, **403 ORIGIN_FORBIDDEN** if an unapproved Origin is sent, **404 RESOURCE_NOT_FOUND**, **409 DATA_CONFLICT** for supported SQL conflicts, **413 PAYLOAD_TOO_LARGE**, **415 UNSUPPORTED_MEDIA_TYPE**, **429 RATE_LIMITED**, **500 INTERNAL_ERROR** and **503 DEPENDENCY_UNAVAILABLE**. Protected routes can receive **401 AUTH_REQUIRED**. Live employee account/session checks can return **403 ACCOUNT_DISABLED**, **OUTLET_FORBIDDEN**, **DEVICE_NOT_APPROVED**, or **PERMISSION_DENIED** where authority fails. The operation's responses in OpenAPI list transport-level HTTP possibilities. The tables below identify domain-specific codes and outcomes. [Common envelopes and retry](../shared/HTTP_AND_RETRY.md)

## Public and native session routes

| Method and path | Authorization and request | Success data | Important errors |
| --- | --- | --- | --- |
| **GET /health/live** | Public. No body/query. | 200 **{status:"OK"}**. | 400 validation on extra input, 403 rejected Origin. |
| **GET /health/ready** | Public. No body/query. | 200 **{status:"OK"}**. | 503 **DEPENDENCY_UNAVAILABLE** when database readiness fails. |
| **POST /auth/activate** | Issued access-link token, no Bearer. **{token,password}**. | 200 **{status:"PASSWORD_SET"}**. | 401 **ACTIVATION_INVALID**, 400 malformed input, 429 throttle. |
| **POST /auth/password-reset** | Issued reset-link token. **{token,password}**. | 200 **{status:"PASSWORD_SET"}**. | 401 **ACTIVATION_INVALID**, 400 invalid fields, 429 throttle. |
| **POST /auth/login** | Public. **{login,password,channel:"NATIVE",device_id?}**. | 200 **NativeSession**. | 401 **AUTH_FAILED** for invalid login or supplied device, 429 throttle. |
| **POST /auth/refresh** | Current refresh token in **{channel:"NATIVE",refresh_token}**. | 200 **NativeSession** with rotated refresh token. | 401 **AUTH_REQUIRED** for unavailable/reused refresh or session, 429 throttle. |
| **POST /auth/logout** | **{channel:"NATIVE",refresh_token}**. | 204 empty, family revoked. | 401 **AUTH_REQUIRED** or 429 throttle. |

**NativeSession** has **access_token** (string), **refresh_token** (43 unpadded base64url characters), **expires_in:900**, **scope** (BOOTSTRAP or FULL), **user** (User). **User** has **id**, **name** (string), **login** (string), **role** (EMPLOYEE for native login), **outlet_id** (UUID or null in the shared type), **active**, **mfa_enrolled**, **password_set** (booleans). Activation/reset token follows the same 43-character format. Setup password 12–128 characters, login password 1–128, login name 3–120 from ASCII letters, digits and @ . _ + -. Password setup and sign-in are separate calls.

## Own account and devices

These calls use a live Bearer and permit BOOTSTRAP. Device routes require the NATIVE employee's owned devices. A **reason** is trimmed text of 10–1,000 characters. Path IDs are UUIDs.

| Method and path | Request | Success data | Important errors |
| --- | --- | --- | --- |
| **GET /me** | Empty body/query. | 200 **User**. | Live authority. |
| **GET /me/memberships** | Page query. | 200 page of **Membership**. | 400 **INVALID_CURSOR**. |
| **GET /me/sessions** | Page query. | 200 page of **Session**. | 400 **INVALID_CURSOR**. |
| **POST /me/sessions/{sessionId}/revoke** | **{reason}**. | 200 **{status:"SESSION_REVOKED"}**. | 404 if the session is unavailable to this user. |
| **GET /me/devices** | Page query. | 200 page of **Device**. | 400 **INVALID_CURSOR**. |
| **POST /me/devices** | **{id,public_key_pem,label}**. ID belongs to this new key. PEM SPKI P-256 public key max 2,000 chars by schema, label trimmed 1–80 chars. | 201 **Device**. Initial registration PENDING. Same owned ID/key returns existing Device. | 400 **VALIDATION_ERROR** for invalid PEM/key, 404 foreign device, 409 **DEVICE_KEY_CONFLICT** or **DEVICE_PENDING**. |
| **GET /me/devices/{deviceId}** | Empty query/body. | 200 **Device**. | 404 unavailable or foreign. |
| **POST /me/device-change-requests** | **{pending_device_id,reason}**. Server locates the current active phone. | 201 **{request_id,status:"PENDING"}** under data. The inner ID identifies the replacement request. | 404 unavailable or foreign, 409 **DEVICE_REPLACEMENT_CONFLICT**. |
| **POST /me/devices/{deviceId}/replacement** | Pending device in the path. **{previous_device_id,reason}**. | 200 updated **Device** with replacement metadata. | 404 unavailable or foreign, 409 **DEVICE_REPLACEMENT_CONFLICT**. |
| **POST /me/devices/{deviceId}/revoke** | **{reason}**. | 200 **Device**, revoked, with its sessions ended. | 404 unavailable or foreign. |

### Device models

| Model | Required fields and types |
| --- | --- |
| **Membership** | **id**, **user_id**, **outlet_id** (UUIDs), **enabled** (boolean), **valid_from** (UTC), **valid_until** (UTC or null). |
| **Session** | **id** (UUID), **channel** BROWSER/NATIVE as shared enum, **device_id** (UUID or null), **scope** BOOTSTRAP/FULL, **created_at**, **expires_at** (UTC), **revoked_at** (UTC or null), **current** (boolean). |
| **Device** | **id**, **user_id** (UUIDs), **label**, **status** PENDING/ACTIVE/REJECTED/REVOKED, **created_at** (UTC), **replacement_of**, **replacement_request_id**, **approved_by** (UUID or null), **replacement_requested_at**, **revoked_at** (UTC or null). |

## Attendance routes

| Method and path | Authorization, headers and request | Success data | Important errors |
| --- | --- | --- | --- |
| **GET /me/state** | NATIVE Bearer, BOOTSTRAP permitted. Empty body/query. | 200 **State**. | Live account and membership authority. |
| **GET /me/attendance** | NATIVE Bearer, BOOTSTRAP permitted. Query **month**, plus page query. No body. | 200 **{month,timezone,projection_version,items:Event[],sessions:AttendanceSession[],next_cursor}**. | 400 **VALIDATION_ERROR** for month/input, **INVALID_CURSOR** if context changed. |
| **POST /attendance/challenges** | FULL NATIVE Bearer for active approved device, **X-Device-Id**. JSON **{outlet_id,intent,expected_state_version}**. | 200 **Challenge**. | 403 device or outlet authority, 409 **STATE_CONFLICT**, 429 throttle. |
| **POST /attendance/punches** | Same Bearer and **X-Device-Id**, plus **X-Device-Signature**. Exact signed path and body. JSON **{outlet_id,intent,expected_state_version,idempotency_key,device_id,challenge_id,nonce,qr_token,captured_at}**. | 201 **{disposition:"ACCEPTED",event_id,effective_at,state,state_version,projection_version}**, or original stored status/body when replaying. | 400 **SIGNATURE_FORMAT_INVALID**, **QR_INVALID**, **QR_FUTURE**. 401 **SIGNATURE_INVALID**, **QR_SIGNATURE_INVALID**. 403 **DEVICE_NOT_APPROVED**, **CHALLENGE_FORBIDDEN**, **OUTLET_FORBIDDEN**. 409 **STATE_CONFLICT**, **CHALLENGE_USED**, **IDEMPOTENCY_CONFLICT**. 410 **QR_EXPIRED**, **CHALLENGE_EXPIRED**. |

Intent/state are **IN** or **OUT**. Expected/state/projection versions are nonnegative safe integers. device_id must match the header and live session. `qr_token` is a nonempty text field of at most 300 chars and the backend checks actual ATT2 format and validity. idempotency_key, device_id, outlet_id and challenge_id are UUIDs. nonce is the challenge's 43-character token. captured_at is a required UTC time. Error responses can preserve an original receipt. [Signing format](SIGNING_AND_TEST_VECTORS.md) · [Recovery rules](ERROR_HANDLING.md)

| Model | Required fields and types |
| --- | --- |
| **State** | **employee_id**, **state**, **state_version**, **projection_version**, **open_session** (AttendanceSession or null), **last_event** (Event or null), **review_count** (safe integer), **outlet** (Outlet), **server_time** (UTC). |
| **Outlet** | **id**, **code**, **name**, **timezone** (IANA name), **active** (boolean), **policy_version** (safe integer). |
| **Challenge** | **challenge_id** (UUID), **nonce** (43-char token), **expires_at**, **server_time** (UTC), **expected_state_version**, **state**. |
| **Event** | **id**, **employee_id**, **outlet_id** (UUIDs), **intent**, **source** APP/HW/ADMIN, **effective_at**, **captured_at** (UTC or null), **received_at** (UTC), **disposition** ACCEPTED/REQUIRES_REVIEW/REJECTED/VOIDED. |
| **AttendanceSession** | **id**, **outlet_id** (UUIDs), **starts_at** (UTC), **ends_at** (UTC or null), **duration_seconds** (safe integer or null), **review_status** REVIEWED/INCOMPLETE/FLAGGED. |

## Operator touchpoints

The owner or authorized outlet admin uses these through the dashboard, with FULL BROWSER MFA and outlet scope. They use Bearer credentials. Writes require an approved Origin and **X-CSRF-Token**. The APK never needs these admin privileges.

| Method and path | Input | Success data | Important errors |
| --- | --- | --- | --- |
| **POST /admin/employees** | **{id,name,login,outlet_id}**. Name trimmed 1–100 chars. | 201 **User**. | 409 **OUTLET_DISABLED** or **DATA_CONFLICT**. |
| **POST /admin/employees/{employeeId}/activation** | **{reason}**. | 201 **{activation_token,expires_at,purpose}** with purpose ACTIVATION or RESET. Deliver privately. | 404 unavailable, 409 **ACCOUNT_DISABLED** where applicable. |
| **GET /admin/employees/{employeeId}/devices** | Page query. | 200 page of **Device**. | 400 **INVALID_CURSOR**, 404 unavailable. |
| **POST /admin/devices/{deviceId}/approve** | **{reason,revoke_previous}** where revoke_previous is boolean. | 200 updated **Device**. | 409 **ACCOUNT_DISABLED**, **DEVICE_STATUS_CONFLICT**, **DEVICE_REPLACEMENT_REQUIRED**. |
| **POST /admin/devices/{deviceId}/reject** | **{reason}**. | 200 updated **Device**. | 409 **DEVICE_STATUS_CONFLICT**, 404 unavailable. |
| **POST /admin/devices/{deviceId}/revoke** | **{reason}**. | 200 updated **Device**. | 404 unavailable or outside scope. |

[Scoped schemas](../shared/openapi-flutter.json) · [Full synthetic journey](examples/synthetic-journey.json)
