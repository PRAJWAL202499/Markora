# Complete route map for hardware, app and website

Version 2.0 | Generated from openapi.json | 16 November 2026

All routes below go to the one central API, configured as API_BASE_URL. Example: `https://attendance.example.com/api/v1`; it is not live. Prefix each path with `/api/v1` when forming the full request URL.

Credentials: USER = user access JWT; HW = all five hardware HMAC headers; DISPLAY = scoped display bearer credential; JOB = allowlisted scheduler credential; REFRESH = native refresh token or browser cookie + Origin/CSRF; PUBLIC = no credential. Read api.md for full signing, retries, offline review and conditional authentication rules.

Schemas are in openapi.json. Request/response columns refer to data schemas; JSON success wraps response as `{data,request_id}`. Requests are direct JSON bodies, except the explicitly raw JPEG upload. Logout/deletion return no body. GET query parameters appear in the contract. Admin routes always require active MFA for privileged production actions.

## Auth

| Method | API path | Credential / authority | Request | Response / HTTP | Purpose |
| --- | --- | --- | --- | --- | --- |
| POST | `/auth/activate` | PUBLIC; see api.md | Activate | Status / 200 | Consume activation token and set password |
| POST | `/auth/login` | PUBLIC; see api.md | Login | TokenResult / 200 | Login with password and privileged-account TOTP |
| POST | `/auth/refresh` | REFRESH; see api.md | Refresh | TokenResult / 200 | Rotate refresh token; browser cookie/CSRF or native token |
| POST | `/auth/logout` | REFRESH; see api.md | Refresh | no body / 204 | Revoke refresh family and clear browser cookie |
| POST | `/auth/mfa/setup` | USER; OUTLET_ADMIN/SUPER_ADMIN; bootstrap permitted | - | MfaSetup / 200 | Prepare TOTP seed and show recovery codes once |
| POST | `/auth/mfa/confirm` | USER; OUTLET_ADMIN/SUPER_ADMIN; bootstrap permitted | MfaConfirm | Status / 200 | Confirm TOTP and enable privileged scope |

## Employee

| Method | API path | Credential / authority | Request | Response / HTTP | Purpose |
| --- | --- | --- | --- | --- | --- |
| GET | `/me` | USER; Any user; bootstrap permitted | - | User / 200 | Read own account |
| GET | `/me/state` | USER; EMPLOYEE; bootstrap permitted | - | EmployeeState / 200 | Read authoritative own attendance and policy |
| GET | `/me/attendance` | USER; EMPLOYEE; bootstrap permitted | - | AttendanceLog / 200 | Read own paginated local-month events/sessions |
| GET | `/me/devices` | USER; EMPLOYEE; bootstrap permitted | - | DevicePage / 200 | Read own device status |
| POST | `/me/devices` | USER; EMPLOYEE; bootstrap permitted | DeviceRegister | Device / 201 | Register pending P-256 public key |
| POST | `/me/device-change-requests` | USER; EMPLOYEE; bootstrap permitted | DeviceChange | DeviceChangeResult / 201 | Request approval of pending replacement phone |

## Attendance

| Method | API path | Credential / authority | Request | Response / HTTP | Purpose |
| --- | --- | --- | --- | --- | --- |
| POST | `/attendance/challenges` | USER; EMPLOYEE; FULL native approved-device session | AppChallengeRequest | Challenge / 201 | Issue one-time device-bound mobile punch challenge |
| POST | `/attendance/punches` | USER; EMPLOYEE; FULL native approved-device session | AttendancePunch | PunchResult / 201 | Submit signed mobile attendance intent |

## Hardware

| Method | API path | Credential / authority | Request | Response / HTTP | Purpose |
| --- | --- | --- | --- | --- | --- |
| GET | `/hardware/config` | HW; Current active authenticated terminal | - | HwConfig / 200 | Fetch scoped terminal configuration and server time |
| GET | `/hardware/bindings` | HW; Current active authenticated terminal | - | HwBindings / 200 | Fetch current sensor scoped slot binding map |
| POST | `/hardware/challenges` | HW; Current active authenticated terminal | HwChallengeRequest | Challenge / 201 | Issue one-time online fingerprint event challenge |
| POST | `/hardware/events` | HW; Current active authenticated terminal | HwBatch | HwBatchResult / 200 | Ingest bounded immutable terminal events with per-item acks |
| GET | `/hardware/events/{eventId}` | HW; Owning terminal only | - | HwEventStatus / 200 | Read own terminal event ingestion and current review status |
| POST | `/hardware/heartbeat` | HW; Current active authenticated terminal | HwHeartbeat | HeartbeatResult / 200 | Report terminal clock, firmware and queue health |

## Display

| Method | API path | Credential / authority | Request | Response / HTTP | Purpose |
| --- | --- | --- | --- | --- | --- |
| POST | `/display/pair` | PUBLIC; see api.md | Pair | PairResult / 200 | Consume single-use high entropy pairing token |
| GET | `/display/qr` | DISPLAY; Current active display only | - | QrResult / 200 | Fetch fresh scoped outlet QR |
| POST | `/display/heartbeat` | DISPLAY; Current active display only | DisplayHeartbeat | HeartbeatResult / 200 | Report kiosk health |

## Admin

| Method | API path | Credential / authority | Request | Response / HTTP | Purpose |
| --- | --- | --- | --- | --- | --- |
| GET | `/admin/outlets` | USER; OUTLET_ADMIN/SUPER_ADMIN | - | OutletPage / 200 | List outlet metadata for dashboard picker |
| GET | `/admin/outlets/{outletId}/summary` | USER; OUTLET_ADMIN any outlet / SUPER_ADMIN | - | SummaryReport / 200 | Read cross-outlet aggregate day counts and hours |
| GET | `/admin/outlets/{outletId}/day` | USER; OUTLET_ADMIN own outlet / SUPER_ADMIN | - | DayReport / 200 | Read detailed own-outlet day timeline |
| GET | `/admin/outlets/{outletId}/employees` | USER; OUTLET_ADMIN own outlet / SUPER_ADMIN | - | UserPage / 200 | List personal employee records in authorized outlet |
| POST | `/admin/employees` | USER; OUTLET_ADMIN own outlet / SUPER_ADMIN | EmployeeCreate | User / 201 | Create own-outlet employee and initial OUT state |
| PATCH | `/admin/employees/{employeeId}` | USER; OUTLET_ADMIN own outlet / SUPER_ADMIN | EmployeeUpdate | User / 200 | Update name or deactivate employee |
| POST | `/admin/employees/{employeeId}/activation` | USER; OUTLET_ADMIN own outlet / SUPER_ADMIN | Reason | Activation / 201 | Issue single-use employee activation/password-reset token |
| GET | `/admin/employees/{employeeId}/attendance` | USER; OUTLET_ADMIN own outlet / SUPER_ADMIN | - | AttendanceLog / 200 | Read authorized employee local-month history |
| GET | `/admin/employees/{employeeId}/devices` | USER; OUTLET_ADMIN own outlet / SUPER_ADMIN | - | DevicePage / 200 | Read authorized employee device approval history |
| POST | `/admin/devices/{deviceId}/approve` | USER; OUTLET_ADMIN own outlet / SUPER_ADMIN | DeviceApproval | Device / 200 | Approve replacement and atomically revoke previous phone |
| POST | `/admin/devices/{deviceId}/revoke` | USER; OUTLET_ADMIN own outlet / SUPER_ADMIN | Reason | Device / 200 | Revoke employee phone and its sessions |
| GET | `/admin/reviews` | USER; OUTLET_ADMIN own outlet / SUPER_ADMIN | - | ReviewPage / 200 | List authorized warnings and offline attendance reviews |
| GET | `/admin/reviews/{reviewId}` | USER; OUTLET_ADMIN own outlet / SUPER_ADMIN | - | ReviewDetail / 200 | Read immutable capture evidence and historical binding identity |
| POST | `/admin/hardware-events/{eventId}/reject` | USER; OUTLET_ADMIN owning terminal outlet / SUPER_ADMIN | Reason | HwEventStatus / 200 | Reject an unmapped terminal observation without guessing employee identity |
| POST | `/admin/reviews/{reviewId}/resolve` | USER; OUTLET_ADMIN own outlet / SUPER_ADMIN | Reason | Review / 200 | Resolve warning with a note; no attendance mutation |
| POST | `/admin/employees/{employeeId}/corrections/preview` | USER; OUTLET_ADMIN own outlet / SUPER_ADMIN | CorrectionPreviewRequest | CorrectionPreview / 200 | Preview validated timeline reconciliation |
| POST | `/admin/employees/{employeeId}/corrections/commit` | USER; OUTLET_ADMIN own outlet / SUPER_ADMIN | CorrectionCommit | CorrectionResult / 200 | Commit versioned audited timeline decisions |
| GET | `/admin/hardware/{hwDeviceId}/bindings` | USER; OUTLET_ADMIN own outlet / SUPER_ADMIN | - | BindingPage / 200 | Read terminal binding history for enrollment/review |
| PUT | `/admin/hardware/{hwDeviceId}/bindings/{slot}` | USER; OUTLET_ADMIN own outlet / SUPER_ADMIN | BindingCreate | Binding / 200 | Create a new binding revision after local enrollment |
| DELETE | `/admin/hardware/{hwDeviceId}/bindings/{slot}` | USER; OUTLET_ADMIN own outlet / SUPER_ADMIN | BindingRevoke | no body / 204 | Revoke current binding using expected revision |
| GET | `/admin/export` | USER; OUTLET_ADMIN own outlet / SUPER_ADMIN | - | CSV / 200 | Download reviewed hours and incomplete flags as safe CSV |

## SuperAdmin

| Method | API path | Credential / authority | Request | Response / HTTP | Purpose |
| --- | --- | --- | --- | --- | --- |
| POST | `/super/outlets` | USER; SUPER_ADMIN | OutletCreate | Outlet / 201 | Create outlet and initial server-only QR key |
| PATCH | `/super/outlets/{outletId}` | USER; SUPER_ADMIN | OutletUpdate | Outlet / 200 | Update versioned geofence, timezone or activation policy |
| POST | `/super/outlets/{outletId}/rotate-qr-key` | USER; SUPER_ADMIN | RotateKey | QrRotationResult / 200 | Rotate QR signing key without exposing secret |
| POST | `/super/employees/{employeeId}/transfer` | USER; SUPER_ADMIN | Transfer | User / 200 | Change effective outlet membership with no open session |
| GET | `/super/admins` | USER; SUPER_ADMIN | - | UserPage / 200 | List privileged accounts |
| POST | `/super/admins` | USER; SUPER_ADMIN | AdminCreate | User / 201 | Create privileged account; activate/MFA separately |
| PATCH | `/super/admins/{adminId}` | USER; SUPER_ADMIN | AdminUpdate | User / 200 | Disable or reassign privileged account |
| POST | `/super/admins/{adminId}/activation` | USER; SUPER_ADMIN | Reason | Activation / 201 | Issue privileged account activation/reset token |
| GET | `/super/displays` | USER; SUPER_ADMIN | - | DisplayPage / 200 | List display health and status |
| POST | `/super/displays` | USER; SUPER_ADMIN | DisplayCreate | Display / 201 | Register an unpaired display resource |
| POST | `/super/displays/{displayId}/pairing` | USER; SUPER_ADMIN | Reason | PairingResult / 201 | Generate one-time display pairing token |
| POST | `/super/displays/{displayId}/revoke` | USER; SUPER_ADMIN | Reason | Display / 200 | Revoke display and outstanding pairing tokens |
| GET | `/super/hardware` | USER; SUPER_ADMIN | - | HwDevicePage / 200 | List registered terminals and queue health |
| POST | `/super/hardware` | USER; SUPER_ADMIN | HwDeviceCreate | HwProvisionResult / 201 | Provision terminal credential shown once |
| POST | `/super/hardware/{hwDeviceId}/rotate-key` | USER; SUPER_ADMIN | RotateKey | RotationResult / 200 | Show new local-provisioning key with 24-hour overlap |
| POST | `/super/hardware/{hwDeviceId}/revoke` | USER; SUPER_ADMIN | Reason | HwDevice / 200 | Revoke terminal credentials |
| POST | `/super/hardware/{hwDeviceId}/sensor-reset` | USER; SUPER_ADMIN | SensorReset | HwConfig / 200 | Increment epoch after physical sensor wipe/replacement |
| GET | `/super/system-status` | USER; SUPER_ADMIN | - | SystemStatus / 200 | Read storage, device and backup/restore health |
| GET | `/super/audit` | USER; SUPER_ADMIN | - | AuditPage / 200 | Read redacted paginated audit history |
| GET | `/super/backups` | USER; SUPER_ADMIN | - | BackupPage / 200 | Read backup uploads and restore evidence |

## Jobs

| Method | API path | Credential / authority | Request | Response / HTTP | Purpose |
| --- | --- | --- | --- | --- | --- |
| POST | `/jobs/scan-stale-sessions` | JOB; Allowlisted trusted scheduler | JobRequest | JobResult / 200 | Flag overdue open sessions without adding OUT |
| POST | `/jobs/purge-evidence` | JOB; Allowlisted trusted scheduler | JobRequest | JobResult / 200 | Delete expired optional private photos |
| POST | `/jobs/apply-retention` | JOB; Allowlisted trusted scheduler | JobRequest | JobResult / 200 | Apply approved configured erasure/archive policy |
| POST | `/jobs/record-backup` | JOB; Allowlisted backup runner | RecordBackup | JobResult / 200 | Record trusted runner upload/restore evidence |

## Health

| Method | API path | Credential / authority | Request | Response / HTTP | Purpose |
| --- | --- | --- | --- | --- | --- |
| GET | `/health/live` | PUBLIC; see api.md | - | Health / 200 | Check API process liveness without private metadata |
| GET | `/health/ready` | PUBLIC; see api.md | - | Health / 200 | Check bounded DB readiness; 503 on unavailable dependency |

## OptionalEvidence

| Method | API path | Credential / authority | Request | Response / HTTP | Purpose |
| --- | --- | --- | --- | --- | --- |
| POST | `/me/evidence` | USER; EMPLOYEE approved device; Phase 9 only | EvidenceCreate | Evidence / 201 | Create optional private photo reservation |
| PUT | `/me/evidence/{evidenceId}/content` | USER; EMPLOYEE owning pending evidence; Phase 9 only | BINARY_JPEG | Evidence / 200 | Upload <=128 KiB validated raw JPEG to API |
| GET | `/admin/evidence/{evidenceId}` | USER; OUTLET_ADMIN own outlet / SUPER_ADMIN; Phase 9 only | - | EvidenceAccess / 200 | Authorize private photo viewing with 60-second URL |

## Main request sequences

Employee: activate -> login -> register phone -> admin approval -> refresh/login -> GET own state -> scan QR + GPS -> POST attendance challenge -> sign POST attendance punch -> refresh own state/log.

Hardware: local provisioning + trusted clock -> GET config/bindings -> local IN/OUT selection and fingerprint match -> persist capture -> POST hardware challenge -> POST event batch -> inspect each durable acknowledgment. Offline capture -> POST batch for review; it never toggles live state.

Display: super admin registers display and generates pairing token -> POST display pair -> GET display QR each refresh deadline -> POST heartbeat. Hide QR at display_refresh_at on errors.

Admin: browser login/MFA -> own-outlet day/employees/reviews -> correction preview -> inspect warnings -> correction commit. Other outlets use aggregate summary route. Super admin provisions resources and checks operational status.

Jobs: allowlisted scheduler invokes idempotent named job; backup runner uploads configured encrypted backup then records evidence. Backup restoration is a separate operational procedure.

Contract contains 73 operations on 68 paths. Optional evidence routes are defined for Phase 9 and must return FEATURE_DISABLED until enabled.
