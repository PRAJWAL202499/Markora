# Markora display operations

P04 is accepted locally. Production setup still requires the documented hosted Supabase/Vercel checks. Use a supported modern browser on a PC, laptop or mini PC connected to a monitor or TV; no special QR hardware is needed.

## Register and pair

1. Sign in as a confirmed-MFA super administrator and open Displays.
2. Choose Register display, select its active outlet and enter its label.
3. Choose Generate pairing token (or Re-pair), enter the reason and confirm. This immediately revokes earlier credentials and outstanding tokens for that display.
4. Copy the token privately while the show-once panel is open. It expires exactly ten minutes after issuance. Close the panel with Done; the token cannot be redisplayed from the listing.
5. On the intended display PC, open the configured Markora site's `/display` page. Enter the one-time token and choose Pair display.
6. Verify the outlet name, large QR, outlet clock, countdown and Online state. Reloading this browser retains its scoped pairing and waits for a fresh QR.

Invalid, used or expired tokens need a newly issued token. If the network interrupts pairing and success is uncertain, issue a new token instead of assuming the original is unused. If browser storage is unavailable, the page explains that pairing will not survive reload.

Employees all scan the same live outlet QR with their existing employee app, then perform their individual authenticated, signed IN or OUT flow. Employees do not scan to provision/connect the display. The QR rotates on server intervals independently of scans.

## Health, revocation and replacement

The Displays table shows registered status and last-seen. Its status refreshes approximately every 30 seconds or through Refresh status. ACTIVE displays seen within 90 seconds are presented as Online; older last-seen values are Offline. This is an operational indication, not a backend authorization decision. QR fetches update last-seen every interval, and the visible kiosk posts a heartbeat approximately every 300 seconds.

Choose Revoke with a reason to invalidate credentials and outstanding pairing tokens immediately in the API. The kiosk detects revocation on its next QR/heartbeat/recovery request, hides the QR, clears its stored credential and requires pairing again. Choose Re-pair to replace that PC/browser or restore a revoked display while keeping its registered outlet and label.

Rotate QR key from the existing Outlets screen when authorized. The signing secret is generated/stored only on the server; the administrator sees key metadata, never its secret. Activation occurs at the next interval boundary, with the original bounded acceptance overlap for the previous key.

During an outage the kiosk hides the QR and displays Offline/Expired. It never waits through backend previous-interval validity to remove an old QR. Reconnect, return to the tab or choose Retry connection; a fresh successful response is required before QR display resumes.

## Fullscreen and PC setup

- Choose Enter fullscreen, or press F11 in Chrome/Edge. Exit through the control or the browser's normal fullscreen key.
- For a dedicated Chrome shortcut, append `--kiosk` and the configured site's `/display` URL to the browser shortcut target.
- For an Edge kiosk shortcut, append `--kiosk`, the configured site's `/display` URL and `--edge-kiosk-type=fullscreen`.
- Set the display PC's authorized power plan to keep the screen on while plugged in. Screen Wake Lock is used when the browser supports/grants it; power settings provide the fallback.
- Use a dedicated display browser/profile and protect the physical PC. Keep credentials out of URLs, messages, exports and logs; revoke a replaced or compromised browser.

Standalone Chrome/Edge kiosk launch, physical monitor/TV scans, PC sleep/wake and actual Wake Lock persistence must be checked on the deployment PC. They are not established by browser API fixtures. The local in-app Chromium check established real pairing/rendering/reload and a fullscreen control transition; a temporary viewport was reset and the test database removed after verification.

## Local acceptance tools and limits

`npm run test:p04` runs focused API/contract/browser lifecycle tests and real TLS/SCRAM disposable PostgreSQL journeys. It passed **50/50** at P04 acceptance. Existing dependencies are pinned; qrcode 1.5.4 encodes the SVG, while jsQR 1.4.0 independently decodes its rendered modules in tests. Do not treat those tests as Flutter camera-scanner acceptance.

`npm run preview:display:test` builds the application and starts a loopback-only disposable browser fixture. Its console reports the display/admin URLs and a stop-file path. It requires local PostgreSQL/OpenSSL, uses only synthetic accounts, and never connects to a hosted project. The public fixture login/password/MFA seed are defined in the test sources, never for a real account. Creating the reported stop file shuts down the preview and removes its generated cluster/credentials. Production must use the normal configured API/database, never this harness.

The [saved kiosk preview](acceptance/p04-kiosk.jpg) contains synthetic outlet data and a now-inactive test QR. [P04 API semantics](contracts/p04-display.md) cover exact credential, signing and deadline rules.

Copied display credentials remain usable until revoked; photographed QRs can be relayed during their accepted window. Hosted Supabase/Vercel, actual Flutter scanning and physical-client acceptance remain unverified. No GPS/geofencing/selfie/photo/face/liveness verification was added. The separate R307 backend and exact 168-hour policy remain unchanged. P01–P08 local acceptance is now complete and P09 hosting preparation is complete; live gates remain open. Use [live setup](START_LIVE_TESTING.md) and SOL_CONTEXT.md for current status; the earlier P04 acceptance observations above remain historical evidence.
