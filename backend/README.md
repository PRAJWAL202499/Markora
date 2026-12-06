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
| `demo-north` | `owner` | `admin`, `nightadmin` | `employee`, `nightemployee` |
| `demo-south` | `owner` | `admin` | `employee` |

The seeds start with `SEED_PASSWORD`. Employee accounts require a password change before accessing `/auth/me` or future protected routes. Changing a password revokes all sessions for that account. Rerunning the seed preserves existing accounts and passwords.

- Browser requests use `client: "web"` at login and `credentials: "include"` when calling the API. The secure HTTP-only cookie needs same-site web and API URLs, or a same-origin reverse proxy. Cookie writes require the configured `WEB_ORIGIN`.
- Mobile login uses `client: "mobile"` and returns `accessToken` and `expiresAt`. Use `Authorization: Bearer <accessToken>` on subsequent requests. Sessions expire in 12 hours.
- Recovery email is unverified until `POST /auth/verify-email` consumes its one-use token. The configured web URL receives the token in its `#token=...` fragment. The web client should read the fragment and submit `{ "token": "…" }` to the API.
- In development, blank Brevo settings leave recovery emails unverified while enrollment and login still work. If delivery fails, registration still returns the organization code and the super admin can request another verification email. A failed resend returns HTTP 503. For live delivery, configure `BREVO_API_KEY`, `BREVO_SENDER_EMAIL` and `EMAIL_VERIFICATION_URL` together. Get the API key under **Settings → SMTP & API → API Keys & MCP** and use a verified sender. Live delivery and forgot/reset password testing are scheduled for A5.

## Tests

Run `npm.cmd test` for HTTP and environment checks. For PostgreSQL integration tests, create a disposable local database named `markora_test` and set `TEST_DATABASE_URL` in `backend/.env.test` or your shell. The integration suite applies migrations and writes fixtures into that database.

```powershell
npm.cmd run test:integration
```

The integration tests serve the real Express router and mock only the Brevo HTTP response. They never send email.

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
