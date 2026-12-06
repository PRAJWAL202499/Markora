# web progress — current snapshot

- Status: B1 web sign-in slice complete. Remaining B1 work is pending.
- Branch: feature/b1-login, based on client-foundation.
- Completed: React/Vite scaffold, responsive sign-in, credentialed login/session/logout requests, password visibility, loading and error states, and a signed-in session view. Application uses the configured API and ships no mock accounts or responses.
- Run: from web/, use npm ci and npm run dev. Configure VITE_API_BASE_URL according to .env.example. The default assumes a same-origin /api/v1 proxy.
- Verified: npm run build. Playwright/Edge at 1440×900, 820×1024 and 390×844. Browser test interception covered required inputs, password visibility, busy submit, rejected login, network failure, successful login, session restoration and logout. Reviewed screenshots at all three widths.
- Changed: web/.env.example, index.html, package.json, package-lock.json, src/auth.js, src/main.jsx, src/styles.css, and this log.
- Next: Confirm A1 API base URL, cookie and CSRF details and run live sign-in. Finish B1 registration, dashboard shell, employee page and Flutter scaffold. Add forced password change before granting workspace access.
- Shared contract and backend: unchanged. The preceding commit records A3 design review and signing-vector verification. Await the backend owner's synchronized contract commit and live integration tests.
