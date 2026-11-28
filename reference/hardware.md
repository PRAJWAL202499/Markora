# Hardware team handoff

Read architectur.md, api.md and the Hardware section of routes.md. Use the mock/golden fixtures built in Phase 0; the example domain is not a deployed endpoint.

## Parts and bench checks

ESP32 with appropriate protected flash, R307 compatible UART fingerprint sensor, deliberate IN and OUT controls, status OLED/LCD, stable regulated power and outlet Wi-Fi. Add a battery-backed RTC such as DS3231 when reliable capture time across power loss matters. Confirm sensor model, actual capacity, enrollment/delete commands, electrical levels and power requirements from its supplier documentation; modules sold under similar names vary. Do not assume 1,000 templates. Never apply a voltage to ESP32 pins before confirming level compatibility.

Bench enrollment, match, no-match, delete, full-capacity handling and sensor-reset detection before connecting attendance. Fingerprints stay in the sensor. Send slot and binding revision, never image/template data.

## Provisioning

Super admin registers a terminal and receives device_id, key_id and a 32-byte HMAC secret once. Install credentials locally by a controlled serial/provisioning process. Bind the terminal to one outlet. GET /hardware/config returns clock, max batch size, queue policy and current configuration version. GET /hardware/bindings returns the slot map, sensor epoch and immutable binding revisions. These two GET routes use signed empty bodies; the HTTP timestamp must be current.

If the device has no trusted clock after boot, synchronize NTP before authenticated API requests. Reject grossly implausible NTP changes relative to a saved trusted/RTC time. If no clock can be established, remain offline and record UNKNOWN time quality; do not use an insecure TLS bypass or fake current timestamps. Clockless recovery requires local service or later valid synchronization.

Admin locally enrolls the employee and tests a match. The dashboard creates a fingerprint binding only after that bench action succeeds. Never enroll a sensor slot by receiving an employee name over an unauthenticated channel. A sensor wipe/replacement increments sensor_epoch and invalidates all previous mappings; rebuilding the mapping requires local re-enrollment.

## Online scan sequence

1. User chooses IN or OUT; then performs a successful sensor match. Debounce the same finger/intent for at least 3 seconds and wait for finger removal. Debounce is a usability aid; server state still decides.
2. Look up slot + sensor_epoch + binding_revision locally. Capture an immutable event_id, device sequence, intent and capture time. Commit the capture to durable queue storage before making requests.
3. POST /hardware/challenges with slot, binding revision, sensor epoch, event ID and intent. The API maps the employee, checks ownership and returns expected_state_version, a 60-second challenge and current state.
4. If current state already matches intent, show Already IN/OUT and mark the local event as a terminal rejection; do not choose the opposite action.
5. POST /hardware/events with a one-item batch containing challenge_id, expected_state_version and capture evidence. An online event is eligible for immediate acceptance only with trusted time within 15 seconds of receipt and unexpired matching challenge.
6. Show Accepted IN/OUT only on item disposition ACCEPTED. STATE_CONFLICT means refresh and require a fresh finger/intent. REQUIRES_REVIEW means Recorded for review; queued is never a successful clock-in.

## Offline and retry

If a challenge cannot be obtained within the online deadline, retain the captured event as OFFLINE, omit challenge/version and upload it for review later. Do not promote it to ONLINE on reconnect. If an online events request was sent and its response lost, keep the same immutable event body and retry first: the server may already have committed acceptance. If its stored challenge is now expired but the event was never committed, the API durably acknowledges REJECTED/CHALLENGE_EXPIRED. The firmware may then create a distinct linked OFFLINE review event (`supersedes_event_id`) for the same physical observation, preserving capture fields; the review UI prevents double acceptance. It must not change the original event's bytes under its ID.

Maintain increasing sequence across boots using a journal, not a flash write of one counter without recovery. Use an append-only, checksummed ring journal with atomic commit markers, wear budgeting and explicit queue capacity. Default queue target is at least 2,000 records or the measured two-day terminal peak, whichever is larger. At capacity, show Queue full / service required and stop claiming capture; never silently overwrite unacknowledged records. A flash acknowledgment records API ownership before reclamation.

Upload oldest-first batches of up to 50 events. The HTTP response is 200 with per-item acknowledgments; some items may fail while others commit. Each event is processed in its own transaction. Remove/reclaim only items where `acknowledged=true` and an immutable receipt exists. API acknowledgment can mean ACCEPTED, REQUIRES_REVIEW or terminal REJECTED. `acknowledged=false` requires keeping the record and following retryability guidance. A whole-request 401/403/429/5xx or timeout without acknowledgments retains all unacknowledged items. New transport attempts use fresh X-HW-Nonce/time/signature while preserving event payloads.

On reboot restore event IDs, sequence, capture evidence and unsent records. Capture time from a trusted RTC or anchored synchronized clock is distinct from request upload time. Boot-relative monotonic_ms and last_sync_at aid review when wall time is uncertain. Never repair an unknown capture time by assigning reconnect time.

## Security and maintenance

Use the exact request signing format in api.md, base64url HMAC-SHA256 and no query parameters on signed hardware paths. Use CA validation and a maintained trust bundle; document how certificate and credential rotation recover an offline device. HMAC secrets must not appear on the OLED, in routine logs or in source control. Hardware key rotation is provisioned locally; clients do not fetch a new secret through config. During 24-hour key overlap both designated keys work; after that, a disconnected device needs reprovisioning.

POST /hardware/heartbeat at approximately 300 seconds with jitter; include firmware version, queue depth, sensor epoch, time quality and uptime. Last-seen is liveness evidence, not proof that all events were uploaded. Reconnect backoff: 1, 2, 4, 8 seconds then capped 60 seconds with jitter, honoring Retry-After. Never retry a terminal state rejection as a new punch without human action.

## Hardware acceptance evidence

Provide UART bench results, verified P-256-free HMAC fixture, successful CA validation, intent/button behavior, power loss during capture and acknowledgment, repeated identical event upload, queue full behavior, sensor replacement/rebinding and offline review results. Show the exact screen text for accepted, queued, review, rejected and unavailable. Firmware must compile for the actual chosen board, and fault tests must run on the real hardware.

