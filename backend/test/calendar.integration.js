import assert from 'node:assert/strict';
import test from 'node:test';
import { managementFixture, utcDay, webOrigin } from './management-fixture.js';

test('outlets, calendars and shifts enforce roles, tenant scope, and outlet scope', async (t) => {
  const { request, organization, session, outletFields } = await managementFixture(t);
  const a = await organization();
  const b = await organization();
  assert.equal((await request('/outlets')).status, 401);
  const created = await request('/outlets', a.owner, 'POST', outletFields);
  assert.equal(created.status, 201);
  const own = created.data;
  assert.deepEqual(own, { id: own.id, ...outletFields });
  const otherOutlet = (await request('/outlets', a.owner, 'POST', { ...outletFields, name: 'West' })).data;
  const foreign = (await request('/outlets', b.owner, 'POST', outletFields)).data;
  const admin = await session(a.id, 'OUTLET_ADMIN', own.id);
  const employee = await session(a.id, 'EMPLOYEE', own.id);
  const pending = await session(a.id, 'OUTLET_ADMIN', own.id, 'pending', true);
  assert.equal((await request('/outlets', pending)).error.code, 'PASSWORD_CHANGE_REQUIRED');
  assert.equal((await request('/outlets', employee)).status, 403);
  assert.equal((await request('/outlets', admin, 'POST', outletFields)).status, 403);
  assert.equal((await request('/outlets/' + own.id, admin, 'PATCH', { name: 'Blocked' })).status, 403);
  assert.equal((await request('/outlets/' + foreign.id, a.owner, 'PATCH', { name: 'Blocked' })).status, 404);
  assert.deepEqual((await request('/outlets', admin)).data.items.map((item) => item.id), [own.id]);
  assert.equal((await request('/outlets?search=west&pageSize=1', a.owner)).data.total, 1);
  assert.equal((await request('/outlets?pageSize=101', a.owner)).status, 400);

  const ownCalendar = '/outlets/' + own.id + '/holidays';
  const otherCalendar = '/outlets/' + otherOutlet.id + '/holidays';
  const foreignCalendar = '/outlets/' + foreign.id + '/holidays';
  assert.equal((await request(otherCalendar, admin)).status, 404);
  assert.equal((await request(foreignCalendar, a.owner)).status, 404);
  const holiday = { workDate: utcDay(4), name: 'Holiday' };
  assert.equal((await request(ownCalendar, admin, 'POST', holiday)).status, 403);
  assert.equal((await request(ownCalendar, a.owner, 'POST', { ...holiday, workDate: '2030-02-31' })).status, 400);
  const posted = await request(ownCalendar, a.owner, 'POST', holiday);
  assert.equal(posted.status, 201);
  assert.equal((await request(ownCalendar, a.owner, 'POST', holiday)).status, 409);
  assert.deepEqual((await request(ownCalendar + '?from=' + utcDay(5), admin)).data, []);
  assert.deepEqual((await request(ownCalendar, admin)).data, [{ id: posted.data.id, ...holiday }]);
  assert.equal((await request(otherCalendar + '/' + posted.data.id, a.owner, 'DELETE')).status, 404);
  assert.equal((await request(ownCalendar + '/' + posted.data.id, admin, 'DELETE')).status, 403);
  assert.equal((await request(ownCalendar + '/' + posted.data.id, a.owner, 'DELETE')).status, 200);

  const newShift = { name: 'Overnight', startTime: '22:00', endTime: '06:00' };
  assert.equal((await request('/shifts', admin, 'POST', { ...newShift, outletId: otherOutlet.id })).status, 404);
  assert.equal((await request('/shifts', a.owner, 'POST', { ...newShift, outletId: foreign.id })).status, 404);
  assert.equal((await request('/shifts', employee, 'POST', newShift)).status, 403);
  const shift = await request('/shifts', admin, 'POST', newShift);
  assert.equal(shift.status, 201);
  assert.deepEqual(shift.data, { id: shift.data.id, outletId: own.id, ...newShift });
  assert.equal((await request('/shifts?outletId=' + otherOutlet.id, admin)).status, 404);
  assert.equal((await request('/shifts/' + shift.data.id, b.owner, 'PATCH', { name: 'Blocked' })).status, 404);
  const preflight = await request('/outlets/' + own.id, null, 'OPTIONS', undefined, { Origin: webOrigin });
  assert.match(preflight.headers.get('access-control-allow-methods'), /PATCH, DELETE/);
});

test('outlet hours and overnight shift edits preserve dated history and future changes', async (t) => {
  const { pool, request, organization, outletFields } = await managementFixture(t);
  const { owner } = await organization();
  const outlet = (await request('/outlets', owner, 'POST', outletFields)).data;
  const path = '/outlets/' + outlet.id;
  const tomorrow = utcDay(1);
  const later = utcDay(3);
  assert.equal((await request(path, owner, 'PATCH', { openingTime: '09:00', effectiveFrom: utcDay(-1) })).status, 400);
  assert.equal((await request(path, owner, 'PATCH', { workingDays: [1, 1] })).status, 400);
  assert.equal((await request(path, owner, 'PATCH', { openingTime: '24:00' })).status, 400);
  assert.equal((await request(path, owner, 'PATCH', { timezone: 'Invalid/Zone' })).status, 400);
  assert.equal((await request(path, owner, 'PATCH', { openingTime: '10:00', effectiveFrom: later })).status, 200);
  assert.equal((await request(path, owner, 'PATCH', { openingTime: '09:00', effectiveFrom: tomorrow })).status, 200);
  assert.equal((await request('/outlets', owner)).data.items[0].openingTime, '08:00');
  const outletHistory = await pool.query(
    'SELECT effective_from::text, effective_to::text, opening_time FROM markora.outlet_schedules'
    + ' WHERE outlet_id = $1 ORDER BY effective_from', [outlet.id],
  );
  assert.deepEqual(outletHistory.rows.map((row) => [row.effective_to, row.opening_time]),
    [[tomorrow, '08:00:00'], [later, '09:00:00'], [null, '10:00:00']]);

  const shift = (await request('/shifts', owner, 'POST', {
    name: 'Closing', outletId: outlet.id, startTime: '22:00', endTime: '05:00',
  })).data;
  assert.equal((await request('/shifts/' + shift.id, owner, 'PATCH', {
    endTime: '06:00', effectiveFrom: tomorrow,
  })).status, 200);
  assert.equal((await request('/shifts', owner)).data.items[0].endTime, '05:00');
  const shiftHistory = await pool.query(
    'SELECT effective_to::text, start_time, end_time FROM markora.shift_versions WHERE shift_id = $1 ORDER BY effective_from',
    [shift.id],
  );
  assert.deepEqual(shiftHistory.rows, [
    { effective_to: tomorrow, start_time: '22:00:00', end_time: '05:00:00' },
    { effective_to: null, start_time: '22:00:00', end_time: '06:00:00' },
  ]);
});
