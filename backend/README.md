# Markora backend

## Run locally

1. Install Node.js 22 or later and create an empty local PostgreSQL database named `markora_dev`. Use a database account that can create schemas and install `btree_gist` in that database.
2. From `backend/`, copy `.env.example` to `.env` and set `DATABASE_URL` to your local database connection string. Set `WEB_ORIGIN` to your browser app's origin. Set `SEED_PASSWORD` to a private development password if you want sample accounts.
3. Run these commands from `backend/`.

   ```powershell
   npm.cmd ci
   npm.cmd run db:migrate
   npm.cmd run db:seed  # Optional, local databases only
   npm.cmd start
   ```

The API listens on `http://localhost:3000/api/v1` by default. Migrations track what has run and can be rerun safely. For hosted Supabase, get the direct connection URL from the project's **Connect** panel or select **Session pooler** for an IPv4-only network. Set `DATABASE_URL` without query parameters and point `DATABASE_CA_FILE` at the certificate downloaded from **Database Settings → SSL Configuration**. URL-encode special characters in the database password. Keep connection credentials in `backend/.env`.

## A1 client integration

The auth router supports `POST /auth/register`, `POST /auth/login`, `GET /auth/me`, `POST /auth/logout`, `POST /auth/change-password`, `POST /auth/verify-email` and `POST /auth/resend-verification` under `/api/v1`. Registration takes `organizationName`, `username`, `password`, `email` and `lateAllowanceMinutes`. Passwords set by users contain 15–128 characters. Organization codes and usernames are case-insensitive.

| Organization code | Super admin | Outlet admins | Employees |
| --- | --- | --- | --- |
| `999998` | `owner` | `admin`, `nightadmin` | `employee`, `nightemployee` |
| `999999` | `owner` | `admin` | `employee` |

Existing demo organizations keep their `demo-north` and `demo-south` codes.

The seeds start with `SEED_PASSWORD`. Employee accounts require a password change before accessing `/auth/me` or future protected routes. Changing a password revokes all sessions for that account. Rerunning the seed preserves existing accounts and passwords.

- Browser requests use `client: "web"` at login and `credentials: "include"` when calling the API. The secure HTTP-only cookie needs same-site web and API URLs, or a same-origin reverse proxy. Cookie writes require the configured `WEB_ORIGIN`.
- Mobile login uses `client: "mobile"` and returns `accessToken` and `expiresAt`. Use `Authorization: Bearer <accessToken>` on subsequent requests. Sessions expire in 12 hours.
- Recovery email is unverified until `POST /auth/verify-email` consumes its one-use token. The configured web URL receives the token in its `#token=...` fragment. The web client should read the fragment and submit `{ "token": "…" }` to the API.
- In development, blank Brevo settings leave recovery emails unverified while enrollment and login still work. If delivery fails, registration still returns the organization code and the super admin can request another verification email. A failed resend returns HTTP 503. See [Brevo setup and live acceptance](#brevo-setup-and-live-acceptance).

## Tests

Run `npm.cmd test` for HTTP and environment checks. For PostgreSQL integration tests, create a disposable local database named `markora_test` and set `TEST_DATABASE_URL` in `backend/.env.test` or your shell. The integration suite applies migrations and writes fixtures into that database.

```powershell
npm.cmd run test:integration
```

The integration tests serve the real Express router with disposable PostgreSQL. They mock Brevo and Dropbox HTTPS, including provider failures and retrying an upload whose response was lost. The suite sends no emails and writes no Dropbox files.

## Brevo setup and live acceptance

1. In Brevo, open **Settings → Senders, Domains & Dedicated IPs → Senders**. Add a sender you control and complete Brevo's verification or domain authentication. Set `BREVO_SENDER_EMAIL` to that verified address. [Brevo sender setup](https://developers.brevo.com/docs/getting-started-with-senders-and-domains)
2. In **Settings → SMTP & API → API Keys & MCP**, create an API key for Markora. Copy it directly into the server's `BREVO_API_KEY` setting. Use the HTTPS API key from this page. [Brevo transactional email API](https://developers.brevo.com/docs/send-a-transactional-email)
3. Set `EMAIL_VERIFICATION_URL` and `PASSWORD_RESET_URL` to the verification and reset pages on `WEB_ORIGIN`. For local API-only acceptance, the example URLs can be used and the tokens read from the address bar even if the web pages are pending. Keep `backend/.env` private and put production values in Render's environment.
4. Start the API with a disposable local database and register a test super admin using an inbox you control. Open the verification email, read the `#token=…` fragment and submit it to `POST /auth/verify-email` as `{ "token": "…" }`. Confirm that repeating the request returns 400. Use `POST /auth/resend-verification` with a signed-in super-admin session if delivery failed.
5. Sign in and retain one session for the revocation check. Call `POST /auth/forgot-password` with `organizationCode` and `email`. It returns `{ "data": { "ok": true } }` for valid input regardless of account eligibility or mail delivery. Confirm the reset email arrives, and submit its token and `newPassword` to `POST /auth/reset-password` within 15 minutes. Confirm a second use returns 400, the retained session returns 401 from `/auth/me`, the old password fails, and the new password signs in. Request a second link, wait more than 15 minutes, and confirm the expired link returns 400. Enter passwords and tokens in a private local API client or masked prompt and exclude them from screenshots, transcripts and logs.

The B5 web client needs verification, forgot-password and reset-password pages. Read the token from the link fragment, remove it from the URL with `history.replaceState`, and submit it in the JSON request body. Offer recovery to super admins. Display a generic confirmation on forgot-password and return to sign-in after a successful reset.

## A3 device, kiosk and attendance integration

Apply migrations 006–008 before starting this backend version. Set a dedicated `ATTENDANCE_QR_SECRET` in the API environment. Generate the value with `node -p "require('node:crypto').randomBytes(32).toString('base64url')"`. Keep it server-side. An API without the key can still serve A1 and A2 routes, while QR issuance is unavailable.

The super admin registers a kiosk in its outlet and configures the refresh interval (5–30 seconds, default 30). Pair via the trusted web origin, then include credentials on kiosk QR reads. For local development use `localhost` for both web and API. Use HTTPS for production. Employees use mobile Bearer sessions and approved device keys. Use the action-specific work date from `/attendance/me/today` in the signed request.

See the [A3 technical contract](../docs/A3_TECHNICAL_PROPOSAL.md) and [signing vector](../docs/A3_SIGNING_VECTOR.json) for the wire format and client handoff.

## A4 admin attendance integration

Apply migrations 009–010. The attendance, audit, review, monthly report and notification endpoints use the admin's organization and outlet from the session. A super admin can filter across outlets. See the [shared routes](../docs/API_CONTRACT.md#attendance-and-reviews).

- For corrections, send `status`, `reason` and a unique UUID `requestId`. Leave a timestamp field out to preserve its value. Resolve a missing checkout even if the actual checkout time is unknown. The same request ID with the same action and values safely replays its result.
- Bulk preview accepts `employeeIds` or `selectAll: true` with the selected outlet and optional `shiftId`. Use the same screen for ordinary and holiday attendance. Confirm the displayed preview with its `previewId` and a new `requestId`. Checkout reviews flagged in preview need individual resolution. The V4.1 workflow keeps timestamp edits in individual corrections.
- Use `status=OPEN` in the reviews queue. Resolve attendance reviews via `/reviews/:id/resolve`. Approve or revoke a device review via the existing device endpoints using its `deviceId`. Reading a notification via `/notifications/:id/read` updates the bell only for that user.
- Fetch `/reports/monthly?month=YYYY-MM` for live totals. Add `throughDate`, `outletId` or `employeeId` as needed. Monthly and daily downloads support `format=csv` and `format=xlsx`.

## Dropbox credentials and B5 integration

In the [Dropbox App Console](https://www.dropbox.com/developers/apps), create a **Scoped access** app with **App folder** access. In **Permissions**, enable `files.content.write` and save. In **Settings**, copy **App key** and **App secret** into the API's private environment. Add the exact OAuth callback URL under **Redirect URIs**. Enable each additional test Dropbox account from the console while the app is in development mode. Each organization authorizes its own account through the web flow. [Dropbox OAuth](https://docs.dropboxapi.com/dropbox-api/docs/oauth)

| API variable | Value |
| --- | --- |
| `DROPBOX_APP_KEY` | App key from the Dropbox console |
| `DROPBOX_APP_SECRET` | App secret from the Dropbox console |
| `DROPBOX_REDIRECT_URI` | API callback, for example `https://api.example.com/api/v1/dropbox/callback`. Local development can use `http://localhost:3000/api/v1/dropbox/callback` once registered in the Dropbox console. |
| `DROPBOX_SETTINGS_URL` | B5 settings page on the configured `WEB_ORIGIN`, for example `https://app.example.com/settings` or `http://localhost:5173/settings` |
| `DROPBOX_TOKEN_KEY` | Private random 32-byte key encoded as unpadded Base64url. Keep it across redeploys so existing connections can be decrypted. |
| `EXPORT_TRIGGER_SECRET` | Separate random 32-byte key encoded as unpadded Base64url. Store it in the API and scheduler's secret settings. |

Generate each key separately. On Windows, `node -p "require('node:crypto').randomBytes(32).toString('base64url')" | Set-Clipboard` copies the key without displaying it. Paste directly into the intended secret field. Clearing all five Dropbox settings disables OAuth, and omitting the trigger secret disables the scheduler endpoint. Keep all secrets out of the web and mobile builds.

- Use the signed-in super-admin web cookie with `POST /dropbox/connect`. Navigate the browser to `data.authorizationUrl`, then reload `GET /dropbox/status` after the callback. A disconnected organization holds no refresh token in Markora. Its existing files remain in its Dropbox App folder. Reconnect the same account to continue refreshing those files. If an organization switches accounts, uploads use the newly connected account and existing files are left in the previous account.
- Send `weeklyExportDay` and `weeklyExportTime` to `PATCH /settings`. Display the server's `nextRun` in Asia/Kolkata and use `GET /exports` to show queued, failed, or successful files. `POST /exports/:id/retry` queues work for the next trigger. Link an `EXPORT_FAILURE` alert to history with its `relatedId`. [B5 API responses](../docs/API_CONTRACT.md#reports-notifications-dropbox)
- Weekly detail covers work dates through the day before the scheduled run. Upload can wait for an outlet's final checkout window. The monthly summary is due at midnight Asia/Kolkata on the third day of the following month. Historical corrections queue a refresh of each covering file and keep its path.

### Scheduler setup and live acceptance

Configure an external scheduler to send `POST https://<api-host>/internal/exports/run` with `Authorization: Bearer <EXPORT_TRIGGER_SECRET>`, no body, and a timeout of at least 150 seconds. Use a recurring interval such as 15 minutes. Store the header as a secret in the scheduler. The API persists schedules and queued work in PostgreSQL, drains up to three jobs per call and leaves the rest for subsequent triggers. Check for HTTP 200 and inspect `data.busy`, `succeeded`, `failed`, `deferred` and `skipped`. A 200 with job failures means the trigger reached the API and the individual errors are available in export history. A cold-start response or timeout calls for a later invocation. The same trigger can run again safely.

For live acceptance, use a disposable local database, a Dropbox test account, and fixture attendance. Authorize through the actual Dropbox browser flow and confirm `connected` and `nextRun`. Configure a weekly time several minutes ahead, trigger the API when due, and verify one detailed CSV in the test account. Verify the monthly CSV at the next monthly due time or move only the disposable test organization's `next_monthly_at` to a past third-of-month midnight in Asia/Kolkata and load fixture attendance for the preceding month. To exercise a provider failure, place a fixture file where a new report directory would be created in the test App folder. Remove that fixture, retry via export history and confirm there is one CSV at the expected path. Correct a dated record and verify the revised CSV at that path. Disconnect and verify no further uploads before reconnecting. Run the separate [Brevo live acceptance](#brevo-setup-and-live-acceptance) with an inbox you control.

## Render API startup

1. From a trusted machine, run the unit and integration suites with a disposable local PostgreSQL database. Apply the tested migrations through 015 to the authorized Supabase database from that machine with `npm run db:migrate` inside `backend/`. Set `DATABASE_URL` to the direct or session pooler URL and `DATABASE_CA_FILE` to the Supabase CA file. Run the updated API for registration against migration 015. Earlier API releases submit legacy-format codes that the database now rejects on insert. Startup leaves migration and seed commands under the operator's control.
2. After publishing the authorized `prajwal` commits, create a Render Blueprint from the repository's `render.yaml`. It creates one free Node.js web service using `backend/`, `npm ci`, `npm start` and `GET /healthz`. Automatic redeploys are disabled so that migrations and API versions can be rolled out in order. `PORT` is supplied by Render. [Render Blueprint reference](https://render.com/docs/blueprint-spec)
3. In the service's **Environment** tab, add the exact HTTPS web origin, the Supabase connection URL, the QR key, the four Brevo settings, and the Dropbox and scheduler settings above. Under **Secret Files**, upload the Supabase database CA certificate as `supabase-ca.crt` to match `DATABASE_CA_FILE=/etc/secrets/supabase-ca.crt`. Keep certificate validation enabled. Configure the web app and API on same-site HTTPS hostnames or use a same-origin proxy for session cookies. The Blueprint trusts one Render proxy hop. Recheck the proxy hop count and rate limiting if the ingress topology changes. [Render environment variables and secret files](https://render.com/docs/configure-environment-variables)
4. Deploy the selected revision manually after the environment is ready. Check for an HTTP 204 from `/healthz` and a 401 from anonymous `/api/v1/auth/me`. The API checks PostgreSQL reachability before listening. Use the disposable-test acceptance checklist for any test that writes records.

Render Free can suspend the service after idle time and take about a minute to wake. An independent trigger is required for automatic runs. Free hosting cannot guarantee execution at the configured minute, and jobs wait during outages until another trigger reaches the service. [Render Free limitations](https://render.com/docs/free)

## Attendance retention

Automatic attendance deletion stays disabled. Keep all attendance, unresolved reviews and audit history in Supabase, including records older than 35 days. Historical corrections continue to use the normal scoped routes. Before implementing any purge, agree and test tenant-authorized access to older details, retained monthly summaries, verified export coverage and archive integrity, historical correction/restore with an audit trail, and regeneration of affected reports. Establish and test a database backup and restore policy before removing live records. Dropbox CSVs cover reporting fields only.
