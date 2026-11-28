# Markora — active routes

Generated from OpenAPI. Contract 0.8.0; Express implements identity, administration, attendance, terminal, display, reporting and archive APIs. Do not edit directly. Historical Version 2.0 remains immutable in reference/.

| Method | Path | Operation | Access |
|---|---|---|---|
| GET | /api/v1/health/live | GET_health_live | Public health, no private metadata |
| GET | /api/v1/health/ready | GET_health_ready | Public health, no private metadata |
| POST | /api/v1/auth/activate | POST_auth_activate | Public, rate limited |
| POST | /api/v1/auth/password-reset | POST_auth_password-reset | Public, rate limited |
| POST | /api/v1/auth/login | POST_auth_login | Public, rate limited; BROWSER requires allowed Origin |
| POST | /api/v1/auth/csrf | POST_auth_csrf | Browser refresh cookie and allowed Origin |
| POST | /api/v1/auth/refresh | POST_auth_refresh | Refresh credential; BROWSER Origin and CSRF |
| POST | /api/v1/auth/logout | POST_auth_logout | Refresh credential; BROWSER Origin and CSRF |
| POST | /api/v1/auth/mfa/setup | POST_auth_mfa_setup | Unenrolled browser admin BOOTSTRAP, Origin and CSRF |
| POST | /api/v1/auth/mfa/confirm | POST_auth_mfa_confirm | Unenrolled browser admin BOOTSTRAP, Origin and CSRF |
| POST | /api/v1/auth/mfa/recovery-codes/regenerate | POST_auth_mfa_recovery-codes_regenerate | MFA admin; password and fresh second factor, Origin and CSRF |
| POST | /api/v1/auth/mfa/recovery-codes/revoke | POST_auth_mfa_recovery-codes_revoke | MFA admin; password and fresh second factor, Origin and CSRF |
| POST | /api/v1/auth/mfa/remove | POST_auth_mfa_remove | MFA admin; password and fresh second factor, Origin and CSRF |
| GET | /api/v1/me | GET_me | Authenticated own account; BOOTSTRAP permitted |
| GET | /api/v1/me/memberships | GET_me_memberships | Authenticated own account; BOOTSTRAP permitted |
| GET | /api/v1/me/sessions | GET_me_sessions | Authenticated own account; BOOTSTRAP permitted |
| POST | /api/v1/me/sessions/{sessionId}/revoke | POST_me_sessions_sessionId_revoke | Authenticated own account; BOOTSTRAP permitted |
| GET | /api/v1/me/devices | GET_me_devices | EMPLOYEE, own account; BOOTSTRAP permitted |
| POST | /api/v1/me/devices | POST_me_devices | EMPLOYEE, own account; BOOTSTRAP permitted |
| GET | /api/v1/me/devices/{deviceId} | GET_me_devices_deviceId | EMPLOYEE, own account; BOOTSTRAP permitted |
| POST | /api/v1/me/device-change-requests | POST_me_device-change-requests | EMPLOYEE, own account; BOOTSTRAP permitted |
| POST | /api/v1/me/devices/{deviceId}/replacement | POST_me_devices_deviceId_replacement | EMPLOYEE, own account; BOOTSTRAP permitted |
| POST | /api/v1/me/devices/{deviceId}/revoke | POST_me_devices_deviceId_revoke | EMPLOYEE, own account; BOOTSTRAP permitted |
| GET | /api/v1/admin/outlets | GET_admin_outlets | MFA admin, own outlet; SUPER_ADMIN any outlet |
| GET | /api/v1/admin/outlets/{outletId}/employees | GET_admin_outlets_outletId_employees | MFA admin, own outlet; SUPER_ADMIN any outlet |
| GET | /api/v1/admin/employees/{employeeId} | GET_admin_employees_employeeId | MFA admin, own outlet; SUPER_ADMIN any outlet |
| PATCH | /api/v1/admin/employees/{employeeId} | PATCH_admin_employees_employeeId | MFA admin, own outlet; SUPER_ADMIN any outlet |
| POST | /api/v1/admin/employees | POST_admin_employees | MFA admin, own outlet; SUPER_ADMIN any outlet |
| POST | /api/v1/admin/employees/{employeeId}/activation | POST_admin_employees_employeeId_activation | MFA admin, own outlet; SUPER_ADMIN any outlet |
| GET | /api/v1/admin/employees/{employeeId}/devices | GET_admin_employees_employeeId_devices | MFA admin, own outlet; SUPER_ADMIN any outlet |
| POST | /api/v1/admin/devices/{deviceId}/approve | POST_admin_devices_deviceId_approve | MFA admin, own outlet; SUPER_ADMIN any outlet |
| POST | /api/v1/admin/devices/{deviceId}/reject | POST_admin_devices_deviceId_reject | MFA admin, own outlet; SUPER_ADMIN any outlet |
| POST | /api/v1/admin/devices/{deviceId}/revoke | POST_admin_devices_deviceId_revoke | MFA admin, own outlet; SUPER_ADMIN any outlet |
| GET | /api/v1/admin/audit | GET_admin_audit | MFA admin, own outlet; SUPER_ADMIN any outlet |
| POST | /api/v1/super/outlets | POST_super_outlets | MFA SUPER_ADMIN |
| PATCH | /api/v1/super/outlets/{outletId} | PATCH_super_outlets_outletId | MFA SUPER_ADMIN |
| POST | /api/v1/super/employees/{employeeId}/transfer | POST_super_employees_employeeId_transfer | MFA SUPER_ADMIN |
| GET | /api/v1/super/admins | GET_super_admins | MFA SUPER_ADMIN |
| POST | /api/v1/super/admins | POST_super_admins | MFA SUPER_ADMIN |
| PATCH | /api/v1/super/admins/{adminId} | PATCH_super_admins_adminId | MFA SUPER_ADMIN |
| POST | /api/v1/super/admins/{adminId}/activation | POST_super_admins_adminId_activation | MFA SUPER_ADMIN |
| GET | /api/v1/super/displays | GET_super_displays | MFA SUPER_ADMIN |
| POST | /api/v1/super/displays | POST_super_displays | MFA SUPER_ADMIN |
| POST | /api/v1/super/displays/{displayId}/revoke | POST_super_displays_displayId_revoke | MFA SUPER_ADMIN |
| GET | /api/v1/super/hardware | GET_super_hardware | MFA SUPER_ADMIN |
| POST | /api/v1/super/hardware | POST_super_hardware | MFA SUPER_ADMIN |
| GET | /api/v1/admin/hardware | GET_admin_hardware | MFA admin, own outlet; SUPER_ADMIN any outlet |
| GET | /api/v1/admin/hardware/{hwDeviceId} | GET_admin_hardware_hwDeviceId | MFA admin, own outlet; SUPER_ADMIN any outlet |
| GET | /api/v1/super/hardware/{hwDeviceId}/keys | GET_super_hardware_hwDeviceId_keys | MFA SUPER_ADMIN |
| POST | /api/v1/super/hardware/{hwDeviceId}/rotate-key | POST_super_hardware_hwDeviceId_rotate-key | MFA SUPER_ADMIN |
| POST | /api/v1/super/hardware/{hwDeviceId}/revoke | POST_super_hardware_hwDeviceId_revoke | MFA SUPER_ADMIN |
| POST | /api/v1/super/hardware/{hwDeviceId}/sensor-reset | POST_super_hardware_hwDeviceId_sensor-reset | MFA SUPER_ADMIN |
| GET | /api/v1/admin/hardware/{hwDeviceId}/bindings | GET_admin_hardware_hwDeviceId_bindings | MFA admin, own outlet; SUPER_ADMIN any outlet |
| PUT | /api/v1/admin/hardware/{hwDeviceId}/bindings/{slot} | PUT_admin_hardware_hwDeviceId_bindings_slot | MFA admin, own outlet; SUPER_ADMIN any outlet |
| DELETE | /api/v1/admin/hardware/{hwDeviceId}/bindings/{slot} | DELETE_admin_hardware_hwDeviceId_bindings_slot | MFA admin, own outlet; SUPER_ADMIN any outlet |
| GET | /api/v1/super/audit | GET_super_audit | MFA SUPER_ADMIN |
| POST | /api/v1/super/displays/{displayId}/pairing | POST_super_displays_displayId_pairing | MFA SUPER_ADMIN; browser Origin/CSRF |
| POST | /api/v1/super/outlets/{outletId}/rotate-qr-key | POST_super_outlets_outletId_rotate-qr-key | MFA SUPER_ADMIN; browser Origin/CSRF; never returns signing secrets |
| GET | /api/v1/me/state | GET_me_state | NATIVE EMPLOYEE; BOOTSTRAP permitted |
| GET | /api/v1/me/attendance | GET_me_attendance | NATIVE EMPLOYEE; BOOTSTRAP permitted |
| POST | /api/v1/attendance/challenges | POST_attendance_challenges | FULL NATIVE EMPLOYEE; approved session device |
| POST | /api/v1/attendance/punches | POST_attendance_punches | FULL NATIVE EMPLOYEE; exact ATT2-APP bytes, approved device; receipt before expiry checks |
| GET | /api/v1/hardware/config | GET_hardware_config | ATT2-HW HMAC; empty body; exact path, no query |
| GET | /api/v1/hardware/bindings | GET_hardware_bindings | ATT2-HW HMAC; empty body; exact path, no query |
| POST | /api/v1/hardware/challenges | POST_hardware_challenges | ATT2-HW HMAC; current binding and outlet membership |
| POST | /api/v1/hardware/events | POST_hardware_events | ATT2-HW HMAC; <=256 KiB; RFC8785 item hash; immutable acknowledgments; offline review |
| GET | /api/v1/hardware/events/{eventId} | GET_hardware_events_eventId | ATT2-HW HMAC; authenticated terminal ownership |
| POST | /api/v1/hardware/heartbeat | POST_hardware_heartbeat | ATT2-HW HMAC |
| POST | /api/v1/display/pair | POST_display_pair | Public pairing token, IP/token rate limited; returns only its display credential |
| GET | /api/v1/display/qr | GET_display_qr | Current active Display credential, QR scope; own active outlet only; no-store |
| POST | /api/v1/display/heartbeat | POST_display_heartbeat | Current active Display credential, HEARTBEAT scope; own active outlet only; no-store |
| GET | /api/v1/admin/reports/outlets | GET_admin_reports_outlets | FULL BROWSER MFA admin; outlet metadata only, no employee details |
| GET | /api/v1/admin/reports/day | GET_admin_reports_day | FULL BROWSER MFA admin; own outlet personal data, SUPER_ADMIN any outlet; live DB authority, Origin + CSRF on writes |
| GET | /api/v1/admin/reports/summary | GET_admin_reports_summary | FULL BROWSER MFA admin; cross-outlet aggregate only permitted |
| GET | /api/v1/admin/export | GET_admin_export | FULL BROWSER MFA admin; own outlet personal data, SUPER_ADMIN any outlet; live DB authority, Origin + CSRF on writes |
| GET | /api/v1/admin/employees/{employeeId}/timeline | GET_admin_employees_employeeId_timeline | FULL BROWSER MFA admin; own outlet personal data, SUPER_ADMIN any outlet; live DB authority, Origin + CSRF on writes |
| GET | /api/v1/admin/employees/{employeeId}/attendance | GET_admin_employees_employeeId_attendance | FULL BROWSER MFA admin; own outlet personal data, SUPER_ADMIN any outlet; live DB authority, Origin + CSRF on writes |
| POST | /api/v1/admin/employees/{employeeId}/corrections/preview | POST_admin_employees_employeeId_corrections_preview | FULL BROWSER MFA admin; own outlet personal data, SUPER_ADMIN any outlet; live DB authority, Origin + CSRF on writes |
| POST | /api/v1/admin/employees/{employeeId}/corrections/commit | POST_admin_employees_employeeId_corrections_commit | FULL BROWSER MFA admin; own outlet personal data, SUPER_ADMIN any outlet; live DB authority, Origin + CSRF on writes |
| GET | /api/v1/admin/reviews | GET_admin_reviews | FULL BROWSER MFA admin; own outlet personal data, SUPER_ADMIN any outlet; live DB authority, Origin + CSRF on writes |
| GET | /api/v1/admin/reviews/{reviewId} | GET_admin_reviews_reviewId | FULL BROWSER MFA admin; own outlet personal data, SUPER_ADMIN any outlet; live DB authority, Origin + CSRF on writes |
| POST | /api/v1/admin/reviews/{reviewId}/resolve | POST_admin_reviews_reviewId_resolve | FULL BROWSER MFA admin; own outlet personal data, SUPER_ADMIN any outlet; live DB authority, Origin + CSRF on writes |
| POST | /api/v1/admin/hardware-events/{eventId}/reject | POST_admin_hardware-events_eventId_reject | FULL BROWSER MFA admin; own outlet personal data, SUPER_ADMIN any outlet; live DB authority, Origin + CSRF on writes |
| GET | /api/v1/super/system-status | GET_super_system-status | FULL BROWSER MFA SUPER_ADMIN |
| POST | /api/v1/jobs/scan-stale-sessions | POST_jobs_scan-stale-sessions | Configured JobBearer OR FULL BROWSER MFA SUPER_ADMIN with Origin + CSRF |
| GET | /api/v1/admin/archives | GET_admin_archives | FULL BROWSER MFA admin; own outlet only, SUPER_ADMIN any outlet; Express rechecks live authority. No client Dropbox paths or URLs. |
| GET | /api/v1/admin/archives/{archiveId}/download | GET_admin_archives_archiveId_download | FULL BROWSER MFA admin; own outlet only, SUPER_ADMIN any outlet; Express rechecks live authority. No client Dropbox paths or URLs. |
| POST | /api/v1/jobs/archive-attendance | POST_jobs_archive-attendance | Configured Job <JOB_TOKEN> OR FULL BROWSER MFA SUPER_ADMIN with allowed Origin and session CSRF; durable run ID and database lease. |
| POST | /api/v1/jobs/apply-retention | POST_jobs_apply-retention | Configured Job <JOB_TOKEN> OR FULL BROWSER MFA SUPER_ADMIN with allowed Origin and session CSRF; durable run ID and database lease. Destructive work uses the separate retention connection. Production requires a run-bound, unexpired owner approval created by the migration operator. |
