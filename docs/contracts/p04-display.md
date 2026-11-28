# Markora P04 display contract

> Historical phase snapshot. Current contract0.8.0 and consolidated semantics are in docs/contracts/api.md, app.md and hardware.md; current hosting/operations are in docs/deployment.md.

Active contract **0.4.0** adds five operations to the existing P01-P03 API. The API base remains `/api/v1`. Original Version 2.0 display request/result fields and the P03 ATT2 signing fixture are preserved. No signing key is returned to a client.

## Provisioning and credentials

| Operation | Authority and behavior |
|---|---|
| `POST /super/displays` | Existing P02 MFA super-admin/Origin/CSRF route; registers the display UUID, outlet UUID and label as UNPAIRED. |
| `GET /super/displays` | Existing P02 super-admin listing; returns status, last-seen and registration metadata without tokens or signing keys. |
| `POST /super/displays/{displayId}/pairing` | Existing P02 authority; requires a reason, revokes earlier credentials/outstanding tokens, resets UNPAIRED status and returns `display_id`, `pairing_token`, `expires_at` once. |
| `POST /display/pair` | Public, rate-limited `{ pairing_token }` request; atomically consumes the token and returns `display_id`, `display_token`, `outlet` once. |
| `GET /display/qr` | `Authorization: Display <opaque credential>`; own active display/outlet and QR scope only. |
| `POST /display/heartbeat` | Same credential, HEARTBEAT scope; `{ app_version, last_qr_interval? }`; returns `server_time`, `config_version`. |
| `POST /super/displays/{displayId}/revoke` | Existing P02 authority/reason; revokes the registration, every display credential and outstanding pairing token. |
| `POST /super/outlets/{outletId}/rotate-qr-key` | Existing P02 MFA super-admin/Origin/CSRF/reason handling; returns only `outlet_id`, `key_id`, `previous_key_expires_at`. |

Pairing tokens and credentials are independently generated from 32 cryptographically random bytes (256-bit entropy, 43 base64url characters). The database stores only SHA-256 hashes. Pairing expiry is exactly issued time plus 600 seconds, with a database constraint. Outlet/display locks, a conditional consume and one-live-token/credential indexes make consumption and credential issuance atomic across API instances. Expired, used, unknown and revoked tokens are rejected. A lost pairing response requires a new administrator-issued token; the browser does not retry consumption automatically.

Composite foreign keys bind both pairing and credential records to their registered display/outlet. Every authorized request rechecks the credential after locking the display, its revocation/status, outlet association/active status and operation scope. Extra outlet/display/employee fields or query parameters are rejected. Display credentials do not authorize administrative, employee attendance or terminal operations, and never appear in URLs.

All API successes and errors inherit `Cache-Control: no-store`. Existing durable P02 hashed rate buckets are reused: pairing permits 30 requests per IP and 5 per supplied token per minute; QR permits 240 per IP and 12 per credential; heartbeat permits 60 per IP and 6 per credential. Excess credential use produces at most one DISPLAY_RATE_LIMITED audit per display per minute. Registration, token issuance, pairing, revocation, initial QR-key creation, QR-key rotation and heartbeat are audited without plaintext credentials. Display token/hash fields are redacted from structured logs.

## Shared ATT2 generation

The unchanged signing contract is:

`ATT2.<outlet_uuid>.<kid>.<interval>.<mac>`

- `interval = floor(server_unix_seconds / 30)`.
- Signing bytes are exactly ASCII `ATT2.<outlet_uuid>.<kid>.<interval>`.
- HMAC-SHA256 uses the decoded 32-byte per-outlet key; `mac` is the first 16 digest bytes in unpadded base64url.
- The generator and P03 verifier share one MAC primitive in `apps/api/src/modules/attendance/qr.ts`; the existing deterministic P03 fixture remains unchanged.
- Keys are versioned, encrypted with the existing server encryption service and never exported to React, Vite, browser storage, Flutter or firmware.
- The P03 verifier accepts current/immediately previous intervals and rejects future/older intervals, wrong outlets, invalid MACs and unavailable/revoked keys using server time.

`QrResult` contains `qr_token`, `server_time`, `display_refresh_at`, `token_valid_until` and the original outlet summary (`id`, `code`, `name`, `timezone`). For interval i, display refresh is `(i+1)*30` and backend token validity ends at `(i+2)*30`, expressed as UTC timestamps. Retrieval updates the display's last-seen and interval using the same database-authoritative time.

Each outlet has one deterministic shared QR per current interval. Multiple paired browsers receive the same token for the same outlet/key/interval. Employee scans do not create, consume, regenerate or invalidate it. Each employee uses their existing authenticated P03 challenge and signed IN/OUT request. Display provisioning is a separate operator action; employees do not scan to connect a display.

Initial keys are created with outlet registration or, for an existing P03 outlet without a key, when a pairing token is issued. Administrative rotation activates the new key at the next interval boundary so all displays retain one shared current QR. Previously usable keys expire no later than the end of the last token window; an unused pending key superseded by another rotation is revoked immediately. A unique current-key index and locked outlet updates serialize rotation.

## Browser behavior and verification limits

The display browser persists only its opaque display credential under `markora.display.credential`. The administrator access/refresh design is unchanged. `server_time` anchors a monotonic browser clock, conservatively budgeting the full fetch round trip. PC wall time is used only to detect sleep/discontinuity, never to choose intervals or expiry deadlines.

At `display_refresh_at`, a deadline clears the old QR before requesting another. A fixed-duration CSS visibility deadline provides an additional rendering safeguard and remains enabled under reduced-motion preferences. Tick/countdown updates do not extend its lifetime. Late or inconsistent responses never render. Requests time out after eight seconds, retry with 1/2/4/8/16/30-second bounded backoff, and keep the QR hidden until successful retrieval.

Disconnect, visibility loss, focus/pageshow recovery, reload and detected sleep invalidate previous QR assumptions. Returning to the page fetches a fresh response. Cancelled generations cannot restore an old QR. Credential rejection clears storage and returns to setup. Heartbeat runs approximately every 300 seconds while visible; QR retrieval also maintains last-seen. Screen Wake Lock is requested/released with lifecycle recovery and a power-settings fallback.

An XSS or copied browser credential can obtain future QR tokens until the administrator revokes it. A photographed QR can be relayed during its accepted interval window. This protocol provides neither physical browser binding nor perfect anti-relay protection.

Local acceptance: `npm run test:p04` passes 50 tests, including real React/HTTP/PostgreSQL pairing and three independently authenticated signed employee punches sharing one exact QR. The actual rendered SVG is rasterized and independently decoded with jsQR. Platform lifecycle/Wake Lock/sleep tests use explicit fixtures. A real Chromium in-app browser also paired, rendered, refreshed, reloaded and showed a fullscreen control transition. The corrected 1366x768 layout is saved in `docs/acceptance/p04-kiosk.jpg` using synthetic data. Actual Flutter camera scanning, physical PC sleep/Wake Lock and standalone Chrome/Edge kiosk flags remain external checks; hosted Supabase/Vercel have not been verified.

See [display operations](../display-operations.md) for operator steps. QR-only attendance, separate R307 integration and exact 168-hour retention remain intact; Dropbox/purging remain P07. Next prompt: **P05**, not started.
