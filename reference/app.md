# App and website team handoff

The employee app is Flutter, Android first. Admin and display are React/Vite. Read api.md, openapi.json and your client section of routes.md. Set API_BASE_URL at build/deployment; examples use a reserved domain, not a live backend. Do not call Supabase directly.

## Employee app journey

Admin creates an employee and issues a single-use activation token through the dashboard. POST /auth/activate sets a password. POST /auth/login with channel NATIVE returns tokens and either bootstrap or full scope. Generate a P-256 key in OS secure key storage. POST /me/devices registers the public key using the bootstrap session; show Pending admin approval. The employee can view pending status, own state/log and request replacement while bootstrap scoped; only an approved active device can punch. Approval is performed by the admin. Refresh/login obtains updated scopes. Persist refresh token in OS secure storage; keep access token in memory.

Home GET /me/state supplies OUT/IN, state version, open session, review count, assigned outlet and its location policy. Show pending sessions/reviews separately from accepted attendance. Use explicit IN and OUT buttons; never derive the opposite intent after a 409. Read state on app open/resume and after a successful punch; optional polling while visible may be 30-60 seconds. Push is deferred.

## Punch sequence and retries

1. Read current state and choose IN/OUT. Scan the fresh outlet QR. Collect a new GPS observation and accuracy. Use server_time to estimate freshness; server remains authoritative.
2. POST /attendance/challenges with outlet_id, intent and expected_state_version, authenticated with the active device session. This route issues state, not a punch. Use the returned challenge_id and nonce.
3. Build the AttendancePunch JSON exactly once, including idempotency_key, device_id, challenge_id, nonce, intent, expected_state_version, qr_token and full location observation. Sign exact UTF-8 bytes using P-256 ECDSA SHA-256 and DER encoding as api.md specifies. Send the identical bytes as fetch/Dio/http body with X-Device-Id and X-Device-Signature headers.
4. On 201 ACCEPTED show server state/time. On 409 STATE_CONFLICT show returned current state, discard that challenge and require a fresh choice/scan. A retry must not flip intent or generate a new key.
5. On network timeout retry original bytes and idempotency key with backoff. Keep the pending request securely across short app restarts. Refresh access tokens if needed while retaining the signed request body. Receipt replay can recover a committed success after QR expiration. If the API returns definitive expiry and there is no committed success, discard that request and request new evidence with a new ID for a fresh user action.

Do not queue new app attendance offline. After an uncertain request, show Checking result and retry that request; never show acceptance because it was sent. Fingerprint terminal or admin correction is the fallback. Do not store photos in a cache longer than policy permits.

Location rule in Phase 4: <=15-second observation age, <=50 m accuracy, inside outlet radius + configured tolerance, no reported mock flag. Permission denial/poor indoor GPS displays a specific fallback message. Detect mock location where Android APIs support it, while labeling it as a client signal. On iOS use an evaluated implementation and document missing signals. No client checkbox/boolean establishes device integrity.

## Signing interoperability

Do not store the private key in Dart source, SharedPreferences or a database. Plugins must support Android Keystore backed keys and the specified P-256 curve. Some platforms return ECDSA signatures in 64-byte IEEE-P1363 r||s format; convert to ASN.1 DER if necessary. Backend verification uses the supplied PEM SPKI public key and DER signature. Golden fixtures must validate body bytes, hash and signed message before hardware/app teams integrate. JSON property order is allowed to vary across different requests; retries of one request keep the exact original bytes.

## History and device replacement

GET /me/attendance?month=YYYY-MM&limit=100&cursor=... returns local-date scoped intervals and event decisions; follow next_cursor. Cache per employee/outlet/month in SQLite and clear on logout/account change. Refresh affected months after corrections; current state may change projection_version even when the live attendance intent stays unchanged. Never infer absence from no punch: rosters, holidays and leave are outside this version.

POST /me/device-change-requests carries the reason and new pending device ID. Admin approval atomically activates the new phone and revokes the old device/sessions. The previous phone fails subsequent attendance requests. Lost private key requires replacement approval; reinstall must not silently become the existing device.

## Admin website

Browser login uses channel BROWSER, short access token in memory, and HttpOnly refresh cookie. Send credentials only to the configured API origin. Refresh/logout require X-CSRF-Token and an allowed Origin; do not persist browser refresh tokens in localStorage. Admins must enroll/confirm TOTP before privileged production actions. Display appropriate pending-MFA UI, with no bypass through direct requests.

Dashboard: own-outlet details, other-outlet aggregate counts, timeline and incomplete sessions. Employee management includes activation links, device review and terminal binding workflow. Terminal enrollment occurs locally before API mapping. Corrections use POST preview, render full before/after timeline/current-state changes, then POST commit with identical operation data, preview_token and projection_version. A stale preview is 409; refresh it. Show only finalized/reviewed hours in payroll handoff export, with flags and open sessions explicit.

Super admin provisions outlets, admins, displays and terminals; credentials shown once need a copy/download screen and documented local provisioning. Revoke controls must be visible. Never show another outlet's employee selfies to an outlet admin. Optional evidence access goes through an authorized short-lived private URL route.

## Display website

Pair with the one-time high entropy token, then store only the returned scoped display credential. Fetch GET /display/qr. Render an adequately sized high-contrast QR and outlet name, server clock, refresh countdown and connection state. Do not show employees. Hide the QR at display_refresh_at before retrying; do not keep a stale QR on screen. Use Screen Wake Lock where supported with lifecycle recovery. Fullscreen/pinning and power setup are deployment instructions.

POST /display/heartbeat approximately every 300 seconds; QR fetches also update last-seen. Browser reconnect obtains a new token before showing the QR. A copied display credential can be used remotely until revoked; the UI must not claim copied-token detection is guaranteed.

## Team completion evidence

Supply actual Android signature verification, device approval/revocation, QR expiry/clock handling, denied GPS, uncertain transport recovery, simultaneous terminal conflict, history pagination, CSRF/refresh behavior, correction preview conflicts and display offline tests. iPhone distribution and platform signing remain separate decisions; do not promise a free iOS rollout from an Android APK.

