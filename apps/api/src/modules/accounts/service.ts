import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import {
  adminCreateSchema, adminUpdateSchema, employeeCreateSchema, employeeUpdateSchema,
  outletCreateSchema, outletUpdateSchema, transferSchema,
  type Outlet, type PageQuery, type User
} from '@markora/contracts';
import { HttpError } from '../../http/errors.js';
import { Pagination } from '../../http/pagination.js';
import { audit } from '../../security/audit.js';
import { AuthService } from '../auth/service.js';
import { getMembership, getUser, requireAdmin, requireOutlet, revokeSessions, userView, type Principal, type UserRow } from '../auth/identity.js';
import { issuePasswordToken } from '../auth/password-tokens.js';
import { ensureQrKey, rotateQrKey, serverNow } from '../attendance/qr.js';

type OutletRow = Outlet & { first_accepted_at: Date | null };
type StateRow = { state: 'OUT' | 'IN'; open_session_id: string | null; last_accepted_at: Date | null };
export class AccountService {
  readonly pagination: Pagination;
  constructor(readonly auth: AuthService) { this.pagination = new Pagination(auth.security); }
  run<T>(principal: Principal, superOnly: boolean, write: boolean, operation: (client: PoolClient, current: Principal) => Promise<T>): Promise<T> {
    const execute = async (client: PoolClient, current: Principal) => {
      requireAdmin(current, superOnly);
      return operation(client, current);
    };
    return write ? this.auth.withPrincipal(principal, execute, true) : this.auth.read(principal, execute);
  }
  listOutlets(principal: Principal, query: PageQuery) {
    return this.run(principal, false, false, async (client, current) => {
      const context = 'outlets:' + current.user.id;
      const cursor = this.pagination.read(query.cursor, context);
      const rows = (await client.query<OutletRow>(
        'SELECT * FROM attendance_private.outlets WHERE ($1::uuid IS NULL OR id=$1) AND ($2::uuid IS NULL OR id>$2) ORDER BY id LIMIT $3',
        [current.user.role === 'SUPER_ADMIN' ? null : current.membership!.outlet_id, cursor?.id ?? null, query.limit + 1]
      )).rows.map(outletView);
      return this.pagination.page(rows, query.limit, context);
    });
  }
  createOutlet(principal: Principal, input: z.infer<typeof outletCreateSchema>, requestId: string) {
    return this.run(principal, true, true, async (client, current) => {
      validateTimezone(input.timezone);
      const row = (await client.query<OutletRow>(
        'INSERT INTO attendance_private.outlets (id,code,name,timezone,active) VALUES ($1,$2,$3,$4,$5) RETURNING *',
        [input.id, input.code, input.name.trim(), input.timezone, input.active]
      )).rows[0]!;
      const key = await ensureQrKey(client, this.auth.security, row.id, await serverNow(client));
      await audit(client, { actorType: 'USER', actorId: current.user.id, action: 'QR_KEY_CREATED', targetId: row.id, outletId: row.id, metadata: { key_id: key.keyId }, requestId });
      await audit(client, { actorType: 'USER', actorId: current.user.id, action: 'OUTLET_CREATED', targetId: row.id, outletId: row.id, requestId });
      return outletView(row);
    });
  }
  rotateQr(principal: Principal, id: string, reason: string, requestId: string) {
    return this.run(principal, true, true, async (client, current) => {
      const outlet = await this.outlet(client, id, true);
      if (!outlet.active) throw new HttpError(409, 'OUTLET_DISABLED', 'Activate the outlet first.');
      const result = await rotateQrKey(client, this.auth.security, id, await serverNow(client));
      await audit(client, { actorType: 'USER', actorId: current.user.id, action: 'QR_KEY_ROTATED', targetId: id, outletId: id,
        metadata: { key_id: result.key_id, previous_key_expires_at: result.previous_key_expires_at }, reason, requestId });
      return result;
    });
  }
  updateOutlet(principal: Principal, id: string, input: z.infer<typeof outletUpdateSchema>, requestId: string) {
    return this.run(principal, true, true, async (client, current) => {
      const row = await this.outlet(client, id, true);
      if (row.policy_version !== input.policy_version) throw new HttpError(409, 'POLICY_CONFLICT', 'The outlet changed. Reload before saving.');
      if (input.timezone && input.timezone !== row.timezone) {
        validateTimezone(input.timezone);
        if (row.first_accepted_at) throw new HttpError(409, 'TIMEZONE_IMMUTABLE', 'An outlet timezone cannot change after attendance begins.');
      }
      if (input.active === false && (await client.query(
        "SELECT employee_id FROM attendance_private.attendance_state WHERE current_outlet_id=$1 AND state='IN' LIMIT 1", [id]
      )).rowCount) throw new HttpError(409, 'OPEN_SESSION', 'Close or review open attendance sessions before deactivating the outlet.');
      const updated = (await client.query<OutletRow>(
        'UPDATE attendance_private.outlets SET name=COALESCE($2,name), timezone=COALESCE($3,timezone), active=COALESCE($4,active), policy_version=policy_version+1 WHERE id=$1 RETURNING *',
        [id, input.name?.trim() ?? null, input.timezone ?? null, input.active ?? null]
      )).rows[0]!;
      if (input.active === false) {
        const users = (await client.query<{ user_id: string }>(
          'SELECT user_id FROM attendance_private.outlet_memberships WHERE outlet_id=$1 AND valid_until IS NULL', [id]
        )).rows;
        for (const user of users) await revokeSessions(client, user.user_id, 'outlet_deactivated');
      }
      await audit(client, { actorType: 'USER', actorId: current.user.id, action: 'OUTLET_UPDATED', targetId: id, outletId: id,
        metadata: { active: updated.active, policy_version: updated.policy_version }, reason: input.reason, requestId });
      return outletView(updated);
    });
  }
  listEmployees(principal: Principal, outletId: string, query: PageQuery & { search?: string | undefined }) {
    return this.run(principal, false, false, async (client, current) => {
      requireOutlet(current, outletId);
      await this.outlet(client, outletId);
      const search = query.search?.trim().toLowerCase() ?? '';
      const context = 'employees:' + current.user.id + ':' + outletId + ':' + search;
      const cursor = this.pagination.read(query.cursor, context);
      const rows = (await client.query<User>(
        "SELECT u.id,u.name,u.login,u.role,u.active,m.outlet_id,false AS mfa_enrolled,(u.password_hash IS NOT NULL) AS password_set FROM attendance_private.users u " +
        "JOIN attendance_private.outlet_memberships m ON m.user_id=u.id AND m.valid_until IS NULL AND m.valid_from<=now() " +
        "WHERE u.role='EMPLOYEE' AND m.outlet_id=$1 AND ($2::uuid IS NULL OR u.id>$2) " +
        "AND (strpos(lower(u.name),$3)>0 OR strpos(u.login,$3)>0) ORDER BY u.id LIMIT $4",
        [outletId, cursor?.id ?? null, search, query.limit + 1]
      )).rows;
      return this.pagination.page(rows, query.limit, context);
    });
  }
  employee(principal: Principal, id: string) {
    return this.run(principal, false, false, async (client, current) => userView(client, await this.target(client, current, id, 'EMPLOYEE')));
  }
  createEmployee(principal: Principal, input: z.infer<typeof employeeCreateSchema>, requestId: string) {
    return this.run(principal, false, true, async (client, current) => {
      requireOutlet(current, input.outlet_id);
      const outlet = await this.outlet(client, input.outlet_id, true);
      if (!outlet.active) throw new HttpError(409, 'OUTLET_DISABLED', 'Activate the outlet before creating accounts.');
      const user = (await client.query<UserRow>(
        "INSERT INTO attendance_private.users (id,name,login,role) VALUES ($1,$2,$3,'EMPLOYEE') RETURNING *",
        [input.id, input.name.trim(), input.login.toLowerCase()]
      )).rows[0]!;
      await this.membership(client, user.id, outlet.id);
      await client.query('INSERT INTO attendance_private.attendance_state (employee_id) VALUES ($1)', [user.id]);
      await audit(client, { actorType: 'USER', actorId: current.user.id, action: 'EMPLOYEE_CREATED', targetId: user.id, outletId: outlet.id,
        metadata: { initial_state: 'OUT', initial_version: 0 }, requestId });
      return userView(client, user);
    });
  }
  updateEmployee(principal: Principal, id: string, input: z.infer<typeof employeeUpdateSchema>, requestId: string) {
    return this.run(principal, false, true, async (client, current) => {
      const user = await this.target(client, current, id, 'EMPLOYEE', true);
      const membership = (await getMembership(client, id))!;
      if (input.active === false) await this.ensureClosed(client, id);
      if (input.active === true && !(await this.outlet(client, membership.outlet_id)).active) throw new HttpError(409, 'OUTLET_DISABLED', 'Activate the outlet first.');
      const updated = (await client.query<UserRow>(
        'UPDATE attendance_private.users SET name=COALESCE($2,name),active=COALESCE($3,active),auth_version=auth_version+1 WHERE id=$1 RETURNING *',
        [id, input.name?.trim() ?? null, input.active ?? null]
      )).rows[0]!;
      if (input.active !== undefined) await client.query(
        'UPDATE attendance_private.outlet_memberships SET enabled=$2 WHERE user_id=$1 AND valid_until IS NULL', [id, input.active]
      );
      await revokeSessions(client, id, 'employee_updated');
      if (input.active === false) {
        await client.query('UPDATE attendance_private.password_tokens SET revoked_at=COALESCE(revoked_at,now()) WHERE user_id=$1 AND consumed_at IS NULL', [id]);
        await this.revokeBindings(client, id, input.reason);
      }
      await audit(client, { actorType: 'USER', actorId: current.user.id, action: input.active === false ? 'EMPLOYEE_DEACTIVATED' : 'EMPLOYEE_UPDATED',
        targetId: user.id, outletId: membership.outlet_id, metadata: { active: updated.active }, reason: input.reason, requestId });
      return userView(client, updated);
    });
  }
  activation(principal: Principal, id: string, adminAccount: boolean, reason: string, requestId: string) {
    return this.run(principal, adminAccount, true, async (client, current) => {
      const user = await this.target(client, current, id, adminAccount ? 'ADMIN' : 'EMPLOYEE', true);
      if (!user.active) throw new HttpError(409, 'ACCOUNT_DISABLED', 'Activate the account before issuing a link.');
      const token = await issuePasswordToken(client, id, user.password_hash ? 'RESET' : 'ACTIVATION');
      await audit(client, { actorType: 'USER', actorId: current.user.id, action: 'PASSWORD_LINK_ISSUED', targetId: id,
        outletId: (await getMembership(client, id))?.outlet_id, metadata: { purpose: token.purpose }, reason, requestId });
      return token;
    });
  }
  transfer(principal: Principal, id: string, input: z.infer<typeof transferSchema>, requestId: string) {
    return this.run(principal, true, true, async (client, current) => {
      const user = await this.target(client, current, id, 'EMPLOYEE', true);
      const previous = (await getMembership(client, id))!;
      const state = await this.ensureClosed(client, id);
      const effective = new Date(input.effective_at);
      if (effective.getTime() > Date.now() || effective < previous.valid_from ||
          (state.last_accepted_at && effective < state.last_accepted_at) || previous.outlet_id === input.outlet_id) {
        throw new HttpError(409, 'TRANSFER_CONFLICT', 'Transfer requires a new outlet and a current effective time after the last attendance event.');
      }
      const outlet = await this.outlet(client, input.outlet_id, true);
      if (!outlet.active) throw new HttpError(409, 'OUTLET_DISABLED', 'The destination outlet is inactive.');
      await client.query('UPDATE attendance_private.outlet_memberships SET enabled=false,valid_until=$2 WHERE id=$1', [previous.id, effective]);
      await this.membership(client, id, input.outlet_id, effective, user.active);
      await client.query('UPDATE attendance_private.users SET auth_version=auth_version+1 WHERE id=$1', [id]);
      await revokeSessions(client, id, 'employee_transferred');
      await this.revokeBindings(client, id, input.reason);
      await audit(client, { actorType: 'USER', actorId: current.user.id, action: 'EMPLOYEE_TRANSFERRED', targetId: id,
        outletId: input.outlet_id, metadata: { previous_outlet_id: previous.outlet_id }, reason: input.reason, requestId });
      return userView(client, user);
    });
  }
  listAdmins(principal: Principal, query: PageQuery & { search?: string | undefined }) {
    return this.run(principal, true, false, async (client, current) => {
      const search = query.search?.trim().toLowerCase() ?? '';
      const context = 'admins:' + current.user.id + ':' + search;
      const cursor = this.pagination.read(query.cursor, context);
      const rows = (await client.query<User>(
        "SELECT u.id,u.name,u.login,u.role,u.active,m.outlet_id,(u.password_hash IS NOT NULL) AS password_set,EXISTS(SELECT 1 FROM attendance_private.admin_mfa a WHERE a.user_id=u.id AND a.confirmed_at IS NOT NULL) AS mfa_enrolled " +
        "FROM attendance_private.users u LEFT JOIN attendance_private.outlet_memberships m ON m.user_id=u.id AND m.valid_until IS NULL AND m.valid_from<=now() " +
        "WHERE u.role<>'EMPLOYEE' AND ($1::uuid IS NULL OR u.id>$1) AND (strpos(lower(u.name),$2)>0 OR strpos(u.login,$2)>0) ORDER BY u.id LIMIT $3",
        [cursor?.id ?? null, search, query.limit + 1]
      )).rows;
      return this.pagination.page(rows, query.limit, context);
    });
  }
  createAdmin(principal: Principal, input: z.infer<typeof adminCreateSchema>, requestId: string) {
    return this.run(principal, true, true, async (client, current) => {
      if (input.outlet_id && !(await this.outlet(client, input.outlet_id, true)).active) throw new HttpError(409, 'OUTLET_DISABLED', 'Activate the outlet first.');
      const user = (await client.query<UserRow>(
        'INSERT INTO attendance_private.users (id,name,login,role) VALUES ($1,$2,$3,$4) RETURNING *',
        [input.id, input.name.trim(), input.login.toLowerCase(), input.role]
      )).rows[0]!;
      if (input.outlet_id) await this.membership(client, user.id, input.outlet_id);
      await audit(client, { actorType: 'USER', actorId: current.user.id, action: 'ADMIN_CREATED', targetId: user.id, outletId: input.outlet_id,
        metadata: { role: input.role }, requestId });
      return userView(client, user);
    });
  }
  updateAdmin(principal: Principal, id: string, input: z.infer<typeof adminUpdateSchema>, requestId: string) {
    return this.run(principal, true, true, async (client, current) => {
      const user = await this.target(client, current, id, 'ADMIN', true);
      const previous = await getMembership(client, id);
      const role = input.role ?? user.role;
      const outletId = input.outlet_id !== undefined ? input.outlet_id : previous?.outlet_id ?? null;
      if ((role === 'SUPER_ADMIN' && outletId !== null) || (role === 'OUTLET_ADMIN' && !outletId)) {
        throw new HttpError(400, 'VALIDATION_ERROR', 'Outlet administrators need an outlet; super administrators use system-wide access.');
      }
      if (user.role === 'SUPER_ADMIN' && user.active && (input.active === false || role !== 'SUPER_ADMIN')) {
        const count = (await client.query<{ count: string }>(
          "SELECT count(*) FROM attendance_private.users u JOIN attendance_private.admin_mfa m ON m.user_id=u.id WHERE u.role='SUPER_ADMIN' AND u.active AND m.confirmed_at IS NOT NULL"
        )).rows[0]!;
        if ((await this.isMfaConfirmed(client, id)) && Number(count.count) <= 1) throw new HttpError(409, 'LAST_SUPER_ADMIN', 'Keep at least one active verified super administrator.');
      }
      if (outletId && !(await this.outlet(client, outletId, true)).active) throw new HttpError(409, 'OUTLET_DISABLED', 'Activate the assigned outlet first.');
      if (previous && (previous.outlet_id !== outletId || role !== user.role)) {
        await client.query('UPDATE attendance_private.outlet_memberships SET enabled=false,valid_until=now() WHERE id=$1', [previous.id]);
      }
      if (outletId && (!previous || previous.outlet_id !== outletId || role !== user.role)) {
        await this.membership(client, id, outletId, new Date(), input.active ?? user.active);
      } else if (previous && input.active !== undefined) {
        await client.query('UPDATE attendance_private.outlet_memberships SET enabled=$2 WHERE id=$1', [previous.id, input.active]);
      }
      const updated = (await client.query<UserRow>(
        'UPDATE attendance_private.users SET name=COALESCE($2,name),role=$3,active=COALESCE($4,active),auth_version=auth_version+1 WHERE id=$1 RETURNING *',
        [id, input.name?.trim() ?? null, role, input.active ?? null]
      )).rows[0]!;
      await revokeSessions(client, id, 'admin_updated');
      if (input.active === false) await client.query('UPDATE attendance_private.password_tokens SET revoked_at=COALESCE(revoked_at,now()) WHERE user_id=$1 AND consumed_at IS NULL', [id]);
      await audit(client, { actorType: 'USER', actorId: current.user.id, action: 'ADMIN_UPDATED', targetId: id, outletId,
        metadata: { role, active: updated.active }, reason: input.reason, requestId });
      return userView(client, updated);
    });
  }
  audit(principal: Principal, query: PageQuery & { outlet_id?: string | undefined }, superOnly: boolean) {
    return this.run(principal, superOnly, false, async (client, current) => {
      const outletId = query.outlet_id ?? (current.user.role === 'SUPER_ADMIN' ? null : current.membership!.outlet_id);
      if (outletId) requireOutlet(current, outletId);
      const context = 'audit:' + current.user.id + ':' + (outletId ?? 'all');
      const cursor = this.pagination.read(query.cursor, context);
      if (cursor && !cursor.time) throw new HttpError(400, 'INVALID_CURSOR', 'This page cursor is invalid.');
      const rows = (await client.query<{
        id: string; actor_type: string; actor_id: string | null; action: string; target_id: string | null; outlet_id: string | null;
        metadata: Record<string, string | number | boolean | null>; reason: string | null; request_id: string; created_at: Date; cursor_time: string
      }>(
        'SELECT *,to_char(created_at AT TIME ZONE \'UTC\',\'YYYY-MM-DD"T"HH24:MI:SS.US"Z"\') AS cursor_time ' +
        'FROM attendance_private.audit_log WHERE ($1::uuid IS NULL OR outlet_id=$1) ' +
        'AND ($2::timestamptz IS NULL OR (created_at,id)<($2,$3::uuid)) ORDER BY created_at DESC,id DESC LIMIT $4',
        [outletId, cursor?.time ?? null, cursor?.id ?? null, query.limit + 1]
      )).rows;
      const items = rows.slice(0, query.limit).map(row => {
        const { cursor_time, ...rest } = row; void cursor_time;
        return { ...rest, created_at: row.created_at.toISOString() };
      });
      const last = rows[Math.min(rows.length, query.limit) - 1];
      return { items, next_cursor: rows.length > query.limit && last ? this.pagination.next(last.id, context, last.cursor_time) : null };
    });
  }
  async target(client: PoolClient, principal: Principal, id: string, kind: 'EMPLOYEE' | 'ADMIN', lock = false): Promise<UserRow> {
    const user = await getUser(client, id, lock);
    if (!user || (kind === 'EMPLOYEE' ? user.role !== 'EMPLOYEE' : user.role === 'EMPLOYEE')) throw missing();
    if (kind === 'EMPLOYEE') {
      const membership = await getMembership(client, id);
      if (!membership) throw missing();
      requireOutlet(principal, membership.outlet_id);
    } else requireAdmin(principal, true);
    return user;
  }
  async outlet(client: PoolClient, id: string, lock = false): Promise<OutletRow> {
    const row = (await client.query<OutletRow>('SELECT * FROM attendance_private.outlets WHERE id=$1' + (lock ? ' FOR UPDATE' : ''), [id])).rows[0];
    if (!row) throw missing();
    return row;
  }
  private async membership(client: PoolClient, userId: string, outletId: string, effective = new Date(), enabled = true) {
    await client.query(
      'INSERT INTO attendance_private.outlet_memberships (id,user_id,outlet_id,valid_from,enabled) VALUES ($1,$2,$3,$4,$5)',
      [randomUUID(), userId, outletId, effective, enabled]
    );
  }
  private async ensureClosed(client: PoolClient, employeeId: string): Promise<StateRow> {
    const state = (await client.query<StateRow>('SELECT * FROM attendance_private.attendance_state WHERE employee_id=$1 FOR UPDATE', [employeeId])).rows[0];
    if (!state || state.state !== 'OUT' || state.open_session_id) throw new HttpError(409, 'OPEN_SESSION', 'Review the open attendance session before changing this account.');
    return state;
  }
  private async revokeBindings(client: PoolClient, employeeId: string, reason: string) {
    await client.query(
      'UPDATE attendance_private.fingerprint_bindings SET active=false,valid_until=now(),revoke_reason=$2 WHERE employee_id=$1 AND active', [employeeId, reason]
    );
  }
  private async isMfaConfirmed(client: PoolClient, id: string): Promise<boolean> {
    return !!(await client.query('SELECT user_id FROM attendance_private.admin_mfa WHERE user_id=$1 AND confirmed_at IS NOT NULL', [id])).rowCount;
  }
}
export function outletView(row: OutletRow): Outlet {
  return { id: row.id, code: row.code, name: row.name, timezone: row.timezone, active: row.active, policy_version: row.policy_version };
}
function validateTimezone(timezone: string): void {
  try { new Intl.DateTimeFormat('en', { timeZone: timezone }); }
  catch { throw new HttpError(400, 'VALIDATION_ERROR', 'Use a valid IANA timezone.'); }
}
const missing = () => new HttpError(404, 'RESOURCE_NOT_FOUND', 'The requested resource was not found.');
