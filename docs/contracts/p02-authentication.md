# Markora — implemented P02 contract 0.2.0

> Historical phase snapshot. Current contract0.8.0 and consolidated semantics are in docs/contracts/api.md, app.md and hardware.md; current hosting/operations are in docs/deployment.md.

19 November 2026. The active contract is generated from `packages/contracts/src/{index,auth,management,operations}.ts`; regenerate with `npm run contracts:generate` and verify with `npm run contracts:check`. The original Version 2.0 OpenAPI/API/fixtures in `reference/` are immutable. This revision documents only implemented P01/P02 operations; other phase operations are absent, not demo implementations.

Every route is relative to `/api/v1`. JSON is UTF-8, strictly validated, uncompressed and at most 64 KiB. UUIDs are canonical lowercase; timestamps are UTC RFC3339; numeric versions are within JSON safe limits. Success is `{data,request_id}`, except 204 with no body. Errors remain `{error:{code,message,retryable,details},request_id}` with matching `X-Request-Id`, and no database/secret details. Responses are no-store. Lists use `items,next_cursor`, default 100/max 200, and signed user/filter-bound one-hour cursors.

## Browser/native authentication

`POST /auth/login` requires login/password/channel. BROWSER is admin-only and requires allowed Origin. After enrollment, exactly one valid `totp_code` or `recovery_code` is required; absent/invalid MFA produces the same generic login failure. Unenrolled admins receive BOOTSTRAP and may only use own resources and MFA enrollment. NATIVE is employee-only, with optional `device_id`. Pending/no phone yields BOOTSTRAP; approved bound phone yields FULL; foreign/rejected/revoked identified phones fail. Device ID by itself is not a key-possession or physical-interoperability proof.

JWT lifetime is 900 seconds, issuer is configured, audiences are channel-specific and HS256 is pinned. JWTs contain only account/session/timing identifiers; every protected API call consults live database authority. Browser login/refresh data is `access_token,expires_in,scope,user,csrf_token` with no `refresh_token`. Native data replaces `csrf_token` with `refresh_token`; native stores it in OS secure storage, never in a browser bundle.

Browser refresh/logout bodies contain `{channel:"BROWSER"}` only, plus Secure/HttpOnly/Strict host-only `__Secure-markora_refresh` cookie at `/api/v1/auth`, allowed Origin and session `X-CSRF-Token`. `POST /auth/csrf` with that current cookie, allowed Origin and browser body recovers CSRF after reload. Native refresh/logout bodies contain `{channel:"NATIVE",refresh_token}` and use no browser cookie/CSRF. OpenAPI declares the browser cookie and the channel-specific native body alternative. All protected browser writes, including MFA/account/device/terminal operations, require Origin + CSRF + bearer authorization.

Serialize refresh (including across browser tabs). Every successful rotation retires its parent. A reused parent revokes all family descendants and access; an expired/unavailable family cannot rotate. A lost/uncertain rotation response requires login rather than replay. Logout revokes the family even with expired access. Own sessions are available at `GET /me/sessions`; `POST /me/sessions/{sessionId}/revoke` validates ownership. Absolute expiry is 7 days browser / 30 days native; privileged admin MFA verification is valid for at most 12 hours.

## Activation and MFA

`POST /auth/activate` consumes ACTIVATION or RESET for original Version 2.0 compatibility. The additional `POST /auth/password-reset` accepts RESET only. Both set a password without login, expire/consume/revoke tokens, preserve MFA/device approval and end sessions. There is no public first-admin bootstrap, MFA bypass, email delivery or reset-token issuance endpoint. MFA-authorized administrators issue show-once links using the documented employee/admin `/activation` routes; payload includes purpose/expiry.

`POST /auth/mfa/setup` accepts no body or an empty JSON object only for an unenrolled browser admin. It returns `provisioning_uri,recovery_codes,expires_at` once; repeated unconfirmed enrollment revokes its previous seed/codes. Confirmation consumes a valid six-digit TOTP step and returns status only, promotes this session and revokes other setup sessions. Confirmed admins cannot use setup/password-only login. Login and MFA verification permit ±1 30-second step and reject replay.

Recovery-code regeneration/revocation and MFA removal are protected authenticated operations with password, exactly one second factor, reason and browser Origin/CSRF. Recovery codes are single-use and generation-scoped. Removing the final active confirmed-MFA super-admin fails; owner recovery is an operator command, never an API route. [Recovery runbook](../authentication-operations.md).

## Account/device and hardware administration

Employee `/me`, memberships, sessions and devices always resolve the current authenticated user. Outlet-admin employee/device/binding/audit operations resolve ownership from current membership/outlet records. Super-admin operations are system-wide and require current MFA. Disabled status and stale assignments deny access. Employee creation initializes OUT/version 0; transfer/deactivation/timezone guards prepare the later attendance engine without accepting punches.

`POST /me/devices` retains the original `{id,public_key_pem,label}` request, public PEM SPKI P-256 only. Repeated same ID/key returns the record; a different key, foreign ID, extra pending device or active-key conflict is rejected. Devices are PENDING until reviewed. `POST /me/device-change-requests` retains original `{pending_device_id,reason}` → `{request_id,status:"PENDING"}`. Its durable request UUID is distinct from the HTTP response request reference. The server selects the employee's current active phone. The additional `/me/devices/{deviceId}/replacement` accepts an owned `previous_device_id` and uses the same workflow. Approval requires the replacement request and explicit `revoke_previous:true` when an active phone exists; old phone/session revocation and new approval commit together.

Display registration/list/revocation has no pairing token, display credential or QR response. Terminal provisioning returns `{device,secret_base64url}` once to an MFA super-admin; list/read/key metadata never returns a secret. Rotation returns new device/key/secret and the previous-key deadline, bounded to 24 hours without extending older deadlines. Sensor binding changes require current terminal/outlet/employee/epoch, unique live slots, non-recycled revision and reasons; reset requires expected epoch and literal physical confirmation. Firmware and terminal transport/attendance endpoints are not implemented by P02.

## Version 2.0 client impacts

This is an intentional successor revision, not a silent replacement of immutable files:

- `User` adds `mfa_enrolled,password_set`; `Device` adds explicit REJECTED state, approval/revocation and durable replacement metadata. Strict Flutter decoders must adopt these fields/statuses. Device replacement's original route/body/result is preserved.
- Browser/native login and refresh use strict separate schemas. Browser device IDs, native MFA fields and browser refresh-token JSON are rejected. Recovery-code login and owned membership/session/status/revocation operations are additions.
- Employee/outlet update now requires an audit reason; admin updates additionally support name/role with validated outlet assignment. Login/code fields use explicit identifier formats. New search filters/cursors, transfer and rejection operations are generated in the active route list.
- Outlet schemas completely omit the original location/geofence properties and reject them. No image/face/evidence route/schema exists. Future P03 punch/signature/client fixtures must follow the permanent scope removal; none are generated early here.
- Terminal provisioning exposes the full safe device record plus its show-once per-device secret. Key-ID/lifetime metadata and scoped terminal reads are additions. The own HMAC credential remains 32 decoded bytes/base64url with 24-hour key overlap, ready for P03's unchanged ATT2-HW signing format.
- Actual pairing-token creation/consumption, display QR keys/credentials/token refresh are deferred to P04 under the current user instruction, despite the older P02 sequence bullet. Attendance challenges/verification/transitions remain P03; Dropbox/detail retention remains P07.

No phone or physical terminal test, hosted Supabase connection or Vercel deployment has been observed. Backend/React/disposable-PostgreSQL results and exact migration/test evidence are recorded in `docs/SOL_CONTEXT.md`.
