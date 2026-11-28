import type { PoolClient } from 'pg';
import type { User } from '@markora/contracts';
import { HttpError } from '../../http/errors.js';

export type UserRow = {
  id: string; login: string; name: string; role: User['role']; active: boolean;
  password_hash: string | null; auth_version: number; failed_logins: number; locked_until: Date | null;
};
export type MembershipRow = {
  id: string; user_id: string; outlet_id: string; enabled: boolean;
  valid_from: Date; valid_until: Date | null; outlet_active: boolean;
};
export type SessionRow = {
  id: string; family_id: string; user_id: string; membership_id: string | null; device_id: string | null;
  channel: 'BROWSER' | 'NATIVE'; scope: 'BOOTSTRAP' | 'FULL'; auth_version: number; csrf_hash: string | null;
  mfa_verified_at: Date | null; created_at: Date; expires_at: Date; revoked_at: Date | null;
};
export type MfaRow = {
  user_id: string; secret_encrypted: string; recovery_generation: string;
  setup_expires_at: Date; confirmed_at: Date | null; last_used_step: string;
};
export type Principal = {
  user: UserRow; session: SessionRow; membership: MembershipRow | null; mfa: MfaRow | null;
  deviceStatus: 'PENDING' | 'ACTIVE' | 'REJECTED' | 'REVOKED' | null;
};
export async function getUser(client: PoolClient, id: string, lock = false): Promise<UserRow | null> {
  return (await client.query<UserRow>('SELECT * FROM attendance_private.users WHERE id=$1' + (lock ? ' FOR UPDATE' : ''), [id])).rows[0] ?? null;
}
export async function getMembership(client: PoolClient, userId: string): Promise<MembershipRow | null> {
  return (await client.query<MembershipRow>(
    'SELECT m.*, o.active AS outlet_active FROM attendance_private.outlet_memberships m ' +
    'JOIN attendance_private.outlets o ON o.id=m.outlet_id WHERE m.user_id=$1 AND m.valid_until IS NULL AND m.valid_from<=now()', [userId]
  )).rows[0] ?? null;
}
export async function getMfa(client: PoolClient, userId: string): Promise<MfaRow | null> {
  return (await client.query<MfaRow>('SELECT * FROM attendance_private.admin_mfa WHERE user_id=$1', [userId])).rows[0] ?? null;
}
export async function userView(client: PoolClient, user: UserRow): Promise<User> {
  const membership = await getMembership(client, user.id);
  const mfa = await getMfa(client, user.id);
  return { id: user.id, name: user.name, login: user.login, role: user.role,
    outlet_id: membership?.outlet_id ?? null, active: user.active, mfa_enrolled: !!mfa?.confirmed_at, password_set: !!user.password_hash };
}
export async function loadPrincipal(client: PoolClient, sessionId: string, lock = false): Promise<Principal> {
  const initial = (await client.query<SessionRow>('SELECT * FROM attendance_private.auth_sessions WHERE id=$1', [sessionId])).rows[0];
  if (!initial) throw authRequired();
  // All user/session mutations acquire user -> session -> refresh/device locks.
  const user = await getUser(client, initial.user_id, lock);
  const session = lock
    ? (await client.query<SessionRow>('SELECT * FROM attendance_private.auth_sessions WHERE id=$1 FOR UPDATE', [sessionId])).rows[0]
    : initial;
  if (!user || !session || session.revoked_at || session.expires_at.getTime() <= Date.now() ||
      session.auth_version !== user.auth_version) throw authRequired();
  if (!user.active) throw new HttpError(403, 'ACCOUNT_DISABLED', 'Your account is unavailable. Contact your administrator.');
  const membership = await getMembership(client, user.id);
  if (user.role !== 'SUPER_ADMIN' && (!membership || !membership.enabled || !membership.outlet_active || membership.id !== session.membership_id)) {
    throw new HttpError(403, 'OUTLET_FORBIDDEN', 'Your outlet access is unavailable.');
  }
  const mfa = await getMfa(client, user.id);
  const deviceStatus = session.device_id
    ? (await client.query<{ status: Principal['deviceStatus'] }>(
      'SELECT status FROM attendance_private.employee_devices WHERE id=$1 AND user_id=$2', [session.device_id, user.id]
    )).rows[0]?.status ?? null : null;
  if (session.channel === 'NATIVE' && (user.role !== 'EMPLOYEE' ||
      (session.device_id && (!deviceStatus || ['REVOKED', 'REJECTED'].includes(deviceStatus))) ||
      (session.scope === 'FULL' && deviceStatus !== 'ACTIVE'))) {
    throw new HttpError(403, 'DEVICE_NOT_APPROVED', 'This device does not have approved access.');
  }
  if (session.channel === 'BROWSER' && user.role === 'EMPLOYEE') throw authRequired();
  return { user, session, membership, mfa, deviceStatus };
}
export const authRequired = () => new HttpError(401, 'AUTH_REQUIRED', 'Your session has expired. Sign in again.');
export const loginFailure = () => new HttpError(401, 'AUTH_FAILED', 'Sign-in failed. Check your credentials and verification code.');
export function requireEmployee(principal: Principal): void {
  if (principal.user.role !== 'EMPLOYEE' || principal.session.channel !== 'NATIVE') {
    throw new HttpError(403, 'PERMISSION_DENIED', 'This operation requires an employee account.');
  }
}
export function requireApprovedEmployee(principal: Principal): void {
  requireEmployee(principal);
  if (principal.session.scope !== 'FULL' || principal.deviceStatus !== 'ACTIVE' || !principal.session.device_id) {
    throw new HttpError(403, 'DEVICE_NOT_APPROVED', 'An approved device session is required.');
  }
}
export function requireAdmin(principal: Principal, superOnly = false): void {
  if (principal.session.channel !== 'BROWSER' || principal.user.role === 'EMPLOYEE' ||
      (superOnly && principal.user.role !== 'SUPER_ADMIN')) {
    throw new HttpError(403, 'PERMISSION_DENIED', 'You do not have permission for this operation.');
  }
  if (principal.session.scope !== 'FULL' || !principal.mfa?.confirmed_at || !principal.session.mfa_verified_at ||
      Date.now() - principal.session.mfa_verified_at.getTime() > 12 * 60 * 60 * 1000) {
    throw new HttpError(403, 'MFA_REQUIRED', 'Sign in with multi-factor verification to continue.');
  }
}
export function requireOutlet(principal: Principal, outletId: string): void {
  requireAdmin(principal);
  if (principal.user.role !== 'SUPER_ADMIN' && principal.membership?.outlet_id !== outletId) {
    throw new HttpError(404, 'RESOURCE_NOT_FOUND', 'The requested resource was not found.');
  }
}
export async function administrationLock(client: PoolClient): Promise<void> {
  await client.query("SELECT pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('markora:administration',0))");
}
export async function revokeSessions(client: PoolClient, userId: string, reason: string, deviceId?: string, exceptSession?: string): Promise<void> {
  const sessions = await client.query<{ id: string }>(
    'UPDATE attendance_private.auth_sessions SET revoke_reason=COALESCE(revoke_reason,$2), revoked_at=COALESCE(revoked_at,now()) ' +
    'WHERE user_id=$1 AND ($3::uuid IS NULL OR device_id=$3) AND ($4::uuid IS NULL OR id<>$4) RETURNING id',
    [userId, reason, deviceId ?? null, exceptSession ?? null]
  );
  if (sessions.rows.length) await client.query(
    'UPDATE attendance_private.refresh_tokens SET revoked_at=COALESCE(revoked_at,now()) WHERE session_id=ANY($1::uuid[])',
    [sessions.rows.map(row => row.id)]
  );
}
export async function revokeFamily(client: PoolClient, sessionId: string, reason: string): Promise<void> {
  await client.query(
    'UPDATE attendance_private.auth_sessions SET revoke_reason=COALESCE(revoke_reason,$2), revoked_at=COALESCE(revoked_at,now()) WHERE id=$1', [sessionId, reason]
  );
  await client.query('UPDATE attendance_private.refresh_tokens SET revoked_at=COALESCE(revoked_at,now()) WHERE session_id=$1', [sessionId]);
}
