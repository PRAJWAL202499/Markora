import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import type { QueryResult } from 'pg';
import type { Response as TestResponse } from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { fixture, type Fixture, TEST_REASON } from './p02-fixture.js';

let f: Fixture;
beforeAll(async () => { f = await fixture(); });
beforeEach(async () => { await f.reset(); });
afterAll(async () => { await f.close(); });
const reason = { reason: TEST_REASON };
describe('display and R307 administration — real disposable PostgreSQL', () => {
  it('preserves display registration/ownership/revocation as P04 adds pairing and QR', async () => {
    const admin = await f.superAdmin(), outletId = await f.outlet(admin.session), outletAdmin = await f.outletAdmin(admin.session, outletId);
    const id = randomUUID();
    const result = await f.call('post', '/super/displays', admin.session, { id, outlet_id: outletId, label: 'Synthetic display' }).expect(201);
    expect(result.body.data.status).toBe('UNPAIRED'); expect(result.body.data.created_by).toBe(admin.session.userId);
    await f.call('post', '/super/displays', outletAdmin.session, {}).expect(403);
    await f.call('post', '/super/displays/' + id + '/pairing', admin.session, reason).expect(201);
    await f.call('get', '/display/qr').expect(401);
    await f.call('post', '/super/displays/' + id + '/revoke', admin.session, reason).expect(200);
    const listed = await f.call('get', '/super/displays', admin.session).expect(200);
    expect(listed.body.data.items[0].status).toBe('REVOKED'); expect(listed.body.data.items[0].revoked_at).not.toBeNull();
  });
  it('shows terminal secrets once, stores AES-GCM ciphertext, rotates with 24-hour overlap and revokes all keys', async () => {
    const admin = await f.superAdmin(), outletId = await f.outlet(admin.session), id = randomUUID();
    const result = await f.call('post', '/super/hardware', admin.session, { id, outlet_id: outletId, label: 'Synthetic R307 terminal' }).expect(201);
    const secret = result.body.data.secret_base64url as string, keyId = result.body.data.device.key_id as string;
    expect(Buffer.from(secret, 'base64url')).toHaveLength(32);
    const stored = (await f.migrator.query('SELECT secret_encrypted FROM attendance_private.hw_keys WHERE device_id=$1', [id])).rows[0].secret_encrypted as string;
    expect(stored).not.toContain(secret); expect(f.security.unseal(stored, 'hardware:' + id + ':' + keyId)).toBe(secret);
    const list = await f.call('get', '/super/hardware', admin.session).expect(200);
    const keys = await f.call('get', '/super/hardware/' + id + '/keys', admin.session).expect(200);
    expect(JSON.stringify(list.body) + JSON.stringify(keys.body)).not.toContain(secret);
    expect(JSON.stringify(keys.body)).not.toContain('secret_encrypted');
    const before = Date.now(), rotation = await f.call('post', '/super/hardware/' + id + '/rotate-key', admin.session, reason).expect(200);
    expect(rotation.body.data.secret_base64url).not.toBe(secret);
    expect(new Date(rotation.body.data.old_key_expires_at).getTime() - before).toBeGreaterThanOrEqual(86400000);
    expect(new Date(rotation.body.data.old_key_expires_at).getTime() - before).toBeLessThan(86403000);
    await f.call('post', '/super/hardware/' + id + '/revoke', admin.session, reason).expect(200);
    await f.call('post', '/super/hardware/' + id + '/rotate-key', admin.session, reason).expect(409);
    expect((await f.migrator.query('SELECT revoked_at FROM attendance_private.hw_keys')).rows.every(row => row.revoked_at)).toBe(true);
    const audit = (await f.migrator.query('SELECT metadata FROM attendance_private.audit_log')).rows;
    expect(JSON.stringify(audit)).not.toContain(secret); expect(f.log.join('')).not.toContain(secret);
    expect(f.log.join('')).not.toContain(rotation.body.data.secret_base64url);
  });
  it('scopes sensor administration, preserves revisions/epochs and requires physical-reset confirmation', async () => {
    const admin = await f.superAdmin(), outletA = await f.outlet(admin.session), outletB = await f.outlet(admin.session);
    const ownAdmin = await f.outletAdmin(admin.session, outletA), own = await f.employee(admin.session, outletA), other = await f.employee(admin.session, outletB);
    const id = randomUUID();
    await f.call('post', '/super/hardware', admin.session, { id, outlet_id: outletA, label: 'Synthetic binding terminal' }).expect(201);
    const first = await f.call('put', '/admin/hardware/' + id + '/bindings/1', ownAdmin.session, { employee_id: own.id, sensor_epoch: 0, ...reason }).expect(200);
    await f.call('put', '/admin/hardware/' + id + '/bindings/1', ownAdmin.session, { employee_id: own.id, sensor_epoch: 0, ...reason }).expect(409);
    await f.call('put', '/admin/hardware/' + id + '/bindings/2', ownAdmin.session, { employee_id: other.id, sensor_epoch: 0, ...reason }).expect(404);
    await f.call('put', '/admin/hardware/' + id + '/bindings/2', ownAdmin.session, { employee_id: own.id, sensor_epoch: 1, ...reason }).expect(409);
    await f.call('delete', '/admin/hardware/' + id + '/bindings/1', ownAdmin.session, { expected_revision: 2, ...reason }).expect(409);
    await f.call('delete', '/admin/hardware/' + id + '/bindings/1', ownAdmin.session, { expected_revision: first.body.data.revision, ...reason }).expect(204);
    const second = await f.call('put', '/admin/hardware/' + id + '/bindings/1', ownAdmin.session, { employee_id: own.id, sensor_epoch: 0, ...reason }).expect(200);
    expect(second.body.data.revision).toBe(2);
    await f.call('post', '/super/hardware/' + id + '/sensor-reset', admin.session, { expected_sensor_epoch: 0, confirm_physical_reset: false, ...reason }).expect(400);
    const reset = await f.call('post', '/super/hardware/' + id + '/sensor-reset', admin.session, { expected_sensor_epoch: 0, confirm_physical_reset: true, ...reason }).expect(200);
    expect(reset.body.data.sensor_epoch).toBe(1);
    await f.call('post', '/super/hardware/' + id + '/sensor-reset', admin.session, { expected_sensor_epoch: 0, confirm_physical_reset: true, ...reason }).expect(409);
    const third = await f.call('put', '/admin/hardware/' + id + '/bindings/1', ownAdmin.session, { employee_id: own.id, sensor_epoch: 1, ...reason }).expect(200);
    expect(third.body.data.revision).toBe(3);
    const history = await f.call('get', '/admin/hardware/' + id + '/bindings', ownAdmin.session).expect(200);
    expect(history.body.data.items.filter((item: { active: boolean }) => item.active)).toHaveLength(1);
    expect(history.body.data.items).toHaveLength(3);
    const outside = await f.outletAdmin(admin.session, outletB);
    await f.call('get', '/admin/hardware/' + id, outside.session).expect(404);
    expect((await f.call('get', '/admin/hardware', outside.session).expect(200)).body.data.items).toHaveLength(0);
    await f.call('post', '/super/hardware/' + id + '/revoke', admin.session, reason).expect(200);
    expect((await f.migrator.query('SELECT active FROM attendance_private.fingerprint_bindings')).rows.every(row => !row.active)).toBe(true);
  });
  it('rejects noncanonical sensor slots, blank audit reasons and mutation of historical binding identity', async () => {
    const admin = await f.superAdmin(), outletId = await f.outlet(admin.session), employee = await f.employee(admin.session, outletId), id = randomUUID();
    await f.call('post', '/super/hardware', admin.session, { id, outlet_id: outletId, label: 'Synthetic validation terminal' }).expect(201);
    for (const slot of ['01', '1e1', '0x1', '-0', '9007199254740992']) {
      await f.call('put', '/admin/hardware/' + id + '/bindings/' + slot, admin.session, { employee_id: employee.id, sensor_epoch: 0, ...reason }).expect(400);
    }
    await f.call('put', '/admin/hardware/' + id + '/bindings/1', admin.session, { employee_id: employee.id, sensor_epoch: 0, reason: ' '.repeat(10) }).expect(400);
    const binding = await f.call('put', '/admin/hardware/' + id + '/bindings/1', admin.session, { employee_id: employee.id, sensor_epoch: 0, ...reason }).expect(200);
    await expect(f.db.withClient(client => client.query('UPDATE attendance_private.fingerprint_bindings SET slot=2 WHERE id=$1', [binding.body.data.id]))).rejects.toMatchObject({ code: '42501' });
    await expect(f.migrator.query('INSERT INTO attendance_private.fingerprint_bindings (id,device_id,slot,sensor_epoch,revision,employee_id,created_by) VALUES ($1,$2,2,0,2,$3,$3)',
      [randomUUID(), id, admin.session.userId])).rejects.toMatchObject({ code: '23503' });
  });
});
describe('database privilege and pagination acceptance', () => {
  it('keeps audit append-only and first provisioning operator-only with exact private runtime grants', async () => {
    await f.superAdmin();
    for (const sql of [
      "UPDATE attendance_private.audit_log SET action='tampered'",
      'DELETE FROM attendance_private.audit_log',
      'TRUNCATE attendance_private.audit_log',
      'DELETE FROM attendance_private.system_provisioning',
      'INSERT INTO attendance_private.system_provisioning (id,initial_user_id) SELECT 1,id FROM attendance_private.users LIMIT 1'
    ]) await expect(f.db.withClient(client => client.query(sql))).rejects.toMatchObject({ code: '42501' });
    await expect(f.migrator.query("UPDATE attendance_private.audit_log SET action='owner_tampered'")).rejects.toMatchObject({ code: '42501' });
    const result: QueryResult<Record<string, boolean>> = await f.db.withClient(client => client.query(awaitSql));
    expect(Object.values(result.rows[0] ?? {})).toHaveLength(9);
    expect(Object.values(result.rows[0] ?? {}).every(value => value === true)).toBe(true);
  });
  it('binds employee cursors to outlet/search and preserves full-precision audit ordering', async () => {
    const admin = await f.superAdmin(), outletId = await f.outlet(admin.session);
    await f.employee(admin.session, outletId); await f.employee(admin.session, outletId);
    const page = await f.call('get', '/admin/outlets/' + outletId + '/employees?limit=1', admin.session).expect(200);
    expect(page.body.data.items).toHaveLength(1);
    const cursor = encodeURIComponent(page.body.data.next_cursor);
    const next = await f.call('get', '/admin/outlets/' + outletId + '/employees?limit=1&cursor=' + cursor, admin.session).expect(200);
    expect(next.body.data.items[0].id).not.toBe(page.body.data.items[0].id);
    await f.call('get', '/admin/outlets/' + outletId + '/employees?search=changed&cursor=' + cursor, admin.session).expect(400);
    await f.migrator.query('TRUNCATE attendance_private.audit_log');
    for (let i = 0; i < 3; i++) await f.migrator.query(
      "INSERT INTO attendance_private.audit_log (id,actor_type,action,request_id,created_at) VALUES ($1,'SYSTEM','SYNTHETIC_SAME_TIMESTAMP',$2,'2026-11-19T00:00:00.123456Z')",
      [randomUUID(), randomUUID()]
    );
    const seen = new Set<string>(); let auditCursor: string | null = null;
    for (let i = 0; i < 3; i++) {
      const result: TestResponse = await f.call('get', '/super/audit?limit=1' + (auditCursor ? '&cursor=' + encodeURIComponent(auditCursor) : ''), admin.session).expect(200);
      expect(result.body.data.items).toHaveLength(1); seen.add(result.body.data.items[0].id); auditCursor = result.body.data.next_cursor;
    }
    expect(seen.size).toBe(3); expect(auditCursor).toBeNull();
  });
});
const awaitSql = await readFile(new URL('../../database/verify-privileges.sql', import.meta.url), 'utf8');
