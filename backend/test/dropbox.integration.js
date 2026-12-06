import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { parse } from 'csv-parse/sync';
import { createDropboxClient, dropboxConfig } from '../src/dropbox-client.js';
import { randomToken, sessionCookie, tokenHash } from '../src/session.js';
import { a3Fixture, webOrigin } from './a3-fixture.js';

test('Dropbox OAuth binds one-use state to the tenant and web session and stores encrypted offline credentials', async (t) => {
  let at = new Date('2026-12-02T12:00:00Z');
  const env = {
    DROPBOX_APP_KEY: 'fixture-app',
    DROPBOX_APP_SECRET: randomToken(),
    DROPBOX_REDIRECT_URI: 'http://localhost:3000/api/v1/dropbox/callback',
    DROPBOX_SETTINGS_URL: webOrigin + '/settings',
    DROPBOX_TOKEN_KEY: randomBytes(32).toString('base64url'),
  };
  const refresh = randomToken();
  const calls = [];
  const dropbox = createDropboxClient(dropboxConfig(env, webOrigin), async (url, options) => {
    assert.equal(url, 'https://api.dropboxapi.com/oauth2/token');
    assert.equal(options.redirect, 'error');
    assert.equal(options.body.get('client_secret'), env.DROPBOX_APP_SECRET);
    const grant = options.body.get('grant_type');
    calls.push(grant);
    if (grant === 'refresh_token') {
      assert.equal(options.body.get('refresh_token'), refresh);
      return Response.json({ access_token: 'fixture-access' });
    }
    assert.equal(options.body.get('redirect_uri'), env.DROPBOX_REDIRECT_URI);
    if (options.body.get('code') !== 'provider-code') return new Response(null, { status: 400 });
    return Response.json({ account_id: 'fixture-account', refresh_token: refresh });
  });
  const { pool, base, organization, outlet, session, request } = await a3Fixture(t, { now: () => at, dropbox });
  const owner = await organization();
  const other = await organization();
  const branch = await outlet(owner);
  const outletAdmin = await session(owner.id, 'OUTLET_ADMIN', branch.id);

  async function cookie(org) {
    const token = 'w_' + randomToken();
    await pool.query(`INSERT INTO markora.sessions (organization_id, user_id, token_hash, expires_at)
      SELECT organization_id, id, $2, now() + interval '1 hour' FROM markora.users
      WHERE organization_id = $1 AND role = 'SUPER_ADMIN'`, [org.id, tokenHash(token)]);
    return sessionCookie + '=' + token;
  }
  const signedIn = await cookie(owner);
  const otherSession = await cookie(owner);
  const foreignSession = await cookie(other);
  async function connect() {
    const { status, data } = await request('/dropbox/connect', null, 'POST', undefined,
      { Origin: webOrigin, Cookie: signedIn });
    assert.equal(status, 200);
    const url = new URL(data.authorizationUrl);
    assert.equal(url.origin, 'https://www.dropbox.com');
    assert.equal(url.searchParams.get('client_id'), env.DROPBOX_APP_KEY);
    assert.equal(url.searchParams.get('scope'), 'files.content.write');
    assert.equal(url.searchParams.get('token_access_type'), 'offline');
    assert.equal(url.searchParams.has('client_secret'), false);
    return url.searchParams.get('state');
  }
  const callback = (state, session = signedIn, fields = { code: 'provider-code' }) => fetch(
    base + '/dropbox/callback?' + new URLSearchParams({ state, ...fields }),
    { headers: { Cookie: session }, redirect: 'manual' },
  );
  const status = async (org) => (await request('/dropbox/status', org.owner)).data;
  const disconnected = { connected: false, lastSuccess: null, lastError: null, nextRun: null };
  assert.deepEqual(await status(owner), disconnected);
  assert.equal((await request('/dropbox/status', outletAdmin)).status, 403);
  assert.equal((await request('/dropbox/connect', owner.owner, 'POST')).status, 403);
  assert.equal((await request('/dropbox/connect', null, 'POST', undefined, { Cookie: signedIn })).status, 403);
  const canceled = await connect();
  assert.equal((await callback(canceled, signedIn, { error: 'access_denied' })).headers.get('location'),
    webOrigin + '/settings?dropbox=error');
  assert.equal((await callback(canceled)).status, 400);
  const failure = await connect();
  assert.equal((await callback(failure, signedIn, { code: 'declined' })).headers.get('location'),
    webOrigin + '/settings?dropbox=error');
  assert.equal((await callback(failure)).status, 400);
  const expired = await connect();
  at = new Date(+at + 600_000);
  assert.equal((await callback(expired)).status, 400);
  const replaced = await connect();
  const valid = await connect();
  assert.equal((await callback(replaced)).status, 400);
  assert.equal((await callback(valid, otherSession)).status, 400);
  assert.equal((await callback(valid, foreignSession)).status, 400);
  const responses = await Promise.all([callback(valid), callback(valid)]);
  assert.deepEqual(responses.map(({ status }) => status).sort(), [303, 400]);
  assert.equal(responses.find(({ status }) => status === 303).headers.get('location'),
    webOrigin + '/settings?dropbox=connected');
  assert.deepEqual(calls, ['authorization_code', 'authorization_code']);

  const { rows: [row] } = await pool.query(`SELECT encrypted_refresh_token, account_id
    FROM markora.dropbox_connections WHERE organization_id = $1`, [owner.id]);
  assert.equal(row.account_id, 'fixture-account');
  assert.equal(row.encrypted_refresh_token.includes(Buffer.from(refresh)), false);
  assert.equal(await dropbox.accessToken(owner.id, row.encrypted_refresh_token), 'fixture-access');
  await assert.rejects(dropbox.accessToken(other.id, row.encrypted_refresh_token));
  assert.deepEqual(await status(owner), { ...disconnected, connected: true, nextRun: '2026-12-02T18:30:00.000Z' });
  assert.deepEqual(await status(other), disconnected);
  const pending = await connect();
  assert.deepEqual((await request('/dropbox/disconnect', owner.owner, 'POST')).data, { ok: true });
  assert.equal((await callback(pending)).status, 400);
  assert.deepEqual(await status(owner), disconnected);
});

async function schedulerFixture(t) {
  let at = new Date('2026-12-27T18:29:59Z');
  const triggerSecret = randomToken();
  const refresh = randomToken();
  const files = new Map();
  const folders = new Set();
  const control = { failNextWrite: false, beforeWrite: null };
  const dropbox = createDropboxClient({
    appKey: 'fixture-app', appSecret: randomToken(), key: randomBytes(32),
    redirectUri: 'http://localhost:3000/api/v1/dropbox/callback', settingsUrl: webOrigin + '/settings',
  }, async (url, options) => {
    if (url.endsWith('/oauth2/token')) {
      if (options.body.get('grant_type') === 'authorization_code') {
        return Response.json({ account_id: 'export-account', refresh_token: refresh });
      }
      assert.equal(options.body.get('refresh_token'), refresh);
      return Response.json({ access_token: 'archive-access' });
    }
    assert.equal(options.headers.Authorization, 'Bearer archive-access');
    if (url.endsWith('/files/create_folder_v2')) {
      const { path, autorename } = JSON.parse(options.body);
      assert.equal(autorename, false);
      if (folders.has(path)) {
        return Response.json({ error: { '.tag': 'path', path: { '.tag': 'conflict', conflict: { '.tag': 'folder' } } } },
          { status: 409 });
      }
      assert.ok(path.lastIndexOf('/') === 0 || folders.has(path.slice(0, path.lastIndexOf('/'))));
      folders.add(path);
      return Response.json({});
    }
    assert.equal(url, 'https://content.dropboxapi.com/2/files/upload');
    const { path, mode, autorename } = JSON.parse(options.headers['Dropbox-API-Arg']);
    assert.equal(mode, 'overwrite');
    assert.equal(autorename, false);
    await control.beforeWrite?.();
    files.set(path, options.body.toString());
    if (control.failNextWrite) {
      // The remote write succeeded, but the worker lost its acknowledgement.
      control.failNextWrite = false;
      return new Response('private provider detail', { status: 503 });
    }
    return Response.json({});
  });
  const f = await a3Fixture(t, { now: () => at, dropbox, exportTriggerSecret: triggerSecret });
  const org = await f.organization();
  const { accountId, encrypted } = await dropbox.connect(org.id, 'fixture-code');
  await f.pool.query(`INSERT INTO markora.dropbox_connections
    (organization_id, account_id, encrypted_refresh_token, connected_at, next_monthly_at)
    VALUES ($1, $2, $3, $4, '2027-01-02T18:30:00Z')`, [org.id, accountId, encrypted, at]);
  async function trigger(secret = triggerSecret) {
    const response = await fetch(f.base.replace('/api/v1', '/internal/exports/run'), {
      method: 'POST', headers: { Authorization: 'Bearer ' + secret },
    });
    return { status: response.status, ...(await response.json()) };
  }
  return { ...f, org, files, control, trigger, setTime: (value) => { at = new Date(value); } };
}

test('weekly and monthly scheduling catches up, waits through checkout, and retries one Dropbox path', async (t) => {
  const f = await schedulerFixture(t);
  const { pool, org, request, trigger, files, control, setTime } = f;
  const foreign = await f.organization();
  const outlet = await f.outlet(org, { timezone: 'Asia/Kolkata', openingTime: '22:00', closingTime: '06:00' });
  const staff = await f.employee(org, outlet);
  await pool.query("UPDATE markora.employees SET full_name = '=Example' WHERE id = $1", [staff.id]);
  const otherOutlet = await f.outlet(foreign);
  const foreignStaff = await f.employee(foreign, otherOutlet);
  await pool.query("UPDATE markora.employees SET full_name = 'Other Tenant' WHERE id = $1", [foreignStaff.id]);
  const outletAdmin = await f.session(org.id, 'OUTLET_ADMIN', outlet.id);
  const patch = (body, token = org.owner) => request('/settings', token, 'PATCH', body);
  const list = (query = '', token = org.owner) => request('/exports' + query, token);
  const retry = (id, token = org.owner) => request('/exports/' + id + '/retry', token, 'POST');
  const notification = (token) => request('/notifications', token);
  const status = async () => (await request('/dropbox/status', org.owner)).data;
  assert.equal((await trigger(randomToken())).status, 401);
  assert.equal((await trigger(org.owner)).status, 401);
  assert.equal((await patch({ weeklyExportDay: 1 }, outletAdmin)).status, 403);
  assert.equal((await patch({ weeklyExportDay: 1 })).status, 400);
  assert.equal((await patch({ weeklyExportDay: 0, weeklyExportTime: '00:00' })).status, 400);
  assert.equal((await patch({ weeklyExportDay: 1, weeklyExportTime: '24:00' })).status, 400);
  const settings = await patch({ weeklyExportDay: 1, weeklyExportTime: '00:00' });
  assert.deepEqual(settings.data, { weeklyExportDay: 1, weeklyExportTime: '00:00', qrIntervalSeconds: 30, lateAllowanceMinutes: 120 });
  assert.equal((await status()).nextRun, '2026-12-27T18:30:00.000Z');
  assert.equal((await trigger()).data.succeeded, 0);
  assert.equal((await list()).data.total, 0);
  assert.equal((await list('', outletAdmin)).status, 403);
  assert.equal((await list('?status=RUNNING')).status, 400);
  assert.equal((await list('?type=DAILY')).status, 400);

  const marked = await request('/attendance/' + staff.id + '/2026-12-24', org.owner, 'PATCH', {
    status: 'PRESENT', reason: 'private correction note', requestId: randomUUID(),
  });
  assert.equal(marked.status, 200);
  await pool.query(`INSERT INTO markora.attendance (organization_id,outlet_id,employee_id,work_date,check_in,status,
    scheduled_start,scheduled_end,cutoff_at,applied_schedule_snapshot)
    VALUES ($1,$2,$3,'2026-12-27','2026-12-27T16:30Z','CHECKED_IN',
    '2026-12-27T16:30Z','2026-12-28T00:30Z','2026-12-27T18:30Z','{"workingDay":true}')`,
  [org.id, outlet.id, staff.id]);
  setTime('2026-12-27T18:30:00Z');
  assert.equal((await trigger()).data.deferred, 1);
  const { data: { items: [first] } } = await list('?type=WEEKLY&status=QUEUED');
  assert.deepEqual(first, { id: first.id, type: 'WEEKLY', periodStart: '2026-12-21', periodEnd: '2026-12-27',
    status: 'QUEUED', attempts: 0, revision: 1,
    path: '/Markora/' + org.code + '/Weekly_Attendance/2026/2026-12-21_to_2026-12-27.csv',
    lastError: null, lastSuccess: null });
  assert.equal((await retry(first.id, foreign.owner)).status, 404);
  assert.equal((await retry(first.id, outletAdmin)).status, 403);
  setTime('2026-12-28T04:30:00Z');
  assert.equal((await trigger()).data.succeeded, 0);

  setTime('2027-01-02T18:29:59Z');
  control.failNextWrite = true;
  assert.equal((await trigger()).data.failed, 1);
  assert.equal(files.size, 1);
  assert.equal((await list('?type=MONTHLY')).data.total, 0);
  const failed = (await list('?status=FAILED')).data.items[0];
  assert.deepEqual([failed.id, failed.attempts, failed.lastSuccess], [first.id, 1, null]);
  assert.equal((await status()).lastError, 'Dropbox could not write the report. Retry the export.');
  assert.equal(failed.lastError.includes('private provider detail'), false);
  const alerts = (await notification(org.owner)).data.items;
  const alert = alerts.find(({ type }) => type === 'EXPORT_FAILURE');
  assert.equal(alert.relatedId, first.id);
  assert.equal((await notification(foreign.owner)).data.items.some(({ type }) => type === 'EXPORT_FAILURE'), false);
  assert.equal((await notification(outletAdmin)).data.items.some(({ type }) => type === 'EXPORT_FAILURE'), false);
  assert.equal((await request('/notifications/' + alert.id + '/read', outletAdmin, 'POST')).status, 404);
  assert.equal((await request('/notifications/' + alert.id + '/read', org.owner, 'POST')).status, 200);
  const retries = await Promise.all([retry(first.id), retry(first.id)]);
  assert.deepEqual(retries.map(({ data }) => [data.status, data.attempts, data.lastError]),
    [['QUEUED', 1, null], ['QUEUED', 1, null]]);
  assert.equal((await trigger()).data.succeeded, 1);
  assert.equal(files.size, 1);
  assert.equal((await retry(first.id)).status, 409);
  const detail = files.get(first.path);
  assert.equal(detail.includes('private correction note'), false);
  assert.equal(detail.includes('Other Tenant'), false);
  const days = parse(detail, { bom: true, columns: true });
  assert.equal(days.length, 7);
  assert.deepEqual(days.filter((row) => ['2026-12-24', '2026-12-27'].includes(row['Work Date']))
    .map((row) => [row['Full Name'], row.Status, row['Check Out (UTC)']]),
  [["'=Example", 'PRESENT', ''], ["'=Example", 'INCOMPLETE', '']]);

  setTime('2027-01-02T18:30:00Z');
  let release;
  let entered;
  const waiting = new Promise((resolve) => { entered = resolve; });
  const gate = new Promise((resolve) => { release = resolve; });
  control.beforeWrite = () => { entered(); return gate; };
  const processing = trigger();
  try {
    await Promise.race([waiting, processing.then(() => assert.fail('The monthly report never reached Dropbox.'))]);
    assert.equal((await trigger()).data.busy, true);
  } finally {
    release();
    control.beforeWrite = null;
  }
  assert.equal((await processing).data.succeeded, 1);
  const monthly = (await list('?type=MONTHLY&pageSize=1')).data.items[0];
  assert.deepEqual([monthly.periodStart, monthly.periodEnd], ['2026-12-01', '2026-12-31']);
  const [summary] = parse(files.get(monthly.path), { bom: true, columns: true });
  assert.deepEqual([summary.Month, summary['Full Days'], summary['Pending Days'], summary['Total Credit']],
    ['2026-12', '1', '1', '1']);
  assert.equal((await list('', foreign.owner)).data.total, 0);
  assert.equal((await status()).lastSuccess, '2027-01-02T18:30:00.000Z');

  setTime('2027-01-19T08:00:00Z');
  assert.equal((await patch({ weeklyExportDay: 4 })).data.weeklyExportTime, '00:00');
  assert.equal((await status()).nextRun, '2027-01-20T18:30:00.000Z');
  assert.equal((await list('?type=WEEKLY&status=QUEUED')).data.total, 3);
  assert.equal((await trigger()).data.succeeded, 3);
  setTime('2027-01-22T08:00:00Z');
  assert.equal((await trigger()).data.succeeded, 1);
  assert.equal((await trigger()).data.succeeded, 0);
  const weeks = (await list('?type=WEEKLY')).data.items.reverse();
  assert.deepEqual(weeks.map(({ periodStart, periodEnd }) => [periodStart, periodEnd]), [
    ['2026-12-21', '2026-12-27'], ['2026-12-28', '2027-01-03'], ['2027-01-04', '2027-01-10'],
    ['2027-01-11', '2027-01-17'], ['2027-01-18', '2027-01-20'],
  ]);
  assert.equal(files.size, 6);
  await request('/dropbox/disconnect', org.owner, 'POST');
  assert.equal((await status()).nextRun, null);
});

test('individual, review and bulk corrections refresh old archives atomically on the same paths', async (t) => {
  const f = await schedulerFixture(t);
  const { pool, org, request, trigger, files, control, setTime } = f;
  const outlet = await f.outlet(org, { timezone: 'Asia/Kolkata' });
  const staff = await f.employee(org, outlet);
  const foreign = await f.organization();
  const settings = await request('/settings', org.owner, 'PATCH', { weeklyExportDay: 1, weeklyExportTime: '00:00' });
  assert.equal(settings.status, 200);
  const mark = (day, input) => request('/attendance/' + staff.id + '/' + day, org.owner, 'PATCH', input);
  const data = (status) => ({ status, reason: 'Fixture reason', requestId: randomUUID() });
  assert.equal((await mark('2026-12-24', data('PRESENT'))).status, 200);
  const { rows: [{ id: attendanceId }] } = await pool.query(`INSERT INTO markora.attendance
    (organization_id,outlet_id,employee_id,work_date,check_in,check_out,status,
      scheduled_start,scheduled_end,cutoff_at,applied_schedule_snapshot)
    VALUES ($1,$2,$3,'2026-12-27','2026-12-27T02:30Z','2026-12-27T09:00Z','EARLY_OUT_PENDING',
      '2026-12-27T02:30Z','2026-12-27T13:30Z','2026-12-27T04:30Z','{"workingDay":true}') RETURNING id`,
  [org.id, outlet.id, staff.id]);
  const { rows: [{ id: reviewId }] } = await pool.query(`INSERT INTO markora.reviews
    (organization_id,outlet_id,employee_id,attendance_id,type)
    VALUES ($1,$2,$3,$4,'EARLY_OUT') RETURNING id`, [org.id, outlet.id, staff.id, attendanceId]);
  setTime('2027-01-03T06:00:00Z');
  assert.equal((await trigger()).data.succeeded, 2);
  async function jobs(token = org.owner) {
    return (await request('/exports', token)).data.items;
  }
  const original = await jobs();
  const weekly = original.find(({ type }) => type === 'WEEKLY');
  const monthly = original.find(({ type }) => type === 'MONTHLY');
  assert.equal(files.size, 2);
  assert.ok(original.every(({ revision, status }) => revision === 1 && status === 'SUCCEEDED'));
  await pool.query(`INSERT INTO markora.export_jobs (organization_id,type,period_start,period_end,due_at,path,status)
    VALUES ($1,'WEEKLY','2026-12-21','2026-12-27','2026-12-27','/foreign/test.csv','SUCCEEDED')`, [foreign.id]);

  setTime('2027-02-10T08:00:00Z');
  // Keep this test focused on revisions. Catch-up across missed periods is exercised separately.
  await pool.query(`UPDATE markora.dropbox_connections SET
    next_weekly_at = '2027-02-14T18:30Z', next_monthly_at = '2027-03-02T18:30Z' WHERE organization_id = $1`, [org.id]);
  const correction = data('HALF_DAY');
  assert.equal((await mark('2026-12-24', correction)).status, 200);
  assert.equal((await mark('2026-12-24', correction)).status, 200);
  assert.equal((await mark('2026-12-24', data('HALF_DAY'))).status, 200);
  assert.equal((await mark('2026-12-24', data('HOLIDAY_WORKED'))).status, 409);
  assert.ok((await jobs()).every(({ revision, status, lastSuccess }) => revision === 2 && status === 'QUEUED' && lastSuccess));

  let entered;
  let release;
  const uploading = new Promise((resolve) => { entered = resolve; });
  const gate = new Promise((resolve) => { release = resolve; });
  control.beforeWrite = () => { entered(); return gate; };
  const processing = trigger();
  let duringUpload;
  try {
    await Promise.race([uploading, processing.then(() => assert.fail('The refreshed report never reached Dropbox.'))]);
    duringUpload = mark('2026-12-24', data('ABSENT'));
    let blocked = false;
    for (let attempt = 0; attempt < 60 && !blocked; attempt++) {
      const { rows: [{ waiting }] } = await pool.query(`SELECT EXISTS (SELECT 1 FROM pg_stat_activity
        WHERE datname = current_database() AND wait_event_type = 'Lock'
          AND query LIKE '%WITH affected AS (%' AND pid <> pg_backend_pid()) AS waiting`);
      blocked = waiting;
      if (!blocked) await sleep(10);
    }
    assert.equal(blocked, true);
  } finally {
    release();
    control.beforeWrite = null;
  }
  assert.equal((await duringUpload).status, 200);
  assert.equal((await processing).status, 200);
  assert.ok((await jobs()).every(({ revision, status }) => revision === 3 && status === 'QUEUED'));

  const preview = await request('/attendance/bulk/preview', org.owner, 'POST', {
    workDate: '2026-12-25', outletId: outlet.id, employeeIds: [staff.id], status: 'PRESENT', reason: 'Fixture bulk',
  });
  assert.equal(preview.data.eligibleCount, 1);
  const confirm = { previewId: preview.data.previewId, requestId: randomUUID() };
  assert.equal((await request('/attendance/bulk/confirm', org.owner, 'POST', confirm)).data.updatedCount, 1);
  assert.equal((await request('/attendance/bulk/confirm', org.owner, 'POST', confirm)).data.updatedCount, 1);
  const resolved = await request('/reviews/' + reviewId + '/resolve', org.owner, 'POST', data('HALF_DAY'));
  assert.equal(resolved.status, 200);
  assert.equal(resolved.data.checkOut, '2026-12-27T09:00:00.000Z');
  assert.ok((await jobs()).every(({ revision, status }) => revision === 5 && status === 'QUEUED'));
  assert.equal((await jobs(foreign.owner))[0].revision, 1);

  assert.equal((await trigger()).data.succeeded, 2);
  const after = await jobs();
  assert.deepEqual(after.map(({ id, path, revision, status }) => [id, path, revision, status]),
    original.map(({ id, path }) => [id, path, 5, 'SUCCEEDED']));
  assert.equal(files.size, 2);
  const detail = parse(files.get(weekly.path), { bom: true, columns: true });
  assert.deepEqual(detail.filter((day) => ['2026-12-24', '2026-12-25', '2026-12-27'].includes(day['Work Date']))
    .map((day) => [day.Status, day['Check Out (UTC)']]), [
    ['ABSENT', ''], ['PRESENT', ''], ['HALF_DAY', '2026-12-27T09:00:00.000Z'],
  ]);
  const [summary] = parse(files.get(monthly.path), { bom: true, columns: true });
  assert.deepEqual([summary['Full Days'], summary['Half Days'], summary['Pending Days'], summary['Total Credit']],
    ['1', '1', '0', '1.5']);
  const audit = await request('/attendance/audit?employeeId=' + staff.id, org.owner);
  assert.equal(audit.data.total, 5);
  const { rows: [{ count }] } = await pool.query('SELECT count(*)::int FROM markora.attendance WHERE employee_id = $1',
    [staff.id]);
  assert.equal(count, 3);
  await request('/dropbox/disconnect', org.owner, 'POST');
});
