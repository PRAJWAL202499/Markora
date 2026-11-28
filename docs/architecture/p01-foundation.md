# Markora — P01 architecture successor

> Historical phase snapshot. Current contract0.8.0 and consolidated semantics are in docs/contracts/api.md, app.md and hardware.md; current hosting/operations are in docs/deployment.md.

Revision 0.1.0, 18 November 2026. This records the implemented foundation under the unchanged Version 2.0 design and the user's deployment/scope overrides. It does not replace the immutable historical architecture.

## Boundaries

- apps/api/src/config validates server settings and credential/origin/pooler boundaries.
- apps/api/src/http provides request IDs, strict JSON parsing with raw bytes, errors, security headers and CORS.
- apps/api/src/logging emits redacted structured metadata; request bodies, query strings, credentials and driver messages/stacks are omitted.
- apps/api/src/db owns the pg pool, scoped client cleanup and safe readiness.
- apps/api/src/modules/health contains the only implemented HTTP routes.
- packages/contracts/src/index.ts is the schema source imported by both API and web; it generates active OpenAPI/routes.
- apps/web separates /admin, /admin/status and /display with shared Markora typography/status components and responsive neutral UI tokens. There are no approved logo assets or brand palette.
- database/ holds operator bootstrap, versioned SQL and privilege verification. scripts/ holds development/verification/operator tools; CI runs those tools without provider credentials.

The Vercel entry api/index.mjs exports the compiled Express application. Its module initializes only configuration, logging and a lazy bounded pool; it does not listen or read local files. The separate dev.ts entry listens for local development. Vercel serves Vite static output, with same-origin /api routing and admin/display rewrites. No Express.static, durable filesystem, in-memory business state, background scheduler or application-startup migration is used.

## P01 scope

Health uses /api/v1/health/live and /api/v1/health/ready. Liveness needs no DB. Readiness checks the actual runtime identity, privileges and migration head in a bounded read-only transaction; failure returns only a retryable 503 envelope. Request IDs are always generated server-side and match headers. Regular JSON is capped at 64 KiB with inflation disabled; the Version 2.0 256 KiB/50-item hardware boundary is to be added with the real hardware route in P03.

The admin/display routes are informational public shells with no personal or secret data. Login, MFA, live authorization, provisioning, employee/device state, signed punches, hardware, actual QR pairing/rotation, reports and archives are not implemented. The display shows no fake QR. Browser calls are health-only through Express. P02 must protect business access before any personal-data reads or writes are introduced.

## Permanent preservation and retention

All of reference/ is immutable, including the historical implementation prompt, OpenAPI, hardware documents and original architecture. docs/reference-integrity.json preserves P00 SHA-256/byte counts; `npm run reference:check` checks both inventory and bytes. Successors stay under docs/architecture/ or docs/contracts/; SOL_PROMPT_SEQUENCE.md is active.

The user's exact rule is `purge_not_before = business_day_end_utc + INTERVAL '168 hours'`. Business-day end means next outlet-local midnight in the configured IANA timezone converted to UTC. Seven elapsed 24-hour periods start there; do not count current date plus previous calendar dates. Purge also requires a private daily Dropbox CSV with verified checksum/revision/size/current source version and no unresolved review/correction/open-session/current-state dependency. Preserve state, essential audit/replay protection and manifests; never manufacture OUT or remove unresolved source rows. Archival/deletion implementation stays in P07.
