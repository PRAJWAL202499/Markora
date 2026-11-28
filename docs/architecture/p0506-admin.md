# Markora — combined P05 + P06 implementation

> Historical phase snapshot. Current contract0.8.0 and consolidated semantics are in docs/contracts/api.md, app.md and hardware.md; current hosting/operations are in docs/deployment.md.

This extends the existing Express modular monolith, React/Vite application and private PostgreSQL schema. It reuses P02 account/authentication/device/terminal administration and P04 display provisioning and scoped QR display. No new dependency, external service, deployment or computer-use workflow is required.

Migration `0006_admin_operations` adds append-only attendance decisions, review notes, correction receipts and complete correction history, plus bounded stale-scan job records. Review items now also represent stale sessions. The runtime can replace derived sessions but cannot UPDATE/DELETE observations, decisions, correction history/receipts, review notes or audit. Original source-event timestamp/state-version uniqueness constraints are removed because voided observations remain immutable and historical admin corrections need not increment current state. Transactional projection validation enforces uniqueness/alternation of **accepted** events.

The correction coordinator locks configuration and employee state, validates actor/target membership and the preview token/version, appends decisions and replaces sessions before committing audit/history/receipt together. Hardware observations and original acknowledgments are never changed. Corresponding hardware VOID decisions keep terminal status and attendance status consistent. Stable session IDs preserve current open identity where possible; state version changes only when current state/open identity changes. Live P03 transitions still share the same administration/state locks.

Report reads start a repeatable-read transaction before any query so counts, intervals and employee rows come from one database snapshot. PostgreSQL resolves IANA local-day boundaries; cumulative integer-second overlap preserves totals at midnight. All duration categories are separate. Hardware duration requires consecutive valid, known-time paired observations; missing identity/time/partner remains unquantified. Current-IN counts are explicitly current snapshots.

The React attendance dashboard, reviews, correction builder/preview, monthly reports/history, safe CSV download and historical archive hook join the existing administration shell. Role-specific aggregate outlet selection cannot authorize personal exports. Existing loading/error/authentication states are reused. Correction conflicts disable stale commit controls and keep intent for deliberate refresh; uncertain commit transport offers recovery with the exact original body/key. Browser refresh remains memory-only and existing MFA/CSRF policy remains authoritative in Express.

The stale-session endpoint uses a transaction-scoped job lease and run-ID ledger. It flags at most 500 overdue open sessions per invocation without inserting OUT or changing live state. Defaults to sixteen hours, configurable independently of the locked exact 168-hour retention policy. No recurring scheduler, Dropbox integration or purge is installed in this phase.

Measured system status exposes current database size, device liveness and available scan evidence. Missing object-storage/archive/backup/restore measurements are explicit null/unconfigured values. Archive API/UI is an authorized availability hook for P07, returning no fabricated records.

New migration application follows the existing migration-owner runner; never edit an already applied historical migration. No hosted migration was applied. A future deployment rollback must keep the readiness migration head and application version consistent, preserve append-only records and use an authorized database snapshot/restore if schema rollback is necessary. Do not delete original decisions or alter `reference/` to roll back a UI deployment.

See `docs/contracts/p0506-admin.md`, `docs/acceptance/p0506-admin.md` and `docs/SOL_CONTEXT.md` for exact contracts, evidence and external gates. Next phase is **P07 — Dropbox archival and 168-hour retention/purge**, only when requested.
