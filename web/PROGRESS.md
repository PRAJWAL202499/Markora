# Web and mobile progress

- Branch: feature/b1-login. Imported the updated backend and shared contract from the supplied archive in b1563b4. Existing client files were preserved.
- B1: responsive React sign-in with the desktop Saya Enterprises banner, organization registration and returned organization code, forced password change, role-appropriate dashboard and searchable, paginated employee directory. Flutter Android scaffold and employee sign-in, forced password change, secure token storage, session restoration and logout.
- Web setup: npm ci and npm run dev from web/. Copy .env.example if needed. With local Express use VITE_API_BASE_URL=http://localhost:3000/api/v1 and set WEB_ORIGIN=http://localhost:5173 in the backend.
- Mobile setup: see mobile/README.md for the HTTPS API build define.
- Verified: web npm run build. Edge with test-only API interception covered registration, password change and reload, directory pagination, search, retry, role-appropriate access and mobile width. Live Edge/Express on disposable PostgreSQL verified sign-in and employee scopes for two tenants and an outlet administrator. Flutter analyze, the required-fields widget test, and flutter build apk --debug passed. ADB found no connected phone.
- Backend: 7/7 unit and 34/34 integration tests passed on a disposable UTF-8 PostgreSQL cluster. Dropbox and Brevo used test doubles. See backend/PROGRESS.md for review findings.
- Next stage: B2 employee, shift and outlet management, names-only import, credential download and device approval. B2 acceptance requires a real phone login with a newly created employee. Hosted integration and B3–B5 remain outstanding.
- Shared contract: imported from the supplied archive. No independent client changes to shared interfaces or backend logic.
