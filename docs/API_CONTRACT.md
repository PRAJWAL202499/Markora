# Shared REST API contract — proposed v1 for joint approval
Base `/api/v1`; JSON except file upload/download. All IDs are opaque strings (UUID internally); employeeCode is human-readable. UTC ISO timestamps, local workDate YYYY-MM-DD, schedule HH:mm (24h). JSON camelCase. Success `{ "data": ... }`; errors `{ "error": { "code": "INVALID_INPUT", "message": "...", "fields": {} } }`. HTTP 400 validation, 401 unauthenticated, 403 forbidden, 404 missing/out-of-scope resource, 409 conflict/state, 429 rate limit. List responses data `{items:[],page:1,pageSize:25,total:0}`; pageSize max 100. All routes below inherit base. No public direct database access. This is an initial contract, not an implemented API; proposed details must be accepted together before work.

## Authentication
Web HTTP-only secure cookie, CSRF protection on writes; mobile Bearer token stored securely. Proposed organization code + username + password (case-insensitive code/username, password case-sensitive). Derive tenant and role from session. Roles SUPER_ADMIN, OUTLET_ADMIN, EMPLOYEE; kiosk separate restricted session. All routes enforce scope even if supplied IDs are valid elsewhere. Disable/revoke sessions on password reset/deactivation. First-login password change blocks other operations until complete. Use standard salted hashing, rate limits and expiring sessions.

| Method/path | Input | Success data |
|---|---|---|
| POST /auth/register | organizationName, username, password, email, lateAllowanceMinutes | `201` with `{ "data": { "organizationCode": "000042", "userId": "u1" } }`; create tenant and super admin atomically and send verification |
| POST /auth/login | organizationCode, username, password, client: web/mobile | user, mustChangePassword; mobile accessToken, expiresAt; web cookie |
| GET /auth/me | — | user |
| POST /auth/logout | — | ok:true |
| POST /auth/change-password | currentPassword,newPassword | ok:true; revoke old sessions, sign in again |
| POST /auth/forgot-password | organizationCode,email | ok:true generic response; super admin only |
| POST /auth/reset-password | token,newPassword | ok:true |
| POST /auth/verify-email | token | ok:true |
| POST /auth/resend-verification | — | ok:true (super admin, rate limited) |

Registration generates a globally unique six-digit organization code. Store and send it as a string in sign-in and password recovery, including leading zeros. New codes contain only ASCII digits and have a maximum length of six. Existing organizations keep their codes and can continue to use them case-insensitively. Sign-in and recovery trim surrounding whitespace. A non-string code or one outside the supported legacy character format returns `400 INVALID_INPUT` with `error.fields.organizationCode`. Unknown codes of supported syntax return the usual `401 INVALID_CREDENTIALS` at sign-in and the generic recovery success response. Registration returns `503 SERVICE_UNAVAILABLE` if the numeric allocation is exhausted.

Example user: `{ "id":"u1","organizationCode":"000042","role":"OUTLET_ADMIN","outletId":"o1","username":"admin1","mustChangePassword":false }`. Super admin outletId null. Verify recovery email with hashed expiring one-use token; reset token 15 minutes. Never expose whether email exists. Brevo API server-side.

Outlet admins use the existing web sign-in with `client: "web"`, their organization code, username and password. If login returns `mustChangePassword: true`, send them to `POST /auth/change-password` before opening the dashboard. A successful change ends the current session and requires sign-in with the new password.

## Organization administration
Super admins alone can write outlets, calendar and settings or access any outlet-admin account management route. Outlet admins can view their own outlet and calendar.
| Method/path | Input | Success data |
|---|---|---|
| GET /settings | — | qrIntervalSeconds,lateAllowanceMinutes,weeklyExportDay,weeklyExportTime |
| PATCH /settings | subset of qrIntervalSeconds,lateAllowanceMinutes,weeklyExportDay,weeklyExportTime | updated settings |
| GET /outlets | page,pageSize,search | list outlet objects |
| POST /outlets | name,openingTime,closingTime,workingDays (ISO weekday numbers),timezone | outlet |
| PATCH /outlets/:id | editable outlet fields, effectiveFrom | outlet |
| GET /outlets/:id/holidays | from,to | array holidays |
| POST /outlets/:id/holidays | workDate,name | holiday |
| DELETE /outlets/:id/holidays/:holidayId | — | ok:true; no silent historical reclassification |
| GET /outlet-admins | Optional `outletId`, `page`, `pageSize` query parameters | `200` with `{items: OutletAdmin[], page, pageSize, total}` |
| POST /outlet-admins | `fullName`, `username`, `outletId` | `201` with `{admin: OutletAdmin, temporaryPassword}` and `Cache-Control: no-store` |
| PATCH /outlet-admins/:id | `active` (boolean) | `200` with the updated `OutletAdmin` directly in `data` |
| POST /outlet-admins/:id/reset-password | No body (or `{}`) | `200` with `{temporaryPassword}` and `Cache-Control: no-store` |
| DELETE /outlet-admins/:id | No body (or `{}`) | `200` with `{ok: true}` |

An `OutletAdmin` has `{id, fullName, username, outletId, active, mustChangePassword}`. `id` is the user account ID. Existing accounts can have `fullName: null`. The list includes active and inactive outlet admins for the signed-in super admin's organization and excludes deleted accounts. Results are ordered by username. `page` defaults to 1 and `pageSize` defaults to 25 with a maximum of 100. `total` counts all matching accounts before pagination.

Creation requires a name of up to 150 characters that contains a letter and a username of 1–64 ASCII letters, numbers, dots, underscores or hyphens. The server trims both values and normalizes usernames to lowercase. A username already in use by any account in the organization returns `409 CONFLICT`. Invalid IDs or input return `400 INVALID_INPUT`. A missing or foreign outlet, or a missing, foreign or non-outlet-admin account, returns `404 NOT_FOUND`. Signed-in employees and outlet admins cannot access these routes.

Show the temporary password only from the successful create or reset response. New accounts are active and both operations require a password change on next sign-in. Deactivation and password reset revoke existing sessions. Reactivation preserves the current password and requires a new sign-in. Reset preserves the account's active status.

Deletion is permanent from the API. It immediately deactivates the account and revokes its sessions while preserving attendance corrections, audit records and employee data. The username stays reserved in the organization. A repeat delete, status update or password reset on a deleted account returns `404 NOT_FOUND`. Sign-in returns `401 INVALID_CREDENTIALS` and revoked sessions return `401 UNAUTHENTICATED`. After a successful delete, remove the row and refresh the paginated list and total. Web cookie sessions must send the configured web origin for the delete request.

Example outlet `{id:"o1",name:"Outlet 01",openingTime:"08:00",closingTime:"18:00",workingDays:[1,2,3,4,5,6],timezone:"Asia/Kolkata"}`. The QR interval is an integer from 5 through 30 seconds and defaults to 30. The super admin sets a nonnegative `lateAllowanceMinutes` at onboarding. The inclusive check-in deadline is the earlier of scheduled start plus that allowance and scheduled end. `weeklyExportDay` is an ISO weekday integer from 1 (Monday) through 7 (Sunday). `weeklyExportTime` is a 24-hour `HH:mm` time in Asia/Kolkata. Both are null before setup. Send both values on the first save. Later patches can change either and preserve omitted fields. Keep historical calendar versions.

## Shifts and employees
Both admins scoped. No jobRole. No transfers. Shift assignment/override effective dates preserve history. Generated employee code e.g. EMP001; transaction-safe tenant counter; username lowercase normalized name, numeric suffix on conflict, database unique tenant+username. Proposed normalization: lowercase, ASCII transliteration if available, remove whitespace/punctuation, fallback employee code if empty; preserve actual full name.
| Method/path | Input | Success data |
|---|---|---|
| GET /shifts | outletId,page,pageSize | list shifts |
| POST /shifts | outletId,name,startTime,endTime | shift |
| PATCH /shifts/:id | name,startTime,endTime,effectiveFrom | shift |
| GET /employees | outletId,shiftId,active,search,page,pageSize | list employees |
| POST /employees | fullName,outletId,shiftId,requestId | employee,temporaryPassword (once) |
| PATCH /employees/:id | fullName,shiftId,startTimeOverride,endTimeOverride,effectiveFrom | employee |
| POST /employees/:id/deactivate | reason | employee |
| POST /employees/:id/reactivate | — | employee |
| DELETE /employees/:id | No body (or `{}`), super admin only | `200` with `{ "data": { "ok": true } }` |
| POST /employees/:id/reset-password | — | temporaryPassword (once) |
| GET /employees/import-template | format=xlsx/csv | file, single Full Name header |
| POST /employees/import/preview | multipart file,outletId,shiftId | previewId,rows:[{rowNumber,fullName,valid,warning,error}],validCount,invalidCount |
| POST /employees/import/confirm | previewId,requestId | XLSX binary credentials (one-time) |

Normal admin uses own outlet automatically; reject foreign outlet/shift. Preview is short-lived and bound to admin/tenant; confirm valid rows only after explicit preview acknowledgement, atomic valid batch. Duplicate names allowed; detect repeated batch with requestId, do not return passwords again on retry; return conflict with instructions to reset if lost. XLSX columns Employee ID, Full Name, Username, Temporary Password; no stored plaintext. Use safe spreadsheet cell encoding and no formula execution. Proposed import limit 500 rows, 2 MB. Employee sample `{id:"e1",employeeCode:"EMP001",fullName:"Prajwal",username:"prajwal",outletId:"o1",shiftId:"s1",active:true,deviceStatus:"PENDING"}`; shift `{id:"s1",outletId:"o1",name:"Morning",startTime:"08:00",endTime:"17:00"}`.

`PATCH /employees/:id` accepts a partial edit and returns `200` with `{ "data": { "id": "e1", "employeeCode": "EMP001", "fullName": "Prajwal", "username": "prajwal", "outletId": "o1", "shiftId": "s1", "active": true, "deviceStatus": "PENDING", "startTimeOverride": "09:00", "endTimeOverride": null } }`. Use the employee record ID from `GET /employees` for edit and deletion. The employee code and username stay fixed. Supply a shift from the employee's outlet, `HH:mm` for an individual override, or `null` to use that side of the shift schedule. Assignment changes take effect on `effectiveFrom` (YYYY-MM-DD, defaults to today in the outlet's time zone) and the response shows the assignment on that date. Omit `effectiveFrom` for name-only edits. The name update is immediate.

Employee deletion deactivates the account and revokes its sessions and pending or approved devices in one transaction. The employee ID, employee code and username remain reserved. Attendance, reports and audit history remain available. For an active employee, the outlet-local deletion date remains eligible for historical reporting. Later dates are excluded from scheduled absence calculations. Employee and device lists exclude deleted accounts. Non-super-admins receive `403 FORBIDDEN` for deletion. A missing, foreign or already deleted employee returns `404 NOT_FOUND`. Editing, status changes, password resets and device approval for a deleted employee also return `404 NOT_FOUND`. Sign-in returns `401 INVALID_CREDENTIALS` and revoked sessions return `401 UNAUTHENTICATED`. After deletion, refresh the employee list and total.

## Devices and kiosk

Both owners approved the [A3 technical contract](A3_TECHNICAL_PROPOSAL.md), including the endpoint details, replay protocol and kiosk QR format.

Sign the following seven UTF-8 lines with one LF between lines and no trailing LF. Take the `workDate` for the selected action from `GET /attendance/me/today` → `actionWorkDates`. The P-256 signature uses SHA-256 and standard Base64 of DER signature bytes. [Exact signing format](A3_TECHNICAL_PROPOSAL.md#mobile-signing-and-retries) · [Verification vector](A3_SIGNING_VECTOR.json)

```text
v1
<deviceId>
<requestId>
<action>
<workDate>
<qrToken>
<issuedAt>
```

For kiosk browser development use the same `localhost` hostname for web and API, with credentialed requests. Kiosk cookies retain their production security attributes. [Localhost and production cookie settings](A3_TECHNICAL_PROPOSAL.md#localhost-and-production-cookies)

| Method/path | Input | Success data |
|---|---|---|
| POST /devices/enroll | publicKey,deviceLabel | deviceId,status:PENDING |
| GET /devices/me | deviceId optional | deviceId,status |
| GET /devices | outletId,status,page,pageSize | list devices |
| POST /devices/:id/approve | — | device; revoke old approved key atomically |
| POST /devices/:id/revoke | reason | device |
| POST /kiosks | `name`, `outletId` (required for super admins) | `201` with `{kioskId, pairingCode, expiresAt}` |
| GET /kiosks | Optional `outletId` query parameter | `200` with `[{kioskId, outletId, name, active, paired}]` |
| POST /kiosks/:id/revoke | No body (or `{}`) | `200` with `{ok: true}` |
| POST /kiosks/pair | `pairingCode` | `200` with `{outletName}` and the restricted kiosk session cookie |
| GET /kiosks/qr | Kiosk cookie | `200` with `{qrToken, expiresAt, serverTime, refreshIntervalSeconds, outletName}` |

Super admins manage kiosks across their organization. Outlet admins can omit `outletId` on registration and listing to use their session's assigned outlet. An explicit `outletId` must match that assignment. A known ID outside the allowed scope or an unknown kiosk/outlet returns `404 NOT_FOUND`. A session without an administrator role returns `403 FORBIDDEN` on the management routes. Web sessions require the configured web origin for writes. The single-use pairing code is returned only at registration and expires after five minutes. QR interval and late-check-in allowance settings require a super-admin session.

## Attendance and reviews
Employees punch for themselves. Admins may read and correct scoped data. Status enum `NOT_STARTED, CHECKED_IN, PRESENT, HALF_DAY, ABSENT, INCOMPLETE, EARLY_OUT_PENDING, HOLIDAY, HOLIDAY_WORK_PENDING, HOLIDAY_WORKED`. The `late` boolean is separate from status. Credit is null for unresolved records, 1 for present or approved holiday work, 0.5 for admin-assigned half days and 0 for absent or off days.

### Approved attendance rules

- Check-in opens 30 minutes before the effective scheduled start. The deadline is the earlier of scheduled start plus the organization's configurable late allowance and scheduled end. Both boundaries are inclusive. Reject a new IN after the effective deadline. A valid arrival after the scheduled start is late. An ordinary work date without a valid IN after the cutoff is absent. Holidays and weekly days off remain off days.
- Checkout requires a valid IN and is accepted through four hours after the scheduled end, inclusive. Early checkout records the actual time and requires admin review. Normal checkout on an ordinary work date finalizes attendance as present. Holiday punches remain pending for approval. Only an authorized admin can assign a half day.
- Once the checkout window expires, an IN without an OUT becomes incomplete and requires admin review. An unresolved prior incomplete record blocks the next check-in and takes priority over the new shift’s late cutoff. Only an authorized admin can resolve the incomplete record. Store only actual server-confirmed punch times.
- The work date is the outlet-local date on which the shift starts. Overnight checkout and its four-hour window use the same work date and scheduled end recorded at IN. Store timestamps in UTC.

A3 detects missing checkout and opens its review on employee attendance reads and punches. A4 must also detect expired open records when generating scoped admin pending reviews and attendance reports, including for employees who have made no subsequent requests.
| Method/path | Input | Success data |
|---|---|---|
| GET /attendance/me/today | — | workDate,status,checkIn,checkOut,scheduledStart,scheduledEnd,checkInDeadline,allowedActions,actionWorkDates,blockedReason,late |
| POST /attendance/punch | action IN/OUT,workDate,qrToken,deviceId,requestId,issuedAt,signature | attendance record |
| GET /attendance/me/history | from,to,page,pageSize | list records |
| GET /attendance | outletId,employeeId,from,to,status,page,pageSize | list records |
| PATCH /attendance/:employeeId/:workDate | status,checkIn,checkOut,reason,requestId | attendance record |
| GET /reviews | outletId,type,status,page,pageSize | list reviews |
| POST /reviews/:id/resolve | status,checkIn,checkOut,reason,requestId | attendance record |
| GET /attendance/audit | employeeId,from,to,page,pageSize | list audit entries |
| POST /attendance/bulk/preview | workDate,outletId,optional shiftId,employeeIds OR selectAll:true,status,reason | previewId,eligibleCount,conflicts,items |
| POST /attendance/bulk/confirm | previewId,requestId | updatedCount,failed:[{employeeId,code,message}] |

No attendance upload endpoints. Single dashboard bulk tool, including holiday worked. Only eligible employees on date; select all means all matching filter, not current page. Explicit confirmation, reason, one audit per change. Bulk marking preserves existing punch timestamps, including null values, and rejects checkIn and checkOut fields. Correct punch timestamps through the individual attendance correction or review resolution endpoint. Holiday worked only on nonworking day; unselected remain holiday. Admin may assign PRESENT/HALF_DAY/ABSENT or HOLIDAY_WORKED as applicable, even if actual timestamps unavailable (audited manual decision). Correction resolves corresponding review and updates reports. Missing-OUT resolution unblocks next IN; no employee bypass. Error codes: QR_EXPIRED, QR_INVALID, WRONG_OUTLET, DEVICE_NOT_APPROVED, INVALID_SIGNATURE, DUPLICATE_PUNCH, OUT_WITHOUT_IN, CHECKIN_DEADLINE_PASSED, PREVIOUS_CHECKOUT_UNRESOLVED, ACCOUNT_DISABLED, PASSWORD_CHANGE_REQUIRED, REQUEST_ID_CONFLICT.
Example attendance `{ "id":"a1","employeeId":"e1","workDate":"2026-12-06","checkIn":"2026-12-06T02:30:00Z","checkOut":null,"status":"CHECKED_IN","late":false,"credit":null }`. Example today `{ "workDate":"2026-12-06","status":"NOT_STARTED","checkIn":null,"checkOut":null,"scheduledStart":"2026-12-06T02:30:00Z","scheduledEnd":"2026-12-06T11:30:00Z","checkInDeadline":"2026-12-06T04:30:00Z","allowedActions":["IN"],"actionWorkDates":{"IN":"2026-12-06"},"blockedReason":null,"late":false }` (2h illustrative, not default).

## Reports, notifications, Dropbox
| Method/path | Input | Success data |
|---|---|---|
| GET /reports/monthly | month YYYY-MM,throughDate optional,outletId,employeeId,page,pageSize | list monthly rows |
| GET /reports/monthly/download | same filters except pagination,format csv/xlsx | file |
| GET /reports/daily/download | from,to,outletId,employeeId,format csv/xlsx | file |
| GET /notifications | unread,page,pageSize | items,unreadCount,page,pageSize,total |
| POST /notifications/:id/read | — | ok:true |
| GET /dropbox/status | — | connected,lastSuccess,lastError,nextRun (super admin) |
| POST /dropbox/connect | — | authorizationUrl (super-admin web session) |
| GET /dropbox/callback | code,state, or provider error with state | redirect to settings, validate OAuth state and originating web session |
| POST /dropbox/disconnect | — | ok:true (super admin) |
| GET /exports | type,status,page,pageSize | items,page,pageSize,total (super admin) |
| POST /exports/:id/retry | — | updated export job in data (super admin) |

Monthly row `{employeeId:"e1",employeeCode:"EMP001",fullName:"Prajwal",outletId:"o1",scheduledDays:5,fullDays:3,halfDays:1,absentDays:1,offDays:1,holidayWorkedDays:0,pendingDays:0,totalCredit:3.5}`. Count through the selected date, defaulting to today for the current month and month end for past months. Report credit = full + .5*half + holidayWorked. Pending days are counted separately. Audit corrections recalculate reports. Notification types include MISSING_OUT, EARLY_OUT, DEVICE_APPROVAL and EXPORT_FAILURE. The last type links to an export job via `relatedId` and is visible to the organization's super admin.

`GET /dropbox/status` returns `{"data":{"connected":false,"lastSuccess":null,"lastError":null,"nextRun":null}}`. `nextRun` is the server's UTC ISO timestamp for the earliest scheduled weekly or monthly period due, or null while disconnected or when no run is scheduled. It can be in the past while the scheduler catches up. It excludes retry timing and does not guarantee delivery at that instant. `lastSuccess` is the most recent successful upload time, and `lastError` is safe text from a currently failed job. Both can be null.

The Dropbox callback redirects with HTTP 303 and `dropbox=connected` or `dropbox=error` in the settings URL. Invalid or expired state returns 400. Read the current connection from `GET /dropbox/status` after returning.

Export job example returned under `data.items` by `GET /exports` and directly under `data` by `POST /exports/:id/retry`:

```json
{
  "id": "4530ded0-5b8b-4df1-8d93-778ce678965c",
  "type": "WEEKLY",
  "periodStart": "2026-11-29",
  "periodEnd": "2026-12-05",
  "status": "QUEUED",
  "attempts": 1,
  "revision": 1,
  "path": "/Markora/demo-north/Weekly_Attendance/2026/2026-11-29_to_2026-12-05.csv",
  "lastError": null,
  "lastSuccess": null
}
```

Dates are inclusive. `type` is `WEEKLY` or `MONTHLY`. `status` is `QUEUED`, `FAILED` or `SUCCEEDED`. These same values apply to filters. `attempts` counts claimed processing attempts and `revision` starts at 1 and increases on attendance corrections. `lastError` is nullable safe text and `lastSuccess` is a nullable UTC ISO timestamp. Retry changes a failed job to `QUEUED` and clears the error. Repeating a retry on an already queued job returns its current state. A successful job that has no pending refresh returns 409. A foreign or unknown job returns 404.

The [jointly approved A5 design](A5_TECHNICAL_PROPOSAL.md) covers the authenticated scheduler, overnight coverage, catch-up, Dropbox tokens, and export refresh. Automatic attendance deletion remains disabled.
