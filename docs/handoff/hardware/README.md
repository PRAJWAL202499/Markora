# Markora ESP32 and R307 handoff

Implement the fingerprint terminal against **Markora API 0.8.0** at **/api/v1**. The R307 enrolls templates and returns a local match slot. The ESP32 collects explicit employee intent, records immutable capture facts to a durable queue, authenticates every request, and handles each acknowledgment. Markora manages terminal identity, slot mapping and attendance authority. Offline and delayed observations that require review leave live attendance unchanged.

~~~mermaid
flowchart LR
  Sensor["R307 enrollment and local match"] -->|Slot| ESP["ESP32 explicit controls, clock and durable queue"]
  ESP -->|"HTTPS + per-terminal HMAC"| API["Express validates identity and historical binding"]
  Owner["Admin provisions and binds sensor slots"] --> API
  API --> Live["Valid online action changes live attendance"]
  API --> Review["Delayed or offline observations await review"]
  API -->|Per-item receipt| ESP
~~~

## Build in this order

1. Verify ESP32 and R307 bench configuration, slot enrollment/matching and explicit IN/OUT controls. Establish secure local credential provisioning and a trustworthy clock before sending signed requests.
2. Get the owner's disposable terminal credential. Implement verified HTTPS, exact HMAC, new upload nonce, config and bindings reads, and heartbeat.
3. Keep terminal ID, sensor epoch, slot and binding revision in each capture. Use the challenge/event path for eligible online capture.
4. Implement persistent event identity and sequence, recording and replay before sending, offline capture, per-item acknowledgment, partial failure and power-loss recovery.
5. Run the included host golden verifier and the synthetic request walkthrough. Prove interoperability on an actual ESP32/R307 with the owner. Hosted staging is **NOT CONFIGURED**.

## Read in order

| File | Use |
| --- | --- |
| [API_REFERENCE.md](API_REFERENCE.md) | All six terminal routes, public probes, operator routes, field shapes and errors. |
| [TERMINAL_PROVISIONING.md](TERMINAL_PROVISIONING.md) | Credentials, secure store, rotation/revocation and heartbeat. |
| [FINGERPRINT_BINDINGS.md](FINGERPRINT_BINDINGS.md) | Enrollment, slot lookup, epoch, revisions and physical reset. |
| [HMAC_AND_NONCE.md](HMAC_AND_NONCE.md) | Signing bytes, timestamp, transport nonce, canonical item identity and fixtures. |
| [OFFLINE_AND_BATCH_SYNC.md](OFFLINE_AND_BATCH_SYNC.md) | Complete synthetic capture-to-receipt journey, durable retry and review. |
| [IMPLEMENTATION_CHECKLIST.md](IMPLEMENTATION_CHECKLIST.md) | Bench tests, deployed acceptance, and owner requirements. |

[Scoped OpenAPI](../shared/openapi-hardware.json) · [Synthetic journey JSON](examples/synthetic-journey.json) · [Shared environment and smoke tests](../shared/ENVIRONMENTS_AND_SMOKE_TESTS.md)
