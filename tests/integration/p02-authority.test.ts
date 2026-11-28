import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { SignJWT, decodeJwt } from 'jose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AuthService } from '../../apps/api/src/modules/auth/service.js';
import { createApp } from '../../apps/api/src/app.js';
import { Database } from '../../apps/api/src/db/database.js';
import { requireApprovedEmployee } from '../../apps/api/src/modules/auth/identity.js';
import { attendanceGate, employeeMembership, lockState, serverNow, transition } from '../../apps/api/src/modules/attendance/engine.js';
import { NATIVE_AUDIENCE, hashToken } from '../../apps/api/src/security/crypto.js';
import { fixture, type Fixture, TEST_PASSWORD, TEST_REASON, TEST_ORIGIN } from './p02-fixture.js';

let f: Fixture;
beforeAll(async () => { f = await fixture(); });
beforeEach(async () => { await f.reset(); });
afterAll(async () => { await f.close(); });
const reason = { reason: TEST_REASON };
describe('native device lifecycle — real disposable PostgreSQL', () => {
  it('registers public keys pending, rejects changed-key/foreign-ID retries and never grants pending attendance scope', async () => {
    const admin = await f.superAdmin(), outletId = await f.outlet(admin.session), employee = await f.employee(admin.session, outletId);
    const device = await f.device(employee.session);
    const pending = await f.loginNative(employee.login, device.id);
    const auth = new AuthService(f.db, f.config);
    const principal = await auth.authorize(pending.access);
    expect(principal.session.scope).toBe('BOOTSTRAP');
    expect(() => requireApprovedEmployee(principal)).toThrow();
    const repeated = await f.call('post', '/me/devices', employee.session, { id: device.id, public_key_pem: device.publicKey, label: 'Retry' }).expect(201);
    expect(repeated.body.data.status).toBe('PENDING');
    const another = await f.employee(admin.session, outletId);
    await f.call('post', '/me/devices', another.session, { id: device.id, public_key_pem: device.publicKey, label: 'Wrong owner' }).expect(404);
    await f.call('post', '/me/devices', employee.session, { id: randomUUID(), public_key_pem: device.publicKey, label: 'Second pending' }).expect(409);
    const different = await f.device(another.session);
    await f.call('post', '/auth/login', undefined, { login: another.login, password: TEST_PASSWORD, channel: 'NATIVE', device_id: device.id }).expect(401);
    await f.call('post', '/me/devices', employee.session, { id: device.id, public_key_pem: different.publicKey, label: 'Changed key' }).expect(409);
    await f.call('get', '/admin/outlets', pending).expect(403);
    await f.call('get', '/me/devices/' + different.id, pending).expect(404);
  });
  it('approves one device, upgrades a bound bootstrap on rotation, and persists only hashed native refresh tokens', async () => {
    const admin = await f.superAdmin(), outletId = await f.outlet(admin.session), employee = await f.employee(admin.session, outletId);
    const device = await f.device(employee.session), pending = await f.loginNative(employee.login, device.id);
    await f.call('post', '/admin/devices/' + device.id + '/approve', admin.session, { ...reason, revoke_previous: false }).expect(200);
    const refreshed = await f.call('post', '/auth/refresh', undefined, { channel: 'NATIVE', refresh_token: pending.refresh }).expect(200);
    expect(refreshed.body.data.scope).toBe('FULL');
    expect(refreshed.headers['set-cookie']).toBeUndefined();
    expect(refreshed.body.data.csrf_token).toBeUndefined();
    const auth = new AuthService(f.db, f.config);
    requireApprovedEmployee(await auth.authorize(refreshed.body.data.access_token));
    const rows = (await f.migrator.query('SELECT token_hash FROM attendance_private.refresh_tokens')).rows;
    expect(rows.some(row => row.token_hash === hashToken(pending.refresh))).toBe(true);
    expect(JSON.stringify(rows)).not.toContain(pending.refresh);
    await f.call('post', '/auth/refresh', undefined, { channel: 'NATIVE', refresh_token: pending.refresh }).expect(401);
    await f.call('get', '/me', f.native(refreshed.body.data)).expect(401);
  });
  it('requires an explicit replacement request and atomically revokes the old phone and all its sessions', async () => {
    const admin = await f.superAdmin(), outletId = await f.outlet(admin.session), employee = await f.employee(admin.session, outletId);
    const old = await f.device(employee.session);
    await f.call('post', '/admin/devices/' + old.id + '/approve', admin.session, { ...reason, revoke_previous: false }).expect(200);
    const oldSession = await f.loginNative(employee.login, old.id);
    const next = await f.device(employee.session);
    await f.call('post', '/admin/devices/' + next.id + '/approve', admin.session, { ...reason, revoke_previous: true }).expect(409);
    await f.call('post', '/me/devices/' + next.id + '/replacement', employee.session, { ...reason, previous_device_id: old.id }).expect(200);
    await f.call('post', '/admin/devices/' + next.id + '/approve', admin.session, { ...reason, revoke_previous: false }).expect(409);
    await f.call('post', '/admin/devices/' + next.id + '/approve', admin.session, { ...reason, revoke_previous: true }).expect(200);
    await f.call('get', '/me', oldSession).expect(401);
    await f.call('post', '/auth/refresh', undefined, { channel: 'NATIVE', refresh_token: oldSession.refresh }).expect(401);
    await f.call('post', '/auth/login', undefined, { login: employee.login, password: TEST_PASSWORD, channel: 'NATIVE', device_id: old.id }).expect(401);
    const approved = await f.loginNative(employee.login, next.id);
    expect((await new AuthService(f.db, f.config).authorize(approved.access)).session.scope).toBe('FULL');
    expect((await f.migrator.query("SELECT id FROM attendance_private.employee_devices WHERE user_id=$1 AND status='ACTIVE'", [employee.id])).rowCount).toBe(1);
  });
  it('rejects pending phones and supports own/admin revocation with immediate login and access denial', async () => {
    const admin = await f.superAdmin(), outletId = await f.outlet(admin.session), employee = await f.employee(admin.session, outletId);
    const pending = await f.device(employee.session);
    await f.call('post', '/admin/devices/' + pending.id + '/reject', admin.session, reason).expect(200);
    await f.call('post', '/auth/login', undefined, { login: employee.login, password: TEST_PASSWORD, channel: 'NATIVE', device_id: pending.id }).expect(401);
    const device = await f.device(employee.session);
    await f.call('post', '/admin/devices/' + device.id + '/approve', admin.session, { ...reason, revoke_previous: false }).expect(200);
    const active = await f.loginNative(employee.login, device.id);
    await f.call('post', '/me/devices/' + device.id + '/revoke', active, reason).expect(200);
    await f.call('get', '/me', active).expect(401);
    const next = await f.device(employee.session);
    await f.call('post', '/admin/devices/' + next.id + '/revoke', admin.session, reason).expect(200);
    await f.call('post', '/admin/devices/' + next.id + '/approve', admin.session, { ...reason, revoke_previous: false }).expect(409);
  });
  it('enforces one active device per employee and active public-key uniqueness in PostgreSQL', async () => {
    const admin = await f.superAdmin(), outletId = await f.outlet(admin.session);
    const first = await f.employee(admin.session, outletId), second = await f.employee(admin.session, outletId);
    const device = await f.device(first.session);
    await f.call('post', '/admin/devices/' + device.id + '/approve', admin.session, { ...reason, revoke_previous: false }).expect(200);
    const clone = randomUUID();
    await f.call('post', '/me/devices', second.session, { id: clone, public_key_pem: device.publicKey, label: 'Synthetic same public key' }).expect(201);
    await f.call('post', '/admin/devices/' + clone + '/approve', admin.session, { ...reason, revoke_previous: false }).expect(409);
    expect((await f.call('get', '/me/devices/' + clone, second.session).expect(200)).body.data.status).toBe('PENDING');
    const another = await f.device(first.session);
    await expect(f.migrator.query(
      "UPDATE attendance_private.employee_devices SET status='ACTIVE',approved_by=$2,approved_at=now() WHERE id=$1", [another.id, admin.session.userId]
    )).rejects.toMatchObject({ code: '23505' });
  });
  it('preserves the Version 2.0 replacement request shape, ownership and request identity on retries', async () => {
    const admin = await f.superAdmin(), outletId = await f.outlet(admin.session), employee = await f.employee(admin.session, outletId);
    const old = await f.device(employee.session);
    await f.call('post', '/admin/devices/' + old.id + '/approve', admin.session, { ...reason, revoke_previous: false }).expect(200);
    const pending = await f.device(employee.session), body = { pending_device_id: pending.id, ...reason };
    const first = await f.call('post', '/me/device-change-requests', employee.session, body).expect(201);
    const retry = await f.call('post', '/me/device-change-requests', employee.session, body).expect(201);
    expect(retry.body.data).toEqual(first.body.data);
    const other = await f.employee(admin.session, outletId);
    await f.call('post', '/me/device-change-requests', other.session, body).expect(404);
    await f.db.withClient(async client => {
      await expect(client.query('UPDATE attendance_private.employee_devices SET key_fingerprint=$2 WHERE id=$1', [pending.id, '0'.repeat(64)])).rejects.toMatchObject({ code: '42501' });
    });
  });
  it('serializes replacement approval across API pools and refuses disabled membership approval', async () => {
    const admin = await f.superAdmin(), outletId = await f.outlet(admin.session), employee = await f.employee(admin.session, outletId), pending = await f.device(employee.session);
    await f.migrator.query('UPDATE attendance_private.outlet_memberships SET enabled=false WHERE user_id=$1', [employee.id]);
    await f.call('post', '/admin/devices/' + pending.id + '/approve', admin.session, { ...reason, revoke_previous: false }).expect(409);
    await f.migrator.query('UPDATE attendance_private.outlet_memberships SET enabled=true WHERE user_id=$1', [employee.id]);
    const otherDb = new Database(f.config, f.logger), otherApp = createApp(f.config, otherDb, f.logger);
    try {
      const body = { ...reason, revoke_previous: false };
      const outcomes = await Promise.all([f.call('post', '/admin/devices/' + pending.id + '/approve', admin.session, body),
        request(otherApp).post('/api/v1/admin/devices/' + pending.id + '/approve').set('Authorization', 'Bearer ' + admin.session.access)
          .set('Origin', TEST_ORIGIN).set('X-CSRF-Token', admin.session.csrf).send(body)]);
      expect(outcomes.map(row => row.status).sort()).toEqual([200,409]);
      const full = await f.loginNative(employee.login, pending.id);
      await f.migrator.query("UPDATE attendance_private.employee_devices SET status='REVOKED',revoked_at=now() WHERE id=$1", [pending.id]);
      await f.call('get', '/me', full).expect(403);
    } finally { await otherDb.close(); }
  });
});
describe('current account, membership and role authority', () => {
  it('restricts outlet admins to their own employees/devices/audits and employees to their own identity', async () => {
    const superAdmin = await f.superAdmin(), outletA = await f.outlet(superAdmin.session), outletB = await f.outlet(superAdmin.session);
    const admin = await f.outletAdmin(superAdmin.session, outletA);
    const own = await f.employee(admin.session, outletA), other = await f.employee(superAdmin.session, outletB);
    expect((await f.call('get', '/admin/outlets', admin.session).expect(200)).body.data.items.map((item: { id: string }) => item.id)).toEqual([outletA]);
    await f.call('get', '/admin/outlets/' + outletA + '/employees?search=parameter', admin.session).expect(200);
    await f.call('get', '/admin/outlets/' + outletB + '/employees', admin.session).expect(404);
    await f.call('get', '/admin/employees/' + other.id, admin.session).expect(404);
    await f.call('patch', '/admin/employees/' + other.id, admin.session, { active: false, ...reason }).expect(404);
    await f.call('post', '/admin/employees', admin.session, { id: randomUUID(), name: 'Wrong outlet', login: 'wrong.outlet', outlet_id: outletB }).expect(404);
    await f.call('post', '/super/admins', admin.session, {}).expect(403);
    await f.call('get', '/me/devices?employee_id=' + other.id, own.session).expect(400);
    await f.call('get', '/admin/employees/' + other.id, own.session).expect(403);
    await f.call('get', '/admin/audit?outlet_id=' + outletB, admin.session).expect(404);
    expect((await f.call('get', '/me/memberships', own.session).expect(200)).body.data.items.every((item: { user_id: string }) => item.user_id === own.id)).toBe(true);
    const sessions = await f.call('get', '/me/sessions', other.session).expect(200);
    await f.call('post', '/me/sessions/' + sessions.body.data.items[0].id + '/revoke', own.session, reason).expect(404);
    await f.call('post', '/me/sessions/' + sessions.body.data.items[0].id + '/revoke', other.session, reason).expect(200);
    await f.call('get', '/me', other.session).expect(401);
  });
  it('ignores JWT role/outlet claims and verifies live memberships and account status', async () => {
    const admin = await f.superAdmin(), outletId = await f.outlet(admin.session), employee = await f.employee(admin.session, outletId);
    const claims = decodeJwt(employee.session.access);
    const forgedClaims = await new SignJWT({ sid: claims.sid, role: 'SUPER_ADMIN', outlet_id: randomUUID() })
      .setSubject(employee.id).setIssuer(f.config.auth!.issuer).setAudience(NATIVE_AUDIENCE).setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setIssuedAt().setExpirationTime('15m').sign(f.config.auth!.signingKey);
    await f.call('get', '/super/admins', { ...employee.session, access: forgedClaims }).expect(403);
    await f.migrator.query('UPDATE attendance_private.outlet_memberships SET enabled=false WHERE user_id=$1', [employee.id]);
    await f.call('get', '/me', employee.session).expect(403);
    await f.call('post', '/auth/login', undefined, { login: employee.login, password: TEST_PASSWORD, channel: 'NATIVE' }).expect(401);
    await f.migrator.query('UPDATE attendance_private.outlet_memberships SET enabled=true WHERE user_id=$1', [employee.id]);
    await f.call('patch', '/admin/employees/' + employee.id, admin.session, { active: false, ...reason }).expect(200);
    const disabled = await f.call('post', '/auth/login', undefined, { login: employee.login, password: TEST_PASSWORD, channel: 'NATIVE' }).expect(401);
    const unknown = await f.call('post', '/auth/login', undefined, { login: 'missing.employee', password: TEST_PASSWORD, channel: 'NATIVE' }).expect(401);
    expect(disabled.body.error).toEqual(unknown.body.error);
    await f.call('get', '/me', employee.session).expect(401);
  });
  it('initializes OUT/version 0, guards open sessions and transfers membership without preserving stale sessions', async () => {
    const admin = await f.superAdmin(), outletA = await f.outlet(admin.session), outletB = await f.outlet(admin.session);
    const employee = await f.employee(admin.session, outletA);
    const initial = (await f.migrator.query('SELECT state,version,projection_version,open_session_id FROM attendance_private.attendance_state WHERE employee_id=$1', [employee.id])).rows[0];
    expect(initial).toEqual({ state: 'OUT', version: '0', projection_version: '0', open_session_id: null });
    // P03's session FK requires a real projection instead of P02's orphan UUID.
    // Synthetic lifecycle fixture only; signed-route acceptance is tested in P03.
    const device = await f.device(employee.session);
    const fixtureTransition = (intent: 'IN' | 'OUT', expected: number) => f.db.transaction(async client => {
      await attendanceGate(client);
      const membership = await employeeMembership(client, employee.id, outletA);
      const state = await lockState(client, employee.id);
      return transition(client, state, { employeeId: employee.id, outletId: outletA, membershipId: membership.id,
        intent, expected, source: 'APP', appDeviceId: device.id, capturedAt: null, requestHash: '0'.repeat(64), requestId: randomUUID(), now: await serverNow(client) });
    });
    await fixtureTransition('IN', 0);
    await f.call('patch', '/admin/employees/' + employee.id, admin.session, { active: false, ...reason }).expect(409);
    await f.call('patch', '/super/outlets/' + outletA, admin.session, { active: false, policy_version: 0, ...reason }).expect(409);
    await f.call('post', '/super/employees/' + employee.id + '/transfer', admin.session, { outlet_id: outletB, effective_at: new Date().toISOString(), ...reason }).expect(409);
    await fixtureTransition('OUT', 1);
    await f.call('post', '/super/employees/' + employee.id + '/transfer', admin.session, { outlet_id: outletB, effective_at: new Date().toISOString(), ...reason }).expect(200);
    await f.call('get', '/me', employee.session).expect(401);
    const moved = await f.loginNative(employee.login);
    expect((await f.call('get', '/me', moved).expect(200)).body.data.outlet_id).toBe(outletB);
    const memberships = (await f.migrator.query('SELECT enabled,valid_until FROM attendance_private.outlet_memberships WHERE user_id=$1', [employee.id])).rows;
    expect(memberships.filter(row => row.enabled && !row.valid_until)).toHaveLength(1);
  });
  it('preserves the last verified super admin and revokes sessions on outlet-admin reassignment', async () => {
    const admin = await f.superAdmin(), outletA = await f.outlet(admin.session), outletB = await f.outlet(admin.session);
    await f.call('patch', '/super/admins/' + admin.session.userId, admin.session, { active: false, ...reason }).expect(409);
    await f.call('patch', '/super/admins/' + admin.session.userId, admin.session, { role: 'OUTLET_ADMIN', outlet_id: outletA, ...reason }).expect(409);
    await f.call('post', '/auth/mfa/remove', admin.session, { password: TEST_PASSWORD, recovery_code: admin.codes[0], ...reason }).expect(409);
    const outletAdmin = await f.outletAdmin(admin.session, outletA);
    await f.call('patch', '/super/admins/' + outletAdmin.id, admin.session, { outlet_id: outletB, ...reason }).expect(200);
    await f.call('get', '/admin/outlets', outletAdmin.session).expect(401);
    const moved = await f.loginBrowser(outletAdmin.login, { recovery_code: outletAdmin.codes[0]! });
    expect((await f.call('get', '/admin/outlets', moved).expect(200)).body.data.items[0].id).toBe(outletB);
    await f.call('post', '/auth/mfa/remove', moved, { password: TEST_PASSWORD, recovery_code: outletAdmin.codes[1], ...reason }).expect(200);
    await f.call('get', '/me', moved).expect(401);
    const unenrolled = await f.loginBrowser(outletAdmin.login);
    await f.call('get', '/admin/outlets', unenrolled).expect(403);
  });
  it('enforces disabled outlets, optimistic configuration versions and immutable historical timezone', async () => {
    const admin = await f.superAdmin(), outletId = await f.outlet(admin.session), outletAdmin = await f.outletAdmin(admin.session, outletId);
    await f.call('patch', '/super/outlets/' + outletId, admin.session, { name: 'Updated synthetic outlet', policy_version: 0, ...reason }).expect(200);
    await f.call('patch', '/super/outlets/' + outletId, admin.session, { name: 'Stale edit', policy_version: 0, ...reason }).expect(409);
    await f.migrator.query('UPDATE attendance_private.outlets SET first_accepted_at=now() WHERE id=$1', [outletId]);
    await f.call('patch', '/super/outlets/' + outletId, admin.session, { timezone: 'UTC', policy_version: 1, ...reason }).expect(409);
    await expect(f.migrator.query("UPDATE attendance_private.outlets SET timezone='UTC' WHERE id=$1", [outletId])).rejects.toMatchObject({ code: '23514' });
    await f.call('patch', '/super/outlets/' + outletId, admin.session, { active: false, policy_version: 1, ...reason }).expect(200);
    await f.call('get', '/admin/outlets', outletAdmin.session).expect(401);
    await f.call('post', '/auth/login', undefined, { login: outletAdmin.login, password: TEST_PASSWORD, channel: 'BROWSER', recovery_code: outletAdmin.codes[0] }).set('Origin', TEST_ORIGIN).expect(401);
  });
});
