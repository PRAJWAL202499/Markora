import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { managementFixture, webOrigin } from './management-fixture.js';
import { randomToken, tokenHash } from '../src/session.js';

async function outletAdminFixture(t) {
  const fixture = await managementFixture(t);
  const { organization, request, outletFields } = fixture;
  const org = await organization();
  const foreign = await organization();
  async function outlet(owner, name) {
    const result = await request('/outlets', owner, 'POST', { ...outletFields, name });
    assert.equal(result.status, 201);
    return result.data.id;
  }
  return {
    ...fixture, org, foreign,
    local: await outlet(org.owner, 'Local'),
    nearby: await outlet(org.owner, 'Nearby'),
    remote: await outlet(foreign.owner, 'Remote'),
  };
}

test('outlet-admin list and creation validate input, scope and tenant-wide username uniqueness', async (t) => {
  const { request, pool, org, foreign, local, nearby, remote, session } = await outletAdminFixture(t);
  const collection = '/outlet-admins';
  const body = { fullName: '  Ásha Patel  ', username: '  Asha.P  ', outletId: local };
  const create = (change) => request(collection, org.owner, 'POST', { ...body, ...change });
  for (const fullName of [undefined, '  ', '123', 'A\u0000B', 'A'.repeat(151)]) {
    assert.equal((await create({ fullName })).status, 400);
  }
  assert.equal((await create({ username: 'invalid name' })).status, 400);
  assert.equal((await create({ outletId: 'invalid' })).status, 400);
  assert.equal((await create({ outletId: undefined })).status, 400);
  assert.equal((await create({ outletId: randomUUID() })).status, 404);
  assert.equal((await create({ outletId: remote })).status, 404);
  assert.equal((await create({ organizationId: foreign.id })).status, 400);

  const employee = await session(org.id, 'EMPLOYEE', local, 'employee');
  const legacy = await session(org.id, 'OUTLET_ADMIN', nearby, 'legacy');
  for (const token of [legacy, employee]) {
    assert.equal((await request(collection, token)).status, 403);
    assert.equal((await request(collection, token, 'POST', body)).status, 403);
  }
  assert.equal((await request(collection)).status, 401);
  assert.equal((await create({ username: 'OwNeR' })).status, 409);
  assert.equal((await create({ username: 'EmPlOyEe' })).status, 409);

  const pair = await Promise.all([create({}), create({ username: 'asha.P', outletId: nearby })]);
  assert.deepEqual(pair.map(({ status }) => status).sort(), [201, 409]);
  const success = pair.find(({ status }) => status === 201);
  const { admin, temporaryPassword } = success.data;
  assert.equal(success.headers.get('cache-control'), 'no-store');
  assert.match(temporaryPassword, /^[A-Za-z0-9_-]{24}$/);
  assert.equal(pair.find(({ status }) => status === 409).data, undefined);
  const assigned = pair[0].status === 201 ? local : nearby;
  assert.deepEqual(admin, {
    id: admin.id, fullName: 'Ásha Patel', username: 'asha.p', outletId: assigned,
    active: true, mustChangePassword: true,
  });
  const { rows } = await pool.query(`SELECT full_name, password_hash FROM markora.users
    WHERE organization_id = $1 AND username = $2`, [org.id, admin.username]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].full_name, admin.fullName);
  assert.match(rows[0].password_hash, /^scrypt-v1:/);

  const foreignCreation = await request(collection, foreign.owner, 'POST', { ...body, outletId: remote });
  assert.equal(foreignCreation.status, 201);
  assert.equal((await request(collection, foreign.owner)).data.total, 1);
  assert.deepEqual((await request(collection + '?pageSize=1', org.owner)).data,
    { items: [admin], page: 1, pageSize: 1, total: 2 });
  const second = (await request(collection + '?page=2&pageSize=1', org.owner)).data;
  const legacyId = (await request('/auth/me', legacy)).data.id;
  assert.deepEqual(second, {
    items: [{ id: legacyId, fullName: null, username: 'legacy', outletId: nearby, active: true, mustChangePassword: false }],
    page: 2, pageSize: 1, total: 2,
  });
  assert.deepEqual((await request(collection + '?page=3&pageSize=1', org.owner)).data,
    { items: [], page: 3, pageSize: 1, total: 2 });
  assert.deepEqual((await request(collection + '?outletId=' + local, org.owner)).data,
    { items: assigned === local ? [admin] : [], page: 1, pageSize: 25, total: assigned === local ? 1 : 0 });
  assert.equal((await request(collection + '?pageSize=101', org.owner)).status, 400);
  assert.equal((await request(collection + '?outletId=invalid', org.owner)).status, 400);
  assert.equal((await request(collection + '?outletId=' + remote, org.owner)).status, 404);
});

test('outlet admins sign in independently on web and must change initial and reset passwords', async (t) => {
  const { request, org, foreign, local, nearby, remote } = await outletAdminFixture(t);
  const creation = await request('/outlet-admins', org.owner, 'POST', {
    fullName: 'Web Admin', username: 'web.admin', outletId: local,
  });
  assert.equal(creation.status, 201);
  const { admin, temporaryPassword } = creation.data;
  const path = '/outlet-admins/' + admin.id;
  function login(password, organizationCode = org.code.toUpperCase()) {
    return request('/auth/login', null, 'POST', {
      organizationCode, username: ' WEB.ADMIN ', password, client: 'web',
    }, { Origin: webOrigin });
  }
  const cookie = (result) => result.headers.get('set-cookie').split(';')[0];
  const web = (session, url, method, body) => request(url, null, method, body, { Origin: webOrigin, Cookie: session });
  async function changePassword(session, currentPassword) {
    const newPassword = 'Local test password ' + randomUUID();
    const changed = await web(session, '/auth/change-password', 'POST', { currentPassword, newPassword });
    assert.equal(changed.status, 200);
    assert.equal((await web(session, '/auth/me')).status, 401);
    assert.equal((await login(currentPassword)).status, 401);
    const signedIn = await login(newPassword);
    assert.equal(signedIn.status, 200);
    assert.equal(signedIn.data.mustChangePassword, false);
    return { newPassword, session: cookie(signedIn) };
  }

  assert.equal((await login(temporaryPassword, foreign.code)).status, 401);
  const first = await login(temporaryPassword);
  assert.equal(first.status, 200);
  assert.equal(first.data.mustChangePassword, true);
  assert.deepEqual(first.data.user, {
    id: admin.id, organizationCode: org.code, role: 'OUTLET_ADMIN', outletId: local,
    username: admin.username, mustChangePassword: true,
  });
  assert.equal(first.data.accessToken, undefined);
  assert.match(first.headers.get('set-cookie'), /^__Host-markora_session=w_.*;.*HttpOnly; Secure/);
  assert.equal((await web(cookie(first), '/outlets')).error.code, 'PASSWORD_CHANGE_REQUIRED');
  const permanent = await changePassword(cookie(first), temporaryPassword);
  assert.deepEqual((await web(permanent.session, '/outlets')).data.items.map(({ id }) => id), [local]);
  assert.equal((await web(permanent.session, '/outlets/' + local + '/holidays')).status, 200);
  for (const other of [nearby, remote]) {
    assert.equal((await web(permanent.session, '/outlets/' + other + '/holidays')).status, 404);
  }
  assert.equal((await web(permanent.session, '/outlet-admins')).status, 403);

  const secondSession = cookie(await login(permanent.newPassword));
  const disabled = await request(path, org.owner, 'PATCH', { active: false });
  assert.deepEqual(disabled.data, { ...admin, active: false, mustChangePassword: false });
  for (const session of [permanent.session, secondSession]) {
    assert.equal((await web(session, '/auth/me')).status, 401);
  }
  assert.equal((await login(permanent.newPassword)).error.code, 'ACCOUNT_DISABLED');
  const enabled = await request(path, org.owner, 'PATCH', { active: true });
  assert.deepEqual(enabled.data, { ...admin, mustChangePassword: false });
  assert.equal((await web(secondSession, '/auth/me')).status, 401);

  const beforeReset = cookie(await login(permanent.newPassword));
  const reset = await request(path + '/reset-password', org.owner, 'POST');
  assert.equal(reset.status, 200);
  assert.equal(reset.headers.get('cache-control'), 'no-store');
  assert.deepEqual(Object.keys(reset.data), ['temporaryPassword']);
  assert.match(reset.data.temporaryPassword, /^[A-Za-z0-9_-]{24}$/);
  assert.notEqual(reset.data.temporaryPassword, temporaryPassword);
  assert.equal((await web(beforeReset, '/auth/me')).status, 401);
  assert.equal((await login(permanent.newPassword)).status, 401);
  const afterReset = await login(reset.data.temporaryPassword);
  assert.equal(afterReset.status, 200);
  assert.equal(afterReset.data.mustChangePassword, true);
  assert.equal((await web(cookie(afterReset), '/outlets')).error.code, 'PASSWORD_CHANGE_REQUIRED');
  await changePassword(cookie(afterReset), reset.data.temporaryPassword);
});

test('outlet-admin status and reset routes protect other roles and organizations', async (t) => {
  const { request, pool, org, foreign, local, remote, session } = await outletAdminFixture(t);
  const adminToken = await session(org.id, 'OUTLET_ADMIN', local, 'admin');
  const employeeToken = await session(org.id, 'EMPLOYEE', local, 'employee');
  await session(foreign.id, 'OUTLET_ADMIN', remote, 'admin');
  const accountRows = async () => (await pool.query(`SELECT id, username, organization_id, active, password_hash,
    must_change_password FROM markora.users WHERE organization_id IN ($1, $2) ORDER BY id`, [org.id, foreign.id])).rows;
  const initial = await accountRows();
  const localAdmin = initial.find((row) => row.organization_id === org.id && row.username === 'admin');
  const employee = initial.find((row) => row.username === 'employee');
  const { rows: [employeeRecord] } = await pool.query(`INSERT INTO markora.employees
    (organization_id, outlet_id, user_id, employee_code, full_name)
    VALUES ($1, $2, $3, 'EMP001', 'Fixture Employee') RETURNING *`, [org.id, local, employee.id]);
  const { rows: [attendance] } = await pool.query(`INSERT INTO markora.attendance
    (organization_id, outlet_id, employee_id, work_date, status, credit,
      scheduled_start, scheduled_end, cutoff_at, applied_schedule_snapshot)
    VALUES ($1, $2, $3, '2026-10-01', 'ABSENT', 0,
      '2026-10-01 08:00+00', '2026-10-01 17:00+00', '2026-10-01 09:00+00', '{}') RETURNING *`,
  [org.id, local, employeeRecord.id]);
  const localPath = '/outlet-admins/' + localAdmin.id;
  for (const token of [adminToken, employeeToken, undefined]) {
    const expected = token ? 403 : 401;
    assert.equal((await request(localPath, token, 'PATCH', { active: false })).status, expected);
    assert.equal((await request(localPath + '/reset-password', token, 'POST')).status, expected);
    assert.equal((await request(localPath, token, 'DELETE')).status, expected);
  }
  for (const { id } of [...initial.filter((row) => row.id !== localAdmin.id), employeeRecord]) {
    const path = '/outlet-admins/' + id;
    assert.equal((await request(path, org.owner, 'PATCH', { active: false })).status, 404);
    assert.equal((await request(path + '/reset-password', org.owner, 'POST')).status, 404);
    assert.equal((await request(path, org.owner, 'DELETE')).status, 404);
  }
  assert.equal((await request(localPath, foreign.owner, 'PATCH', { active: false })).status, 404);
  assert.equal((await request(localPath + '/reset-password', foreign.owner, 'POST')).status, 404);
  assert.equal((await request(localPath, foreign.owner, 'DELETE')).status, 404);
  assert.equal((await request(localPath, org.owner, 'PATCH', { active: 'false' })).status, 400);
  assert.equal((await request(localPath, org.owner, 'PATCH', { active: false, outletId: remote })).status, 400);
  assert.equal((await request(localPath + '/reset-password', org.owner, 'POST', { password: 'manual' })).status, 400);
  assert.deepEqual(await accountRows(), initial);
  assert.equal((await request(localPath, org.owner, 'PATCH', { active: false })).status, 200);
  assert.deepEqual(await accountRows(), initial.map((row) => row.id === localAdmin.id ? { ...row, active: false } : row));
  assert.equal((await request('/auth/me', adminToken)).status, 401);
  assert.equal((await request('/auth/me', employeeToken)).status, 200);
  assert.equal((await request('/outlets?search=Local', org.owner)).data.items[0].id, local);
  assert.deepEqual((await pool.query('SELECT * FROM markora.employees WHERE id = $1', [employeeRecord.id])).rows,
    [employeeRecord]);
  assert.deepEqual((await pool.query('SELECT * FROM markora.attendance WHERE id = $1', [attendance.id])).rows,
    [attendance]);

  const { rows: [audit] } = await pool.query(`INSERT INTO markora.attendance_audit_logs
    (organization_id, outlet_id, employee_id, attendance_id, work_date, actor_user_id, before_json, after_json, reason)
    VALUES ($1, $2, $3, $4, '2026-10-01', $5, '{"status":"PRESENT"}', '{"status":"ABSENT"}', 'Fixture correction')
    RETURNING *`, [org.id, local, employeeRecord.id, attendance.id, localAdmin.id]);
  // A session on an inactive account must still be marked revoked when the account is deleted.
  const lingering = tokenHash('m_' + randomToken());
  await pool.query(`INSERT INTO markora.sessions (organization_id, user_id, token_hash, expires_at)
    VALUES ($1, $2, $3, now() + interval '1 hour')`, [org.id, localAdmin.id, lingering]);
  assert.deepEqual((await request(localPath, org.owner, 'DELETE')).data, { ok: true });
  assert.equal((await pool.query(`SELECT revoked_at IS NOT NULL AS revoked FROM markora.sessions
    WHERE token_hash = $1`, [lingering])).rows[0].revoked, true);
  for (const [table, row] of [['attendance_audit_logs', audit], ['employees', employeeRecord], ['attendance', attendance]]) {
    assert.deepEqual((await pool.query(`SELECT * FROM markora.${table} WHERE id = $1`, [row.id])).rows, [row]);
  }
});

test('soft deletion revokes all sessions and reserves the username without exposing or restoring the account', async (t) => {
  const { request, pool, org, foreign, local, remote } = await outletAdminFixture(t);
  const body = { fullName: 'Delete Test', username: 'delete.test', outletId: local };
  const created = await request('/outlet-admins', org.owner, 'POST', body);
  assert.equal(created.status, 201);
  const { admin, temporaryPassword } = created.data;
  const login = (client) => request('/auth/login', null, 'POST', {
    organizationCode: org.code, username: admin.username, password: temporaryPassword, client,
  }, { Origin: webOrigin });
  const [web, mobile] = await Promise.all([login('web'), login('mobile')]);
  assert.deepEqual([web.status, mobile.status], [200, 200]);
  const Cookie = web.headers.get('set-cookie').split(';')[0];
  const path = '/outlet-admins/' + admin.id;
  const remove = () => request(path, org.owner, 'DELETE');
  assert.equal((await request('/outlet-admins/bad-id', org.owner, 'DELETE')).status, 400);
  assert.equal((await request(path, org.owner, 'DELETE', { outletId: remote })).status, 400);
  const before = (await pool.query('SELECT * FROM markora.users WHERE id = $1', [admin.id])).rows[0];
  assert.equal(before.deleted_at, null);

  const results = await Promise.all([remove(), remove()]);
  assert.deepEqual(results.map(({ status }) => status).sort(), [200, 404]);
  assert.deepEqual(results.find(({ status }) => status === 200).data, { ok: true });
  assert.equal(results.find(({ status }) => status === 404).error.code, 'NOT_FOUND');
  const { rows: [deleted] } = await pool.query('SELECT * FROM markora.users WHERE id = $1', [admin.id]);
  assert.ok(deleted.deleted_at instanceof Date);
  assert.deepEqual(deleted, { ...before, active: false, deleted_at: deleted.deleted_at });
  const { rows: revoked } = await pool.query('SELECT revoked_at FROM markora.sessions WHERE user_id = $1', [admin.id]);
  assert.deepEqual(revoked, [{ revoked_at: deleted.deleted_at }, { revoked_at: deleted.deleted_at }]);
  assert.equal((await request('/auth/me', null, 'GET', undefined, { Cookie })).status, 401);
  assert.equal((await request('/auth/me', mobile.data.accessToken)).status, 401);
  for (const client of ['web', 'mobile']) {
    const failed = await login(client);
    assert.equal(failed.status, 401);
    assert.equal(failed.error.code, 'INVALID_CREDENTIALS');
    assert.equal(failed.headers.has('set-cookie'), false);
  }
  for (const query of ['', '?outletId=' + local]) {
    assert.deepEqual((await request('/outlet-admins' + query, org.owner)).data,
      { items: [], page: 1, pageSize: 25, total: 0 });
  }
  assert.equal((await request(path, org.owner, 'PATCH', { active: true })).error.code, 'NOT_FOUND');
  assert.equal((await request(path + '/reset-password', org.owner, 'POST')).error.code, 'NOT_FOUND');
  assert.equal((await request('/outlet-admins', org.owner, 'POST', { ...body, username: 'DELETE.TEST' })).status, 409);
  assert.equal((await request('/outlet-admins', foreign.owner, 'POST', { ...body, outletId: remote })).status, 201);
  assert.deepEqual((await pool.query('SELECT * FROM markora.users WHERE id = $1', [admin.id])).rows, [deleted]);
});
