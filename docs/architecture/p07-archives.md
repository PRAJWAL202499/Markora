# Markora P07 — private archives and exact retention

> Historical phase snapshot. Current contract0.8.0 and consolidated semantics are in docs/contracts/api.md, app.md and hardware.md; current hosting/operations are in docs/deployment.md.

P07 extends the existing Express/React/private PostgreSQL architecture. Contract **0.7.0** has **83 paths / 89 operations**; migration **0007_private_archives** brings the schema to **44 tables**. P08 is deferred. Local automated acceptance and external acceptance are recorded separately in [P07 acceptance](../acceptance/p07-archives.md).

## CSV source and format

One file represents one outlet-local business date. Its path is `<DROPBOX_ROOT_PATH>/AttendanceArchive/<outlet_code>/<YYYY>/<MM>/attendance_<outlet_code>_<YYYY-MM-DD>.csv`, relative to the private Dropbox App Folder. A blank root means the App Folder root. Clients provide only an archive UUID; they cannot select a Dropbox path or URL.

The schema is **markora.attendance.csv.v1** and the source projection is **markora.attendance.projection.v1:<SHA-256>**. `csv.ts` defines the ordered header:

```text
schema_version,source_projection,outlet_id,outlet_code,outlet_name,timezone,local_date,generated_as_of_utc,
record_type,record_id,employee_id,employee_code,employee_name,session_id,in_event_id,out_event_id,event_id,
hardware_receipt_id,hardware_event_id,hardware_device_id,hardware_sequence,sensor_epoch,sensor_slot,binding_revision,
capture_mode,time_quality,intent,source,status,review_status,effective_at_utc,captured_at_utc,received_at_utc,
starts_at_utc,ends_at_utc,local_start,local_end,overlap_seconds,projection_version,decision_id,previous_decision_id,
actor_id,decision_at_utc,reason,correction_id,correction_side,escaped_fields
```

The actual header occupies one CSV row. UTF-8 encoding, fully quoted fields, CRLF endings and byte-order sorting by `(record_type,record_id)` make serialization deterministic. Formula-leading text receives an apostrophe; `escaped_fields` identifies those columns so the strict v1 parser can restore original text, including existing apostrophes, quotes and embedded newlines. The projection hash is calculated before inserting its own value. SHA-256 over the final bytes is recorded separately in the manifest. Limits are 4 MiB/file, 100,000 records and bounded source queries; excess work fails closed.

Records include `DAY`, `SESSION`, `EVENT`, `HARDWARE`, `EVENT_DECISION`, `HARDWARE_DECISION`, `REVIEW`, `REVIEW_NOTE`, `CORRECTION_EVENT`, `CORRECTION_SESSION` and `CORRECTION_OPERATION`. Every completed date has a `DAY_METADATA` record, including an empty day. This is date metadata, not an absence record. Employee ID, login and name identify the authorized attendance register; passwords, tokens, contact information and biometric templates are excluded.

Actual accepted/pending/rejected/voided/incomplete distinctions and capture/receive/effective times are retained. Sessions use half-open IANA day boundaries and clipped overlap seconds. `local_start`/`local_end` are allocation boundaries; an open session keeps actual `ends_at_utc` and `out_event_id` empty and remains incomplete. No OUT, absence or finalized worked duration is invented. `generated_as_of_utc` is the deterministic business-day-end instant. Actual generation/upload/verification times are manifest/attempt timestamps, so rerunning identical source does not alter CSV bytes.

## Verification, changes and job recovery

`ArchiveService` reads a consistent source projection, records an attempt, then uses fixed server-side Dropbox OAuth/API endpoints. OAuth requests exactly `files.content.read`, `files.content.write`, `files.metadata.read` with offline access and PKCE. Refresh grants supply short-lived access tokens. Public/shared links are never created.

Upload uses add mode for a new path and conditional update with the observed revision for an existing file, with autorename disabled. The adapter verifies display/lowercase path, file ID, revision and byte size, then downloads that exact ID/revision and compares SHA-256. Only a successful current-source transaction sets `VERIFIED`, clears dirty, and records verified source version/schema/projection. `UPLOADED` is insufficient. An upload followed by failed database persistence is recovered by inspecting and hashing the deterministic existing object; identical bytes need no second upload.

Unique outlet/date manifests, ordered row locks, the existing administration gate and 120-second job leases prevent conflicting persistence. Lease tokens fence old workers. Expired lease takeover marks an abandoned RUNNING job `FAILED / JOB_LEASE_EXPIRED`. Run IDs are shared across job names and cannot be reused with changed input. Completed invocations replay their durable result; failed invocations can retry with identical input. Each job has a shared 45-second remote-request budget, ten-second individual requests, bounded dates and a visible remaining-work flag. The Vercel Function limit is 60 seconds; actual provider acceptance is external.

Source invalidation triggers cover retained attendance, reviews, correction details and register metadata. An archived outlet's code/timezone becomes immutable to preserve file identity and historical cutoffs; name changes dirty its manifests. Accepted corrections mark affected retained dates dirty and increment required source versions. New generation rechecks the current projection before verification. Failed download/retention cloud checks conditionally invalidate only the observed version/hash/revision/generation and record the specific error; newer or in-progress work is preserved. Archive jobs discover completed missing/dirty dates and back off failed generations exponentially, capped at one hour, respecting bounded Dropbox retry delays.

## Dependency-aware retention

`business_day_end_utc = (business_date + 1)::timestamp AT TIME ZONE outlet.timezone`; then `purge_not_before = business_day_end_utc + INTERVAL '168 hours'`. The SQL functions force UTC for elapsed arithmetic. Each related date must have reached its cutoff and have a clean, current verified archive that is rechecked against Dropbox and current SQL source during this run. DST days can have 23 or 25 hours; the added retention interval is always 168 elapsed hours.

Before deletion design, the disposable database catalog was inspected. The implemented guard expects the actual eleven relevant FK dependencies, including circular hardware/event references and the self-referencing decision chain. Unexpected constraints block work with `UNKNOWN_DATABASE_DEPENDENCY`; real constraints still cause rollback if dependencies change after planning. Source loading stops at 50,001 rows per source table with `RETENTION_PLAN_TOO_LARGE`, rather than silently omitting records.

Connected deletion groups cover sessions/events, hardware links/supersession, decisions, reviews/notes and processed outbox entries. Open/incomplete sessions, unresolved reviews, unexpired correction previews, current state, unprocessed outbox work and other dependencies block the required source. Employee projection dependencies are retained conservatively for unresolved review/correction work. Every date of an overnight group must be verified and included in the batch. Least recently checked dates are prioritized so old exceptions do not repeatedly monopolize a small batch. Reasons remain date-specific, including the original cloud failure alongside `ARCHIVE_DIRTY`.

Dry-run defaults to true and performs no deletion or tombstone insertion. Its ledger and manifest check metadata record proposed counts and blockers. Destructive work uses **markora_retention** via a separate TLS connection; runtime cannot assume this role or delete immutable observations/decisions/audit. Production additionally requires an unused, unrevoked, unexpired owner approval tied to the execution UUID, with a maximum row count and lifetime of one hour. Only the private migration owner can issue/revoke approvals. A Job token or super-admin session cannot issue one.

One transaction takes the exclusive administration gate, locks manifests, reloads dependencies, checks cloud proofs/current projections, chooses complete groups within the row cap, writes compact tombstones, trims eligible correction snapshot detail, deletes in FK order, updates exceptions/owner use and finishes the job ledger. Any failure rolls all of this back. The deletion order is review notes, reviews, hardware decisions, event decisions, sessions, processed outbox, hardware observations, attendance events; deferred event-to-hardware constraints support the circular link. `correction_history` result counts mean rows whose detail was trimmed, not deleted history rows.

State, users, outlets, devices, memberships, bindings, QR keys, manifests, APP/correction receipts and security/admin audit are preserved. Essential hardware ID/sequence/payload-hash/acknowledgment tombstones preserve retry responses and sequence conflicts; event identity tombstones and compact purged session intervals prevent replay or corrections overlapping erased intervals. No new audit/replay deletion period is selected. The source's 90-day receipt protection remains intact.

After a partial purge, SQL stores only CSV row identities for removed detail. Re-archiving a retained exception downloads and verifies the existing private revision, merges its frozen rows with current retained source, and verifies new bytes. This preserves already purged employee A while correcting retained employee B. Missing/corrupt frozen source blocks regeneration and further purge; a CSV is never re-imported as an editable database timeline.

The archive UI shows current verification, retry metadata, retained exceptions and CSV-only history. Express rechecks actor/session/outlet authority before file access and again before return, audits each authorized attempt and outcome, and sends a safe `text/csv` attachment with no-store caching. Cross-outlet denial reveals no private path or data.

CSV registers remain separate from encrypted full PostgreSQL backups, offline encryption/master-key recovery and isolated restore evidence. [Operations](../archive-retention-operations.md) preserves those gates and explains normal VACUUM/ANALYZE and page reuse.
