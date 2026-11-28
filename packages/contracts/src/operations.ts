import { z } from 'zod';
import * as auth from './auth.js';
import * as management from './management.js';
import { displayAdminOperations } from './display.js';

export type Operation = {
  method: 'get' | 'post' | 'patch' | 'put' | 'delete';
  path: string; summary: string; access: string; status?: number;
  body?: z.ZodType; query?: z.ZodType; response: z.ZodType | null; responseType?: 'csv';
};
const employee = 'EMPLOYEE, own account; BOOTSTRAP permitted';
const admin = 'MFA admin, own outlet; SUPER_ADMIN any outlet';
const superAdmin = 'MFA SUPER_ADMIN';
const own = 'Authenticated own account; BOOTSTRAP permitted';
export const p02Operations: readonly Operation[] = [
  { method: 'post', path: '/auth/activate', summary: 'Consume single-use activation or issued reset token', access: 'Public, rate limited', body: auth.setPasswordSchema, response: auth.statusSchema },
  { method: 'post', path: '/auth/password-reset', summary: 'Consume single-use password reset token', access: 'Public, rate limited', body: auth.setPasswordSchema, response: auth.statusSchema },
  { method: 'post', path: '/auth/login', summary: 'Browser admin or native employee login', access: 'Public, rate limited; BROWSER requires allowed Origin', body: auth.loginSchema, response: auth.tokenResultSchema },
  { method: 'post', path: '/auth/csrf', summary: 'Recover session-bound CSRF for a browser reload', access: 'Browser refresh cookie and allowed Origin', body: auth.browserRequestSchema, response: auth.csrfSchema },
  { method: 'post', path: '/auth/refresh', summary: 'Rotate refresh token; reuse revokes its family', access: 'Refresh credential; BROWSER Origin and CSRF', body: auth.refreshSchema, response: auth.tokenResultSchema },
  { method: 'post', path: '/auth/logout', summary: 'Revoke refresh family', access: 'Refresh credential; BROWSER Origin and CSRF', body: auth.refreshSchema, response: null, status: 204 },
  { method: 'post', path: '/auth/mfa/setup', summary: 'Prepare encrypted TOTP enrollment; show secrets once', access: 'Unenrolled browser admin BOOTSTRAP, Origin and CSRF', response: auth.mfaSetupSchema },
  { method: 'post', path: '/auth/mfa/confirm', summary: 'Confirm TOTP; upgrade this session and revoke other setup sessions', access: 'Unenrolled browser admin BOOTSTRAP, Origin and CSRF', body: auth.mfaConfirmSchema, response: auth.statusSchema },
  { method: 'post', path: '/auth/mfa/recovery-codes/regenerate', summary: 'Replace recovery codes; show new codes once', access: 'MFA admin; password and fresh second factor, Origin and CSRF', body: auth.mfaVerificationSchema, response: auth.recoveryCodesSchema },
  { method: 'post', path: '/auth/mfa/recovery-codes/revoke', summary: 'Revoke recovery codes', access: 'MFA admin; password and fresh second factor, Origin and CSRF', body: auth.mfaVerificationSchema, response: auth.statusSchema },
  { method: 'post', path: '/auth/mfa/remove', summary: 'Remove MFA and revoke sessions; last MFA super admin protected', access: 'MFA admin; password and fresh second factor, Origin and CSRF', body: auth.mfaVerificationSchema, response: auth.statusSchema },
  { method: 'get', path: '/me', summary: 'Read own current account', access: own, response: auth.userSchema },
  { method: 'get', path: '/me/memberships', summary: 'Read own outlet memberships', access: own, query: auth.pageQuerySchema, response: auth.pageSchema(auth.membershipSchema) },
  { method: 'get', path: '/me/sessions', summary: 'Read own sessions without credentials', access: own, query: auth.pageQuerySchema, response: auth.pageSchema(auth.sessionSchema) },
  { method: 'post', path: '/me/sessions/{sessionId}/revoke', summary: 'Revoke an owned session', access: own, body: auth.reasonSchema, response: auth.statusSchema },
  { method: 'get', path: '/me/devices', summary: 'List own public device status', access: employee, query: auth.pageQuerySchema, response: auth.pageSchema(auth.deviceSchema) },
  { method: 'get', path: '/me/devices/{deviceId}', summary: 'Read an owned device', access: employee, response: auth.deviceSchema },
  { method: 'post', path: '/me/devices', summary: 'Register a pending PEM SPKI P-256 public key', access: employee, status: 201, body: auth.deviceRegisterSchema, response: auth.deviceSchema },
  { method: 'post', path: '/me/device-change-requests', summary: 'Request replacement of the current owned phone', access: employee, status: 201, body: auth.deviceChangeSchema, response: auth.deviceChangeResultSchema },
  { method: 'post', path: '/me/devices/{deviceId}/replacement', summary: 'Request approval to replace the current owned device', access: employee, body: auth.deviceReplacementSchema, response: auth.deviceSchema },
  { method: 'post', path: '/me/devices/{deviceId}/revoke', summary: 'Revoke an owned phone and its sessions', access: employee, body: auth.reasonSchema, response: auth.deviceSchema },
  { method: 'get', path: '/admin/outlets', summary: 'List authorized outlet metadata', access: admin, query: auth.pageQuerySchema, response: auth.pageSchema(management.outletSchema) },
  { method: 'get', path: '/admin/outlets/{outletId}/employees', summary: 'Search authorized outlet employees', access: admin, query: auth.searchQuerySchema, response: auth.pageSchema(auth.userSchema) },
  { method: 'get', path: '/admin/employees/{employeeId}', summary: 'Read authorized employee details', access: admin, response: auth.userSchema },
  { method: 'post', path: '/admin/employees', summary: 'Create employee and OUT/version 0 state', access: admin, status: 201, body: management.employeeCreateSchema, response: auth.userSchema },
  { method: 'patch', path: '/admin/employees/{employeeId}', summary: 'Update or activate/deactivate employee', access: admin, body: management.employeeUpdateSchema, response: auth.userSchema },
  { method: 'post', path: '/admin/employees/{employeeId}/activation', summary: 'Issue a show-once activation or password reset link', access: admin, status: 201, body: auth.reasonSchema, response: auth.activationSchema },
  { method: 'get', path: '/admin/employees/{employeeId}/devices', summary: 'Read authorized device approval history', access: admin, query: auth.pageQuerySchema, response: auth.pageSchema(auth.deviceSchema) },
  { method: 'post', path: '/admin/devices/{deviceId}/approve', summary: 'Approve pending device; approved replacement revokes the old phone', access: admin, body: auth.deviceApprovalSchema, response: auth.deviceSchema },
  { method: 'post', path: '/admin/devices/{deviceId}/reject', summary: 'Reject pending device', access: admin, body: auth.reasonSchema, response: auth.deviceSchema },
  { method: 'post', path: '/admin/devices/{deviceId}/revoke', summary: 'Revoke phone and all its sessions', access: admin, body: auth.reasonSchema, response: auth.deviceSchema },
  { method: 'get', path: '/admin/audit', summary: 'Read authorized outlet audit history', access: admin, query: management.auditQuerySchema, response: auth.pageSchema(management.auditSchema) },
  { method: 'post', path: '/super/outlets', summary: 'Create outlet and its initial server-only QR key', access: superAdmin, status: 201, body: management.outletCreateSchema, response: management.outletSchema },
  { method: 'patch', path: '/super/outlets/{outletId}', summary: 'Update outlet with policy-version and open-session guards', access: superAdmin, body: management.outletUpdateSchema, response: management.outletSchema },
  { method: 'post', path: '/super/employees/{employeeId}/transfer', summary: 'Transfer closed employee membership and revoke sessions', access: superAdmin, body: management.transferSchema, response: auth.userSchema },
  { method: 'get', path: '/super/admins', summary: 'List admin accounts', access: superAdmin, query: auth.searchQuerySchema, response: auth.pageSchema(auth.userSchema) },
  { method: 'post', path: '/super/admins', summary: 'Create admin; activation and MFA remain mandatory', access: superAdmin, status: 201, body: management.adminCreateSchema, response: auth.userSchema },
  { method: 'patch', path: '/super/admins/{adminId}', summary: 'Update admin; preserve last active confirmed-MFA super admin', access: superAdmin, body: management.adminUpdateSchema, response: auth.userSchema },
  { method: 'post', path: '/super/admins/{adminId}/activation', summary: 'Issue show-once admin activation/reset', access: superAdmin, status: 201, body: auth.reasonSchema, response: auth.activationSchema },
  { method: 'get', path: '/super/displays', summary: 'List display status and last-seen without credentials', access: superAdmin, query: auth.pageQuerySchema, response: auth.pageSchema(management.displaySchema) },
  { method: 'post', path: '/super/displays', summary: 'Register unpaired display record', access: superAdmin, status: 201, body: management.displayCreateSchema, response: management.displaySchema },
  { method: 'post', path: '/super/displays/{displayId}/revoke', summary: 'Revoke display credentials and outstanding pairing tokens', access: superAdmin, body: auth.reasonSchema, response: management.displaySchema },
  { method: 'get', path: '/super/hardware', summary: 'List terminal provisioning metadata', access: superAdmin, query: auth.pageQuerySchema, response: auth.pageSchema(management.hardwareSchema) },
  { method: 'get', path: '/admin/hardware', summary: 'List authorized outlet terminal metadata', access: admin, query: auth.pageQuerySchema, response: auth.pageSchema(management.hardwareSchema) },
  { method: 'get', path: '/admin/hardware/{hwDeviceId}', summary: 'Read authorized terminal sensor metadata', access: admin, response: management.hardwareSchema },
  { method: 'post', path: '/super/hardware', summary: 'Provision encrypted terminal key; show credential once', access: superAdmin, status: 201, body: management.hardwareCreateSchema, response: management.hardwareProvisionSchema },
  { method: 'get', path: '/super/hardware/{hwDeviceId}/keys', summary: 'List key IDs and lifetimes without secrets', access: superAdmin, query: auth.pageQuerySchema, response: auth.pageSchema(management.hardwareKeySchema) },
  { method: 'post', path: '/super/hardware/{hwDeviceId}/rotate-key', summary: 'Rotate terminal credential with 24-hour overlap', access: superAdmin, body: auth.reasonSchema, response: management.hardwareRotationSchema },
  { method: 'post', path: '/super/hardware/{hwDeviceId}/revoke', summary: 'Revoke terminal keys and sensor bindings', access: superAdmin, body: auth.reasonSchema, response: management.hardwareSchema },
  { method: 'post', path: '/super/hardware/{hwDeviceId}/sensor-reset', summary: 'Record confirmed physical reset and increment sensor epoch', access: superAdmin, body: management.sensorResetSchema, response: management.hardwareSchema },
  { method: 'get', path: '/admin/hardware/{hwDeviceId}/bindings', summary: 'Read authorized sensor-binding metadata', access: admin, query: auth.pageQuerySchema, response: auth.pageSchema(management.bindingSchema) },
  { method: 'put', path: '/admin/hardware/{hwDeviceId}/bindings/{slot}', summary: 'Bind outlet employee to current sensor epoch and a fresh revision', access: admin, body: management.bindingCreateSchema, response: management.bindingSchema },
  { method: 'delete', path: '/admin/hardware/{hwDeviceId}/bindings/{slot}', summary: 'Revoke expected sensor-binding revision', access: admin, body: management.bindingRevokeSchema, response: null, status: 204 },
  { method: 'get', path: '/super/audit', summary: 'Read redacted system-wide audit trail', access: superAdmin, query: management.auditQuerySchema, response: auth.pageSchema(management.auditSchema) },
  ...displayAdminOperations
];
