# Markora Flutter and Android handoff

Implement the employee client against **Markora API 0.8.0** at **/api/v1**. The owner supplies a disposable account and an already paired outlet display. The Android app provides sign-in, approved-phone setup, QR scanning, deliberate IN/OUT, secure pending-request recovery, and personal attendance. Express decides which actions count and stores state in PostgreSQL. Flutter uses the API for every server operation.

~~~mermaid
flowchart LR
  Admin["Admin creates employee and approves phone"] --> API["Markora Express API"]
  Kiosk["Paired display renders rotating outlet QR"] -->|Scan| Phone["Flutter UI + Android Keystore"]
  Phone -->|"HTTPS, native session and signed punch"| API
  API --> DB["Private PostgreSQL"]
~~~

The owner manages activation links, membership, device approvals and the kiosk. The phone creates and keeps its P-256 private key in Android Keystore and sends the public key to Markora. One ACTIVE phone is approved per employee. All employees can scan the same current outlet QR. The QR follows server time and survives individual scans. Display pairing is an owner-operated workflow. The mobile request has no GPS, location, selfie, face-recognition or image evidence fields.

## Build in this order

1. Configure the base URL and JSON/error transport. Verify public health and choose a disposable environment. Hosted staging is **NOT CONFIGURED**.
2. Implement issued-link activation handoff and NATIVE session rotation. Add device identity, key custody, registration and approval states.
3. Implement own state and history reads before attendance writes. Add camera QR parsing and ask the employee to choose explicit IN or OUT.
4. Implement a one-use challenge and exact-byte signing with a durable pending request. Run the included Dart verifier, then compare bytes produced through your real Android signing bridge.
5. Exercise the full synthetic journey with the owner and record physical acceptance on an Android phone using the checklist.

## Read in order

| File | Use |
| --- | --- |
| [API_REFERENCE.md](API_REFERENCE.md) | Complete employee/health routes and operator touchpoints, field shapes and errors. |
| [AUTH_AND_DEVICE_SETUP.md](AUTH_AND_DEVICE_SETUP.md) | Activation, OS keys, registration, approval, recovery and revocation. |
| [QR_ATTENDANCE_FLOW.md](QR_ATTENDANCE_FLOW.md) | The full synthetic IN/OUT sequence, QR and state rules. |
| [SIGNING_AND_TEST_VECTORS.md](SIGNING_AND_TEST_VECTORS.md) | Exact bytes, a public golden vector and Dart host verifier. |
| [ERROR_HANDLING.md](ERROR_HANDLING.md) | Recovery paths for auth, camera/QR, challenges, conflicts and offline uncertainty. |
| [IMPLEMENTATION_CHECKLIST.md](IMPLEMENTATION_CHECKLIST.md) | Build tasks, acceptance evidence and owner dependencies. |

[Scoped OpenAPI](../shared/openapi-flutter.json) · [Synthetic journey JSON](examples/synthetic-journey.json) · [Shared environment and smoke tests](../shared/ENVIRONMENTS_AND_SMOKE_TESTS.md)
