# Environments and smoke tests

| Environment | Base URL and use |
| --- | --- |
| Owner laptop, local wired development | **http://127.0.0.1:3000/api/v1** directly to the local Express listener by default, or **http://localhost:5173/api/v1** through Vite while both dev processes are up. HTTP is for controlled loopback development. |
| Android emulator on that same laptop | With the standard Android emulator host bridge, **http://10.0.2.2:3000/api/v1** targets the laptop. Use only in a debug configuration that allows the specific local connection. The owner must confirm that the listener is reachable from that emulator. |
| Physical phone or ESP32 | Use the exact owner-provided **HTTPS** API base with verified server certificates. The device's loopback refers to itself. Test on the actual target and network. |
| Hosted staging | **NOT CONFIGURED.** The handoff has no verified, authorized hosted HTTPS origin. Ask the owner for the final base URL including /api/v1, access restrictions, and a disposable identity or terminal for your role. |

Treat the base as configuration separate from all credentials. Append paths from the API reference to the base exactly once. For signed requests, the signed path includes **/api/v1** exactly once. For instance, the signed hardware path is **/api/v1/hardware/config** even though the request goes to an HTTPS origin. Keep redirects off for signed endpoints. Configure release clients with HTTPS and valid certificate verification. Use normal platform trust and the agreed lab certificate/trust configuration where applicable.

## Step 1 · Verify the correct isolated backend

From a terminal on the owner laptop, with the authorized local service running:

~~~powershell
$markoraApiBase = 'http://127.0.0.1:3000/api/v1'
curl.exe -i "$markoraApiBase/health/live"
curl.exe -i "$markoraApiBase/health/ready"
~~~

Expected success is HTTP 200 with data.status **OK** and a request_id. Live checks the service. Ready checks the configured PostgreSQL runtime role and current schema. A development process can be live and still return 503 for readiness. These public endpoints take no credentials, query fields or body. A health response alone leaves auth, signatures and writes to be tested.

If you have the owner repository and its configured toolchain, the existing commands below build or run the documented test pieces. The integration harness starts its own disposable PostgreSQL with TLS and generated values. It requires PostgreSQL 15+ and OpenSSL. These commands are for the owner repository. The ZIP verifiers run without it.

~~~powershell
npm run signing:verify
npm run test:integration -- tests/integration/p03-attendance.test.ts
npm run test:integration -- tests/integration/p03-hardware.test.ts
~~~

Use the case relevant to your package. The tests use synthetic client fixtures. For a future authorized staging origin, the owner can run **npm run staging:smoke -- --origin=<authorized-HTTPS-origin>**. That read-only check covers hosted routes, public health and selected denial behavior. Authenticated client behavior needs the role-specific checks below.

## Step 2 · Exercise your own client on a disposable account

- **Flutter.** Have the owner create and activate a disposable employee and pair a display for the assigned test outlet. Register a generated public key, wait for the dashboard approval, sign in FULL with the device ID, then run deliberate signed IN and OUT. Confirm 201, event IDs, versions, and own month history. Recover one uncertain punch from exact bytes and compare its original response while preserving the distinct request header ID.
- **Hardware.** Have the owner provision a disposable terminal and authorize a known sensor slot for a synthetic employee. With a trusted clock, confirm signed config/bindings, heartbeat, one online action, the original status/receipt and a delayed capture entering review. Exercises for partial acknowledgment, queue and reboot are in the firmware checklist.

## Step 3 · Record evidence safe to share

Keep the build, contract version, device and environment labels, UTC test time, redacted request references and observed outcomes. For terminal cases add the public event ID/sequence and safe acknowledgment code. Keep private credentials, captured auth headers, whole request bodies or employee records out of the shared evidence. Separate host-side vector PASS, repository integration PASS, and physical client results.
