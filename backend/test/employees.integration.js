import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { resolveAttendanceSchedule } from '../src/attendance-schedule.js';
import { tokenHash } from '../src/session.js';
import { a3Fixture } from './a3-fixture.js';
import { managementFixture, utcDay } from './management-fixture.js';

async function employeeFixture(t) {
  const fixture = await managementFixture(t);
  const { request, organization, session, outletFields } = fixture;
  const org = await organization();
  const foreign = await organization();

  async function site(owner, name) {
    const { data: outlet } = await request('/outlets', owner, 'POST', { ...outletFields, name });
    const { data: shift } = await request('/shifts', owner, 'POST', {
      outletId: outlet.id, name: 'Day', startTime: '08:00', endTime: '17:00',
    });
    return { outletId: outlet.id, shiftId: shift.id };
  }
  const local = await site(org.owner, 'Local');
  const nearby = await site(org.owner, 'Nearby');
  const remote = await site(foreign.owner, 'Remote');
  const admin = await session(org.id, 'OUTLET_ADMIN', local.outletId, 'admin');
  return { ...fixture, org, foreign, local, nearby, remote, admin };
}

test('manual employee creation generates scoped credentials and prevents concurrent duplicate requests', async (t) => {
  const { request, pool, org, foreign, local, nearby, remote, admin } = await employeeFixture(t);
  const body = { ...local, fullName: '  Álex Patel  ', requestId: randomUUID() };
  assert.equal((await request('/employees', org.owner, 'POST', { ...body, jobRole: 'manager' })).status, 400);
  assert.equal((await request('/employees', org.owner, 'POST', { ...body, fullName: '123' })).status, 400);
  assert.equal((await request('/employees', admin, 'POST', { ...body, ...nearby })).status, 404);
  assert.equal((await request('/employees', org.owner, 'POST', { ...body, shiftId: nearby.shiftId })).status, 404);
  assert.equal((await request('/employees', org.owner, 'POST', { ...body, ...remote })).status, 404);
  const pair = await Promise.all([1, 2].map(() => request('/employees', admin, 'POST', body)));
  assert.deepEqual(pair.map((result) => result.status).sort(), [201, 409]);
  const created = pair.find((result) => result.status === 201);
  const { employee, temporaryPassword } = created.data;
  assert.equal(created.headers.get('cache-control'), 'no-store');
  assert.equal(employee.employeeCode, 'EMP001');
  assert.equal(employee.fullName, 'Álex Patel');
  assert.equal(employee.username, 'alexpatel');
  assert.equal(employee.shiftId, local.shiftId);
  assert.equal(employee.deviceStatus, 'PENDING');
  assert.match(temporaryPassword, /^[A-Za-z0-9_-]{24}$/);
  assert.equal(pair.find((result) => result.status === 409).data, undefined);
  assert.equal((await request('/employees', admin, 'POST', { ...body, fullName: 'Another Name' })).error.code, 'REQUEST_ID_CONFLICT');
  const manual = { fullName: body.fullName, shiftId: local.shiftId };
  const duplicates = await Promise.all([1, 2].map(() => request('/employees', admin, 'POST', {
    ...manual, requestId: randomUUID(),
  })));
  assert.deepEqual(duplicates.map((result) => result.status), [201, 201]);
  assert.deepEqual(duplicates.map((result) => result.data.employee.username).sort(), ['alexpatel2', 'alexpatel3']);
  assert.deepEqual(duplicates.map((result) => result.data.employee.employeeCode).sort(), ['EMP002', 'EMP003']);
  const nonAscii = await request('/employees', admin, 'POST', { ...manual, fullName: '李', requestId: randomUUID() });
  assert.equal(nonAscii.data.employee.username, 'emp004');
  const otherOrg = await request('/employees', foreign.owner, 'POST', { ...body, ...remote });
  assert.equal(otherOrg.data.employee.username, employee.username);
  assert.equal(otherOrg.data.employee.employeeCode, employee.employeeCode);
  const list = await request('/employees?active=true&search=patel&pageSize=1', admin);
  assert.equal(list.data.total, 3);
  assert.equal(list.data.items.length, 1);
  assert.equal(list.data.items[0].temporaryPassword, undefined);
  assert.equal((await request('/employees?outletId=' + nearby.outletId, admin)).status, 404);
  const stored = await pool.query(
    'SELECT password_hash, must_change_password FROM markora.users WHERE organization_id = $1 AND username = $2',
    [org.id, employee.username],
  );
  assert.match(stored.rows[0].password_hash, /^scrypt-v1:/);
  assert.equal(stored.rows[0].must_change_password, true);
  const receipts = await pool.query('SELECT outcome FROM markora.request_receipts WHERE organization_id = $1', [org.id]);
  assert.ok(receipts.rows.every(({ outcome }) => Object.keys(outcome).join() === 'employeeId'));
});

test('employee edits and account controls preserve identity and dated assignments while revoking sessions', async (t) => {
  const { request, pool, org, foreign, local, nearby, admin, session } = await employeeFixture(t);
  const creation = await request('/employees', org.owner, 'POST', {
    ...local, fullName: 'Test Employee', requestId: randomUUID(),
  });
  assert.equal(creation.status, 201);
  const { employee, temporaryPassword } = creation.data;
  const path = '/employees/' + employee.id;
  const otherAdmin = await session(org.id, 'OUTLET_ADMIN', nearby.outletId);
  assert.equal((await request(path, foreign.owner, 'PATCH', { fullName: 'Blocked' })).status, 404);
  assert.equal((await request(path + '/deactivate', otherAdmin, 'POST', { reason: 'Blocked' })).status, 404);
  assert.equal((await request(path + '/reset-password', otherAdmin, 'POST')).status, 404);
  assert.equal((await request(path + '/reactivate', foreign.owner, 'POST')).status, 404);
  assert.equal((await request(path, admin, 'PATCH', { shiftId: nearby.shiftId })).status, 404);
  assert.equal((await request(path, admin, 'PATCH', { endTimeOverride: '08:00' })).status, 400);
  assert.equal((await request(path, admin, 'PATCH', { startTimeOverride: '09:00', effectiveFrom: utcDay(-1) })).status, 400);
  const future = await request(path, admin, 'PATCH', {
    fullName: 'Updated Name', startTimeOverride: '09:00', endTimeOverride: '18:00', effectiveFrom: utcDay(2),
  });
  assert.equal(future.status, 200);
  assert.equal(future.data.startTimeOverride, '09:00');
  assert.equal(future.data.username, employee.username);
  assert.equal(future.data.employeeCode, employee.employeeCode);
  assert.equal((await request('/employees?shiftId=' + local.shiftId, admin)).data.items[0].startTimeOverride, null);

  function login(password) {
    return request('/auth/login', null, 'POST', { organizationCode: org.code, username: employee.username, password, client: 'mobile' });
  }
  const signedIn = await login(temporaryPassword);
  assert.equal(signedIn.status, 200);
  assert.equal(signedIn.data.mustChangePassword, true);
  assert.equal((await request('/employees', signedIn.data.accessToken)).error.code, 'PASSWORD_CHANGE_REQUIRED');
  const newPassword = 'Permanent-' + randomUUID();
  assert.equal((await request('/auth/change-password', signedIn.data.accessToken, 'POST', {
    currentPassword: temporaryPassword, newPassword,
  })).status, 200);
  const permanent = await login(newPassword);
  assert.equal(permanent.status, 200);
  assert.equal((await request('/employees', permanent.data.accessToken)).status, 403);
  assert.equal((await request(path + '/deactivate', admin, 'POST', {})).status, 400);
  assert.equal((await request(path + '/deactivate', admin, 'POST', { reason: 'Left the outlet' })).data.active, false);
  assert.equal((await request('/auth/me', permanent.data.accessToken)).status, 401);
  assert.equal((await login(newPassword)).status, 403);
  assert.equal((await request('/employees?active=false', admin)).data.total, 1);
  const periods = await pool.query(
    'SELECT active_from::text, active_to::text FROM markora.employee_active_periods WHERE employee_id = $1', [employee.id],
  );
  assert.deepEqual(periods.rows, [{ active_from: utcDay(), active_to: utcDay(1) }]);
  const history = await pool.query(
    'SELECT effective_to::text, start_time_override FROM markora.shift_assignments WHERE employee_id = $1 ORDER BY effective_from',
    [employee.id],
  );
  assert.deepEqual(history.rows, [
    { effective_to: utcDay(2), start_time_override: null }, { effective_to: null, start_time_override: '09:00:00' },
  ]);
  assert.equal((await request(path + '/reactivate', admin, 'POST')).data.active, true);
  assert.equal((await request('/auth/me', permanent.data.accessToken)).status, 401);
  const restored = await login(newPassword);
  const reset = await request(path + '/reset-password', admin, 'POST');
  assert.equal(reset.status, 200);
  assert.equal(reset.headers.get('cache-control'), 'no-store');
  assert.equal((await request('/auth/me', restored.data.accessToken)).status, 401);
  assert.equal((await login(newPassword)).status, 401);
  assert.equal((await login(reset.data.temporaryPassword)).data.mustChangePassword, true);
});

test('employee deletion is scoped and preserves reports and audit while revoking sessions and devices', async (t) => {
  const today = utcDay();
  const f = await a3Fixture(t, { now: () => new Date(utcDay(3) + 'T20:00:00Z') });
  const { pool, request } = f;
  const org = await f.organization();
  const foreign = await f.organization();
  const outlet = await f.outlet(org);
  const admin = await f.session(org.id, 'OUTLET_ADMIN', outlet.id);
  const shift = await request('/shifts', org.owner, 'POST', {
    outletId: outlet.id, name: 'Day', startTime: '08:00', endTime: '17:00',
  });
  const { data: { employee, temporaryPassword } } = await request('/employees', org.owner, 'POST', {
    outletId: outlet.id, shiftId: shift.data.id, fullName: 'Employee To Delete', requestId: randomUUID(),
  });
  const path = '/employees/' + employee.id;
  const password = 'Permanent-' + randomUUID();
  function login(value) {
    return request('/auth/login', null, 'POST', {
      organizationCode: org.code, username: employee.username, password: value, client: 'mobile',
    });
  }
  const first = await login(temporaryPassword);
  assert.equal((await request('/auth/change-password', first.data.accessToken, 'POST', {
    currentPassword: temporaryPassword, newPassword: password,
  })).status, 200);
  const { data: { accessToken: token } } = await login(password);
  const { data: approved } = await f.enroll({ token });
  assert.equal((await request('/devices/' + approved.deviceId + '/approve', admin, 'POST')).data.status, 'APPROVED');
  const { data: pending } = await f.enroll({ token });
  assert.equal(pending.status, 'PENDING');

  const corrected = await request('/attendance/' + employee.id + '/' + today, admin, 'PATCH', {
    status: 'PRESENT', reason: 'Verified attendance', requestId: randomUUID(),
  });
  assert.equal(corrected.status, 200);
  const reports = '/reports/monthly?employeeId=' + employee.id + '&month=' + today.slice(0, 7);
  const historical = await request(reports + '&throughDate=' + today, admin);
  assert.equal(historical.data.items[0].fullDays, 1);
  assert.equal((await request(path, foreign.owner, 'DELETE')).status, 404);
  assert.equal((await request(path, admin, 'DELETE')).status, 403);
  assert.equal((await request(path, token, 'DELETE')).status, 403);
  const pair = await Promise.all([1, 2].map(() => request(path, org.owner, 'DELETE')));
  assert.deepEqual(pair.map(({ status }) => status).sort(), [200, 404]);
  assert.deepEqual(pair.find(({ status }) => status === 200).data, { ok: true });
  assert.equal((await request('/auth/me', token)).error.code, 'UNAUTHENTICATED');
  assert.equal((await login(password)).error.code, 'INVALID_CREDENTIALS');
  for (const filter of ['', '?active=true', '?active=false']) {
    assert.equal((await request('/employees' + filter, org.owner)).data.total, 0);
  }
  for (const action of ['reactivate', 'reset-password']) {
    assert.equal((await request(path + '/' + action, admin, 'POST')).error.code, 'NOT_FOUND');
  }
  assert.equal((await request(path, org.owner, 'PATCH', { fullName: 'Other Name' })).status, 404);
  assert.equal((await request('/devices', admin)).data.total, 0);
  assert.equal((await request('/devices/' + pending.deviceId + '/approve', admin, 'POST')).status, 404);
  const { rows: devices } = await pool.query(`
    SELECT status, revoked_at, revoke_reason FROM markora.employee_devices WHERE employee_id = $1
  `, [employee.id]);
  assert.equal(devices.length, 2);
  assert.ok(devices.every((d) => d.status === 'REVOKED' && d.revoked_at && d.revoke_reason === 'Employee account deleted'));
  const { rows: [session] } = await pool.query('SELECT revoked_at FROM markora.sessions WHERE token_hash = $1',
    [tokenHash(token)]);
  assert.ok(session.revoked_at);
  assert.equal(await resolveAttendanceSchedule(pool, {
    organizationId: org.id, outletId: outlet.id, employeeId: employee.id, workDate: utcDay(1),
  }), null);
  const audit = await request('/attendance/audit?employeeId=' + employee.id, admin);
  assert.equal(audit.data.total, 1);
  assert.deepEqual((await request(reports, admin)).data, historical.data);
});
