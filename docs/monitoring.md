# Markora monitoring and alert preparation

No external monitor/subscription/notification destination has been created. Assign owner/on-call recipient and provider monitoring permissions privately before activation; no messages are sent by this implementation task. Display actual null/unconfigured status until measurements exist.

| Signal/source | Check/initial owner-reviewed threshold | Response |
|---|---|---|
| Public `/api/v1/health/live` | HTTPS200/data.statusOK every5min | Investigate Function/platform errors after2 failures; no secrets/DB internals in response |
| `/health/ready` |200 only after private runtime-role/head check |503 for DB/auth configuration/privilege/head problems; page on2 failures, inspect sanitized backend logs |
| Vercel runtime logs/Observability |5xx/timeout frequency, p95latency, invocation/CPU/memory and billing utilization | Establish baseline in staging; investigate sustained5xx>1%/5min; actual quota and latency unknown |
| Supabase database/connection metrics | storage/database/WAL versus actual plan; active server/pooler clients and queuing | Review at70%, alert80%, urgent90% quota/client capacity; confirm provider actual limits and disk/read-only behavior, not only table bytes |
| Auth/security |429 rate, refresh reuse/family revocation, CSRF/Origin/device denials, audit | Investigate unusual spikes; keep request/user/run identifiers redacted as policy requires; no raw bodies/tokens |
| Archive jobs/API manifests | COMPLETED+failed_count0, verified current source and file checksum | Page on FAILED/verification error; separately alert if completed local previous day remains dirty/unverified beyond agreed03:00IST settlement window |
| Missed schedule | independent monitor of last completed archive and pending/remaining dates | Alert even if GitHub had no run/dropped run; manual UUID retry/catch-up. Workflow job success alone is insufficient |
| Dropbox | OAuth/metadata/download/revision/SHA256 failures | Preserve source/failed reasons, repair/rearchive; never enable purge after upload-only success |
| Full backups | verified encrypted upload age, checksum, bytes/retention quota | Alert latest verified backup older26h; never delete old copy before newer verified copy; actual backup automation UNVERIFIED |
| Restore evidence | isolated drill timestamp/build/head/key recovery, measuredRPO/RTO | Flag missing/failed/expired owner-agreed drill. Uploaded CSV/dump is not a green restore status |
| Device/display liveness | measured heartbeat/last-seen/queue depth/review counts | Contact outlet/friends; delayed/offline observations stay review, never infer OUT |

Use existing `GET /super/system-status`, authorized archive API and private job/attempt records for available application measurements. Provider billing/storage/connection metrics and independent alert delivery require account access. Test a synthetic failed archive, missed-run condition, readiness503 and alert delivery in authorized staging before claiming monitoring acceptance. Avoid selecting queue credential headers or returning private SQL/connection configuration in any health/status response.
