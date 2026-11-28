import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { Binding, DisplayRecord, Hardware, PageQuery } from '@markora/contracts';
import { HttpError } from '../../http/errors.js';
import { audit } from '../../security/audit.js';
import { hashToken, randomToken } from '../../security/crypto.js';
import { AccountService } from '../accounts/service.js';
import { getMembership, requireOutlet, type Principal } from '../auth/identity.js';
import { ensureQrKey, serverNow } from '../attendance/qr.js';

type HardwareRow = Omit<Hardware, 'last_seen' | 'revoked_at' | 'sensor_epoch' | 'config_version' | 'queue_depth'> & {
  last_seen: Date | null; revoked_at: Date | null; sensor_epoch: string; config_version: string; queue_depth: string;
};
type DisplayRow = Omit<DisplayRecord, 'last_seen' | 'revoked_at'> & { last_seen: Date | null; revoked_at: Date | null };
type BindingRow = Omit<Binding, 'valid_from' | 'valid_until' | 'slot' | 'sensor_epoch' | 'revision'> & {
  valid_from: Date; valid_until: Date | null; slot: string; sensor_epoch: string; revision: string;
};
export class HardwareService {
  constructor(readonly accounts: AccountService) {}
  list(principal: Principal, kind: 'hardware' | 'displays', query: PageQuery, scoped = false) {
    return this.accounts.run(principal, !scoped, false, async (client, current) => {
      const context = kind + ':' + current.user.id + ':' + scoped;
      const cursor = this.accounts.pagination.read(query.cursor, context);
      if (kind === 'hardware') {
        const rows = (await client.query<HardwareRow>(
          'SELECT * FROM attendance_private.hw_devices WHERE ($1::uuid IS NULL OR id>$1) AND ($3::uuid IS NULL OR outlet_id=$3) ORDER BY id LIMIT $2',
          [cursor?.id ?? null, query.limit + 1, current.user.role === 'SUPER_ADMIN' ? null : current.membership!.outlet_id]
        )).rows.map(hardwareView);
        return this.accounts.pagination.page(rows, query.limit, context);
      }
      const rows = (await client.query<DisplayRow>(
        'SELECT * FROM attendance_private.displays WHERE ($1::uuid IS NULL OR id>$1) ORDER BY id LIMIT $2', [cursor?.id ?? null, query.limit + 1]
      )).rows.map(displayView);
      return this.accounts.pagination.page(rows, query.limit, context);
    });
  }
  read(principal: Principal, id: string) {
    return this.accounts.run(principal, false, false, async (client, current) => {
      const row = await this.hardware(client, id);
      requireOutlet(current, row.outlet_id);
      return hardwareView(row);
    });
  }
  createDisplay(principal: Principal, input: { id: string; outlet_id: string; label: string }, requestId: string) {
    return this.accounts.run(principal, true, true, async (client, current) => {
      if (!(await this.accounts.outlet(client, input.outlet_id, true)).active) throw new HttpError(409, 'OUTLET_DISABLED', 'Activate the outlet first.');
      const row = (await client.query<DisplayRow>(
        'INSERT INTO attendance_private.displays (id,outlet_id,label,created_by) VALUES ($1,$2,$3,$4) RETURNING *',
        [input.id, input.outlet_id, input.label.trim(), current.user.id]
      )).rows[0]!;
      await audit(client, { actorType: 'USER', actorId: current.user.id, action: 'DISPLAY_REGISTERED', targetId: row.id, outletId: row.outlet_id, requestId });
      return displayView(row);
    });
  }
  revokeDisplay(principal: Principal, id: string, reason: string, requestId: string) {
    return this.accounts.run(principal, true, true, async (client, current) => {
      const row = (await client.query<DisplayRow>(
        "UPDATE attendance_private.displays SET status='REVOKED',revoked_at=COALESCE(revoked_at,now()),revoked_by=$2,revoke_reason=$3,config_version=config_version+1 WHERE id=$1 RETURNING *",
        [id, current.user.id, reason]
      )).rows[0];
      if (!row) throw missing();
      await client.query('UPDATE attendance_private.display_credentials SET revoked_at=COALESCE(revoked_at,now()) WHERE display_id=$1', [id]);
      await client.query('UPDATE attendance_private.pairing_tokens SET revoked_at=COALESCE(revoked_at,now()) WHERE display_id=$1 AND consumed_at IS NULL', [id]);
      await audit(client, { actorType: 'USER', actorId: current.user.id, action: 'DISPLAY_REVOKED', targetId: id, outletId: row.outlet_id, reason, requestId });
      return displayView(row);
    });
  }
  pairing(principal: Principal, id: string, reason: string, requestId: string) {
    return this.accounts.run(principal, true, true, async (client, current) => {
      const identity = (await client.query<{ outlet_id: string }>('SELECT outlet_id FROM attendance_private.displays WHERE id=$1', [id])).rows[0];
      if (!identity) throw missing();
      const outlet = await this.accounts.outlet(client, identity.outlet_id, true);
      if (!outlet.active) throw new HttpError(409, 'OUTLET_DISABLED', 'Activate the outlet first.');
      const row = (await client.query<DisplayRow>('SELECT * FROM attendance_private.displays WHERE id=$1 FOR UPDATE', [id])).rows[0]!;
      const now = await serverNow(client), token = randomToken(), expiresAt = new Date(now.getTime() + 600000);
      const key = await ensureQrKey(client, this.accounts.auth.security, row.outlet_id, now);
      if (key.created) await audit(client, { actorType: 'USER', actorId: current.user.id, action: 'QR_KEY_CREATED', targetId: row.outlet_id, outletId: row.outlet_id,
        metadata: { key_id: key.keyId }, requestId });
      await client.query('UPDATE attendance_private.display_credentials SET revoked_at=COALESCE(revoked_at,$2) WHERE display_id=$1', [id, now]);
      await client.query('UPDATE attendance_private.pairing_tokens SET revoked_at=COALESCE(revoked_at,$2) WHERE display_id=$1 AND consumed_at IS NULL', [id, now]);
      await client.query("UPDATE attendance_private.displays SET status='UNPAIRED',revoked_at=NULL,revoked_by=NULL,revoke_reason=NULL,last_seen=NULL,last_heartbeat=NULL,app_version=NULL,last_qr_interval=NULL,config_version=config_version+1 WHERE id=$1", [id]);
      await client.query('INSERT INTO attendance_private.pairing_tokens (token_hash,display_id,outlet_id,created_by,issued_at,expires_at) VALUES ($1,$2,$3,$4,$5,$6)',
        [hashToken(token), id, row.outlet_id, current.user.id, now, expiresAt]);
      await audit(client, { actorType: 'USER', actorId: current.user.id, action: 'DISPLAY_PAIRING_ISSUED', targetId: id, outletId: row.outlet_id, reason, requestId });
      return { display_id: id, pairing_token: token, expires_at: expiresAt.toISOString() };
    });
  }
  provision(principal: Principal, input: { id: string; outlet_id: string; label: string }, requestId: string) {
    return this.accounts.run(principal, true, true, async (client, current) => {
      if (!(await this.accounts.outlet(client, input.outlet_id, true)).active) throw new HttpError(409, 'OUTLET_DISABLED', 'Activate the outlet first.');
      const keyId = randomUUID(), secret = randomToken();
      const row = (await client.query<HardwareRow>(
        'INSERT INTO attendance_private.hw_devices (id,outlet_id,label,created_by,key_id) VALUES ($1,$2,$3,$4,$5) RETURNING *',
        [input.id, input.outlet_id, input.label.trim(), current.user.id, keyId]
      )).rows[0]!;
      await this.insertKey(client, row.id, keyId, secret);
      await audit(client, { actorType: 'USER', actorId: current.user.id, action: 'TERMINAL_PROVISIONED', targetId: row.id, outletId: row.outlet_id,
        metadata: { key_id: keyId }, requestId });
      return { device: hardwareView(row), secret_base64url: secret };
    });
  }
  keys(principal: Principal, id: string, query: PageQuery) {
    return this.accounts.run(principal, true, false, async (client, current) => {
      await this.hardware(client, id);
      const context = 'hardware-keys:' + current.user.id + ':' + id;
      const cursor = this.accounts.pagination.read(query.cursor, context);
      const rows = (await client.query<{ key_id: string; issued_at: Date; expires_at: Date | null; revoked_at: Date | null }>(
        'SELECT key_id,issued_at,expires_at,revoked_at FROM attendance_private.hw_keys WHERE device_id=$1 AND ($2::text IS NULL OR key_id>$2) ORDER BY key_id LIMIT $3',
        [id, cursor?.id ?? null, query.limit + 1]
      )).rows;
      const items = rows.slice(0, query.limit).map(row => ({ key_id: row.key_id, issued_at: row.issued_at.toISOString(),
        expires_at: row.expires_at?.toISOString() ?? null, revoked_at: row.revoked_at?.toISOString() ?? null }));
      return { items, next_cursor: rows.length > query.limit ? this.accounts.pagination.next(items[items.length - 1]!.key_id, context) : null };
    });
  }
  rotate(principal: Principal, id: string, reason: string, requestId: string) {
    return this.accounts.run(principal, true, true, async (client, current) => {
      const row = await this.hardware(client, id, true);
      if (row.status !== 'ACTIVE') throw new HttpError(409, 'TERMINAL_REVOKED', 'A revoked terminal cannot receive credentials.');
      const keyId = randomUUID(), secret = randomToken(), expires = new Date(Date.now() + 24 * 60 * 60 * 1000);
      await client.query(
        'UPDATE attendance_private.hw_keys SET expires_at=LEAST(COALESCE(expires_at,$2),$2) WHERE device_id=$1 AND revoked_at IS NULL', [id, expires]
      );
      await this.insertKey(client, id, keyId, secret);
      await client.query('UPDATE attendance_private.hw_devices SET key_id=$2,config_version=config_version+1 WHERE id=$1', [id, keyId]);
      await audit(client, { actorType: 'USER', actorId: current.user.id, action: 'TERMINAL_KEY_ROTATED', targetId: id, outletId: row.outlet_id,
        metadata: { key_id: keyId }, reason, requestId });
      return { device_id: id, key_id: keyId, secret_base64url: secret, old_key_expires_at: expires.toISOString() };
    });
  }
  revoke(principal: Principal, id: string, reason: string, requestId: string) {
    return this.accounts.run(principal, true, true, async (client, current) => {
      const row = await this.hardware(client, id, true);
      await client.query(
        "UPDATE attendance_private.hw_devices SET status='REVOKED',revoked_at=COALESCE(revoked_at,now()),revoked_by=$2,revoke_reason=$3,config_version=config_version+1 WHERE id=$1",
        [id, current.user.id, reason]
      );
      await client.query('UPDATE attendance_private.hw_keys SET revoked_at=COALESCE(revoked_at,now()),expires_at=now() WHERE device_id=$1', [id]);
      await this.revokeBindings(client, id, reason);
      await audit(client, { actorType: 'USER', actorId: current.user.id, action: 'TERMINAL_REVOKED', targetId: id, outletId: row.outlet_id, reason, requestId });
      return hardwareView(await this.hardware(client, id));
    });
  }
  sensorReset(principal: Principal, id: string, input: { expected_sensor_epoch: number; confirm_physical_reset: true; reason: string }, requestId: string) {
    return this.accounts.run(principal, true, true, async (client, current) => {
      const row = await this.hardware(client, id, true);
      if (row.status !== 'ACTIVE' || Number(row.sensor_epoch) !== input.expected_sensor_epoch || !input.confirm_physical_reset) {
        throw new HttpError(409, 'SENSOR_EPOCH_CONFLICT', 'Reload the terminal and confirm its current sensor epoch.');
      }
      await this.revokeBindings(client, id, input.reason);
      await client.query('UPDATE attendance_private.hw_devices SET sensor_epoch=sensor_epoch+1,config_version=config_version+1 WHERE id=$1', [id]);
      await audit(client, { actorType: 'USER', actorId: current.user.id, action: 'SENSOR_RESET_RECORDED', targetId: id, outletId: row.outlet_id,
        metadata: { previous_sensor_epoch: Number(row.sensor_epoch) }, reason: input.reason, requestId });
      return hardwareView(await this.hardware(client, id));
    });
  }
  bindings(principal: Principal, id: string, query: PageQuery) {
    return this.accounts.run(principal, false, false, async (client, current) => {
      const row = await this.hardware(client, id);
      requireOutlet(current, row.outlet_id);
      const context = 'bindings:' + current.user.id + ':' + id;
      const cursor = this.accounts.pagination.read(query.cursor, context);
      const rows = (await client.query<BindingRow>(
        'SELECT * FROM attendance_private.fingerprint_bindings WHERE device_id=$1 AND ($2::uuid IS NULL OR id>$2) ORDER BY id LIMIT $3',
        [id, cursor?.id ?? null, query.limit + 1]
      )).rows.map(bindingView);
      return this.accounts.pagination.page(rows, query.limit, context);
    });
  }
  bind(principal: Principal, id: string, slot: number, input: { employee_id: string; sensor_epoch: number; reason: string }, requestId: string) {
    return this.accounts.run(principal, false, true, async (client, current) => {
      const hardware = await this.hardware(client, id, true);
      requireOutlet(current, hardware.outlet_id);
      const employee = await this.accounts.target(client, current, input.employee_id, 'EMPLOYEE', true);
      const membership = await getMembership(client, employee.id);
      if (hardware.status !== 'ACTIVE' || Number(hardware.sensor_epoch) !== input.sensor_epoch ||
          !employee.active || !membership?.enabled || !membership.outlet_active || membership.outlet_id !== hardware.outlet_id) {
        throw new HttpError(409, 'BINDING_CONFLICT', 'Use an active employee in this outlet and the current sensor epoch.');
      }
      if ((await client.query('SELECT id FROM attendance_private.fingerprint_bindings WHERE device_id=$1 AND slot=$2 AND active', [id, slot])).rowCount) {
        throw new HttpError(409, 'BINDING_CONFLICT', 'Revoke the current binding revision before assigning this slot.');
      }
      const row = (await client.query<BindingRow>(
        'INSERT INTO attendance_private.fingerprint_bindings (id,device_id,slot,sensor_epoch,revision,employee_id,created_by) ' +
        'VALUES ($1,$2,$3,$4,(SELECT COALESCE(max(revision),0)+1 FROM attendance_private.fingerprint_bindings WHERE device_id=$2),$5,$6) RETURNING *',
        [randomUUID(), id, slot, input.sensor_epoch, employee.id, current.user.id]
      )).rows[0]!;
      await client.query('UPDATE attendance_private.hw_devices SET config_version=config_version+1 WHERE id=$1', [id]);
      await audit(client, { actorType: 'USER', actorId: current.user.id, action: 'SENSOR_BINDING_CREATED', targetId: row.id, outletId: hardware.outlet_id,
        metadata: { slot, sensor_epoch: input.sensor_epoch, revision: Number(row.revision) }, reason: input.reason, requestId });
      return bindingView(row);
    });
  }
  unbind(principal: Principal, id: string, slot: number, input: { expected_revision: number; reason: string }, requestId: string) {
    return this.accounts.run(principal, false, true, async (client, current) => {
      const hardware = await this.hardware(client, id, true);
      requireOutlet(current, hardware.outlet_id);
      const row = (await client.query<BindingRow>(
        'SELECT * FROM attendance_private.fingerprint_bindings WHERE device_id=$1 AND slot=$2 AND active FOR UPDATE', [id, slot]
      )).rows[0];
      if (!row || Number(row.revision) !== input.expected_revision) throw new HttpError(409, 'STALE_BINDING', 'The binding revision changed. Reload it first.');
      await client.query('UPDATE attendance_private.fingerprint_bindings SET active=false,valid_until=now(),revoke_reason=$2 WHERE id=$1', [row.id, input.reason]);
      await client.query('UPDATE attendance_private.hw_devices SET config_version=config_version+1 WHERE id=$1', [id]);
      await audit(client, { actorType: 'USER', actorId: current.user.id, action: 'SENSOR_BINDING_REVOKED', targetId: row.id, outletId: hardware.outlet_id,
        reason: input.reason, requestId });
    });
  }
  private async hardware(client: PoolClient, id: string, lock = false): Promise<HardwareRow> {
    const row = (await client.query<HardwareRow>('SELECT * FROM attendance_private.hw_devices WHERE id=$1' + (lock ? ' FOR UPDATE' : ''), [id])).rows[0];
    if (!row) throw missing();
    return row;
  }
  private insertKey(client: PoolClient, id: string, keyId: string, secret: string) {
    return client.query(
      'INSERT INTO attendance_private.hw_keys (device_id,key_id,secret_encrypted) VALUES ($1,$2,$3)',
      [id, keyId, this.accounts.auth.security.seal(secret, 'hardware:' + id + ':' + keyId)]
    );
  }
  private revokeBindings(client: PoolClient, id: string, reason: string) {
    return client.query(
      'UPDATE attendance_private.fingerprint_bindings SET active=false,valid_until=now(),revoke_reason=$2 WHERE device_id=$1 AND active', [id, reason]
    );
  }
}
function hardwareView(row: HardwareRow): Hardware {
  return { id: row.id, outlet_id: row.outlet_id, label: row.label, status: row.status, key_id: row.key_id,
    sensor_epoch: Number(row.sensor_epoch), config_version: Number(row.config_version), queue_depth: Number(row.queue_depth),
    last_seen: row.last_seen?.toISOString() ?? null, firmware_version: row.firmware_version, revoked_at: row.revoked_at?.toISOString() ?? null };
}
function displayView(row: DisplayRow): DisplayRecord {
  return { id: row.id, outlet_id: row.outlet_id, label: row.label, status: row.status,
    last_seen: row.last_seen?.toISOString() ?? null, created_by: row.created_by, revoked_at: row.revoked_at?.toISOString() ?? null };
}
function bindingView(row: BindingRow): Binding {
  return { id: row.id, device_id: row.device_id, slot: Number(row.slot), sensor_epoch: Number(row.sensor_epoch),
    revision: Number(row.revision), employee_id: row.employee_id, active: row.active,
    valid_from: row.valid_from.toISOString(), valid_until: row.valid_until?.toISOString() ?? null };
}
const missing = () => new HttpError(404, 'RESOURCE_NOT_FOUND', 'The requested resource was not found.');
