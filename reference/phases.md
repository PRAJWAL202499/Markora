# Implementation phases and acceptance gates

Version 2.0 | 16 November 2026

These phases implement architectur.md. They are work packages, not claims that the application already exists. Do not estimate dates until the team, actual hardware and hosting are confirmed. Each phase finishes with a runnable result, evidence and remaining risks.

| Phase | Owner | Deliverables | Gate |
| --- | --- | --- | --- |
| 0. Contract and bench | Backend lead + app/hardware owners | Validate OpenAPI, select dependency versions, confirm Android fleet, sensor capacity/protocol, intent controls, RTC/trust anchors, local PostgreSQL and mock server | App and firmware consume the same example fixtures; real sensor enrollment/match works; unresolved procurement choices recorded |
| 1. Foundation and provisioning | Backend | TypeScript API, migrations, auth/activation/refresh/MFA, live RBAC, outlets/employees/devices, minimal super admin provisioning, structured errors and audit | Role/ownership negative tests, refresh reuse test, private DB access test, non-default secrets and rollback procedure |
| 2. Attendance engine | Backend | Locked state transitions, immutable events/decisions, session projection, idempotency receipts, challenges, history and correction preview/commit | App/HW same-intent race, same-key retries, body mismatch, crash-after-commit recovery, replay after expiry, cross-midnight reports and invalid correction tests pass |
| 3. QR and display | Web + backend | Single-use pairing, scoped display token, server QR rotation, clock alignment, offline screen and revocation | Expired/future/wrong-outlet token tests; old QR hidden at refresh deadline; copied token limitation documented |
| 4. Employee app | App | Activation/login, secure P-256 key, pending approval, approved device, fresh GPS and QR, explicit IN/OUT, signed punch, state/log cache | Real Android signature interoperates with backend fixture; timeout retry keeps exact body and key; 409 preserves intent; offline flow does not manufacture acceptance |
| 5. Hardware integration | Hardware + backend | Two intent controls, local match/enrollment, binding revisions, per-device HMAC, secure TLS, persistent ordered queue, sequence/time quality, batch acknowledgment | Real ESP32 signature fixture passes; power loss and dropped-response tests retain events; stale binding cannot identify new slot owner; offline events require review |
| 6. Admin review and reporting | Web + backend | Own-outlet employee management, device approvals, detailed timelines, cross-outlet aggregates, correction preview/commit, offline review and CSV export | Concurrent correction version conflict, cross-outlet write denial, CSV injection handling and total-hour recomputation pass |
| 7. Operations and production hardening | Backend + owner | Verified scheduler, encrypted backups, isolated restore, retention, monitoring, secret rotation, capacity/load measurement and deploy runbook | Successful timed restore; monitoring alarms exercised; key recovery documented; admin MFA enforced; production hosting/retention accepted |
| 8. Pilot and rollout | Entire team + outlet owner | One outlet operates alongside current attendance for about two weeks; daily comparison and device/network incident log | Every unexplained mismatch resolved, fallback rehearsed, headcount/hour reports checked, no silent queued acceptance, privacy notice and support owners assigned |
| 9. Optional evidence | App + backend | Private camera thumbnail, retention and authorized evidence viewing; optional evaluated attestation | Performance/storage measured; claims described as review evidence; no unsupported face recognition/liveness guarantee |

## Parallel work boundaries

After Phase 0 fixes the contract and Phase 2 establishes fixtures, friends can build hardware, mobile and web against the mock API simultaneously. Human team parallelism is expected; spawning automated subagents is optional and requires the user's request. Backend owns attendance decisions and schema. Hardware owns sensor protocol, local queue and display states. App owns capture, secure key storage, signing and retry UX. Web owns provisioning, reviews and reports. Any endpoint or schema change requires one coordinated contract revision and regenerated routes.

## Required meaningful tests

1. Submit simultaneous IN from app and hardware at the same state version: exactly one accepted event and one session; the other is 409, never an automatic OUT.
2. Retry the same authenticated mobile bytes after a committed response is lost and QR/challenge expires: the original success is returned. Changed bytes under the same key: 409.
3. Crash between DB commit and response; restart and recover the receipt. Crash before commit: no partial state/event/receipt.
4. Submit delayed hardware IN and OUT after a later app punch: both ingestion records need review; live state remains unchanged until valid reviewed reconciliation.
5. Remap slot 12 on sensor A and use a queued event with the old binding revision: retain old identity evidence and require review. Slot 12 on sensor B resolves independently.
6. Restart the terminal during queue persistence/upload and lose an acknowledgment: stable event IDs and sequence prevent duplicate attendance.
7. Revoke a phone, employee, display, hardware key or admin assignment: the next relevant request fails even if the JWT has time remaining.
8. Review an overnight IN/OUT interval and a backdated correction: local-day hours split correctly; invalid alternation/overlap/current-state changes cannot silently pass.
9. Forge a signature, modify GPS, use expired QR, reuse a challenge, send an unauthorized employee/device/event ID or a future request timestamp: reject with the specified error.
10. Recover a backup without access to production: confirm schema revision, encrypted field key recovery, session projections and API boot, with missing optional photos handled.

Use real PostgreSQL for transaction tests; an in-memory mock cannot establish locking behavior. Use contract fixtures to verify mobile DER ECDSA and terminal HMAC bytes. Run hardware fault tests on actual flash and sensor hardware. Do not add tests that merely repeat constants from implementation.

## Production acceptance

The owner signs off on outlet membership policy, explicit IN/OUT controls, geofence fallback, offline review turnaround, employee notice/alternatives, retention and operating budget. The technical lead supplies test results, measured storage, load results and restore evidence. If a gate fails, keep the pilot running beside the current system and record the concrete unresolved defect.

