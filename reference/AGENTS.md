# Repository implementation instructions

## Objective and authority

Implement the attendance system described by architectur.md, api.md, openapi.json and phases.md. These are specifications; do not report that production software exists merely because documents or mocks exist. Read the relevant handoff before changing a module. The user's current directions take precedence. If documents disagree, record and resolve the specific conflict rather than silently choosing incompatible client/server behavior.

## Structure and scope

Use apps/api (Node/TypeScript/Express), apps/web (React/Vite), apps/mobile (Flutter), firmware/esp32, packages/contracts, infra and tests/integration. Begin with a modular monolith and PostgreSQL. Choose supported dependency versions at implementation time and pin lockfiles. Do not add microservices, face recognition, payroll, automatic OUT, hardware toggles or direct client DB access to satisfy imagined future requirements.

Automated subagents may be used only when the human user explicitly asks for delegation. Human friends may implement the assigned app/hardware/web work packages against the same contract.

## Correctness invariants

- Every punch has explicit intent. Initial state is OUT. Accepted transitions alternate, using a locked per-employee state row and expected state version.
- Exact retries reuse the same idempotency key and bytes. Verify identity/signature before receipt replay. Persist the event, projection and result atomically. Same key with different bytes is a conflict.
- Offline or delayed terminal events never automatically mutate current attendance. They enter durable review with immutable capture evidence.
- Fingerprint identity is scoped to terminal, sensor epoch, slot and binding revision. Never map stale queued evidence to a slot's new employee.
- Corrections append decisions and rebuild sessions transactionally. Preserve original observations and audit history. Require a reason and explicit acknowledgment of a changed current state.
- Do not infer a departure time from midnight or a scheduled job. Mark stale sessions for review.
- UTC storage and outlet IANA timezone conversion are required. Use half-open local report ranges and split midnight overlaps correctly.

## Security boundaries

Clients call only the API. Keep DB, QR and HMAC secrets out of client code and repository. Verify current account/session/membership/device state on relevant requests. Enforce own-outlet personal data and writes in the API. Never treat UI visibility as authorization. Use exact signed body bytes as specified in api.md; do not invent an alternative serialization on one client.

Use a private DB schema, separate migration/runtime privileges, parameterized SQL, strict schema validation, secure browser refresh cookies, CSRF/Origin checks, rotating refresh tokens and admin MFA. Use TLS verification on real ESP32 firmware; no insecure certificate bypass. Redact secrets, photos and location from routine logs. Seed only fake employees with development credentials provided outside committed files.

## Work sequence and contracts

Implement phases in order until their dependencies are met. Maintain openapi.json, generated routes.md and team examples together. Schema/route changes need a migration or contract version note and client impact list. An API fixture or mock must be labeled as a mock. Never expose undocumented endpoints to clients. Preserve request/response error shapes and terminal acknowledgment semantics.

## Verification and reporting

Run only tests appropriate to the changed behavior and required gates. Attendance concurrency and idempotency require real PostgreSQL integration tests. Cross-client signing requires shared golden fixtures. Hardware durability requires actual power-loss and sensor tests. Do not claim a physical-hardware test passed based on a simulator.

Report implemented behavior, commands/checks actually run, failures and material limits. After sufficient verification, deliver the phase result. Deployment, broad data deletion and external publication require the user's relevant authorization. Never commit secrets or push changes merely because a phase mentions deployment.

## Recovery and operations

Maintain migrations, rollback guidance, job deduplication, alerts and restore instructions. Backup validity requires an isolated restore, not just upload success. Record measured quotas/prices instead of repeating Version 1.0 estimates. Preserve unrelated user edits and use explicit paths for file operations.

