# A5 Dropbox export design for joint approval

The backend owner approved the design direction on 6 December 2026. Client-owner approval is pending. The paths below use the existing shared API contract. The proposed response details and database fields are included so both owners can agree before implementation.

## B5 client compatibility

Use the super-admin session for all Dropbox and export screens. Use `GET /settings` and `PATCH /settings` with ISO weekday `weeklyExportDay` (1 is Monday) and `weeklyExportTime` (24-hour `HH:mm`). Times are in Asia/Kolkata. Display an unconfigured schedule when the two values are null. The first save needs both values.

| Existing route | Proposed behavior |
|---|---|
| `GET /dropbox/status` | Return `connected`, `lastSuccess`, `lastError` and `nextRun` in `data`. Optional timestamp and error values are nullable. `nextRun` is when the next scheduled job becomes due, in UTC. |
| `POST /dropbox/connect` | Return `data.authorizationUrl`. Navigate to it in the browser using the signed-in web session. |
| `GET /dropbox/callback` | Validate and consume the single-use state tied to the same admin session, then redirect to the configured web settings page. Reload status after returning. |
| `POST /dropbox/disconnect` | Disconnect the organization's authorization and return `data.ok`. Existing archive files and job history remain accessible to the Dropbox account owner. |
| `GET /exports` | Standard paginated response. Accept `type=WEEKLY/MONTHLY` and `status=QUEUED/FAILED/SUCCEEDED`. Each item has `id`, `type`, `periodStart`, `periodEnd`, `status`, `attempts`, `revision`, `path`, `lastError` and `lastSuccess`. Period dates are inclusive. Error text is safe to display. |
| `POST /exports/:id/retry` | Requeue a failed job and return that job. Refresh history to see its eventual outcome. |

Show `EXPORT_FAILURE` in the existing super-admin notification bell. Its `relatedId` is the export job ID. Use the existing notification read route. The email verification and password recovery handoff is documented in the backend README.

## Scheduling and export behavior

- A server-to-server HTTPS POST with a dedicated Bearer secret processes due work. The operator can choose a provider that supports secret request headers, a Render cold-start timeout, and recurring invocations. The endpoint is for the scheduler and is separate from the client routes. Each trigger processes a bounded amount of work, and the database keeps enough state for later triggers to catch up missed periods.
- Weekly exports become due on the organization's chosen day and time. The date range ends on the previous local calendar day and continues from the last weekly job's end date. Allow any still-open checkout windows to close before generating the detail, including overnight shifts. Keep already assigned periods intact when the weekly settings change.
- Monthly summaries become due at 00:00 Asia/Kolkata on the third day of the following month. Use the previous calendar month. Reuse the dashboard's calculations and CSV escaping for both types. Files include attendance reporting fields and exclude audit reasons, account passwords and tokens.
- Use one stable path per tenant, report type and period. Dropbox uploads overwrite the same path with automatic renaming disabled. Record failures with safe text and notify the super admin. On individual, review or bulk corrections, queue a new revision for every covering export job in the attendance transaction. If a correction arrives during processing, the newer revision remains due. Preserve all Supabase attendance under the 35-day target.

## Proposed database fields

Continue to use `organization_settings.weekly_export_day` and `weekly_export_time`.

| Table | Proposed columns and constraints |
|---|---|
| `dropbox_connections` | `organization_id uuid` primary key and tenant FK. `account_id text`, `encrypted_refresh_token bytea`, `connected_at timestamptz`, `next_weekly_at timestamptz` and `next_monthly_at timestamptz`. Use a nullable credential for a disconnected organization while retaining scheduling position and history. |
| `dropbox_oauth_states` | `state_hash text` primary key, `organization_id uuid`, `user_id uuid`, `session_hash text` and `expires_at timestamptz`. Tenant and user form a composite FK. Atomically consume state on callback. |
| `export_jobs` | `id uuid` primary key, `organization_id uuid` tenant FK, `type text`, `period_start date`, `period_end date`, `due_at timestamptz`, `revision integer`, `path text`, `status text`, `attempts integer`, `last_error text`, `last_success timestamptz`. Unique tenant, type and period; status/type checks; index by status and due time. |

Refresh credentials are encrypted and authenticated with a server-held key using tenant ID as associated data. Dropbox app credentials, the encryption key, and the trigger secret remain on the server.

## Dropbox setup for the eventual live test

Create one Scoped Access app in the [Dropbox App Console](https://www.dropbox.com/developers/apps) and select **App folder**. In **Permissions**, enable `files.content.write` and save. In **Settings**, copy the app key and secret into the proposed server variables `DROPBOX_APP_KEY` and `DROPBOX_APP_SECRET`. Register the exact API callback URL ending in `/api/v1/dropbox/callback` and set it as `DROPBOX_REDIRECT_URI`. Set `DROPBOX_SETTINGS_URL` to the application's HTTPS settings page on `WEB_ORIGIN`. Generate a dedicated random 32-byte Base64url key for `DROPBOX_TOKEN_KEY` and another for `EXPORT_TRIGGER_SECRET`. Each test organization then authorizes its own Dropbox account through the connect flow. Enable additional test users in the App Console if the app is still in development mode. [Dropbox OAuth and offline access](https://docs.dropboxapi.com/dropbox-api/docs/oauth)
