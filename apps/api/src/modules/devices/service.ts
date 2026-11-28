import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { Device, PageQuery } from '@markora/contracts';
import { HttpError } from '../../http/errors.js';
import { Pagination } from '../../http/pagination.js';
import { audit } from '../../security/audit.js';
import { validatePublicKey } from '../../security/crypto.js';
import { AuthService } from '../auth/service.js';
import { getMembership, getUser, requireEmployee, requireOutlet, revokeSessions, type Principal } from '../auth/identity.js';

export type DeviceRow = {
  id: string; user_id: string; label: string; public_key_pem: string; key_fingerprint: string;
  status: Device['status']; created_at: Date; replacement_of: string | null; replacement_requested_at: Date | null;
  replacement_request_id: string | null;
  approved_by: string | null; revoked_at: Date | null;
};
export function deviceView(row: DeviceRow): Device {
  return { id: row.id, user_id: row.user_id, label: row.label, status: row.status,
    created_at: row.created_at.toISOString(), replacement_of: row.replacement_of,
    replacement_requested_at: row.replacement_requested_at?.toISOString() ?? null,
    replacement_request_id: row.replacement_request_id,
    approved_by: row.approved_by, revoked_at: row.revoked_at?.toISOString() ?? null };
}
export class DeviceService {
  private readonly pagination: Pagination;
  constructor(readonly auth: AuthService) { this.pagination = new Pagination(auth.security); }
  async list(principal: Principal, employeeId: string | null, query: PageQuery) {
    return this.auth.read(principal, async (client, current) => {
      const userId = employeeId ?? current.user.id;
      if (employeeId) await this.authorizedEmployee(client, current, employeeId);
      else requireEmployee(current);
      const context = 'devices:' + current.user.id + ':' + userId;
      const cursor = this.pagination.read(query.cursor, context);
      const rows = (await client.query<DeviceRow>(
        'SELECT * FROM attendance_private.employee_devices WHERE user_id=$1 AND ($2::uuid IS NULL OR id>$2) ORDER BY id LIMIT $3',
        [userId, cursor?.id ?? null, query.limit + 1]
      )).rows.map(deviceView);
      return this.pagination.page(rows, query.limit, context);
    });
  }
  async own(principal: Principal, id: string) {
    return this.auth.read(principal, async (client, current) => {
      requireEmployee(current);
      const row = await this.device(client, id);
      if (row.user_id !== current.user.id) throw missing();
      return deviceView(row);
    });
  }
  async register(principal: Principal, input: { id: string; public_key_pem: string; label: string }, requestId: string) {
    const key = validatePublicKey(input.public_key_pem);
    return this.auth.withPrincipal(principal, async (client, current) => {
      requireEmployee(current);
      const existing = (await client.query<DeviceRow>('SELECT * FROM attendance_private.employee_devices WHERE id=$1', [input.id])).rows[0];
      if (existing) {
        if (existing.user_id !== current.user.id) throw missing();
        if (existing.key_fingerprint !== key.fingerprint) throw new HttpError(409, 'DEVICE_KEY_CONFLICT', 'This device ID already has a different public key.');
        return deviceView(existing);
      }
      if ((await client.query('SELECT id FROM attendance_private.employee_devices WHERE user_id=$1 AND status=$2', [current.user.id, 'PENDING'])).rowCount) {
        throw new HttpError(409, 'DEVICE_PENDING', 'An existing device request must be reviewed first.');
      }
      const row = (await client.query<DeviceRow>(
        'INSERT INTO attendance_private.employee_devices (id,user_id,label,public_key_pem,key_fingerprint) VALUES ($1,$2,$3,$4,$5) RETURNING *',
        [input.id, current.user.id, input.label.trim(), key.pem, key.fingerprint]
      )).rows[0]!;
      await audit(client, { actorType: 'USER', actorId: current.user.id, action: 'DEVICE_REGISTERED', targetId: row.id,
        outletId: current.membership?.outlet_id, requestId });
      return deviceView(row);
    });
  }
  async replacement(principal: Principal, id: string, input: { previous_device_id: string; reason: string }, requestId: string) {
    return this.requestReplacement(principal, id, input.reason, requestId, input.previous_device_id);
  }
  async changeRequest(principal: Principal, input: { pending_device_id: string; reason: string }, requestId: string) {
    const device = await this.requestReplacement(principal, input.pending_device_id, input.reason, requestId);
    return { request_id: device.replacement_request_id!, status: 'PENDING' as const };
  }
  private async requestReplacement(principal: Principal, id: string, reason: string, requestId: string, previousId?: string) {
    return this.auth.withPrincipal(principal, async (client, current) => {
      requireEmployee(current);
      const next = await this.device(client, id, true);
      if (next.user_id !== current.user.id) throw missing();
      const previous = previousId ? await this.device(client, previousId, true) :
        (await client.query<DeviceRow>("SELECT * FROM attendance_private.employee_devices WHERE user_id=$1 AND status='ACTIVE' FOR UPDATE", [current.user.id])).rows[0];
      if (previous && previous.user_id !== current.user.id) throw missing();
      if (!previous || next.status !== 'PENDING' || previous.status !== 'ACTIVE' || next.id === previous.id) {
        throw new HttpError(409, 'DEVICE_REPLACEMENT_CONFLICT', 'Replacement requires your pending device and current approved device.');
      }
      const row = (await client.query<DeviceRow>(
        'UPDATE attendance_private.employee_devices SET replacement_of=$2, replacement_requested_at=COALESCE(replacement_requested_at,now()), ' +
        'replacement_request_id=COALESCE(replacement_request_id,$4), reason=$3 WHERE id=$1 RETURNING *',
        [id, previous.id, reason, randomUUID()]
      )).rows[0]!;
      await audit(client, { actorType: 'USER', actorId: current.user.id, action: 'DEVICE_REPLACEMENT_REQUESTED', targetId: id,
        outletId: current.membership?.outlet_id, metadata: { previous_device_id: previous.id }, reason, requestId });
      return deviceView(row);
    });
  }
  async ownRevoke(principal: Principal, id: string, reason: string, requestId: string) {
    return this.auth.withPrincipal(principal, async (client, current) => {
      requireEmployee(current);
      const row = await this.device(client, id, true);
      if (row.user_id !== current.user.id) throw missing();
      return this.revoke(client, row, current, reason, requestId);
    });
  }
  async administer(principal: Principal, id: string, action: 'approve' | 'reject' | 'revoke', input: { reason: string; revoke_previous?: boolean }, requestId: string) {
    return this.auth.withPrincipal(principal, async (client, current) => {
      const initial = await this.device(client, id);
      const employee = await this.authorizedEmployee(client, current, initial.user_id, true);
      const row = await this.device(client, id, true);
      if (action === 'revoke') return this.revoke(client, row, current, input.reason, requestId);
      const membership = await getMembership(client, employee.id);
      if (action === 'approve' && (!employee.active || !membership?.enabled || !membership.outlet_active)) {
        throw new HttpError(409, 'ACCOUNT_DISABLED', 'Activate the employee and outlet membership before approving a device.');
      }
      if (row.status !== 'PENDING') throw new HttpError(409, 'DEVICE_STATUS_CONFLICT', 'Only a pending device can be approved or rejected.');
      if (action === 'approve') {
        const previous = (await client.query<DeviceRow>(
          "SELECT * FROM attendance_private.employee_devices WHERE user_id=$1 AND status='ACTIVE' FOR UPDATE", [row.user_id]
        )).rows[0];
        if (previous) {
          if (!input.revoke_previous || row.replacement_of !== previous.id || !row.replacement_requested_at) {
            throw new HttpError(409, 'DEVICE_REPLACEMENT_REQUIRED', 'The employee must request replacement and the previous device must be revoked.');
          }
          await this.revoke(client, previous, current, input.reason, requestId);
        }
        const updated = (await client.query<DeviceRow>(
          "UPDATE attendance_private.employee_devices SET status='ACTIVE', approved_by=$2, approved_at=now(), reason=$3 WHERE id=$1 RETURNING *",
          [id, current.user.id, input.reason]
        )).rows[0]!;
        const membership = await getMembership(client, row.user_id);
        await audit(client, { actorType: 'USER', actorId: current.user.id, action: 'DEVICE_APPROVED', targetId: id,
          outletId: membership?.outlet_id, reason: input.reason, requestId });
        return deviceView(updated);
      }
      const rejected = (await client.query<DeviceRow>(
        "UPDATE attendance_private.employee_devices SET status='REJECTED', revoked_at=now(), reason=$2 WHERE id=$1 RETURNING *", [id, input.reason]
      )).rows[0]!;
      await revokeSessions(client, row.user_id, 'device_rejected', id);
      await audit(client, { actorType: 'USER', actorId: current.user.id, action: 'DEVICE_REJECTED', targetId: id,
        outletId: (await getMembership(client, row.user_id))?.outlet_id, reason: input.reason, requestId });
      return deviceView(rejected);
    }, true);
  }
  private async revoke(client: PoolClient, row: DeviceRow, principal: Principal, reason: string, requestId: string) {
    if (row.status === 'REVOKED' || row.status === 'REJECTED') return deviceView(row);
    const updated = (await client.query<DeviceRow>(
      "UPDATE attendance_private.employee_devices SET status='REVOKED', revoked_at=now(), reason=$2 WHERE id=$1 RETURNING *", [row.id, reason]
    )).rows[0]!;
    await revokeSessions(client, row.user_id, 'device_revoked', row.id);
    await audit(client, { actorType: 'USER', actorId: principal.user.id, action: 'DEVICE_REVOKED', targetId: row.id,
      outletId: (await getMembership(client, row.user_id))?.outlet_id, reason, requestId });
    return deviceView(updated);
  }
  private async authorizedEmployee(client: PoolClient, principal: Principal, id: string, lock = false) {
    const user = await getUser(client, id, lock);
    if (!user || user.role !== 'EMPLOYEE') throw missing();
    const membership = await getMembership(client, id);
    if (!membership) throw missing();
    requireOutlet(principal, membership.outlet_id);
    return user;
  }
  private async device(client: PoolClient, id: string, lock = false): Promise<DeviceRow> {
    const row = (await client.query<DeviceRow>('SELECT * FROM attendance_private.employee_devices WHERE id=$1' + (lock ? ' FOR UPDATE' : ''), [id])).rows[0];
    if (!row) throw missing();
    return row;
  }
}
const missing = () => new HttpError(404, 'RESOURCE_NOT_FOUND', 'The requested resource was not found.');
