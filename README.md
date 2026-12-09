# Markora

Markora tracks employee attendance across organizations and outlets. Administrators manage staff, schedules and attendance in a web dashboard. An outlet kiosk displays a rotating QR code that employees scan with the Android app to check in and out.

## Roles and features

| Role | What they can do |
| --- | --- |
| Organization super admin | Register an organization, manage outlets, calendars and outlet admins, and set attendance and export settings. Review attendance, manage staff and devices, pair kiosks, and run reports across the organization. |
| Outlet admin | Manage employees, shifts, devices and kiosks for the assigned outlet. Review, correct and bulk-mark attendance, and view or download the outlet's reports. |
| Employee | Change temporary credentials on first sign-in, enroll a phone for approval, scan the assigned outlet's QR code, and view personal attendance history and monthly performance. |

- **Employee onboarding.** Create accounts individually or preview and confirm a names-only CSV/XLSX import for one outlet and shift. Markora generates employee IDs, usernames and temporary passwords. The batch credentials workbook is available once.
- **Shift and calendar management.** Configure working days, holidays, shifts and individual hours. Effective dates preserve schedule and assignment history.
- **Attendance review.** Admins receive notifications for early or missing checkouts and pending devices. Super admins also see export failures. Individual corrections and bulk marking require a reason and produce audit entries. Daily and monthly reports download as CSV or XLSX.
- **Organization sign-in and recovery.** Registration assigns a six-digit organization code. Keep leading zeros when copying the code. Existing organization codes continue to work. Brevo handles verification and password recovery for the super admin.

### How punches work

1. An admin registers a kiosk in the dashboard and enters its pairing code at `/kiosk`. The kiosk rotates its QR every 5–30 seconds, with a default of 30 seconds.
2. The employee chooses check-in or checkout on an approved phone, then scans the QR. The phone signs the request with its device key. Express validates the session, approved device, outlet, QR expiry and shift window before recording the punch with server time.
3. Check-in opens 30 minutes before the scheduled start and closes at the earlier of the scheduled start plus the organization's late allowance and the scheduled end. Checkout closes four hours after the scheduled end. Each work date accepts one check-in and one checkout. An overnight shift keeps the outlet-local date it started.
4. Early checkouts and holiday work require review. A missing checkout blocks the next check-in once the checkout window closes, until an admin resolves it. Full days and approved holiday work earn one attendance credit. Admin-assigned half days earn half. Reports track absences, days off and pending reviews separately.

## Architecture and project structure

```mermaid
flowchart LR
    Web["React site on Render"] -->|"Browser API rewrite"| API["Express REST API on Render"]
    Android["Flutter Android app"] -->|HTTPS| API
    Scheduler["External scheduler"] -->|HTTPS| API
    API --> DB[("Supabase PostgreSQL")]
    API --> Brevo["Brevo email"]
    API --> Dropbox["Dropbox exports"]
```

Express serves `/api/v1` and enforces organization and outlet scope from the authenticated session. The web app uses secure HTTP-only session cookies. Android uses bearer tokens in Android-backed secure storage and keeps its device signing key in Android Keystore. Only the API connects to PostgreSQL.

| Path | Technology and responsibility |
| --- | --- |
| [web/](web/) | React 19, Vite 8 and React Router. Public site, account pages, admin dashboard and kiosk display. |
| [backend/](backend/) | Node.js 22, Express 5 and the `pg` client. API routes, authentication, attendance rules, provider integrations and tests. |
| [backend/migrations/](backend/migrations/) | Numbered SQL migrations for the `markora` schema in Supabase PostgreSQL. |
| [mobile/](mobile/) | Flutter and Dart employee app, with Kotlin for the Android device key. |
| [render.yaml](render.yaml) | Render Blueprint for the API Web Service. The React Static Site is configured in the Render dashboard. |

## Environment variables

Use the examples to create local environment files. Store production credentials in the Render API service's **Environment** and **Secret Files**. Keep real values out of Git, including the example files. Vite variables and Flutter build defines are visible in client builds. [Backend template](backend/.env.example) · [Web template](web/.env.example)

| API variable | Purpose and values |
| --- | --- |
| `DATABASE_URL` | PostgreSQL connection string without query parameters. Use a local database for development and the Supabase direct or session pooler URL for deployment. |
| `DATABASE_CA_FILE` | Path to the trusted PostgreSQL CA certificate. For Render, use `/etc/secrets/supabase-ca.crt`. Leave blank for an ordinary local PostgreSQL instance. |
| `WEB_ORIGIN` | Exact browser origin without a trailing slash. Default `http://localhost:5173`. Use the public HTTPS site origin in production. |
| `PORT` | API listen port. Defaults to `3000` locally and is supplied by Render. |
| `NODE_ENV`, `TRUST_PROXY_HOPS` | On Render use `production` and `1`. The local proxy hop count defaults to `0`. |
| `ATTENDANCE_QR_SECRET` | Unpadded Base64url encoding of 32 random bytes. Required for kiosk QR issuance and validation. |
| `BREVO_API_KEY`, `BREVO_SENDER_EMAIL` | Brevo transactional API key and verified sender. Required in production. |
| `EMAIL_VERIFICATION_URL`, `PASSWORD_RESET_URL` | Verification and reset pages on `WEB_ORIGIN`, at `/verify-email` and `/reset-password`. Required in production. |
| `DROPBOX_APP_KEY`, `DROPBOX_APP_SECRET` | Dropbox OAuth application credentials. Configure all five `DROPBOX_*` values together to enable Dropbox. |
| `DROPBOX_REDIRECT_URI` | Registered OAuth callback, for example `https://your-site.onrender.com/api/v1/dropbox/callback`. |
| `DROPBOX_SETTINGS_URL` | Return page on `WEB_ORIGIN`, for example `https://your-site.onrender.com/dashboard/settings`. The legacy `/settings` route also works. |
| `DROPBOX_TOKEN_KEY` | Separate unpadded Base64url encoding of 32 random bytes for encrypting Dropbox tokens. Retain the same key across deploys to preserve existing connections. |
| `EXPORT_TRIGGER_SECRET` | Separate unpadded Base64url encoding of 32 random bytes shared with the scheduler. Set it to enable scheduled exports when Dropbox is configured. |
| `SEED_PASSWORD` | Private development password, 15–128 characters, for the optional local seed command. |
| `TEST_DATABASE_URL` | Disposable local integration-test database. Set in the shell or `backend/.env.test`. |

| Client or hosting variable | Purpose and values |
| --- | --- |
| `VITE_API_BASE_URL` | `http://localhost:3000/api/v1` for local Vite. Defaults to `/api/v1` for same-origin deployment. |
| `VITE_ANDROID_DOWNLOAD_URL` | Optional direct APK asset URL from a public GitHub Release. |
| `MARKORA_API_BASE_URL` | Android build define for the reachable, trusted HTTPS API base, ending in `/api/v1`. |
| `NODE_VERSION` | Use `>=22.19.0 <23` on both Render services. |
| `SKIP_INSTALL_DEPS` | Set to `true` on the Static Site so its build command handles dependency installation. |

Generate each 32-byte secret separately. In PowerShell this command copies a generated value directly to the clipboard.

```powershell
node -p "require('node:crypto').randomBytes(32).toString('base64url')" | Set-Clipboard
```

## Local setup

Install Node.js 22.19 or later in the 22.x line. Create an empty local PostgreSQL database named `markora_dev` with a user that can create schemas and install the `btree_gist` extension. The commands below use PowerShell. On macOS or Linux, use `cp -n` to copy the templates and `npm` in place of `npm.cmd`.

1. From the repo root, create the API environment file.

   ```powershell
   cd backend
   if (!(Test-Path .env)) { Copy-Item .env.example .env }
   ```

2. Set your local `DATABASE_URL` in `backend/.env`, keep `WEB_ORIGIN=http://localhost:5173`, and set `ATTENDANCE_QR_SECRET` if you want to test kiosk punches. In `backend/`, install dependencies, migrate and start Express.

   ```powershell
   npm.cmd ci
   npm.cmd run db:migrate
   npm.cmd start
   ```

3. In a second terminal at the repo root, launch Vite. Open `http://localhost:5173` and use **Open Dashboard** to register an organization or sign in.

   ```powershell
   cd web
   if (!(Test-Path .env.development.local)) { Copy-Item .env.example .env.development.local }
   npm.cmd ci
   npm.cmd run dev -- --strictPort
   ```

The local API is at `http://localhost:3000/api/v1` and its health check is `GET /healthz` on the same host. Use `localhost` consistently for the browser and API. For sample accounts, set `SEED_PASSWORD` and run `npm.cmd run db:seed` from `backend/` against a disposable local database. Fresh seeds create organizations `999998` and `999999` with `owner`, `admin` and `employee` users.

## Database migrations

Run `npm.cmd run db:migrate` from `backend/` before starting the API against a fresh database or deploying an API version with new migrations. The runner applies pending files in order in a transaction and records them in `markora.schema_migrations`. This version includes migrations `001` through `015`. API startup checks database connectivity. Run migrations and development seeds separately.

For Supabase, use the **Session pooler** connection on port `5432` from an IPv4-only network, or the **Direct connection** where IPv6 is available. URL-encode special characters in the database password. Download the CA certificate under **Database Settings → SSL Configuration**, set the target `DATABASE_URL` and the local `DATABASE_CA_FILE` in the environment of the migration command, then run the same migration command from a trusted machine. [Supabase connection guide](https://supabase.com/docs/guides/database/connecting-to-postgres)

Check applied migrations with the SQL below. On an older installation, coordinate migration `015` with the API release that generates six-digit codes because legacy registration code cannot create new organizations under its constraint.

```sql
SELECT filename FROM markora.schema_migrations ORDER BY filename;
```

PostgreSQL retains attendance, reviews and audit history, including records older than 35 days. Dropbox stores report CSVs.

## Render deployment

Deploy Express as a **Web Service** and React as a **Static Site** from the same reviewed release revision. The Blueprint defines the API service and currently targets `prajwal`. Select your intended release branch when creating services manually, or set the branch in the Blueprint when preparing a release. [Render Blueprint](render.yaml) · [Render Web Services](https://render.com/docs/web-services) · [Render Static Sites](https://render.com/docs/static-sites)

| Setting | Express Web Service | React Static Site |
| --- | --- | --- |
| Root Directory | `backend` | `web` |
| Build Command | `npm ci` | `npm ci --include=dev && npm run build` |
| Start Command | `npm start` | — |
| Publish Directory | — | `dist` |
| Health Check Path | `/healthz` | — |
| Auto-Deploy | Off for a coordinated rollout | Off for a coordinated rollout |

1. Apply any pending migrations to the target Supabase database. In the Web Service, set the API environment variables above, using the Static Site's public HTTPS origin for `WEB_ORIGIN`. Upload its database CA in **Secret Files** as `supabase-ca.crt` and use `DATABASE_CA_FILE=/etc/secrets/supabase-ca.crt`. [Render environment configuration](https://render.com/docs/configure-environment-variables)
2. Set the Static Site's public build variables. Add these **Redirects/Rewrites** in order, replacing the example destination with the API Web Service URL. The first rule keeps browser API requests on the site origin for cookies. The catch-all rule supports direct links into the React app. [Render rewrite syntax](https://render.com/docs/redirects-rewrites)

   | Action | Source | Destination |
   | --- | --- | --- |
   | Rewrite | `/api/v1/*` | `https://your-api.onrender.com/api/v1/*` |
   | Rewrite | `/*` | `/index.html` |

3. Deploy the API, then the Static Site. Check for HTTP 204 from the API's `/healthz` and JSON HTTP 401 from an anonymous request to the site's `/api/v1/auth/me`. Open `/dashboard/reports`, `/kiosk` and `/verify-email` directly on the site to verify the SPA fallback. On staging, sign in with a test admin and refresh the dashboard to check session persistence. Allow for idle spin-down if using Render Free. [Render Free limitations](https://render.com/docs/free)

## Android setup

Install Flutter with Dart 3.11.3 or later in the 3.x line and the Android SDK. The Android project targets Java 17 for compilation. Run `flutter doctor` to check the toolchain. Enable USB debugging on an Android phone and use `flutter devices` to check the connection. From the repo root, run the app with an API URL that the phone can reach over trusted HTTPS.

```powershell
cd mobile
flutter pub get
flutter run --dart-define=MARKORA_API_BASE_URL=https://your-api.onrender.com/api/v1
```

Sign in as an employee, change the temporary password if prompted, and request device enrollment. After an admin approves the device, grant camera access and scan the assigned outlet's kiosk QR.

The checked-in Gradle release build uses debug signing. Configure a private release keystore for distribution, then pass the same API define to `flutter build apk --release`. Upload the signed APK as an asset on a public GitHub Release and set `VITE_ANDROID_DOWNLOAD_URL` to the asset's direct download URL. Rebuild the Static Site. Vite checks the asset at build time and shows the unavailable state on `/download` while the URL is blank or cannot be verified. [Flutter Android release signing](https://docs.flutter.dev/deployment/android#sign-the-app)

## External integrations

### Brevo email

Add and verify a sender in Brevo, then create a transactional HTTPS API key. Set both Brevo credentials and both link URLs on the API service. Verification links expire after 24 hours and password reset links after 15 minutes. In local development, leaving both Brevo credentials blank allows registration and sign-in with email delivery disabled. Use a test inbox to verify the registration and recovery flows in staging. [Brevo transactional email](https://developers.brevo.com/docs/send-a-transactional-email)

### Dropbox and scheduled exports

Create a **Scoped access** app with **App folder** access in Dropbox. Enable `files.content.write`, register the exact `DROPBOX_REDIRECT_URI`, and configure all five Dropbox variables. A super admin connects the organization's own Dropbox account from **Settings**. The production callback uses the Static Site's API rewrite to carry the browser session. Local development can use `http://localhost:3000/api/v1/dropbox/callback` if registered with Dropbox. [Dropbox App Console](https://www.dropbox.com/developers/apps) · [Dropbox OAuth](https://developers.dropbox.com/oauth-guide)

Schedule a recurring HTTPS `POST` to the API Web Service at `/internal/exports/run`, with no body and the header `Authorization: Bearer <EXPORT_TRIGGER_SECRET>`. Store that header as a scheduler secret. A 15-minute interval and a timeout of at least 150 seconds allow for queued jobs and cold starts. A successful trigger returns HTTP 200 with job counts. Check **Exports** in the dashboard for individual failures and retries.

The organization sets the weekly schedule in Asia/Kolkata. Weekly CSVs contain daily detail. Monthly summary CSVs are due at midnight in Asia/Kolkata on the third day of the following month. Delivery follows the next available scheduler invocation. Historical corrections queue a refresh of affected files at the same path.

## Development checks

| Directory | Commands |
| --- | --- |
| `backend/` | `npm.cmd test` and `npm.cmd run test:integration` |
| `web/` | `npm.cmd test` and `npm.cmd run build` |
| `mobile/` | `flutter analyze` and `flutter test` after `flutter pub get` |

The backend integration suite applies migrations and writes fixtures. Set `TEST_DATABASE_URL` to a disposable PostgreSQL database named `markora_test` or `markora_test_<suffix>` on loopback. The integration suite uses test doubles for Brevo and Dropbox.
