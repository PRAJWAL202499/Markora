# Markora P05 + P06 — contract 0.6.0

> Historical phase snapshot. Current contract0.8.0 and consolidated semantics are in docs/contracts/api.md, app.md and hardware.md; current hosting/operations are in docs/deployment.md.

The shared Zod schema source and generated OpenAPI/routes describe implemented endpoints. Original Version 2.0 remains immutable in `reference/`. P02–P04 authentication, signatures, receipts and display wire formats remain compatible. Migration head is `0006_admin_operations`.

All personal attendance, reviews, corrections, exports and archives require a live browser administrator with confirmed, recently verified MFA and the correct outlet. Express validates Origin and session CSRF on every browser write. Super administrators may address any outlet. `/admin/reports/outlets` exposes only outlet metadata and `/admin/reports/summary` exposes only aggregates across outlets as explicitly permitted by Version 2.0. Those permissions do not authorize cross-outlet timelines or CSV exports for outlet administrators.

## Review and correction

`GET /admin/reviews` has outlet, status and signed pagination filters. Detail returns original terminal observation, sensor epoch/slot/binding revision, capture/receipt timestamps, canonical bytes/hash, historical binding ID and suggested identity alongside the current decision and append-only decision history. Unknown or currently unauthorized personal identities are withheld; current slot owners are never substituted.

Hardware acceptance uses employee correction preview/commit. Standalone hardware rejection appends a decision without changing attendance. Resolving a warning appends a reason and never closes a session. Pending hardware must first receive an attendance decision; resolving its note cannot hide pending evidence. Stale-session warnings can be acknowledged while the session remains flagged and open.

Correction operations are `ADD`, `ACCEPT_HW`, `REJECT_HW` and `VOID_EVENT` (1–100 operations). A reason of 10–1000 characters and the current `projection_version` are required. ADD is independently verified administrator attendance, with no synthetic hardware capture. Effective times must be nonfuture and lie within the employee's effective outlet membership. Each target must belong to the authorized employee/outlet; repeated targets, equal accepted timestamps, invalid IN/OUT alternation and cross-outlet sessions are rejected.

Preview returns complete retained before/after projections, changes, warnings, reason, version and a five-minute HMAC token binding actor, employee and normalized operation/reason data. Commit requires those exact fields, `preview_token`, `idempotency_key` and `acknowledge_current_state_change`. A change to current IN/OUT **or open-session identity** requires acknowledgment. Invalid/stale previews return meaningful 409 codes (`PREVIEW_INVALID`, `PREVIEW_EXPIRED`, `PROJECTION_CONFLICT`, `TIMELINE_INVALID`). The UI does not automatically retry or reverse a correction. An uncertain network commit permits explicit recovery using the identical request/key.

Employee state and configuration locks serialize concurrent commits across API instances and live punches. The transaction appends events/decisions/audit/history/receipt and replaces derived sessions atomically. Original captures, ingestion acknowledgments and events are never updated. Hardware VOID also appends a chained hardware decision. Stable IDs retain an unchanged open session's identity. Projection version increments on every correction; live state version increments only when current state/open identity changes. Removed projections remain in immutable correction history. Exact receipt replay is authorized before return; changed data under the same key conflicts.

The complete correction ledger has a 10,000-event guard; oversize requests fail explicitly. Monthly employee history and daily employee rows paginate with context-bound cursors. A changed projection invalidates monthly history cursors. Timelines and CSV disclose only currently authorized employee personal details; aggregates may include retained former-member sessions.

## Calendar reports and CSV

Dates are real ISO calendar dates. Summary and export use inclusive `from_date`/`to_date` with a maximum of 31 local days; daily detail is one local date. PostgreSQL converts each outlet's IANA local midnight independently to UTC. Intervals are clipped to half-open `[midnight, next midnight)` boundaries, including 23/25-hour DST days. Integer-second allocation uses cumulative rounding so a fractional interval split at midnight does not lose a second.

Accepted closed/reviewed duration, pending paired hardware duration, rejected paired hardware duration, voided former-session duration and incomplete elapsed duration are independent categories. Pending/rejected hours require consecutive known-time IN/OUT observations from one terminal, employee and disposition; unmatched/unknown observations are unquantified, never treated as zero-confidence accepted work. Open sessions use elapsed time as of the response, without an inferred departure. `currently_in` is explicitly a **current snapshot** even for historical dates. Review counts reflect open reviews associated with the selected day. No roster absence, lateness, payroll or statutory overtime is inferred.

CSV is `text/csv; charset=utf-8`, private/no-store, with a fixed safe attachment filename. Every cell is quoted, internal quotes doubled, and leading `=`, `+`, `-`, `@`, tab or carriage return is prefixed with a literal apostrophe. CSV contains separate interval rows (with category/overlap duration), immutable event/capture rows, UTC/local times, identifiers and source/version/generation metadata. Event rows have no duration, preventing duplicate summation. Detail bounds are explicit (100,000 records/rows), with an error instead of truncation.

Exports query only detail still retained in PostgreSQL, including visible unresolved/open-session exceptions. No archive rows are fabricated or read back into a live editable ledger. Exact `business_day_end_utc + interval '168 hours'` retention remains policy; P07 alone implements private verified Dropbox archival and gated purge.

## Operations hook

`POST /jobs/scan-stale-sessions` accepts a run UUID and either `Authorization: Job <JOB_TOKEN>` (server-only random 32-byte base64url token) or a live MFA super-admin browser with Origin/CSRF. An advisory lease prevents overlapping scans; repeated run IDs return their recorded result. Up to 500 overdue open sessions are flagged per invocation, default 16 hours (`STALE_SESSION_HOURS`, 1–168). A later invocation continues remaining work. The job never inserts OUT or changes attendance state. Failures attempt a durable FAILED record without inventing success; complete database outages may prevent that record.

`GET /super/system-status` measures database bytes and stale display/terminal counts and returns actual stale-scan evidence. Object storage, archive and backup/restore evidence remain unavailable/unconfigured, with nulls and explanations instead of fabricated health. `GET /admin/archives` is an authorized P07 integration hook returning `available:false`, an explanation and an empty list. No Dropbox client, scheduled archive, backup recording or purge implementation is added here.
