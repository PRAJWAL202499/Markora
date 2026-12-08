import assert from 'node:assert/strict';
import { randomBytes, randomUUID, sign } from 'node:crypto';
import test from 'node:test';
import { a3Fixture, deviceKey, webOrigin } from './a3-fixture.js';

async function attendanceFixture(t, options = {}) {
  let at = new Date('2026-12-07T08:00:00Z');
  const fixture = await a3Fixture(t, { qrSecret: randomBytes(32), now: () => at });
  const { request, organization, outlet, employee, enroll } = fixture;
  const org = await organization();
  const branch = await outlet(org, options);
  const person = await employee(org, branch);
  const key = deviceKey();
  const { data: device } = await enroll(person, key);

  async function kiosk(owner = org, target = branch, token = owner.owner) {
    const registered = await request('/kiosks', token, 'POST', { name: 'Kiosk', outletId: target.id });
    assert.equal(registered.status, 201);
    const { pairingCode, kioskId } = registered.data;
    const paired = await request('/kiosks/pair', null, 'POST', { pairingCode }, { Origin: webOrigin });
    assert.equal(paired.status, 200);
    const Cookie = paired.headers.get('set-cookie').split(';')[0];
    return { kioskId, qr: async () => {
      const response = await request('/kiosks/qr', null, 'GET', undefined, { Cookie });
      assert.equal(response.status, 200);
      return response.data.qrToken;
    } };
  }

  function approve(id = device.deviceId) {
    return request('/devices/' + id + '/approve', org.owner, 'POST');
  }

  function proof(qrToken, options = {}, signingKey = key.privateKey) {
    const payload = {
      deviceId: device.deviceId, requestId: randomUUID(), action: 'IN', workDate: '2026-12-07',
      qrToken, issuedAt: at.toISOString(), ...options,
    };
    const { deviceId, requestId, action, workDate, issuedAt } = payload;
    const signed = Buffer.from(['v1', deviceId, requestId, action, workDate, payload.qrToken, issuedAt].join('\n'));
    return { ...payload, signature: sign('sha256', signed, signingKey).toString('base64') };
  }

  return {
    ...fixture, org, branch, person, kiosk, approve, proof, device,
    moveTo: (time) => { at = new Date(time); },
    punch: (body, token = person.token) => request('/attendance/punch', token, 'POST', body),
    today: () => request('/attendance/me/today', person.token),
    history: (query = '', token = person.token) => request('/attendance/me/history' + query, token),
  };
}

test('punch requires an approved device, exact proof, current QR, and matching tenant and outlet', async (t) => {
  const f = await attendanceFixture(t);
  const admin = await f.session(f.org.id, 'OUTLET_ADMIN', f.branch.id);
  const kiosk = await f.kiosk(f.org, f.branch, admin);
  const qr = await kiosk.qr();
  assert.equal((await f.punch(f.proof(qr), f.org.owner)).status, 403);
  assert.equal((await f.punch(f.proof(qr))).error.code, 'DEVICE_NOT_APPROVED');
  assert.equal((await f.approve()).status, 200);
  const otherPerson = await f.employee(f.org, f.branch);
  assert.equal((await f.punch(f.proof(qr), otherPerson.token)).error.code, 'DEVICE_NOT_APPROVED');
  assert.equal((await f.punch(f.proof(qr, {}, deviceKey().privateKey))).error.code, 'INVALID_SIGNATURE');
  assert.equal((await f.punch({ ...f.proof(qr), workDate: '2026-12-08' })).error.code, 'INVALID_SIGNATURE');
  const tampered = qr.slice(0, -1) + (qr.endsWith('A') ? 'E' : 'A');
  assert.equal((await f.punch(f.proof(tampered))).error.code, 'QR_INVALID');
  assert.equal((await f.punch(f.proof(qr, { issuedAt: '2026-12-07T07:58:59.999Z' }))).error.code,
    'PROOF_TIMESTAMP_INVALID');
  const otherOutlet = await f.outlet(f.org);
  assert.equal((await f.punch(f.proof(await (await f.kiosk(f.org, otherOutlet)).qr()))).error.code, 'WRONG_OUTLET');
  const foreign = await f.organization();
  const foreignOutlet = await f.outlet(foreign);
  assert.equal((await f.punch(f.proof(await (await f.kiosk(foreign, foreignOutlet)).qr()))).error.code, 'QR_INVALID');

  f.moveTo('2026-12-07T08:00:30Z');
  assert.equal((await f.punch(f.proof(qr))).error.code, 'QR_EXPIRED');
  const beforeRevoke = await kiosk.qr();
  assert.equal((await f.request('/kiosks/' + kiosk.kioskId + '/revoke', admin, 'POST')).status, 200);
  assert.equal((await f.punch(f.proof(beforeRevoke))).error.code, 'QR_INVALID');
  assert.deepEqual((await f.history()).data.items, []);
  const { rows: [{ size }] } = await f.pool.query(
    "SELECT count(*)::int AS size FROM markora.request_receipts WHERE organization_id = $1 AND operation = 'ATTENDANCE_PUNCH'",
    [f.org.id],
  );
  assert.equal(size, 0);
});

test('admin missing-checkout review is scoped, audited, idempotent and unblocks the next signed IN', async (t) => {
  const f = await attendanceFixture(t);
  const { request, org, person, branch } = f;
  const kiosk = await f.kiosk();
  await f.approve();
  assert.equal((await f.punch(f.proof(await kiosk.qr()))).status, 200);
  const other = await f.outlet(org);
  const wrongAdmin = await f.session(org.id, 'OUTLET_ADMIN', other.id);
  const admin = await f.session(org.id, 'OUTLET_ADMIN', branch.id);
  const foreign = await f.organization();
  f.moveTo('2026-12-07T23:00:00Z');
  assert.equal((await request('/reviews?type=MISSING_OUT&status=OPEN', admin)).data.total, 0);
  f.moveTo('2026-12-08T08:00:00Z');
  assert.equal((await request('/reviews?type=MISSING_OUT&status=OPEN', wrongAdmin)).data.total, 0);
  const { data: { items: [review] } } = await request('/reviews?type=MISSING_OUT&status=OPEN', admin);
  assert.equal(review.employeeId, person.id);
  assert.equal((await f.punch(f.proof(await kiosk.qr(), { workDate: '2026-12-08' }))).error.code,
    'PREVIOUS_CHECKOUT_UNRESOLVED');
  const path = '/reviews/' + review.id + '/resolve';
  const body = { status: 'HALF_DAY', reason: 'Verified partial day', requestId: randomUUID() };
  for (const token of [wrongAdmin, foreign.owner]) assert.equal((await request(path, token, 'POST', body)).status, 404);
  assert.equal((await request(path, person.token, 'POST', body)).status, 403);
  const [result, retry] = await Promise.all([request(path, admin, 'POST', body), request(path, admin, 'POST', body)]);
  assert.equal(result.status, 200);
  assert.deepEqual(result.data, retry.data);
  assert.deepEqual([result.data.status, result.data.checkOut, result.data.credit], ['HALF_DAY', null, 0.5]);
  assert.equal((await request(path, admin, 'POST', { ...body, status: 'PRESENT' })).error.code, 'REQUEST_ID_CONFLICT');
  const audit = await request('/attendance/audit?employeeId=' + person.id, org.owner);
  assert.equal(audit.data.total, 1);
  const { before, after, reason, actorUserId, createdAt, id } = audit.data.items[0];
  assert.deepEqual([before.status, before.checkOut, after.status, after.checkOut, reason, createdAt],
    ['INCOMPLETE', null, 'HALF_DAY', null, body.reason, '2026-12-08T08:00:00.000Z']);
  assert.equal((await request('/auth/me', admin)).data.id, actorUserId);
  await assert.rejects(f.pool.query('UPDATE markora.attendance_audit_logs SET reason = $1 WHERE id = $2', ['Tampered', id]),
    { code: '55000' });
  await assert.rejects(f.pool.query('DELETE FROM markora.attendance_audit_logs WHERE id = $1', [id]), { code: '55000' });
  assert.equal((await request('/attendance/audit?employeeId=' + person.id, wrongAdmin)).status, 404);
  assert.equal((await request('/reviews?type=MISSING_OUT&status=RESOLVED', admin)).data.total, 1);
  assert.equal((await f.punch(f.proof(await kiosk.qr(), { workDate: '2026-12-08' }))).status, 200);
});

test('manual historical corrections preserve prior values and early checkout times', async (t) => {
  const f = await attendanceFixture(t);
  const kiosk = await f.kiosk();
  await f.approve();
  await f.punch(f.proof(await kiosk.qr()));
  f.moveTo('2026-12-07T14:00:00Z');
  await f.punch(f.proof(await kiosk.qr(), { action: 'OUT' }));
  f.moveTo('2026-12-09T08:00:00Z');
  const base = '/attendance/' + f.person.id + '/';
  const mark = (day, change) => f.request(base + day, f.org.owner, 'PATCH', {
    status: 'PRESENT', reason: 'Verified attendance', requestId: randomUUID(), ...change,
  });
  const early = await mark('2026-12-07', {});
  assert.equal(early.status, 200);
  assert.equal(early.data.checkOut, '2026-12-07T14:00:00.000Z');
  assert.equal((await f.request('/reviews?type=EARLY_OUT&status=OPEN', f.org.owner)).data.total, 0);
  assert.equal((await mark('2025-12-31', {})).error.code, 'ATTENDANCE_DATE_INELIGIBLE');
  assert.equal((await mark('2026-12-10', {})).status, 400);
  assert.equal((await mark('2026-12-06', { checkIn: '2026-12-06T10:00:00Z', checkOut: '2026-12-06T08:00:00Z' })).status, 400);
  const backfill = await mark('2026-12-06', { status: 'ABSENT' });
  assert.equal(backfill.data.checkIn, null);
  assert.equal(backfill.data.status, 'ABSENT');
  const backfillChange = await mark('2026-12-06', { checkIn: '2026-12-06T08:02:00Z' });
  assert.equal(backfillChange.data.id, backfill.data.id);
  assert.equal(backfillChange.data.late, true);
  const listing = await f.request('/attendance?status=PRESENT&from=2026-12-06', f.org.owner);
  assert.equal(listing.data.total, 2);
  const audits = await f.request('/attendance/audit?from=2026-12-06&to=2026-12-06', f.org.owner);
  assert.equal(audits.data.total, 2);
  const after = audits.data.items.find((row) => row.after.status === 'PRESENT');
  assert.deepEqual([after.before.status, after.before.checkIn, after.after.checkIn],
    ['ABSENT', null, '2026-12-06T08:02:00.000Z']);
});

test('bulk Select All freezes the scoped dated shift filter and skips changed or review-blocked records', async (t) => {
  const f = await attendanceFixture(t);
  const { request, org, branch, person, pool } = f;
  const peer = await f.employee(org, branch);
  const unassigned = await f.employee(org, branch);
  const overdue = await f.employee(org, branch);
  const foreignOrg = await f.organization();
  const foreignOutlet = await f.outlet(foreignOrg);
  const foreign = await f.employee(foreignOrg, foreignOutlet);
  const admin = await f.session(org.id, 'OUTLET_ADMIN', branch.id);
  const other = await f.outlet(org);
  const wrongAdmin = await f.session(org.id, 'OUTLET_ADMIN', other.id);
  const { rows: [{ id: shiftId }] } = await pool.query(
    "INSERT INTO markora.shifts (organization_id, outlet_id, name) VALUES ($1,$2,'Morning') RETURNING id",
    [org.id, branch.id]);
  const assign = (employees) => pool.query(`
    INSERT INTO markora.shift_assignments (organization_id, outlet_id, shift_id, employee_id, effective_from)
    SELECT $1,$2,$3,unnest($4::uuid[]),'2026-01-01'
  `, [org.id, branch.id, shiftId, employees.map(({ id }) => id)]);
  await assign([person, peer, overdue]);
  // The open attendance row models a prior signed IN without an OUT from an inactive client.
  await pool.query(`
    INSERT INTO markora.attendance (organization_id,outlet_id,employee_id,work_date,check_in,status,
      scheduled_start,scheduled_end,cutoff_at,applied_schedule_snapshot)
    VALUES ($1,$2,$3,'2026-12-07','2026-12-07T08:00Z','CHECKED_IN','2026-12-07T08:00Z',
      '2026-12-07T19:00Z','2026-12-07T10:00Z','{"workingDay":true}')
  `, [org.id, branch.id, overdue.id]);
  f.moveTo('2026-12-08T08:00:00Z');
  const previewPath = '/attendance/bulk/preview';
  const confirmPath = '/attendance/bulk/confirm';
  const selection = { workDate: '2026-12-07', status: 'PRESENT', reason: 'Verified group', shiftId };
  assert.equal((await request(previewPath, admin, 'POST', { ...selection, employeeIds: [foreign.id] })).status, 404);
  assert.equal((await request(previewPath, wrongAdmin, 'POST', { ...selection, outletId: branch.id, selectAll: true })).status, 404);
  assert.equal((await request(previewPath, admin, 'POST', { ...selection, employeeIds: [person.id, person.id] })).status, 400);
  assert.equal((await request(previewPath, admin, 'POST', { ...selection, selectAll: true, checkOut: null })).status, 400);
  const preview = await request(previewPath, admin, 'POST', { ...selection, selectAll: true });
  assert.equal(preview.status, 200);
  assert.equal(preview.data.eligibleCount, 2);
  assert.equal(preview.data.items.length, 3);
  assert.deepEqual(preview.data.conflicts.map(({ employeeId, code }) => [employeeId, code]),
    [[overdue.id, 'ATTENDANCE_CHECKOUT_REVIEW_REQUIRED']]);
  await assign([unassigned]);
  const correction = await request('/attendance/' + peer.id + '/2026-12-07', org.owner, 'PATCH', {
    status: 'HALF_DAY', reason: 'Individual check', requestId: randomUUID(),
  });
  assert.equal(correction.status, 200);
  const confirmation = { previewId: preview.data.previewId, requestId: randomUUID() };
  assert.equal((await request(confirmPath, org.owner, 'POST', confirmation)).status, 404);
  assert.equal((await request(confirmPath, foreignOrg.owner, 'POST', confirmation)).status, 404);
  await pool.query(`ALTER TABLE markora.attendance_audit_logs ADD CONSTRAINT a4_test_bulk_rollback
    CHECK (reason <> 'Verified group') NOT VALID`);
  try {
    assert.equal((await request(confirmPath, admin, 'POST', confirmation)).status, 500);
    assert.equal((await request('/attendance?employeeId=' + person.id, admin)).data.total, 0);
  } finally {
    await pool.query('ALTER TABLE markora.attendance_audit_logs DROP CONSTRAINT a4_test_bulk_rollback');
  }
  const replies = await Promise.all([1, 2].map(() => request(confirmPath, admin, 'POST', confirmation)));
  assert.equal(replies[0].status, 200);
  assert.deepEqual(replies[0].data, replies[1].data);
  assert.equal(replies[0].data.updatedCount, 1);
  assert.deepEqual(replies[0].data.failed.map(({ employeeId, code }) => [employeeId, code]),
    [[peer.id, 'ATTENDANCE_PREVIEW_STALE']]);
  assert.equal((await request(confirmPath, admin, 'POST', { ...confirmation, requestId: randomUUID() })).status, 409);
  assert.equal((await request('/attendance/audit', admin)).data.total, 2);
  assert.equal((await request('/attendance?employeeId=' + unassigned.id, admin)).data.total, 0);
  assert.equal((await request('/reviews?type=MISSING_OUT&status=OPEN', admin)).data.total, 1);
});

test('bulk holiday approval credits existing and manual work once and leaves unselected employees off', async (t) => {
  const f = await attendanceFixture(t, { workingDays: [2, 3, 4, 5, 6, 7] });
  const kiosk = await f.kiosk();
  await f.approve();
  const second = await f.employee(f.org, f.branch);
  const unselected = await f.employee(f.org, f.branch);
  const entered = await f.punch(f.proof(await kiosk.qr()));
  assert.equal(entered.status, 200);
  f.moveTo('2026-12-07T19:00:00Z');
  const left = await f.punch(f.proof(await kiosk.qr(), { action: 'OUT' }));
  assert.equal(left.data.status, 'HOLIDAY_WORK_PENDING');
  const selection = { workDate: '2026-12-07', outletId: f.branch.id, employeeIds: [f.person.id, second.id],
    status: 'HOLIDAY_WORKED', reason: 'Confirmed holiday staffing' };
  const preview = () => f.request('/attendance/bulk/preview', f.org.owner, 'POST', selection);
  const confirm = (previewId) => f.request('/attendance/bulk/confirm', f.org.owner, 'POST', { previewId, requestId: randomUUID() });
  const prepared = await preview();
  assert.equal(prepared.data.eligibleCount, 2);
  assert.equal((await confirm(prepared.data.previewId)).data.updatedCount, 2);
  assert.equal((await confirm((await preview()).data.previewId)).data.updatedCount, 0);
  const { data: { items } } = await f.request('/attendance?status=HOLIDAY_WORKED', f.org.owner);
  assert.equal(items.length, 2);
  assert.deepEqual(items.map(({ credit }) => credit), [1, 1]);
  const existing = items.find(({ id }) => id === entered.data.id);
  assert.deepEqual([existing.checkIn, existing.checkOut], [entered.data.checkIn, left.data.checkOut]);
  const manual = items.find(({ employeeId }) => employeeId === second.id);
  assert.deepEqual([manual.checkIn, manual.checkOut], [null, null]);
  assert.equal((await f.request('/attendance/me/today', unselected.token)).data.status, 'HOLIDAY');
  assert.equal((await f.request('/reviews?type=HOLIDAY_WORK&status=OPEN', f.org.owner)).data.total, 0);
  assert.equal((await f.request('/attendance/audit', f.org.owner)).data.total, 2);
});

test('concurrent signed retries, duplicate IN/OUT and a failed receipt all preserve atomicity', async (t) => {
  const f = await attendanceFixture(t);
  const kiosk = await f.kiosk();
  await f.approve();
  let qr = await kiosk.qr();
  const withoutIn = f.proof(qr, { action: 'OUT' });
  assert.equal((await f.punch(withoutIn)).error.code, 'OUT_WITHOUT_IN');
  const one = f.proof(qr);
  const independent = f.proof(qr);
  const attempts = await Promise.all([one, one, independent].map((body) => f.punch(body)));
  const [first, retry] = attempts;
  assert.deepEqual({ data: retry.data, error: retry.error }, { data: first.data, error: first.error });
  assert.deepEqual([first.status, attempts[2].status].sort(), [200, 409]);
  assert.equal(attempts.find(({ status }) => status === 409).error.code, 'DUPLICATE_PUNCH');
  const acceptedAfter = first.status === 200 ? one : independent;
  const record = attempts.find(({ status }) => status === 200).data;
  assert.equal(record.checkIn, '2026-12-07T08:00:00.000Z');
  assert.equal(record.late, false);
  assert.equal((await f.punch(withoutIn)).error.code, 'OUT_WITHOUT_IN');

  f.moveTo('2026-12-07T12:00:00Z');
  assert.deepEqual((await f.punch(acceptedAfter)).data, record);
  const changed = f.proof(qr, { requestId: acceptedAfter.requestId, workDate: '2026-12-08' });
  assert.equal((await f.punch(changed)).error.code, 'REQUEST_ID_CONFLICT');
  qr = await kiosk.qr();
  const failing = f.proof(qr, { action: 'OUT' });
  const constraint = 'a3_fail_' + randomUUID().replaceAll('-', '');
  await f.pool.query('ALTER TABLE markora.request_receipts ADD CONSTRAINT ' + constraint
    + " CHECK (request_id <> '" + failing.requestId + "') NOT VALID");
  try {
    assert.equal((await f.punch(failing)).status, 500);
    assert.equal((await f.history()).data.items[0].checkOut, null);
    assert.equal((await f.pool.query('SELECT id FROM markora.reviews WHERE attendance_id = $1', [record.id])).rowCount, 0);
  } finally {
    await f.pool.query('ALTER TABLE markora.request_receipts DROP CONSTRAINT ' + constraint);
  }
  const out = await Promise.all([failing, f.proof(qr, { action: 'OUT' })].map((body) => f.punch(body)));
  assert.deepEqual(out.map(({ status }) => status).sort(), [200, 409]);
  assert.equal(out.find(({ status }) => status === 409).error.code, 'DUPLICATE_PUNCH');
  const completed = out.find(({ status }) => status === 200).data;
  assert.deepEqual([completed.id, completed.status, completed.credit, completed.checkOut],
    [record.id, 'EARLY_OUT_PENDING', null, '2026-12-07T12:00:00.000Z']);
  assert.equal((await f.pool.query('SELECT type FROM markora.reviews WHERE attendance_id = $1', [record.id])).rows[0].type,
    'EARLY_OUT');
  const from = await f.history('?from=2026-12-07&to=2026-12-07&pageSize=1');
  assert.deepEqual(from.data, { items: [completed], page: 1, pageSize: 1, total: 1 });
  assert.equal((await f.history('?from=2026-12-08')).data.total, 0);
  const peer = await f.employee(f.org, f.branch);
  assert.equal((await f.history('', peer.token)).data.total, 0);
  await f.request('/devices/' + f.device.deviceId + '/revoke', f.org.owner, 'POST', { reason: 'Retired' });
  assert.equal((await f.punch(acceptedAfter)).error.code, 'DEVICE_NOT_APPROVED');
});

test('overnight punches keep their start date and accept exact opening, late and checkout boundaries', async (t) => {
  const f = await attendanceFixture(t, { openingTime: '22:00', closingTime: '06:00' });
  const kiosk = await f.kiosk();
  await f.approve();
  const scan = async (options) => f.punch(f.proof(await kiosk.qr(), options));
  f.moveTo('2026-12-07T21:29:59.999Z');
  assert.equal((await scan()).error.code, 'CHECKIN_TOO_EARLY');
  f.moveTo('2026-12-07T21:30:00Z');
  assert.deepEqual((await f.today()).data.actionWorkDates, { IN: '2026-12-07' });
  f.moveTo('2026-12-08T00:00:00Z');
  assert.deepEqual((await f.today()).data.actionWorkDates, { IN: '2026-12-07' });
  const entered = await scan();
  assert.equal(entered.data.late, true);
  assert.equal(entered.data.workDate, '2026-12-07');
  f.moveTo('2026-12-08T10:00:00Z');
  assert.deepEqual((await f.today()).data.actionWorkDates, { OUT: '2026-12-07' });
  const out = await scan({ action: 'OUT' });
  assert.deepEqual([out.data.workDate, out.data.status, out.data.credit], ['2026-12-07', 'PRESENT', 1]);

  await f.request('/settings', f.org.owner, 'PATCH', { lateAllowanceMinutes: 600 });
  f.moveTo('2026-12-08T22:00:00Z');
  await scan({ workDate: '2026-12-08' });
  f.moveTo('2026-12-09T10:00:00.001Z');
  assert.equal((await scan({ action: 'OUT', workDate: '2026-12-08' })).error.code, 'CHECKOUT_WINDOW_EXPIRED');
  const history = (await f.history()).data.items;
  assert.equal(history[0].status, 'INCOMPLETE');
  assert.equal(history[0].checkOut, null);
  f.moveTo('2026-12-10T07:00:00Z');
  assert.equal((await scan({ workDate: '2026-12-10' })).error.code, 'PREVIOUS_CHECKOUT_UNRESOLVED');
  const { rows: [review] } = await f.pool.query('SELECT * FROM markora.reviews WHERE attendance_id = $1', [history[0].id]);
  assert.equal(review.type, 'MISSING_OUT');
  const { rows: [admin] } = await f.pool.query("SELECT id FROM markora.users WHERE organization_id = $1 AND role = 'SUPER_ADMIN'",
    [f.org.id]);
  // A4 writes final decisions; this local fixture represents an already resolved record.
  await f.pool.query("UPDATE markora.attendance SET status = 'ABSENT', credit = 0 WHERE id = $1", [history[0].id]);
  await f.pool.query("UPDATE markora.reviews SET state = 'RESOLVED', resolved_at = now(), resolved_by = $2 WHERE id = $1",
    [review.id, admin.id]);
  f.moveTo('2026-12-10T22:00:00Z');
  assert.equal((await scan({ workDate: '2026-12-10' })).data.workDate, '2026-12-10');
});

test('overlapping work dates expose separate action targets and a duplicate OUT cannot close another date', async (t) => {
  const f = await attendanceFixture(t, { openingTime: '22:00', closingTime: '06:00' });
  const kiosk = await f.kiosk();
  await f.approve();
  await f.pool.query("UPDATE markora.outlet_schedules SET effective_to = '2026-12-08' WHERE outlet_id = $1", [f.branch.id]);
  await f.pool.query(`
    INSERT INTO markora.outlet_schedules (organization_id, outlet_id, effective_from, opening_time, closing_time, working_days)
    VALUES ($1, $2, '2026-12-08', '09:00', '17:00', ARRAY[1,2,3,4,5,6,7])
  `, [f.org.id, f.branch.id]);
  const scan = async (options) => f.punch(f.proof(await kiosk.qr(), options));
  f.moveTo('2026-12-07T22:00:00Z');
  assert.equal((await scan()).status, 200);
  f.moveTo('2026-12-08T09:00:00Z');
  const summary = (await f.today()).data;
  assert.deepEqual(summary.actionWorkDates, { OUT: '2026-12-07', IN: '2026-12-08' });
  assert.equal(summary.workDate, '2026-12-07');
  assert.equal((await scan({ workDate: '2026-12-08' })).status, 200);
  assert.equal((await scan({ action: 'OUT', workDate: '2026-12-08' })).error.code, 'ATTENDANCE_DATE_CHANGED');
  assert.equal((await scan({ action: 'OUT' })).status, 200);
  assert.equal((await scan({ action: 'OUT' })).error.code, 'DUPLICATE_PUNCH');
  assert.equal((await f.history()).data.items[0].checkOut, null);
  assert.equal((await scan({ action: 'OUT', workDate: '2026-12-08' })).data.status, 'EARLY_OUT_PENDING');
});

test('holiday punches stay pending and history lazily opens exactly one missing-checkout review', async (t) => {
  const f = await attendanceFixture(t);
  const kiosk = await f.kiosk();
  await f.approve();
  await f.pool.query(`
    INSERT INTO markora.outlet_holidays (organization_id, outlet_id, work_date, name)
    VALUES ($1, $2, '2026-12-07', 'Holiday')
  `, [f.org.id, f.branch.id]);
  const scan = async (options) => f.punch(f.proof(await kiosk.qr(), options));
  f.moveTo('2026-12-07T07:30:00Z');
  assert.equal((await f.today()).data.status, 'HOLIDAY');
  const entered = await scan();
  assert.equal(entered.status, 200);
  assert.equal(entered.data.late, false);
  f.moveTo('2026-12-07T19:00:00Z');
  const left = await scan({ action: 'OUT' });
  assert.deepEqual([left.data.status, left.data.credit], ['HOLIDAY_WORK_PENDING', null]);
  const report = await f.pool.query('SELECT type FROM markora.reviews WHERE attendance_id = $1', [left.data.id]);
  assert.deepEqual(report.rows.map(({ type }) => type), ['HOLIDAY_WORK']);

  f.moveTo('2026-12-08T10:00:00Z');
  const late = await scan({ workDate: '2026-12-08' });
  assert.equal(late.data.late, true);
  f.moveTo('2026-12-08T23:00:00.001Z');
  const [first, second] = await Promise.all([f.history(), f.history()]);
  assert.equal(first.data.items[0].status, 'INCOMPLETE');
  assert.equal(second.data.items[0].checkOut, null);
  const missing = await f.pool.query('SELECT type FROM markora.reviews WHERE attendance_id = $1', [late.data.id]);
  assert.deepEqual(missing.rows.map(({ type }) => type), ['MISSING_OUT']);
  f.moveTo('2026-12-09T11:00:00Z');
  assert.equal((await scan({ workDate: '2026-12-09' })).error.code, 'PREVIOUS_CHECKOUT_UNRESOLVED');
});
