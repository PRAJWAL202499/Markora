# A3 technical contract for joint approval

**Status: Approved by both owners.** The client owner reproduced the vector digest, verified the signature and rejected a changed work date. The [attendance windows](API_CONTRACT.md#approved-attendance-rules) include the shift-end cap. A3 uses the existing Express API, PostgreSQL database, auth and request receipts.

## Endpoints

All routes inherit `/api/v1` and the existing response envelope. Employee routes require an active employee mobile Bearer session and a completed first password change. Both admins can manage devices and kiosks within their scope. The kiosk scope comes from the authenticated organization and, for outlet admins, the assigned outlet. Settings require a super-admin session.

| Route | Input | Success data or effect |
|---|---|---|
| `GET /settings` | — | Settings shape in the API contract, including nullable export day and time |
| `PATCH /settings` | `qrIntervalSeconds` and/or `lateAllowanceMinutes` | Updated settings. A3 accepts an integer QR interval from 5 through 30 (default 30) and the same nonnegative integer allowance as onboarding. |
| `POST /devices/enroll` | `publicKey`, `deviceLabel` | `{deviceId,status}`. A new key starts `PENDING`. Repeating the same key returns its current status. |
| `GET /devices/me` | Optional `deviceId` | `{deviceId,status}` for the employee's key, or the newest enrollment if omitted. Both values are null if there is no enrollment. |
| `GET /devices` | `outletId`, `status`, `page`, `pageSize` optional | Paginated device summaries. Scope is derived from the admin session. |
| `POST /devices/:id/approve` | Empty | Device summary. In one transaction approve the pending key and revoke the previous approved key. |
| `POST /devices/:id/revoke` | `reason` | Device summary. Revoke a pending or approved key. A revoked key stays revoked and a replacement uses a new key pair. |
| `POST /kiosks` | `name`, `outletId` required for super admins and optional for outlet admins | `{kioskId,pairingCode,expiresAt}`. The code is returned once. |
| `GET /kiosks` | `outletId` optional | Array of `{kioskId,outletId,name,active,paired}`. |
| `POST /kiosks/:id/revoke` | Empty | `{ok:true}`. Disable the kiosk, pairing code, session and outstanding QR tokens. |
| `POST /kiosks/pair` | `pairingCode` | `{outletName}` and restricted kiosk session cookie. |
| `GET /kiosks/qr` | Kiosk cookie | `{qrToken,expiresAt,serverTime,refreshIntervalSeconds,outletName}`. |
| `GET /attendance/me/today` | — | Existing today fields, plus `actionWorkDates` mapping each allowed `IN` or `OUT` to its work date. Use the OUT record as the primary summary when checkout is available. |
| `POST /attendance/punch` | `action`, `workDate`, `qrToken`, `deviceId`, `requestId`, `issuedAt`, `signature` | Existing attendance record shape. The server validates the signed `workDate` against the applicable scan target. |
| `GET /attendance/me/history` | `from`, `to`, `page`, `pageSize` optional | Paginated stored attendance records for the employee, latest work date first. |

Device summary fields are `deviceId`, `employeeId`, `outletId`, `deviceLabel`, `status`, `createdAt`, `approvedAt` and `revokedAt`. The A2 employee summary's `deviceStatus` reports `APPROVED` if there is a usable key, otherwise `PENDING` if there is a pending enrollment or no enrollments, and `REVOKED` if all keys are revoked. Tenant and outlet come from the authenticated session and scoped records. Cross-tenant and out-of-scope admin resource lookups return 404. Use 403 for unapproved devices, invalid device signatures and QR codes from another outlet in the same tenant. Use 400 for malformed, tampered or foreign-tenant QR codes, invalid pairing codes and proof timestamps, and 409 for expired QR codes and state conflicts. New proposed codes are `CHECKIN_TOO_EARLY`, `CHECKOUT_WINDOW_EXPIRED`, `ATTENDANCE_DATE_CHANGED`, `SCHEDULE_UNAVAILABLE`, `INVALID_PAIRING_CODE` and `PROOF_TIMESTAMP_INVALID`. Existing attendance error codes still apply.

## Mobile signing and retries

- Generate an EC key in Android Keystore on `secp256r1` (P-256) for signing with SHA-256. Keep its private key in Keystore. Send the public key as SPKI PEM with `BEGIN PUBLIC KEY` and `END PUBLIC KEY` markers. The API validates the curve and uses SPKI DER to store and fingerprint the public key. [Android Keystore](https://developer.android.com/privacy-and-security/keystore)
- Sign the exact UTF-8 bytes below using Android `Signature.getInstance("SHA256withECDSA")`. Pass the bytes directly to `update` so the provider hashes them once. Encode the returned ASN.1 DER `(r,s)` signature using standard Base64 with padding when required and without line breaks. Android can use `Base64.NO_WRAP` for encoding. Node verifies with `crypto.verify('sha256', bytes, { key, dsaEncoding: 'der' }, signatureBytes)`. [Android Signature](https://developer.android.com/reference/java/security/Signature) · [Node.js crypto](https://nodejs.org/docs/latest-v22.x/api/crypto.html#cryptoverifyalgorithm-data-key-signature)
- Join the seven lines below with one LF byte (`0x0A`) between lines. Start directly with the `v` in `v1` and end with the final `Z` in `issuedAt`. Use the JSON string values in the specified order exactly as sent, without trimming, reformatting or re-encoding the QR. The server validates lowercase UUIDs, a random UUIDv4 `requestId`, `IN` or `OUT`, the server-selected `workDate` formatted `YYYY-MM-DD`, and an exact UTC RFC 3339 `issuedAt` in `YYYY-MM-DDTHH:mm:ss.SSSZ` with literal `T` and `Z`, such as `2026-12-06T04:30:00.123Z`. The compact QR token contains no whitespace. New requests allow a 60-second skew in either direction from server receipt. `issuedAt` is used only for freshness.

  ```text
  v1
  <deviceId>
  <requestId>
  <action>
  <workDate>
  <qrToken>
  <issuedAt>
  ```

- Store the SHA-256 digest of those bytes in the existing receipt keyed by `(organization_id, actor_id, ATTENDANCE_PUNCH, request_id)`. Commit the attendance write, review changes and receipt together. Store the original response for a successful punch or a deterministic business rejection after authentication, proof and QR checks. Malformed or unauthorized requests and transient failures leave no receipt.
- A retry must preserve the original signed fields. Recheck the active employee session, current approved key and signature before looking up a receipt. A matching receipt returns the original response without a write, even if the QR or timestamp is now stale. A different payload with the same receipt key returns `REQUEST_ID_CONFLICT`. Business rejections such as a scan before the window opens require a fresh scan and request ID.

### Shared verification vector

Use [A3_SIGNING_VECTOR.json](A3_SIGNING_VECTOR.json). Decode `publicKeySpkiBase64` to bytes and load it as an EC public key with Android `KeyFactory.getInstance("EC")` and `X509EncodedKeySpec`. Construct the seven lines from `request` and compute SHA-256 to compare to `expectedCanonicalSha256Hex`. Then use `Signature.getInstance("SHA256withECDSA")`, `initVerify(publicKey)`, `update(bytes)` and `verify(decodedSignature)`. Expect `true`. Substitute `tamperedWorkDate` for `request.workDate` and expect `false` with the original signature.

The fixture's only key material is a test public key. The QR string is fixture data for the signing test. A real-phone integration test still needs to generate a Keystore key and send an actual scan. Node verification runs with `node --test test/a3-signing-vector.test.js` from `backend/`.

## Pairing and rotating QR

- Generate a pairing code with 12 cryptographically random bytes in unpadded Base64url. Store its SHA-256 digest. Accept it for five minutes, once, using a conditional update in the same transaction that saves the kiosk session digest. Reject invalid, expired and reused codes with the same error. Require JSON from the configured web origin and rate-limit pairing per IP using the existing Express limiter. Use a fresh random 32-byte session token in `__Host-markora_kiosk` with `Secure`, `HttpOnly`, `SameSite=Lax` and `Path=/`. Proposed session lifetime is 30 days. Replace an expired session by registering and pairing a new kiosk. The kiosk cookie authenticates only QR reads.
- On each QR read, check the active kiosk session and issue a fresh compact JWS with a fixed protected header of `{"alg":"HS256","typ":"markora-qr+jws"}`. Use unpadded Base64url for each segment and HMAC-SHA-256 over ASCII `encodedHeader.encodedPayload`. Configure a dedicated random 32-byte `ATTENDANCE_QR_SECRET` encoded as unpadded Base64url on the API server. Pin the protected header and compare equal-length MACs in constant time before trusting the decoded payload. [JWS compact serialization](https://www.rfc-editor.org/rfc/rfc7515#section-7.1) · [HS256](https://www.rfc-editor.org/rfc/rfc7518#section-3.2)
- The UTF-8 JSON payload is `{v:1,organizationId,outletId,kioskId,issuedAtMs,expiresAtMs,nonce}`. IDs are lowercase UUIDs, times are integer Unix milliseconds and `nonce` is 12 random bytes encoded as unpadded Base64url. Expiry is the issue time plus the current organization interval, bounded by the kiosk session expiry. Require `issuedAtMs <= serverReceiptMs < expiresAtMs` and a positive lifetime of at most 30 seconds. Validate the signed scope and current active kiosk row against the employee's tenant and outlet. The same displayed QR is usable by multiple employees within its lifetime. Each signed employee request can have at most one effect.
- Return `Cache-Control: no-store` on credential, QR and personal attendance responses. The browser uses server time and expiry for the countdown, polls at refresh and hides an expired token. The next QR fetch adopts interval changes. Previously issued tokens keep their signed expiry unless the kiosk is revoked.

### Localhost and production cookies

The cookie always uses `Secure`, `HttpOnly`, `SameSite=Lax` and `Path=/` with no `Domain`. For local browser development use `http://localhost:5173` for the web app and `http://localhost:3000` for the API. Set `WEB_ORIGIN=http://localhost:5173` and include `credentials: "include"` on pairing and QR fetches. Use `localhost` for both URLs to keep the requests same-site and use the browser's localhost exception for `Secure` cookies. If the browser lacks this exception, serve both origins over trusted local HTTPS. Production uses HTTPS and same-site web and API URLs or a same-origin proxy. Keep the same cookie attributes in both environments. [MDN Set-Cookie](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Set-Cookie#secure)

## PostgreSQL and attendance transactions

Add A3 migrations under `backend/migrations/` after 005. Reuse existing users, employee schedules, organization settings and receipts. Use composite foreign keys for tenant and outlet consistency. Keep the existing migration and TLS setup.

| Relation | Proposed A3 changes |
|---|---|
| `employee_devices` | Tenant and employee IDs, canonical public key and fingerprint, label, status, creation/approval/revocation timestamps, admin actor and revoke reason. Unique fingerprint per employee. A unique partial index on `employee_id` where status is `APPROVED` enforces one approved key. |
| `kiosks` | Tenant and outlet IDs, name and revocation timestamp, unique pairing digest and expiry/consumption fields, unique nullable session digest and session expiry. One active session per kiosk row uses a separate cookie and leaves user sessions alone. |
| `attendance` | Tenant, outlet and employee IDs and a unique `(employee_id, work_date)`. Store actual nullable IN/OUT, status, late flag, nullable credit and the scheduled UTC start, end and IN cutoff, including a calendar snapshot. Constrain OUT to be no earlier than IN when both are known. Index tenant/outlet/work date and unresolved rows by employee. |
| `reviews` | Attendance ID and scoped tenant/outlet/employee fields, issue type (`EARLY_OUT`, `MISSING_OUT`, `HOLIDAY_WORK`), state, creation and resolution metadata. Enforce one open review per attendance and issue type. A3 opens reviews. Scoped resolution, audit and reporting remain A4. |

Capture server receipt time after the request body arrives for QR and proof freshness. In a PostgreSQL transaction lock the scoped employee and user rows with `FOR UPDATE`, then recheck active session/account, credential, proof and receipt. Check kiosk state under a lock that conflicts with revocation. Serialize device decisions on the same employee row. For a valid new scan, take a server timestamp inside the employee lock. Use that timestamp to resolve the work date, check the attendance windows and store the actual punch. This orders a queued scan against reads that may mark a checkout incomplete. Commit the change and its receipt together. Constraint failures or unexpected errors roll back. The employee lock and work-date uniqueness prevent duplicate rows even with concurrent requests or separate API processes. [PostgreSQL row locks](https://www.postgresql.org/docs/18/explicit-locking.html#LOCKING-ROWS)

- **IN target.** Resolve candidate windows from outlet-local shift start dates. Use the latest eligible work date among currently open windows, including the previous date for an overnight late arrival and the next date when its 30-minute window opens before midnight. The effective deadline is the earlier of scheduled start plus the organization allowance and scheduled end, inclusive. If no window is open, use the current local date to show the next opening or the expired cutoff. Reject new check-ins after the effective deadline with `CHECKIN_DEADLINE_PASSED`. A prior incomplete record takes priority over timing failures on the new IN.
- **OUT target.** Look up the signed work date and use the schedule stored with its actual IN. If several records remain eligible during overlapping grace windows, show the oldest eligible OUT first. A second request for a completed date returns `DUPLICATE_PUNCH` even if a later date is now eligible. If the active date changes before a scan, return `ATTENDANCE_DATE_CHANGED` and let the app reload `today`. This signed work date is the proposed addition to the existing punch request and prevents a delayed duplicate from closing a different record.
- **Pending state.** Mark expired open records incomplete and insert their missing-OUT reviews on employee attendance reads or punches under the same employee lock. Use a timestamp taken inside the lock for both transitions and punch decisions. Derive an untouched ordinary absence from the applicable schedule and cutoff on `today`. History lists stored records. A3 can use these request-time transitions without a scheduler. A4 must also detect expired open records when generating scoped admin pending reviews and attendance reports, even if the employee has made no subsequent request. Open an early-OUT review with the recorded checkout. For a holiday or weekly off, record punches without finalized credit and open a holiday-work review on OUT, with an early-OUT review when applicable. Apply the same missing-OUT rule to any recorded IN.

## Acceptance after approval

Run backend tests against disposable local PostgreSQL. Cover device scope, concurrent approvals, replacement and revoked devices, pairing expiry and concurrent use, QR default and interval limits, valid and tampered QR, QR expiry and revocation, wrong outlet and foreign tenant, invalid signature, changed replay and concurrent retry, duplicate IN and OUT with new IDs, and rollback after a write failure. Cover overnight dates, overlapping windows, exact timing boundaries, and missing checkout blocking until a finalized prior record is present. Test that last condition with a local finalized fixture in A3. A4 owns the admin correction endpoint. Run A1/A2 regressions and hand the signing vector to the client owner for the real-phone smoke test.
