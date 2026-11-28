# Markora — authentication operator runbook

19 November 2026. Use a dedicated authorized staging/production project and a private operator terminal. P02 verification creates only synthetic accounts inside a disposable test cluster. No real employee/admin account or hosted provisioning has been performed.

## Configure and migrate

Use Node 22 and the pinned lockfile. Do not reinstall dependencies when the workspace is already installed. Follow [database setup](../database/README.md) for private roles, verified TLS and separate runtime/owner connections. Privately set the server environment names from `.env.example`; never put values in browser-prefixed variables, shell arguments, logs or committed files.

- `DATABASE_URL`: runtime Supabase transaction pooler, `markora_runtime.<project-ref>`, port 6543.
- `MIGRATION_DATABASE_URL`: migration owner direct/session connection on 5432; operator-only, not the Vercel runtime.
- `DATABASE_TLS_CA_BASE64`: configured provider trust certificate if needed.
- `JWT_SIGNING_KEY_BASE64`, `APP_ENCRYPTION_KEY_BASE64`: two independent cryptographically random 32-byte keys, standard base64, provisioned through a private secret manager. There are no default keys.
- `AUTH_ISSUER`: stable HTTPS origin; `ALLOWED_WEB_ORIGINS`: exact HTTPS web origin(s), with no wildcard/trailing slash.
- `VITE_API_BASE_URL`: relative `/api/v1`; the browser and API share the existing same-origin proxy.

Run against the explicitly selected dedicated environment:

```powershell
npm run db:migrate
npm run db:verify
npm run db:ready
```

Current head is `0007_private_archives` (P02 originally ended at `0003_hardware_administration`). Follow [live setup](START_LIVE_TESTING.md) and the current environment/deployment docs for contract0.8.0 staging. Do not edit an applied migration, reset the provisioning guard or delete an account to re-run first setup. Runtime cannot mutate that guard. No database rollback/drop/reset command is provided; use a reviewed forward migration or isolated restore.

## First super-admin

Use an interactive terminal without output redirection, `tee`, recording, CI execution or shared screen capture. The command checks stdin/stdout TTY, the migration-owner role and a transaction-locked durable first-setup guard. Login/name arguments are account metadata; no password or setup secret appears in arguments.

```powershell
npm run admin:provision -- --login <operator-selected-login> --name "<operator-selected-name>"
```

The private activation link is shown once, expires in 24 hours and contains the token in a URL fragment, so HTTP paths/referrers do not contain it. Deliver privately to the intended administrator, clear the terminal and protect clipboard/history. No plaintext token or password is stored in PostgreSQL. Do not save the link in this repository or application logs.

The recipient opens `/admin/activate`, sets a 12–128-character password, signs in with the verification field blank only for initial unenrolled access, then adds Markora to an authenticator. Save the eight recovery codes in a private password manager, enter a current TOTP and confirm MFA. Business administration starts only after confirmation. A repeated provisioning command fails even if the original admin is later inactive. There is no public bootstrap route or default credential.

## Activation/password reset and account changes

An MFA super-admin creates outlet/admin accounts; an MFA outlet admin or super-admin creates employees in an authorized outlet. Create-account UI can request the privileged access-link issuance immediately. If issuance fails after creation, the UI reports that the account exists and provides a separate Issue access link action. It does not fabricate successful delivery. Each newly issued link revokes the previous unused link. Existing passwords yield a 30-minute RESET link; unset passwords yield a 24-hour ACTIVATION link.

After an uncertain create response, inspect/search the resource ID or login before creating another record. A duplicate ID/login conflicts; it never silently overwrites an account. An uncertain terminal provisioning/rotation response must be inspected using terminal/key metadata before a deliberate re-rotation; old plaintext credentials cannot be retrieved. Never automatically retry a show-once operation.

Password consumption ends all sessions, resets throttling and preserves confirmed MFA and device approval. Admin links are issued only by super-admins. Reset links remain private; the login page explains how to request one from the authorized administrator. No mail service is configured. Employee deactivation blocks login, ends sessions and sensor bindings, and is blocked by an open state. Reactivation needs an active outlet. Transfers end sessions and bindings; neither account flow manufactures an attendance OUT.

## MFA and owner recovery

With a saved recovery code, sign in using password + one unused code, then use Account security to regenerate codes. Regeneration/removal/revocation also requires the current password and a fresh second factor. A reused/revoked code fails; no password-only MFA setup bypass exists. Removing MFA ends sessions and requires re-enrollment before administration. The last verified super-admin is protected through the API.

If every valid second factor is lost, the organization owner must independently verify the administrator's identity, incident and recovery authorization, and approve the recorded reason under its recovery policy. The operator must use the migration-owner connection in the selected environment. The command flag records explicit operator authorization; it is not a substitute for that independent human verification.

```powershell
npm run admin:recover -- --id <existing-super-admin-uuid> --authorize-recovery --reason "<approved recovery reason, at least 10 characters>"
```

This recovers an existing super-admin only. It revokes previous sessions, refresh tokens, recovery codes and activation/reset links, removes the old seed, clears the password/lock state, reactivates the account and audits `SUPER_ADMIN_OPERATOR_RECOVERY`. It shows a new private activation link once. Repeat password setup and mandatory MFA enrollment, review recent audit records and revoke affected devices/terminal credentials separately if warranted. It does not create another initial account or touch attendance history.

## Secret rotation and verification limits

Rotate a terminal key through its MFA/CSRF-protected super-admin action, deliver the new per-terminal credential through the approved local firmware-owner procedure and verify its key ID. Prior keys have at most 24-hour overlap and cannot have their previous expiry extended. Revocation ends every key and live binding. Sensor reset is metadata recording after a real authorized physical wipe/replacement; the web does not wipe hardware.

JWT-key rotation invalidates access and CSRF derivations: revoke existing families in an approved operator maintenance transaction before switching the configured key and require login. Encryption-key rotation requires controlled decrypt/re-encrypt of every MFA and terminal seed/key under its original authenticated context before switching the environment; preserve recoverable old key material in the private backup/key-management process. Blindly changing the encryption key makes enrollment/terminal credentials unreadable. There is no unattended key-rotation job in P02.

Run `npm run check`, `npm run test:integration` and `npm run test:smoke` for owned local checks. Integration always generates a fresh TLS/SCRAM PostgreSQL cluster and removes it afterward. React journeys call a real separate Node/Express HTTP process and that test database; their cookie jar models browser cookie storage. Hosted Secure/SameSite behavior, provider forwarding-header sanitization, Vercel native Argon2 packaging, Supabase transaction pooling/REST denial and actual phone/ESP32/R307 interoperability remain unverified until observed in authorized staging/physical tests. No production-ready claim follows from disposable tests.
