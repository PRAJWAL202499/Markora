# Web and mobile progress

## P4 — Dashboard access and authentication redesign

- Open Dashboard checks the current session on selection. Admins go straight to their scoped workspace, while visitors without an admin session get the three access options. The public homepage and access chooser make no passive API requests.
- Redesigned sign-in, organization registration, recovery, verification and required password change. Registration displays a copyable code and explains email verification. Numeric and legacy codes travel as strings. The existing REST v1 contract, password rules, session and kiosk cookies, and dashboard cache are reused.
- Updated `src/{AuthRoutes.jsx,AuthUi.jsx,PublicPages.jsx,Recovery.jsx,Workspace.jsx,account.css,auth.js,authDestinations.js,public.css,styles.css}`, `src/home/HomePage.jsx`, `test/auth-destinations.test.js` and this log. The homepage change also guards against loading scroll motion after the visitor leaves.
- `npm.cmd run build` and `npm.cmd test` passed on the isolated P4 revision (12/12). The working tree also passed `npm.cmd run build -- --outDir node_modules/.markora-p4/working-dist` and `npm.cmd test` (12/12). Vite still reports React Router’s existing nonfatal `use client` warning.
- Chrome local fixtures passed at six auth widths and nine homepage widths. Verified navigation and reduced motion, both admin roles, leading-zero code copying and legacy sign-in, verification and reset links, required password changes and deep-link restoration, expired sessions, logout, kiosk, Dropbox return URLs, cache reuse and invalidation, and both APK states. The local Render-style proxy passed 14 SPA and two API precedence checks. From `web/node_modules/.markora-p4`, ran `node check-browser.mjs candidate/web/dist candidate/web/verified-dist`, `node check-browser.mjs working-dist candidate/web/verified-dist` and `node story/check-browser.mjs candidate/web/dist candidate/web/verified-dist`.
- Next is hosted smoke verification. Publish the web build to the Render Static Site with the `/api/v1/*` proxy first and the `/*` → `/index.html` rewrite last. After deployment, check direct routes, same-origin sign-in, kiosk and the hosted mail links. The APK remains unavailable until a signed release is published and its asset URL is configured in `VITE_ANDROID_DOWNLOAD_URL`. See [Render setup](README.md#render-static-site).

## P3 — Scroll-driven story and Android download

- Added homepage-only GSAP and ScrollTrigger sequences, reading progress, and desktop pins for setup and reporting. Setup steps, rotating sample QR check-in and checkout, and review decisions work locally. Review outcomes update the sample report, which illustrates report generation and Dropbox sync.
- Expanded `/download` with Android previews, installation, sign-in and device approval. Vite verifies the configured GitHub Releases APK and embeds the tagged direct URL and version. The proposed release and asset returned 404, so the public page shows APK unavailable pending the signed release.
- `npm.cmd run build` and `npm.cmd test` passed (8/8). Isolated P3 builds with and without mock release metadata passed. `node node_modules/.markora-p3/check-browser.mjs <isolated-dist> <verified-fixture-dist>` passed in Chrome at nine widths from 280 to 1440 px, including desktop pins, touch, reduced motion, route cleanup, zero homepage API requests and both direct APK buttons with the release fixture.
- Changed `src/home/`, the public pages and styles, release verification and Vite config, web dependency files and setup docs, and the release tests. P3 uses the existing public routes and REST v1 contract. The signed APK will be published separately and configured with `VITE_ANDROID_DOWNLOAD_URL`.

## P2 — Storytelling product homepage

- Built the forest-green homepage around Fern & Kettle’s journey from paper registers to QR attendance, admin corrections and monthly reports. Added a static dashboard, outlet network, kiosk and Android previews with labeled sample data.
- `npm.cmd run build` and `npm.cmd test` passed (4/4). The isolated P1 tree with only the P2 sources also passed Vite build and `node --test`.
- `node node_modules/.markora-p2/check-browser.mjs <isolated-dist>` passed in headless Chrome against a local API fixture. Inspected desktop, tablet and mobile screenshots and checked nine widths from 280 to 1440 px. Verified section links and reload, keyboard navigation, registration, Android download fallback and access flow including retry. The homepage made zero API requests.
- Updated `src/PublicPages.jsx` and added `src/home/`. The public actions use the P1 routes and their existing REST v1 contract. Next is P3 scroll animation and interactive demonstrations. Publishing an APK link requires `VITE_ANDROID_DOWNLOAD_URL`.

## P1 — React routing and public website foundation

- Added the public homepage, dashboard access selection, shared sign-in, registration and Android download routes. The homepage checks for a session when the user opens dashboard access.
- Moved the existing admin pages into nested dashboard routes under a shared header and sidebar. Kept role restrictions, recovery and verification links, kiosk access and legacy Dropbox settings URLs. The dashboard caches GET results within the signed-in workspace and refreshes affected data after successful writes. Fixed the forced-password-change redirect to retain its success notice and the original dashboard URL.
- `npm.cmd run build` and `npm.cmd test` passed (4/4 cache tests). The isolated P1 tree also built successfully. Headless Chrome (`node headless-fixture.mjs <dist>`) passed seven groups against the local API fixture covering public pages, deep links, refreshes, Back/Forward, role restrictions, sign-in, registration, recovery, kiosk, Dropbox links and cache invalidation. The local rewrite fixture (`node check-fixture-routes.mjs <dist>`) passed 14/14 SPA and API precedence assertions.
- Changed the React entry point, route and layout components, dashboard and recovery components, styles, cache tests, package files, environment example and deployment instructions. P1 uses the existing REST v1 contract.
- Next is hosted smoke verification once the Render Static Site has the documented fallback after its API proxy. Publish the Android download URL with `VITE_ANDROID_DOWNLOAD_URL`. See [web deployment instructions](README.md).

- Branch: feature/b1-login. Imported the updated backend and shared contract from the supplied archive in b1563b4. Existing client files were preserved.
- B1: responsive React sign-in with the desktop Saya Enterprises banner, organization registration and returned organization code, forced password change, role-appropriate dashboard and searchable, paginated employee directory. Flutter Android scaffold and employee sign-in, forced password change, secure token storage, session restoration and logout.
- Web setup: npm ci and npm run dev from web/. Copy .env.example if needed. With local Express use VITE_API_BASE_URL=http://localhost:3000/api/v1 and set WEB_ORIGIN=http://localhost:5173 in the backend.
- Mobile setup: see mobile/README.md for the HTTPS API build define.
- Verified: web npm run build. Edge with test-only API interception covered registration, password change and reload, directory pagination, search, retry, role-appropriate access and mobile width. Live Edge/Express on disposable PostgreSQL verified sign-in and employee scopes for two tenants and an outlet administrator. Flutter analyze, the required-fields widget test, and flutter build apk --debug passed. ADB found no connected phone.
- Backend: 7/7 unit and 34/34 integration tests passed on a disposable UTF-8 PostgreSQL cluster. Dropbox and Brevo used test doubles. See backend/PROGRESS.md for review findings.
- Next stage: B2 employee, shift and outlet management, names-only import, credential download and device approval. B2 acceptance requires a real phone login with a newly created employee. Hosted integration and B3–B5 remain outstanding.
- Shared contract: imported from the supplied archive. No independent client changes to shared interfaces or backend logic.

## B2 management

- Branch: feature/b2-management. Web: outlet and shift create/edit, employee create/edit/deactivate/reactivate and password reset, names-only CSV/XLSX preview and one-time credential download, and device approval/revocation. Uses the live API contract without server or schema changes.
- Verified with Edge and disposable UTF-8 PostgreSQL: outlet/shift/employee creation, employee edit, import preview with a rejected row, XLSX download, device approve/revoke, narrow viewport, and employee mobile API sign-in with a forced password change. Web production build passed.
- Hosted B1 sign-in and session restore passed through the frontend's same-origin /api/v1 rewrite. Flutter staging APK built, installed, and launched on a Motorola Edge 50 Fusion. Hosted Flutter employee sign-in awaits a staging employee created in B2.
- Dropbox remains deferred until B5. At B5 use the staging web origin and verify that the OAuth callback returns through the session-bearing origin before enabling exports or the scheduler.

### B2 interface polish

- Web: branded workspace header, desktop section rail, responsive employee list, clearer primary actions and status text. Reviewed desktop and mobile browser screenshots using disposable fixture data. Re-ran the B2 management workflow against local PostgreSQL.
- Android: refined authentication screens and independent show/hide controls for password fields. Flutter analysis, widget test and staging debug APK build passed. Updated APK installed and launched on the connected Motorola while preserving app data.

## B3 attendance

- B2 hosted checkpoint passed: the newly created staging employee reached Signed in on the Motorola handset.
- B3 branch: feature/b3-attendance. Web kiosk administration, pairing, rotating QR and countdown; Android Keystore enrollment, status, scanner and signed actions, request-preserving retry, and history.
- Verified: production web build; real API browser registration, cookie pairing, QR rendering/refresh and revocation against disposable PostgreSQL; B2 browser regressions passed; shared A3 signing vector, Flutter analyze and widget test passed.
- Required for staging: keep the /api/v1/* rewrite first and add a /kiosk → /index.html rewrite to the frontend Static Site. Real Android IN/OUT and wrong-outlet rejection remain the B3 acceptance gate.
- No independent changes to the shared contract, database, or server. Dropbox remains due in B5.

### B3 acceptance

- Deployed feature/b3-attendance to the Render staging frontend, retaining the same-origin API rewrite and adding /kiosk → /index.html.
- The staging test employee signed in on the Motorola, enrolled the phone using Android Keystore, and scanned the paired B2 Test Outlet display. Verified actual IN at 20:42 and OUT at 20:46 IST on 6 December 2026. The app displayed Holiday work pending.
- Wrong-outlet rejection passed in the real backend integration test against disposable PostgreSQL. The physical phone was used for successful IN and OUT.
- Next: B4 review queue, attendance corrections, bulk marking, reports and notifications. The existing holiday-work record is available for staging review testing. Dropbox remains deferred to B5.

### Employee app visual refresh

- Updated the signed-in Android template to use the supplied reference hierarchy: branded header, real attendance status, IN/OUT times, refresh, and recent records from the existing history API. Kept scanner, enrollment, retry, history and sign-out behavior.
- Flutter analyze, widget test, and staging Android debug APK build passed. The updated APK installed and launched on the Motorola.

### B2 follow-up — outlet-admin accounts

- Imported the backend owner's outlet-admin routes, migration 012, and updated API contract. Added the super-admin Outlet admins screen with assignment, paginated outlet filtering, activation/deactivation, and one-time credentials on creation/reset.
- Verified the web production build and a real API browser run against disposable PostgreSQL: create and assign an outlet admin, require a password change, sign in with the new password, show only the assigned outlet, hide the super-admin controls, revoke the existing session on reset, and deactivate/reactivate. B2 browser regressions passed.

### Kiosk role placement

- Outlet administrators open Kiosk in their workspace to pair and display their outlet QR. The panel suppresses a valid kiosk QR from another outlet based on the token's outlet ID. Super admins issue or revoke pairing codes from Outlets → Kiosk pairing setup.
- Production build and real API browser checks passed for both roles, including a browser paired to the wrong outlet, re-pairing to the assigned outlet, and the full-screen link. Existing API authorization was preserved.

### Administrator workspace presentation

- Baseline inventory covered role-specific navigation, sign-out, employee search, outlet filtering, pagination, account actions and import, outlet and shift forms, device approval, outlet-admin management, and kiosk pairing/display.
- Refined the authenticated admin shell, directory, shared form and table styles in web/src/admin.css. AdminVisuals.jsx provides decorative icons and status badges. The markup changes are in main.jsx, Management.jsx, Workspace.jsx and OutletAdmins.jsx.
- Production web build and seven backend unit tests passed. Edge with a disposable local PostgreSQL database exercised both roles, employee lifecycle, import and download, filter/search/retry, pagination, device actions and kiosk outlet isolation. Captured the directory before and after at 1920, 1440, 1366, 800 and 390 pixels and checked page overflow. The web package has no lint script.
- Branch feature/admin-dashboard-ui-overhaul is for local review. No API or database changes. Next implementation phase remains B4.

### Registration, settings and refresh follow-up

- Removed the Saya banner from the web sign-in and registration layout. New organizations use a 15-minute late check-in allowance, matching the demo seed. Super admins edit it in Settings through the existing GET/PATCH settings API.
- Android refresh now waits for both today's attendance and recent history and reports completion or errors.
- Verified with npm run build, the real API browser run on disposable PostgreSQL (registration, settings persistence, outlet-admin denial and existing admin/kiosk flows), Flutter analyze, widget tests and the staging debug APK build. Installed and launched the APK on the connected phone. ADB lost the device before the refresh could be exercised on hardware.
- No changes to the backend, schema or API contract. Next planned implementation phase remains B4.

## B4 attendance administration

- Branch: feature/b4-attendance-admin. Added the scoped review queue, attendance corrections and audit history, ordinary and holiday bulk previews and confirmation, monthly reports, daily/monthly downloads, and the notification bell with per-user read state.
- Web production build and diff whitespace check passed. Edge with a disposable PostgreSQL database resolved early and missing checkout reviews, verified an individual timestamp change and audit entry, applied ordinary and holiday bulk changes, confirmed recalculated totals, downloaded CSV/XLSX, marked a notification read, and verified outlet scoping and narrow viewport layout.
- Corrections preserve punch timestamps by default. Manual replacements take UTC input. No Flutter, backend, database or API contract changes.
- Next: staging smoke test for B4, then B5. Dropbox setup and outlet self-service kiosk changes are separate.

### Kiosk QR refresh setting

- Super admins can set the organization-wide kiosk QR refresh interval from 5 to 30 seconds in Settings. The form updates only qrIntervalSeconds through the existing settings API.
- Production build and browser checks passed. Verified range validation, persistence across reload, unchanged late allowance, super-admin-only access, and an 8-second interval returned to a paired kiosk by the real API on disposable PostgreSQL.

### Outlet-admin deletion

- Added a super-admin Delete action with explicit confirmation and the bodyless DELETE request from the backend handoff at 259ed0b. Refreshes the current filtered list and count, and returns to the last available page if deletion empties the current page.
- Production build passed. Edge against upstream backend revision 259ed0b and disposable PostgreSQL with migration 013 verified cancel, rejected deletion leaving the row intact, successful soft deletion, and page 2 falling back to page 1 as the count dropped from 26 to 25.
- Frontend only. No kiosk, contract, or database changes in this commit. Staging requires the backend deletion route to be deployed before the UI is released.

### Employee deletion and authentication handoff

- Super admins can confirm employee soft deletion using the upstream bodyless DELETE route. The directory refreshes in place and falls back to the last page if needed. Outlet admins retain scoped editing without a Delete action. Existing organization-code inputs and responses already use strings.
- Web and Android enforce the employee password range of 10–128 Unicode code points. Android also offers Change password after sign-in, and successful changes return to sign-in. Admin password rules are unchanged.
- Web production build, Flutter analyze, widget test and staging debug APK build passed. Edge against backend c4dcc74 and disposable PostgreSQL verified numeric and legacy login, outlet-admin edit and role gating, the 9/10-code-point password boundary, fresh sign-in, deletion confirmation, preserved search and immediate session revocation.
- No backend, contract, schema or kiosk edits. Staging needs a compatible backend deployment before this client update is released. The upstream backend tip also includes the separate outlet kiosk change.

## B5 integration

- Dropbox first pass on feature/b5-integrations. Super-admin Settings displays connection state, weekly schedule in IST and last/next run. Exports provides status filters, history and retry. Failure notifications open their related export.
- Web production build and Edge checks against the deployed backend revision in a disposable database passed. Tested return from an unsuccessful callback, unconfigured service response, schedule persistence, notification-to-export navigation, retry to queued and outlet-admin visibility.
- Live OAuth and scheduler acceptance await Dropbox credentials and configuration. Brevo recovery and email verification are the next client task. For staging, the same-origin frontend root can receive the Dropbox settings return query without adding a static route.

### B5 recovery and verification

- Added sign-in recovery, link-based verification and password reset, and verification resend under super-admin Settings. Email-link tokens are removed from the address bar before any API request and remain only in memory while the form is open.
- Web production build and Edge against the real local API and disposable PostgreSQL passed with simulated Brevo responses. Covered registration email, resend, link reuse rejection, URL cleanup, generic recovery for unknown details, password validation, reset and fresh sign-in.
- Live email delivery remains to verify. The client accepts /verify-email and /reset-password when the static site rewrites them to index.html, or the same-origin root with ?auth=verify-email and ?auth=reset-password. Dropbox App Console and scheduler setup remain deferred.

### B5 staging verification

- Deployed frontend 74417f7 to Render staging. Added exact rewrites for /verify-email, /reset-password and /settings, and confirmed those routes and /kiosk return the deployed app. The existing same-origin API rewrite still works.
- Re-ran production build and both disposable-data browser suites. Live Brevo delivery also passed on staging with a separate test organization. The tester confirmed email verification, password reset and fresh sign-in.
- Next: configure the Dropbox developer app, same-origin OAuth callback, server-side credentials and authenticated export scheduler. Live Dropbox upload acceptance is pending.

### Dashboard copy and action review

- Refined attendance status labels, employee import instructions, report headings, empty states and confirmation messages. API values and action handlers are unchanged.
- Production build and browser checks passed for employee creation, editing, import, deactivation, reactivation, password reset, deletion, search, filtering, pagination and retry. Also exercised recovery, outlet/shift management, device actions, kiosk pairing, attendance reviews, bulk marking, reports, notifications and export retry against disposable databases.

- Enterprise web redesign on feature/enterprise-ui-redesign. Updated the shared palette, responsive admin shell, grouped sidebar, existing notifications entry, report toolbar, tables and pagination. Local Edge checks against disposable PostgreSQL passed for navigation, scoped reports, date filters, download formats, notification access and viewport widths of 390, 820 and 1366 pixels. Production build and whitespace check passed. Desktop and phone-width Reports screenshots reviewed. Ready for design review before staging deployment.

- Employee Android redesign on feature/employee-app-redesign. Home, history, profile and monthly performance use native Flutter controls. New mobile-only GET /api/v1/attendance/me/performance accepts an optional YYYY-MM month and resolves identity from the session. It returns outlet-local today, firstMonth, employee display details, report totals, rounded credit/scheduled-days percentage (null for no denominator), and calendar rows containing only work date, status and punch times. Reuses the admin reporting engine. No schema changes. Relevant files: mobile/lib/{main,attendance,performance}.dart, backend/src/{attendance,attendance-reports,employee-session}.js and the attendance reports integration test.
- Verification: Flutter analyze, widget test and debug APK build passed. Seven backend unit tests and two report/notification integration tests passed on disposable PostgreSQL, including self-only scope, future month rejection and agreement with admin totals. Installed the staging-configured APK on the connected Motorola. The new API still needs integration into the staging backend release before live monthly results can be checked on the phone.

- Consolidated the React and Flutter applications on feature/frontend-consolidated, based on prajwal. The branch changes only web/ and mobile/. Web production build passed. The Flutter source matches the verified staging APK. Attendance Performance requires the employee reporting endpoint, which is live on the staging backend release.
