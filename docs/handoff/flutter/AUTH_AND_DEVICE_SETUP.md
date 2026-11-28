# Employee authentication and device setup

## Activate an employee account

The owner or authorized outlet admin creates an active **EMPLOYEE** with a membership and issues an access link from the Markora dashboard. The first link contains an activation token that expires in **24 hours**. When a password is already set, a reset link expires in **30 minutes**. Markora shows a new link once and invalidates older unused links. An employee can complete the server-hosted **/admin/activate** or **/admin/password-reset** page supplied by the owner. If you implement a native link receiver, confirm the trusted origin and purpose, extract the token from the URL fragment in memory and POST the token and new password to the matching endpoint. The fragment is local to the browser or link handler.

| Action | API and result |
| --- | --- |
| Set the initial password | **POST /auth/activate**, {token,password}, 200 data.status **PASSWORD_SET**. |
| Reset the current password | **POST /auth/password-reset** with the same fields and a reset token, same result. |
| Link rejected | HTTP 401 **ACTIVATION_INVALID** for unknown, expired, consumed, revoked or otherwise unavailable links. Ask the authorized admin for a fresh link. |

Use a password of 12–128 characters for setup. Leave the token, password and full link out of logs, clipboard automation, deep-link analytics and crash reports. Successful password setup or reset revokes existing sessions and preserves device approval. A later login still needs the usable approved private key for a punch. [Wire models](API_REFERENCE.md)

## Login and refresh

Send **POST /auth/login** with channel **NATIVE**, login, password and optional lowercase UUID **device_id**. Omit the ID for the first login until its registration exists. A known PENDING ID can be supplied to bind a BOOTSTRAP session to that device. An ACTIVE ID can yield FULL. An unknown, foreign, REJECTED or REVOKED ID does not produce an approved session.

Keep the access token in memory as a Bearer credential. Its contract lifetime is **900 seconds**. Persist the current native refresh token in OS-protected storage, tied to the account, device and environment. The NATIVE login or refresh result contains **access_token**, **refresh_token**, **expires_in**, **scope** and **user**. Markora sets an initial native session lifetime of **30 days** and rotation keeps that expiry. Browser cookies, TOTP setup and CSRF are for the administrator website.

Use a single refresh operation at a time per signed-in account, including across app isolates or background workers. POST **/auth/refresh** with **{channel:"NATIVE",refresh_token}**, then atomically replace the old stored token before releasing waiting calls. If you miss the response or cannot persist the successor, prompt for a new login. Presenting a consumed token can revoke the family. POST **/auth/logout** uses the same body and returns **204**. Clear local auth credentials for a signed-out account. Keep ambiguous pending punches separately until you can resolve their server outcome using valid same-device access. Sign-out does not establish whether a prior punch committed.

## Generate and register a phone identity

1. Generate a local UUID once for this keypair. Map that UUID, developer environment and account to a local key alias. Generate an **EC P-256** key in **AndroidKeyStore**. Android commonly names the curve **secp256r1** and OpenSSL commonly names it **prime256v1**. Configure signing and SHA-256 with the platform's key-generation parameters.
2. Export only the public key as **SubjectPublicKeyInfo DER** wrapped in **BEGIN PUBLIC KEY** / **END PUBLIC KEY** PEM. In Android, use the encoded public key from the Keystore key's certificate. Keep the private key behind the platform signing operation. Use **SHA256withECDSA** for the ATT2 message and obtain ASN.1 DER. Check the actual provider encoding using the golden and on-device tests. Decide the minimum supported Android version and hardware-backed assurance with the owner.
3. In BOOTSTRAP or FULL with the employee Bearer, send **POST /me/devices** with **id**, **public_key_pem** and a human-readable **label** of 1–80 characters. Markora validates P-256 SPKI and returns a Device with **PENDING** on initial registration. If that request's result is uncertain, read the owned device by ID or repeat with the same ID and key. Do not generate another key to recover the first registration.
4. Use **GET /me/devices/{deviceId}** or **GET /me/devices** with bounded polling or an explicit Refresh status action. The admin uses **Employees → employee → Employee devices → Approve**, with a reason. Wait for **ACTIVE**, then sign in with that device ID and confirm **scope: FULL**. Registration does not bind an already-issued device-less session. If you chose to sign in with the PENDING ID first, refreshing that same still-valid device-bound session after approval upgrades it to FULL.
5. Check that the key alias is present before enabling signed actions. If a reinstall, reset or Keystore invalidation loses the key, use a new UUID and the replacement flow. Use a stable local key reference, never a restored plain private key.

[Device request and result fields](API_REFERENCE.md#device-models) · [Dart bytes and Android signing](SIGNING_AND_TEST_VECTORS.md)

## Replace or revoke a device

A new phone can log in as BOOTSTRAP without the old device ID. Register its new public key as PENDING. While the old phone is still ACTIVE, use one replacement request path:

- **POST /me/devices/{deviceId}/replacement** with the **pending** device ID in the path and **{previous_device_id,reason}** in JSON. Returns updated Device.
- **POST /me/device-change-requests** with **{pending_device_id,reason}**. Markora locates the currently ACTIVE device and returns **{request_id,status:"PENDING"}** in data.

Both calls require ownership of the relevant records, a distinct current ACTIVE phone and a pending new phone. A stale or missing eligible replacement can conflict. The admin approves with **revoke_previous:true** for the replacement. Approval atomically revokes the old phone and its sessions while making the new one ACTIVE. If the old phone has already been revoked, arrange approval of the pending phone with the admin using the actual current state.

Employees can use **POST /me/devices/{deviceId}/revoke** with a reason for their own phone. An admin can revoke an employee's device in scope. This ends associated sessions and can prevent recovery of an earlier receipt under that device. The app should make the **ACTIVE / PENDING / REJECTED / REVOKED** states tangible. Clear or lock the affected local credentials and seek owner assistance for unresolved sends instead of resubmitting them with a different identity.

A session list via **GET /me/sessions** supports **POST /me/sessions/{sessionId}/revoke** with a reason, independent of physical device approval. These own-account reads and device setup are available in BOOTSTRAP. Only a live FULL session bound to the ACTIVE phone can issue a punch challenge or submit attendance. [Error handling](ERROR_HANDLING.md)
