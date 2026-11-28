# Markora P07 — private operator and retention operations

These commands/runbooks are implementation deliverables. No live OAuth onboarding, hosted migration, schedule, deployment, backup/restore drill or production purge was performed. Live external checks remain **UNVERIFIED**. Current P08 contract is 0.8.0; P09 hosting/scheduler/secret and recovery preparation is in [deployment](deployment.md) and [operations](operations-runbook.md).

## Private configuration and migration

Use the existing dedicated Supabase/Vercel deployment and secret-management model. Only names are documented: `DROPBOX_APP_KEY`, `DROPBOX_APP_SECRET`, `DROPBOX_REFRESH_TOKEN`, `DROPBOX_ROOT_PATH`, `JOB_TOKEN`, `RETENTION_DATABASE_URL`, plus existing database/authentication/operator names. None belongs in a `VITE_` variable, browser code, committed file, report or log. `.env.example` has blank credentials. `JOB_TOKEN` is a server-only random 32-byte unpadded base64url value, sent as `Authorization: Job <token>`.

Bootstrap now creates non-elevated `markora_migrator`, `markora_runtime` and **markora_retention**, without configured passwords. On an existing dedicated project run the reviewed bootstrap before migrating 0007. Provision each password in a private operator session using `\password`, never an argument/history-bearing SQL statement. `MIGRATION_DATABASE_URL` uses the migration owner's direct/session-mode connection on 5432; runtime and retention use their respective role/project usernames on the shared transaction pooler at 6543, with verified TLS and the same dedicated project. Retention is optional for normal serving/dry-run; deletion fails without the isolated connection.

Run `npm run db:bootstrap`, `npm run db:migrate`, `npm run db:verify`, `npm run db:ready` in the authorized target environment. Head is `0007_private_archives`; migrations 0001-0006 remain byte/checksum unchanged. No startup migration or automatic down/reset script is added. Preserve applied SQL checksums; resolve failed migrations transactionally and use reviewed forward migrations or isolated restore after successful application.

## Offline Dropbox onboarding

Create a private Dropbox scoped **App Folder** app where possible. Enable exactly content read/write and metadata read. Register the exact redirect URI `http://127.0.0.1:53682/dropbox/callback`. Configure app key/secret privately in the operator environment before obtaining a refresh token. The runtime requires all three credential values together; initial onboarding intentionally avoids runtime configuration loading.

From a private interactive terminal:

```powershell
npm run dropbox:authorize -- --output .private/dropbox-onboarding/refresh.env
```

The output directory must be new and directly inside `.private/`; existing directories/files and traversal paths are refused. On Windows its inheritance is removed and access is granted to the current user and SYSTEM before writing; POSIX creation uses 0700/0600 modes. `.private/` is Git/deployment ignored. The command prints only the authorization URL, never access/refresh tokens or app secret. Open that URL yourself, authorize the private test app, and return to the terminal. The loopback listener checks state and PKCE, consumes a callback once and times out after five minutes. It is operator tooling, outside deployed Express.

Transfer the saved credential to the existing approved server-secret store through private provider tooling. Set `DROPBOX_REFRESH_TOKEN`, complete all three server credential names, and optionally set `DROPBOX_ROOT_PATH` to a private prefix; blank uses App Folder root. Clear the temporary credential file according to owner secret-handling practice after confirmed transfer. Never paste it into a chat, print it, attach it to a report or publish a shared link. A later onboarding attempt needs a new output directory. If the command fails, it reports only a sanitized error category.

## Archive jobs and recovery

The protected endpoints are `POST /api/v1/jobs/archive-attendance` and `POST /api/v1/jobs/apply-retention`; [contract semantics](contracts/p07-archives.md) define their bodies/results. Normal archive input is `{run_id,max_dates}` with a fresh UUID, default ten/max 100 dates. Server time and each outlet's IANA timezone determine completed dates; clients cannot supply arbitrary archive dates/destinations. The initial outlet schedule target is 01:15 Asia/Kolkata after settlement. Scheduling is configured separately in the existing provider at deployment; no local timer or extra stack is installed.

Observe `job_runs`, `archive_attempts`, manifest status/source versions, last error and next retry. Rerun failed/interrupted work with the same UUID and identical body to retain idempotency, or use a new UUID for a later scheduled invocation. Completed run IDs replay their original result. Dirty/failed dates stay blocked for purge; backoff and remaining-work flags support bounded catch-up. A 120-second lease allows crash recovery, and takeover records the abandoned run as expired. External requests share a 45-second budget and have ten-second individual timeouts; `vercel.json` allows 60 seconds. Verify actual plan/invocation limits and tracing on staging before enabling schedules.

A lost persistence result after a successful upload is safe to retry: the path/revision/downloaded bytes are checked and an identical object is reused. A correction requires re-archive/re-verification of affected retained dates. A missing/corrupt download makes only the observed manifest generation retryable. A fully/partially purged date with missing frozen CSV source requires incident recovery from verified backups/Dropbox history; it cannot be reconstructed from erased SQL detail.

## Dry-run and explicit production approval

Start with a fresh dry-run UUID and `{run_id,dry_run:true,batch_size:500,max_dates:10}`. Inspect eligible/blocked/skipped **dependency groups**, per-date reasons and proposed table counts. Dry-run writes job/check metadata but does not delete source or insert tombstones. `correction_history` counts represent snapshot-detail trims. Never interpret age or an upload HTTP success alone as eligibility.

Resolve blockers through existing review/correction workflows; never close an open session or erase a review merely to enable purge. Required source remains visible as a retention exception. A group larger than the row cap is skipped with `BATCH_LIMIT`; all dates of overnight dependencies must fit a selected batch. Plan limits fail closed. Measure actual workload before choosing an approved cap.

Before **any production execution**, the owner must accept the exact elapsed retention policy for operational/legal attendance disputes, inspect a recent dry-run and confirm encrypted full-backup/isolated-restore/key-recovery readiness. Choose a **new execution UUID**: changing a completed dry-run to destructive input under the same UUID is an idempotency conflict.

After independent owner verification, a private migration-operator terminal can issue one approval. Supply the real reviewed owner/reason privately; the following variables are operator inputs, not configured defaults:

```powershell
$markoraExecutionId = [guid]::NewGuid().ToString()
$markoraOwnerName = Read-Host 'Verified owner name'
$markoraOwnerReason = Read-Host 'Approved retention reason'
npm run retention:approval -- issue --run-id $markoraExecutionId --owner $markoraOwnerName --reason $markoraOwnerReason --max-rows 500 --expires-minutes 30 --authorize-owner
```

The returned approval ID is bound to this UUID, capped at 500 affected rows and expires after 30 minutes. The helper enforces at most 5,000 rows and one hour. The authorized caller may then submit `{run_id,dry_run:false,batch_size,max_dates,owner_approval_id}` with that execution UUID/approval. The job checks current authority, cutoff, cloud/source proof and dependencies again under locks; approval use, deletion and the final ledger commit together. No production invocation is authorized or executed by this implementation task. An approval that deletes no rows remains unused, but a completed run ID still replays its result.

To revoke an unused approval, use `npm run retention:approval -- revoke --id <approval-uuid> --authorize-owner` in the private migration-operator terminal. Runtime, the isolated retention role, super-admin API and Job tokens cannot create/revoke approvals. Expired/revoked/used/mismatched approvals block new destructive execution. Completed purge retries only replay committed results. Late failures roll back tombstones, detail, manifests, owner use and final job counts together.

## PostgreSQL maintenance and separate recovery gates

Approved deletion preserves current state/configuration, manifests, essential replay guards/acknowledgments and security/admin audit under their separate policies. APP/correction receipts and their 90-day protection remain intact. Correction history identity/reason/version and receipts remain, while eligible before/after detail is trimmed. Frozen rows stay in the private CSV rather than a duplicate SQL history ledger.

Allow normal autovacuum to reclaim dead tuples and reuse pages. If measured churn warrants it, an authorized operator can run ordinary `VACUUM (ANALYZE)` on affected attendance tables outside a transaction during a suitable maintenance window. Compare `pg_total_relation_size`, index/table bloat, dead tuples and actual provider quota before/after. SQL DELETE can free reusable pages without shrinking the physical volume. **Do not schedule VACUUM FULL**; its rewrite/locking/free-space requirements make it a separately reviewed exceptional operation. No maintenance command was executed on production.

CSV files are attendance registers, not full backups. Preserve Version 2.0's encrypted PostgreSQL dump via compatible direct/session tooling; deployment holds only the public age recipient, with the private encryption key offline. Back up data/schema/migration revision and a redacted configuration manifest; separately recover master/QR/device keys under owner control. Size backup retention against actual encrypted bytes/quota; verify a newer uploaded checksum before deleting an older backup and alert when the latest verified backup is older than 26 hours. Perform isolated restore drills including roles/extensions/constraints, representative timelines, projections, API boot and key recovery. A dump existing in Dropbox is not restore evidence. These full-backup/restore/hosted alarm drills remain external/P09 gates.
