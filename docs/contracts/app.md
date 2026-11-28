# Markora Flutter handoff — contract 0.8.0

Flutter remains friend-owned. OpenAPI and [api.md](api.md) are authoritative. All calls use HTTPS `/api/v1`, with no client database or QR/HMAC secrets. Real phone interoperability is **UNVERIFIED**.

NATIVE login body is `{login,password,channel:"NATIVE",device_id?}`. Bootstrap permits own device registration and state/history; writes require FULL with an ACTIVE approved session device. Register `POST /me/devices` with `{id,public_key_pem,label}`: a fresh UUID and PEM SPKI EC prime256v1 public key, generated with the private P-256 key retained only in OS secure storage. Registration is pending; admin approval/replacement may revoke old devices/sessions. Read approval status and sign in with device_id to obtain FULL. NATIVE refresh/logout take `{channel:"NATIVE",refresh_token}`. Keep refresh tokens and signing key in OS secure storage; JWTs have 900-second validity. Serialize refresh rotation; uncertain rotation/reuse requires login.

Read `GET /me/state`, let the human choose IN/OUT, then POST `/attendance/challenges` with Authorization:`Bearer <access>` and X-Device-Id:`<approved UUID>`, Content-Type:`application/json`. Body is exactly `{outlet_id,intent,expected_state_version}`. Success `{data:{challenge_id,nonce,expires_at,server_time,expected_state_version,state},request_id}` expires in 60 seconds. Scan a fresh shared outlet ATT2 QR, then form this body once:

```json
{"idempotency_key":"55555555-5555-4555-8555-555555555555","device_id":"22222222-2222-4222-8222-222222222222","outlet_id":"11111111-1111-4111-8111-111111111111","challenge_id":"33333333-3333-4333-8333-333333333333","nonce":"AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8","intent":"IN","expected_state_version":0,"qr_token":"ATT2.illustrative-not-valid","captured_at":"2026-11-16T03:30:00Z"}
```

The example is synthetic and unusable; [test-vectors.json](test-vectors.json) supplies valid cryptographic fixture bytes with expired timestamps and public unsafe keys. Exact required keys are those shown. There are no location/GPS/photo/evidence/employee_id fields; extra fields fail. Preserve exact UTF-8 body bytes in an uncertain request queue. Compute lowercase hex SHA256(bytes). Build the following UTF-8 message with LF, no trailing LF:

```text
ATT2-APP
POST
/api/v1/attendance/punches
<device_id>
<challenge_id>
<nonce>
<idempotency_key>
<lowercase SHA256 of exact UTF-8 body bytes>
```

Sign using ECDSA P-256/SHA256; ASN.1 DER positive/minimally encoded r/s, then canonical unpadded base64url. Libraries producing 64-byte P1363 signatures must convert to DER. POST `/attendance/punches` with Authorization Bearer, X-Device-Id, X-Device-Signature and Content-Type application/json, transmitting those same bytes. Do not serialize the object again after signing or normalize line endings. Native calls do not use browser refresh cookies/CSRF.

HTTP 201 success is `{data:{disposition:"ACCEPTED",event_id,effective_at,state,state_version,projection_version},request_id}`. effective_at is server UTC. Exact replay retains original response/status/request_id; transport X-Request-Id is new. Authentication and signature are always rechecked before replay. Reuse exact body/key on transport uncertainty, with refreshed Authorization if appropriate. A changed body under the same key returns 409 IDEMPOTENCY_CONFLICT. A known state conflict requires a new state read, fresh human intent and new challenge/key, never an automatic IN/OUT toggle.

Errors use `{error:{code,message,retryable,details},request_id}`. 400 VALIDATION_ERROR/SIGNATURE_FORMAT_INVALID/QR_INVALID/QR_FUTURE; 401 AUTH_REQUIRED/SIGNATURE_INVALID/QR_SIGNATURE_INVALID; 403 device/session/outlet denial; 409 STATE_CONFLICT (current_state/current_state_version) or idempotency/challenge binding conflict; 410 QR_EXPIRED/CHALLENGE_EXPIRED; 429 throttling and retryable503 dependency errors. Bound terminal outcomes can replay after expiry; unrelated/malformed/signature errors have no receipt. Receipt horizon remains90 days. Device revocation may prevent any replay.

No Flutter implementation is added. Compare the friend's real signing output to active fixture body_hex/message_hex/DER and run deployed HTTPS challenge/punch/replay/error tests before claiming interoperability.
