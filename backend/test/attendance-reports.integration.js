import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { parse } from 'csv-parse/sync';
import { workbookRows, xlsxType } from '../src/employee-xlsx.js';
import { a3Fixture } from './a3-fixture.js';

async function seedOpen(db, org, outlet, person, workDate) {
  const { rows: [{ id }] } = await db.query(`
    INSERT INTO markora.attendance (organization_id,outlet_id,employee_id,work_date,check_in,status,
      scheduled_start,scheduled_end,cutoff_at,applied_schedule_snapshot)
    VALUES ($1,$2,$3,$4, $5,'CHECKED_IN',$5,$6,$7,'{"workingDay":true}') RETURNING id
  `, [org.id, outlet.id, person.id, workDate, workDate + 'T08:00:00Z', workDate + 'T19:00:00Z', workDate + 'T10:00:00Z']);
  return id;
}

test('monthly totals and downloads use live scoped dates and detect missing checkouts without employee traffic', async (t) => {
  const at = new Date('2026-12-08T08:00:00Z');
  const f = await a3Fixture(t, { now: () => at });
  const { pool, request } = f;
  const org = await f.organization();
  const outlet = await f.outlet(org, { workingDays: [1, 2, 3, 4, 5, 6] });
  const otherOutlet = await f.outlet(org, { timezone: 'Pacific/Honolulu' });
  const person = await f.employee(org, outlet);
  const other = await f.employee(org, otherOutlet);
  const foreignOrg = await f.organization();
  const foreignOutlet = await f.outlet(foreignOrg);
  await f.employee(foreignOrg, foreignOutlet);
  const admin = await f.session(org.id, 'OUTLET_ADMIN', outlet.id);
  await pool.query("UPDATE markora.employees SET full_name = '=Unsafe Name' WHERE id = $1", [person.id]);
  await pool.query("UPDATE markora.employee_active_periods SET active_from = '2026-12-07' WHERE employee_id = $1", [other.id]);
  await pool.query(`INSERT INTO markora.outlet_holidays (organization_id,outlet_id,work_date,name)
    VALUES ($1,$2,'2026-12-07','Holiday')`, [org.id, outlet.id]);
  const mark = (day, status) => request('/attendance/' + person.id + '/' + day, admin, 'PATCH', {
    status, reason: 'Verified for totals', requestId: randomUUID(),
  });
  for (const [day, status] of [['2026-12-01', 'PRESENT'], ['2026-12-02', 'HALF_DAY'], ['2026-12-07', 'HOLIDAY_WORKED']]) {
    assert.equal((await mark(day, status)).status, 200);
  }
  const missing = await seedOpen(pool, org, outlet, person, '2026-12-04');
  const early = await seedOpen(pool, org, outlet, person, '2026-12-05');
  await pool.query("UPDATE markora.attendance SET status = 'EARLY_OUT_PENDING', check_out = '2026-12-05T14:00Z' WHERE id = $1", [early]);
  await pool.query(`INSERT INTO markora.reviews (organization_id,outlet_id,employee_id,attendance_id,type)
    VALUES ($1,$2,$3,$4,'EARLY_OUT')`, [org.id, outlet.id, person.id, early]);
  assert.equal((await pool.query('SELECT status FROM markora.attendance WHERE id = $1', [missing])).rows[0].status, 'CHECKED_IN');

  const path = '/reports/monthly?month=2026-12';
  const response = await request(path + '&pageSize=1', admin);
  assert.equal(response.status, 200);
  const { items: [row], page, pageSize, total } = response.data;
  assert.deepEqual([page, pageSize, total], [1, 1, 1]);
  assert.deepEqual(row, { employeeId: person.id, employeeCode: row.employeeCode, fullName: '=Unsafe Name',
    outletId: outlet.id, scheduledDays: 6, fullDays: 1, halfDays: 1, absentDays: 1, offDays: 1,
    holidayWorkedDays: 1, pendingDays: 2, totalCredit: 2.5 });
  assert.equal((await pool.query('SELECT status FROM markora.attendance WHERE id = $1', [missing])).rows[0].status, 'INCOMPLETE');
  const ownPath = '/attendance/me/performance?month=2026-12';
  const performance = await request(ownPath + '&employeeId=' + other.id, person.token);
  assert.equal(performance.status, 200);
  assert.equal(performance.data.summary.employeeId, person.id);
  assert.equal(performance.data.summary.totalCredit, row.totalCredit);
  assert.equal(performance.data.percentage, 42);
  assert.equal(performance.data.days.find(day => day.workDate === '2026-12-07').status, 'HOLIDAY_WORKED');
  assert.ok(performance.data.days.every(day => day.workDate <= performance.data.today));
  assert.equal((await request('/attendance/me/performance?month=2025-01', person.token)).data.percentage, null);
  assert.equal((await request('/attendance/me/performance?month=2027-01', person.token)).status, 400);
  assert.equal((await request(ownPath, org.owner)).status, 403);
  const history = await request(path + '&throughDate=2026-12-03&employeeId=' + person.id, org.owner);
  assert.deepEqual(history.data.items.map(({ scheduledDays, absentDays, pendingDays, totalCredit }) =>
    [scheduledDays, absentDays, pendingDays, totalCredit]), [[3, 1, 0, 1.5]]);
  const acrossOutlets = await request(path, org.owner);
  assert.equal(acrossOutlets.data.total, 2);
  assert.equal(acrossOutlets.data.items.find(({ employeeId }) => employeeId === other.id).scheduledDays, 1);
  assert.equal((await request(path + '&outletId=' + otherOutlet.id, admin)).status, 404);
  assert.equal((await request(path + '&employeeId=' + other.id, admin)).status, 404);
  assert.equal((await request(path + '&outletId=' + foreignOutlet.id, org.owner)).status, 404);
  assert.equal((await request(path, person.token)).status, 403);
  assert.equal((await request(path + '&throughDate=2027-01-01', admin)).status, 400);
  assert.equal((await request('/reports/monthly?month=2027-01', admin)).data.total, 0);

  const { data: { items: [review] } } = await request('/reviews?type=MISSING_OUT&status=OPEN', admin);
  const fixed = await request('/reviews/' + review.id + '/resolve', admin, 'POST', {
    status: 'ABSENT', reason: 'Supervisor verified', requestId: randomUUID(),
  });
  assert.deepEqual([fixed.data.status, fixed.data.checkOut], ['ABSENT', null]);
  const monthly = await request('/reports/monthly/download?month=2026-12&format=csv', admin);
  assert.match(monthly.headers.get('content-disposition'), /attendance-2026-12\.csv/);
  const rows = parse(monthly.file, { bom: true, columns: true });
  assert.equal(rows.length, 1);
  assert.deepEqual([rows[0]['Full Name'], rows[0]['Absent Days'], rows[0]['Pending Days'], rows[0]['Total Credit']],
    ["'=Unsafe Name", '2', '1', '2.5']);
  const xlsx = await request('/reports/monthly/download?month=2026-12&format=xlsx&outletId=' + outlet.id, org.owner);
  assert.equal(xlsx.headers.get('content-type'), xlsxType);
  assert.deepEqual((await workbookRows(xlsx.file, 2)).map((columns) => columns[0]), ['Employee ID', row.employeeCode]);
  const detail = await request('/reports/daily/download?from=2026-12-04&to=2026-12-10&format=csv', admin);
  const days = parse(detail.file, { bom: true, columns: true });
  assert.deepEqual(days.map((day) => [day['Work Date'], day.Status, day.Credit]), [
    ['2026-12-04', 'ABSENT', '0'], ['2026-12-05', 'EARLY_OUT_PENDING', ''], ['2026-12-06', 'HOLIDAY', '0'],
    ['2026-12-07', 'HOLIDAY_WORKED', '1'], ['2026-12-08', 'NOT_STARTED', ''],
  ]);
  assert.equal(days[0]['Check Out (UTC)'], '');
});

test('notification recipients are scoped and reading alerts leaves attendance and device reviews open', async (t) => {
  const f = await a3Fixture(t, { now: () => new Date('2026-12-08T09:00:00Z') });
  const { request, pool } = f;
  const org = await f.organization();
  const outlet = await f.outlet(org);
  const other = await f.outlet(org);
  const person = await f.employee(org, outlet);
  const otherPerson = await f.employee(org, other);
  const admin = await f.session(org.id, 'OUTLET_ADMIN', outlet.id);
  const wrongAdmin = await f.session(org.id, 'OUTLET_ADMIN', other.id);
  const foreign = await f.organization();
  await seedOpen(pool, org, outlet, person, '2026-12-07');
  const { data: { deviceId } } = await f.enroll(person);
  const { data: otherDevice } = await f.enroll(otherPerson);

  const path = '/notifications?unread=true';
  const [first, second] = await Promise.all([request(path, admin), request(path, admin)]);
  assert.equal(first.status, 200);
  assert.deepEqual(first.data, second.data);
  assert.equal(first.data.unreadCount, 2);
  assert.deepEqual(first.data.items.map(({ type }) => type).sort(), ['DEVICE_APPROVAL', 'MISSING_OUT']);
  const device = first.data.items.find(({ type }) => type === 'DEVICE_APPROVAL');
  const missing = first.data.items.find(({ type }) => type === 'MISSING_OUT');
  assert.equal(device.relatedId, deviceId);
  const ownerList = await request(path, org.owner);
  assert.equal(ownerList.data.unreadCount, 3);
  assert.deepEqual((await request(path, wrongAdmin)).data.items.map(({ relatedId }) => relatedId), [otherDevice.deviceId]);
  assert.equal((await request(path, foreign.owner)).data.total, 0);

  const readPath = '/notifications/' + missing.id + '/read';
  for (const token of [wrongAdmin, org.owner, foreign.owner]) assert.equal((await request(readPath, token, 'POST')).status, 404);
  assert.equal((await request(readPath, person.token, 'POST')).status, 403);
  for (let attempt = 0; attempt < 2; attempt++) assert.equal((await request(readPath, admin, 'POST')).data.ok, true);
  assert.equal((await request(path, admin)).data.unreadCount, 1);
  assert.equal((await request('/notifications?unread=false', admin)).data.items[0].id, missing.id);
  const pending = await request('/reviews?status=OPEN', admin);
  assert.deepEqual(pending.data.items.map(({ id }) => id).sort(), [deviceId, missing.relatedId].sort());
  assert.equal((await request('/devices/' + deviceId + '/approve', admin, 'POST')).status, 200);
  assert.equal((await request('/reviews?type=DEVICE_APPROVAL&status=RESOLVED', admin)).data.total, 1);
  assert.equal((await request(path, admin)).data.unreadCount, 1);
  assert.equal((await request(path, org.owner)).data.unreadCount, 3);
});
