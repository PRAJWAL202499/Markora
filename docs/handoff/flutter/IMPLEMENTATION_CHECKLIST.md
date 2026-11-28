# Flutter acceptance checklist

**Baseline.** API **0.8.0**. The owner-side signing harness and the included Dart host verifier check the public byte contract. Physical Flutter/Android operation needs a real on-device acceptance run. Hosted staging is **NOT CONFIGURED**.

## Implementation checks

- [ ] Configure exactly one **/api/v1** base in each build flavor. Enforce verified HTTPS in release. Keep debug loopback configuration out of release.
- [ ] Support private activation/reset via owner-issued links, NATIVE login, serialized secure refresh, account state, logout/revocation, and clear error recovery. Never log passwords, token values, request bodies with proof or private keys.
- [ ] Create the per-phone P-256 key in Android Keystore. Export only SPKI PEM, keep the key unexportable, and resolve registration, approval and replacement visibly. Handle reinstall or key loss without reusing the former device identity.
- [ ] Read state and outlet before offering deliberate IN/OUT. Scan current ATT2, request correct challenge, sign exact UTF-8 with DER/base64url, send frozen bytes, and persist pending work securely for exact recovery.
- [ ] Interpret status, code/details, current version and the difference between new results and receipt replays. Render month history and handle cursor invalidation. Attendance uses the approved phone and QR, with no location or image-evidence request.
- [ ] Run **dart flutter/examples/verify_golden.dart** from the package. With the owner, compare the client's outgoing bytes to the published golden and run the focused disposable attendance and authority tests for any changed behavior. [Golden verifier](SIGNING_AND_TEST_VECTORS.md)

## Pass criteria on a real Android phone

| Exercise | Observable pass criterion |
| --- | --- |
| First sign-in and device approval | Activate disposable employee. BOOTSTRAP lists personal setup data and cannot obtain a punch challenge. The registered device is PENDING, an admin approves it, and a bound login/refresh yields FULL. Prove a second device cannot gain concurrent ACTIVE approval. |
| Android key custody | Server registration uses SPKI P-256 public PEM, successfully verifies the phone's signature, and the private key is never exported or logged. Demonstrate reboot persistence and a deliberate replacement when the key is lost. Document OS versions and whether the test key is hardware-backed. |
| Scan and submit | Two disposable employees scan the same shared QR while valid and independently succeed on approved devices. For one initialized employee, explicit IN (201/version 1) and explicit OUT (201/version 2) produce two events, one closed session and accurate month history. QR display pairing and cadence remain owner-operated. |
| Protocol denials | Wrong outlet, expired QR/challenge, bad DER/body, unapproved or revoked device, reused changed key and stale state each map to a documented failure. No unintended attendance changes or automatic toggle. |
| Recovery and concurrency | Simulate lost response after commit. Exact replay yields original event ID and JSON request_id including after proof expiry while still authorized. Current state and event count confirm one transition. Wrong-version or concurrent requests prompt a fresh deliberate choice. |
| Network, session and access | Offline attempts show pending or unavailable and never accepted absent a 201 result. Reconnect recovers uncertain previously sent requests. Rotating refresh and log out work, and old credentials/device fail after revocation/replacement. Verify TLS on the actual device. |

## Inputs needed from the owner

A reachable approved HTTPS test base, synthetic employee(s) and outlet, activated admin to approve devices, a paired live display, and agreement on supported Android versions and key-custody requirements. Record safe build/device IDs, clock and request references for the test. Use the API and admin UI to check recorded attendance when granting acceptance. [Smoke instructions](../shared/ENVIRONMENTS_AND_SMOKE_TESTS.md)
