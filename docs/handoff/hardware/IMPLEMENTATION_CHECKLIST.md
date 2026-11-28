# ESP32/R307 acceptance checklist

**Baseline.** Markora API **0.8.0**. The independent OpenSSL harness and included host example are byte-level evidence. Actual ESP32 networking, R307 behavior and flash custody still need a physical acceptance run. Hosted staging is **NOT CONFIGURED**.

## Firmware delivery

- [ ] Configure the actual ESP32/R307 board and sensor library. Prove local enrollment/matching and clear, explicit IN/OUT controls. Ensure templates or images stay local.
- [ ] Provision an individual terminal identity and secret over the owner-approved secure local channel. Protect storage and avoid output of secrets. Support rotation and controlled revocation.
- [ ] Validate HTTPS certificate/hostname and use a trusted UTC clock, fresh signed transport nonce and exact endpoint paths. Fetch and validate configuration and bindings. Heartbeat reports real queue count and firmware/sensor state.
- [ ] Preserve the matched slot, sensor epoch, binding revision, capture time quality and explicit intent for every observation. Obtaining a fresh configuration must not change any queued fact.
- [ ] Persist items and sequence safely through reset/power loss, support at least 2,000 items, and handle overflow/storage damage visibly. Handle the 50-item and 256 KiB server caps.
- [ ] Parse, validate and reconcile every ack by UUID/sequence. Handle duplicate receipts, partial batch failures, clock errors, sequence conflicts and revocation. Durable receipt handling survives a local crash.
- [ ] Run **python hardware/examples/verify_golden.py** from the package and compare actual ESP32 signing input/output to the public fixture. Then exercise the registered terminal on the real network. [Signing verifier](HMAC_AND_NONCE.md)

## Observable bench and backend pass criteria

| Exercise | Required result |
| --- | --- |
| Physical enrollment and mapping | R307 enrolls and matches the authorized synthetic bench participant. The board supplies the actual slot, uses the current terminal epoch/revision, never transmits templates, and requires a deliberate IN/OUT choice. |
| Signed connection and rotation | On actual ESP32, verified TLS, signed config/bindings, clock tolerance and heartbeat pass. Tampered raw bytes, malformed encoding, old nonce, wrong terminal/key or clock outside tolerance fail with the expected code. An issued new key can send and the expired/revoked key cannot. |
| Live IN/OUT | Current mapping, trusted time and challenge produce ACCEPTED for explicit IN, then OUT after a fresh challenge. A single state transition and saved receipt correspond to each event. Duplicate item replay yields the same receipt even after challenge expiry. |
| Offline and delayed | Capture while disconnected, reboot and upload with a new nonce and original facts. Verify REQUIRES_REVIEW, unchanged live state, and a visible review. After an authorized decision, verify original acknowledgment plus changed current disposition. |
| Partial, out-of-order and crash | Simulate mixed durable and unacknowledged items, lost response, and power loss before send, after server commit and after durable local ack. Prove no lost unacknowledged capture, no extra accepted transitions and no new event ID or sequence used to hide a conflict. An out-of-order retained online observation can enter review. |
| Revocation/reset/reassignment | Check key and terminal revocation plus an actual sensor epoch reset and slot reuse. New mapping works. Old online binding is rejected and old offline observation stays tied to historical or unknown mapping. A revocation failure keeps unresolved queue items available for owner-directed handling. |

## Inputs needed from the owner

A reachable approved HTTPS base and dedicated credentials for the synthetic terminal, an assigned outlet with a disposable employee, admin support to create and reset the mapping, the actual ESP32/R307 hardware and its tested pin/serial configuration, a clock source, and the agreed flash security and operator workflow. Capture the firmware build ID, board/sensor identifiers, safe event/request references and the observed outcome for each case. [Smoke instructions](../shared/ENVIRONMENTS_AND_SMOKE_TESTS.md)
